"""右パネルの Web（app/js/features/chat-web.js）: ページを1つ取ってきて、埋め込めるか（iframe）と本文を返す。

  GET /api/web?url=…  →  {url, status, ctype, frame_ok, html?, local?}
  - 多くのサイトは、ほかのページの中に埋め込まれるのを断る（X-Frame-Options・CSP の frame-ancestors）。
    断るサイトは、画面が本文だけを読みやすく出す（html を画面で DOMPurify に通してから使う。スクリプトは動かさない）。
  - この PC の中・家や会社のネットワーク（localhost・192.168.x.x など）には、ここからは取りに行かない（local: True を返し、
    画面がそのまま iframe で開く）。ページの中の転送（リダイレクト）先も、そのつど確かめる。
  - 使えるのはこの PC の画面からだけ（serve の _term_ok。スマホ・Cloud の入口 remote.py は /api/web を通さない）。
  - 取るのは1回に MAX_BYTES まで・TIMEOUT 秒まで。クッキーは送らない・覚えない。
"""
from __future__ import annotations

import ipaddress
import re
import socket
import urllib.error
import urllib.request
from urllib.parse import urlsplit

MAX_BYTES = 3 * 1024 * 1024
TIMEOUT = 12
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


def _check(url: str) -> tuple[str, bool]:
    """(正規化した URL, この PC・内側のネットワークか)。使えない URL は ValueError"""
    u = urlsplit(url.strip())
    if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password:
        raise ValueError("http か https のアドレスを入れてください")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise ValueError(f"{u.hostname} が見つかりません")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return u.geturl(), True
    return u.geturl(), False


class _Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _, local = _check(newurl)
        if local:   # 外のページが内側へ転送させるのは断る
            raise ValueError("内側のネットワークへの転送は開きません")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def frame_ok(headers) -> bool:
    """ほかのページの中（iframe）に出してよいとサイトが言っているか"""
    xfo = (headers.get("X-Frame-Options") or "").strip().lower()
    if xfo and xfo != "allowall":
        return False
    for csp in headers.get_all("Content-Security-Policy") or []:
        m = re.search(r"(?:^|;)\s*frame-ancestors\s+([^;]*)", csp, re.I)
        if m and "*" not in m.group(1).split():
            return False
    return True


def _charset(ctype: str, head: bytes) -> str:
    m = re.search(r"charset=([\w-]+)", ctype or "", re.I) or re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", head, re.I)
    cs = m.group(1) if m else "utf-8"
    return cs.decode("ascii", "ignore") if isinstance(cs, bytes) else cs


def fetch(url: str) -> dict:
    url, local = _check(url)
    if local:
        return {"url": url, "local": True, "frame_ok": True}
    opener = urllib.request.build_opener(_Redirect())
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                                               "Accept-Language": "ja,en;q=0.8"})
    try:
        r = opener.open(req, timeout=TIMEOUT)
    except urllib.error.HTTPError as ex:   # 404 などのページも、本文があれば見せる
        r = ex
    except urllib.error.URLError as ex:
        raise ValueError(f"開けませんでした（{getattr(ex, 'reason', ex)}）")
    with r:
        final = r.geturl() if hasattr(r, "geturl") else url
        ctype = r.headers.get("Content-Type") or ""
        out = {"url": final, "status": getattr(r, "status", None) or r.code, "ctype": ctype.split(";")[0].strip().lower(),
               "frame_ok": frame_ok(r.headers)}
        if "html" in out["ctype"] or "xml" in out["ctype"] or not out["ctype"]:
            body = r.read(MAX_BYTES + 1)[:MAX_BYTES]
            try:
                out["html"] = body.decode(_charset(ctype, body[:4096]), "replace")
            except LookupError:
                out["html"] = body.decode("utf-8", "replace")
    return out
