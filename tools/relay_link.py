#!/usr/bin/env python3
"""PC から外向きにつなぐ WebSocket の部品と、届いた HTTP の依頼をスマホの入口（tools/remote.py）に渡す受け渡し。

DayShirube Cloud の入口への接続（tools/cloud_link.py）と Slack の Socket Mode（tools/slack_link.py）が使う。
もとは Azure Relay（Hybrid Connections）用に書いたため、やり取りの形（{"request": …} / {"response": …}）はそれと同じ。
Azure Relay でつなぐ方法は 2026-12 に外した（Cloud の自前の中継に置き換え済み）。

端末の確認（鍵のクッキー）と、通してよい操作の絞り込みは、渡した先の remote.py がする（ここは運ぶだけ）。
外部のライブラリは使わない（WebSocket のクライアントは下に最小限だけ書く）。
"""
from __future__ import annotations

import base64
import http.client
import json
import os
import secrets
import socket
import ssl
import struct
import threading
import time
import urllib.parse

PING_EVERY = 30
# Marks requests that came through the relay (remote_approve accepts only those). Known only inside
# this process, so a request reaching the local gateway another way (Tailscale, a forged header) lacks it.
RELAY_HEADER = "X-Bridge-Relay"
RELAY_MARK = secrets.token_urlsafe(24)
HOP = {"connection", "content-length", "host", "te", "trailer", "transfer-encoding", "upgrade", "close", "keep-alive"}


# ================= 最小限の WebSocket（RFC 6455 のクライアント） =================
class HandshakeError(ConnectionError):
    def __init__(self, response: str):
        super().__init__(f"WebSocket につなげません: {response}")
        parts = response.split(maxsplit=2)
        self.status = parts[1] if len(parts) > 1 else ""


class WS:
    def __init__(self, url: str, timeout: float = 30, headers: dict | None = None):
        u = urllib.parse.urlparse(url)
        extra = "".join(f"{k}: {v}\r\n" for k, v in (headers or {}).items())   # 入口の自前の中継では PC 用の鍵（cloud_link.py）
        if u.scheme not in ("ws", "wss") or not u.hostname:
            raise ValueError("WebSocket の接続先が不正です")
        local = u.scheme == "ws"
        if local and u.hostname not in ("localhost", "127.0.0.1", "::1"):
            raise ValueError("外部の接続先には wss:// が必要です")
        if local:
            self.sock = socket.create_connection((u.hostname, u.port or 80), timeout=timeout)
        else:
            # Use the standard HTTPS transport for TLS and SNI before the HTTP upgrade.
            context = ssl.create_default_context()
            if context.minimum_version < ssl.TLSVersion.TLSv1_2:
                context.minimum_version = ssl.TLSVersion.TLSv1_2
            if not context.check_hostname or context.verify_mode != ssl.CERT_REQUIRED:
                raise ssl.SSLError("Relay TLS requires certificate and hostname verification")
            transport = http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=timeout, context=context)
            try:
                transport.connect()
                self.sock = transport.sock
            except Exception:
                transport.close()
                raise
        key = base64.b64encode(os.urandom(16)).decode()
        target = u.path + ("?" + u.query if u.query else "")
        self.sock.sendall((f"GET {target} HTTP/1.1\r\nHost: {u.hostname}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n{extra}\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            b = self.sock.recv(4096)
            if not b:
                raise ConnectionError("WebSocket の応答がありません")
            head += b
        head, self.buf = head.split(b"\r\n\r\n", 1)
        status = head.split(b"\r\n", 1)[0].decode("latin-1")
        if " 101 " not in status + " ":
            self.sock.close()
            raise HandshakeError(status)
        self.lock = threading.Lock()
        self.msg_lock = threading.Lock()   # 返事の見出し（JSON）と本文のフレームを、ほかの返事と混ぜずに続けて送る
        self.sock.settimeout(None)

    def _recv(self, n: int) -> bytes:
        while len(self.buf) < n:
            b = self.sock.recv(65536)
            if not b:
                raise ConnectionError("WebSocket が閉じました")
            self.buf += b
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send(self, data: bytes | str, opcode: int | None = None) -> None:
        if isinstance(data, str):
            data, opcode = data.encode(), opcode or 1
        opcode = opcode or 2
        n = len(data)
        head = bytes([0x80 | opcode])
        head += bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack(">H", n) if n < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        body = bytes(b ^ mask[i % 4] for i, b in enumerate(data)) if n < 4096 else _mask(data, mask)
        with self.lock:
            self.sock.sendall(head + mask + body)

    def recv(self) -> tuple[int, bytes]:
        """1つのメッセージ（続きのフレームはまとめる）。(opcode, 中身)。ping には自分で pong を返す。"""
        parts, first = [], None
        while True:
            b0, b1 = self._recv(2)
            op, fin, n = b0 & 0x0F, b0 & 0x80, b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._recv(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._recv(8))[0]
            mask = self._recv(4) if b1 & 0x80 else None
            data = self._recv(n)
            if mask:
                data = _mask(data, mask)
            if op == 9:
                self.send(data, 10)
                continue
            if op == 10:
                continue
            if op == 8:
                code = struct.unpack(">H", data[:2])[0] if len(data) >= 2 else 1005
                raise ConnectionError(f"WebSocket が閉じられました（{code} {data[2:].decode('utf-8', 'replace')}）")
            if op != 0:
                first = op
            parts.append(data)
            if fin:
                return first or 2, b"".join(parts)

    def close(self) -> None:
        try:
            self.send(struct.pack(">H", 1000), 8)
            self.sock.close()
        except OSError:
            pass


def _mask(data: bytes, mask: bytes) -> bytes:
    m = (mask * (len(data) // 4 + 1))[:len(data)]
    return (int.from_bytes(data, "big") ^ int.from_bytes(m, "big")).to_bytes(len(data), "big")


# ================= 受け渡し =================
class Link:
    """つなぐ先ごとの子クラス（cloud_link.CloudLink）が run_once・_keepalive を持つ。"""

    def __init__(self, gate_port: int, log=print):
        self.port, self.log = gate_port, log
        self.ctrl: WS | None = None
        self.stop = threading.Event()
        self.connected = False   # 設定の画面に出す状態
        self.error = ""
        self.key_rejected = False
        self.url = ""
        self.reconnect_now = False   # the far end asked us to move to a new link at once (gateway drain)

    def _forward(self, req: dict, body: bytes) -> tuple[int, dict, bytes]:
        """remote.py に渡す。"""
        target = req.get("requestTarget") or "/"
        if not target.startswith("/"):
            target = "/" + target
        headers = {k: v for k, v in (req.get("requestHeaders") or {}).items()
                   if k.lower() not in HOP and k.lower() != RELAY_HEADER.lower()}
        headers["X-Forwarded-Proto"] = "https"
        headers[RELAY_HEADER] = RELAY_MARK
        import http.client   # urllib はリダイレクト（登録のあとの 303 と Set-Cookie）を勝手にたどるので使わない
        cn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=55)
        try:
            cn.request(req.get("method") or "GET", target, body=body or None, headers=headers)
            res = cn.getresponse()
            return res.status, dict(res.getheaders()), res.read()
        except OSError as e:
            return 503, {"Content-Type": "application/json"}, json.dumps({"error": f"PC の入口につながりません: {e}"}, ensure_ascii=False).encode()
        finally:
            cn.close()

    def _respond(self, ws: WS, rid: str, status: int, headers: dict, body: bytes) -> None:
        if status in (502, 504):   # 入口の向こうで「PC につながらない」と区別する
            status = 503
        h = {k: v for k, v in headers.items() if k.lower() not in HOP}
        with ws.msg_lock:   # 同時に来た依頼の返事が交ざると、別の依頼の本文を返してしまう
            ws.send(json.dumps({"response": {"requestId": rid, "statusCode": status, "responseHeaders": h, "body": bool(body)}}))
            if body:
                ws.send(body, 2)

    def _read_request(self, ws: WS, msg: dict) -> tuple[dict, bytes]:
        req = msg["request"]
        body = ws.recv()[1] if req.get("body") else b""
        return req, body

    def run_once(self) -> None:
        raise NotImplementedError

    def run(self) -> None:
        wait = 2
        while not self.stop.is_set():
            t0 = time.time()
            try:
                self.run_once()
            except (ConnectionError, OSError, ValueError) as ex:
                if self.stop.is_set():
                    break
                self.error = str(ex)[:200]
                if self.key_rejected:
                    # Keep the rejected link visible to remote.ensure until pairing replaces it.
                    self.log("[link] PC key rejected (401). Automatic reconnect paused.")
                    return
                self.log(f"[link] 切れました（{ex}）。{wait} 秒後につなぎ直します")
            if self.reconnect_now:   # a planned handover, not a failure: no backoff
                self.reconnect_now = False
                wait = 2
                continue
            if time.time() - t0 > 60:
                wait = 2
            self.stop.wait(wait)
            wait = min(wait * 2, 120)


def close(link: Link) -> None:
    """止める（設定でオフにしたとき）。"""
    link.stop.set()
    ws = link.ctrl
    if ws:
        ws.close()
