"""DayShirube AI のモデルに Claude（Anthropic の Messages API）を使うための変換部品（実験用）。

- 秘書のループ（bridge_ai_agent.py）は OpenAI の Responses 形式の項目で会話を持つ。ここでは
  ① 項目 → Messages API の messages、② Messages API の応答 → Responses 形式の出力項目 に直すだけで、
  会話の保存形式・道具・評価は今のまま使える。
- 認証: 環境変数 ANTHROPIC_API_KEY があればそれ、無ければ `ant auth login` のサインイン（`ant auth print-credentials --access-token`）。
- 本体は標準ライブラリだけで動かす決まりなので、SDK は使わず urllib で呼ぶ。
"""
from __future__ import annotations

import http.client
import json
import os
import shutil
import subprocess
import time
import urllib.error
import urllib.request

API_URL = "https://api.anthropic.com/v1/messages"
VERSION = "2023-06-01"
MAX_TOKENS = 16000
MAX_PAUSE = 3          # サーバー側の道具（検索）が途中で区切られたとき、続きを頼む回数
_TOKEN: dict = {"v": "", "at": 0.0}


def is_claude(model: str) -> bool:
    return str(model or "").startswith("claude-")


def _headers() -> dict:
    h = {"content-type": "application/json", "anthropic-version": VERSION}
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if key:
        h["x-api-key"] = key
        return h
    if not _TOKEN["v"] or time.time() - _TOKEN["at"] > 240:   # サインインの期限は長いが、更新を任せるため4分ごとに取り直す
        exe = shutil.which("ant") or "/opt/homebrew/bin/ant"
        try:
            p = subprocess.run([exe, "auth", "print-credentials", "--access-token"], capture_output=True, text=True, timeout=30)
        except (OSError, subprocess.SubprocessError) as ex:
            raise RuntimeError(f"Claude のサインインを取り出せませんでした（ant が無い？）: {ex}") from None
        if p.returncode != 0 or not p.stdout.strip():
            raise RuntimeError("Claude にサインインしていません。`ant auth login` を実行するか、ANTHROPIC_API_KEY を設定してください")
        _TOKEN.update(v=p.stdout.strip(), at=time.time())
    h["authorization"] = f"Bearer {_TOKEN['v']}"
    return h


# ---------- 項目 → messages ----------

def _image(url: str) -> dict:
    if url.startswith("data:") and ";base64," in url:
        head, data = url.split(";base64,", 1)
        return {"type": "image", "source": {"type": "base64", "media_type": head[5:] or "image/png", "data": data}}
    return {"type": "image", "source": {"type": "url", "url": url}}


def _user_blocks(content) -> list[dict]:
    if isinstance(content, str):
        return [{"type": "text", "text": content}] if content.strip() else []
    out = []
    for c in content or []:
        if c.get("type") in ("input_text", "text") and (c.get("text") or "").strip():
            out.append({"type": "text", "text": c["text"]})
        elif c.get("type") == "input_image" and c.get("image_url"):
            out.append(_image(c["image_url"]))
    return out


def to_messages(items: list[dict]) -> list[dict]:
    """Responses 形式の項目を Messages の messages にする。道具の結果は直前の assistant に続く user の先頭にそろえる。"""
    msgs: list[dict] = []

    def add(role: str, blocks: list[dict]) -> None:
        if not blocks:
            return
        if msgs and msgs[-1]["role"] == role:   # 同じ役割が続くときは1つにまとめる
            msgs[-1]["content"].extend(blocks)
        else:
            msgs.append({"role": role, "content": list(blocks)})

    for it in items:
        t = it.get("type")
        if t == "function_call":
            try:
                args = json.loads(it.get("arguments") or "{}")
            except ValueError:
                args = {}
            add("assistant", [{"type": "tool_use", "id": it["call_id"], "name": it["name"], "input": args if isinstance(args, dict) else {}}])
        elif t == "function_call_output":
            add("user", [{"type": "tool_result", "tool_use_id": it["call_id"], "content": str(it.get("output") or "（結果なし）")}])
        elif t == "message":
            text = "\n".join(c.get("text") or "" for c in it.get("content") or [] if c.get("type") == "output_text").strip()
            add("assistant", [{"type": "text", "text": text}] if text else [])
        elif it.get("role") == "user":
            add("user", _user_blocks(it.get("content")))
        # reasoning・web_search_call など OpenAI 固有の項目は渡さない
    for m in msgs:   # 1つの user の中は、道具の結果 → 文章・画像 の順にする（API の決まり）
        if m["role"] == "user":
            m["content"].sort(key=lambda b: 0 if b["type"] == "tool_result" else 1)
    return msgs


def to_tools(tools: list[dict], model: str) -> list[dict]:
    out = []
    for t in tools:
        if t.get("type") == "function":
            out.append({"name": t["name"], "description": t.get("description", ""), "input_schema": t.get("parameters") or {"type": "object", "properties": {}}})
        elif t.get("type") == "web_search":
            # 動的な絞り込みつきの新しい版は Sonnet・Opus 向け。Haiku は基本の版
            out.append({"type": "web_search_20250305" if "haiku" in model else "web_search_20260209", "name": "web_search", "max_uses": 3})
    return out


# ---------- 応答 → 出力項目 ----------

def to_output(content: list[dict]) -> list[dict]:
    out: list[dict] = []
    run: list[str] = []

    def flush() -> None:
        if run:
            out.append({"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "".join(run)}]})
            run.clear()

    for b in content:
        t = b.get("type")
        if t == "text":
            run.append(b.get("text") or "")
        elif t == "tool_use":
            flush()
            out.append({"type": "function_call", "call_id": b["id"], "name": b["name"], "arguments": json.dumps(b.get("input") or {}, ensure_ascii=False)})
        elif t == "server_tool_use" and b.get("name") == "web_search":
            flush()
            out.append({"type": "web_search_call", "action": {"query": (b.get("input") or {}).get("query", "")}})
    flush()
    return out


# ---------- 呼び出し ----------

def _post(body: dict) -> dict:
    req = urllib.request.Request(API_URL, data=json.dumps(body).encode(), method="POST", headers=_headers())
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.load(r)
        except urllib.error.HTTPError as ex:
            msg = ex.read().decode("utf-8", "replace")[:500]
            if ex.code in (429, 500, 502, 503, 529) and attempt < 2:
                time.sleep(3 * (attempt + 1))
                continue
            raise RuntimeError(f"Claude の API がエラーを返しました（{ex.code}）: {msg}") from None
        except (urllib.error.URLError, TimeoutError, http.client.HTTPException, ConnectionError) as ex:
            if attempt < 2:
                time.sleep(3)
                continue
            raise RuntimeError(f"AI に届きませんでした: {ex}") from None
    raise RuntimeError("AI に届きませんでした")


def call(body: dict) -> dict:
    """秘書のループが組んだ Responses 形式の body を Claude に送り、同じ形（output・usage）で返す。"""
    model = body["model"]
    inst = body.get("instructions") or ""
    cut = inst.find("# 今\n")   # 前半（ルール・スキル）は会話をまたいで同じなのでキャッシュに乗せ、今の状況は別の塊にする
    system = ([{"type": "text", "text": inst[:cut], "cache_control": {"type": "ephemeral"}}, {"type": "text", "text": inst[cut:]}]
              if cut > 0 else [{"type": "text", "text": inst, "cache_control": {"type": "ephemeral"}}])
    req = {"model": model, "max_tokens": MAX_TOKENS, "system": system, "messages": to_messages(body.get("input") or []),
           "tools": to_tools(body.get("tools") or [], model), "cache_control": {"type": "ephemeral"}}
    effort = (body.get("reasoning") or {}).get("effort")
    if effort:
        req["output_config"] = {"effort": effort}
    content: list[dict] = []
    usage = {"in": 0, "out": 0, "read": 0, "write": 0}
    for _ in range(MAX_PAUSE + 1):
        r = _post(req)
        u = r.get("usage") or {}
        usage["in"] += int(u.get("input_tokens") or 0)
        usage["out"] += int(u.get("output_tokens") or 0)
        usage["read"] += int(u.get("cache_read_input_tokens") or 0)
        usage["write"] += int(u.get("cache_creation_input_tokens") or 0)
        got = r.get("content") or []
        content.extend(got)
        if r.get("stop_reason") == "pause_turn":   # 検索の途中で区切られた: 今までの応答を添えて続きを頼む
            req["messages"] = req["messages"] + [{"role": "assistant", "content": got}]
            continue
        if r.get("stop_reason") == "refusal":
            content.append({"type": "text", "text": "（Claude が安全上の理由でこの依頼に答えませんでした）"})
        break
    # 代金は「入力（キャッシュ書き込みは 1.25 倍）・キャッシュ読み込み・出力」。入力の合計は OpenAI の形（キャッシュ分を含む）にそろえる
    billed_in = usage["in"] + round(usage["write"] * 1.25)
    return {"output": to_output(content),
            "usage": {"input_tokens": billed_in + usage["read"], "output_tokens": usage["out"],
                      "input_tokens_details": {"cached_tokens": usage["read"]}}}
