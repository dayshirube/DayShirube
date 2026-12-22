#!/usr/bin/env python3
"""Codex を OpenAI の API キー（従量課金）で動かすための準備と、使った量の集計（agents.CodexAPI・docs/agents.md）。

  python3 tools/codex_api.py login [名前]     秘密の保管庫の API キー（既定の名前 openai-api）でログインする
  python3 tools/codex_api.py status            ログインの状態
  python3 tools/codex_api.py usage [日数] [--price 入力 キャッシュ 出力]
                                              会話ごとのトークンと代金の目安（単価は PRICES。--price で全モデルを上書き）

ChatGPT のプランの Codex（~/.codex）とは設定フォルダを分ける（~/.local/share/bridge/codex-api）。
キーは保管庫から読んで codex にだけ渡し、画面・ログには出さない。データの場所は BRIDGE_HOME → 今のフォルダ → ~/.config/bridge/home。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import agents  # noqa: E402

API = agents.AGENTS["codex-api"]

# 単価（100万トークンあたりのドル。Standard・272K までの入力。https://developers.openai.com/api/docs/pricing 2026-11-29 に確認）
# [入力, キャッシュ読み込み, キャッシュ書き込み（30分）, 出力]。違うときは profile.yaml の agents.codex-api.prices で上書きする
PRICES: dict[str, list[float]] = {
    "gpt-6-luna": [0.10, 0.01, 0.125, 0.50],
    "gpt-6.1-terra": [1.00, 0.05, 1.25, 5.00],
    "gpt-6.2-sol": [2.00, 0.10, 2.50, 10.00],
    "gpt-6.1-sol": [2.00, 0.10, 2.50, 10.00],
    "gpt-6-sol": [2.00, 0.20, 2.50, 10.00],
    "gpt-5.6-luna": [0.20, 0.02, 0.25, 1.20],
    "gpt-5.6-terra": [2.00, 0.20, 2.50, 12.00],
    # Claude（Messages API。2026-12-06 に claude-api の単価表で確認。Haiku は 100K までの入力の単価・キャッシュ読み込みは入力の 1/10 と仮定。キャッシュ書き込みは入力に 1.25 倍で足す）
    "claude-haiku-5-5": [0.10, 0.01, 0.125, 0.50],
    "claude-sonnet-5-5": [2.00, 0.10, 2.50, 10.00],
    "claude-opus-5-5": [4.00, 0.20, 5.00, 20.00],
}


def cost(mtok: dict[str, list[int]], prices: dict | None = None) -> tuple[float, list[str]]:
    """モデルごとのトークン [入力, 出力, キャッシュ読み込み, 書き込み] から代金（ドル）。単価の分からないモデルの名前も返す。"""
    table = {**PRICES, **(prices or {})}
    total, unknown = 0.0, []
    for m, v in mtok.items():
        pr = table.get(m)
        if not pr:
            unknown.append(m)
            continue
        total += (v[0] * pr[0] + v[2] * pr[1] + v[3] * pr[2] + v[1] * pr[3]) / 1e6
    return total, unknown


def status_dict() -> dict:
    """AI エージェントタブの接続設定用。キーの中身は返さない。"""
    exe = agents.Codex().bin()
    out = {"path": exe if (API.home() / "auth.json").exists() else None, "version": None, "login": None, "default_model": API.default_model()}
    if exe:
        p = subprocess.run([exe, "login", "status"], capture_output=True, text=True, env=_env(), timeout=30)
        lines = [l for l in (p.stdout + p.stderr).splitlines() if l.strip() and not l.startswith("WARNING")]
        out["login"] = ("ログイン済み（API キー）" if p.returncode == 0 else "未ログイン") if not lines else lines[0].split(" - ")[0]
        v = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=30).stdout
        out["version"] = (v.split() or [None])[-1]
    return out


def _workspace() -> Path:
    for c in (os.environ.get("BRIDGE_HOME"), Path.cwd()):
        if c and (Path(c) / "data").is_dir():
            return Path(c)
    f = Path.home() / ".config" / "bridge" / "home"
    return Path(f.read_text(encoding="utf-8").strip()) if f.exists() else Path.cwd()


def _env() -> dict:
    return {**os.environ, **API.env()}


def _codex() -> str:
    exe = agents.Codex().bin()
    if not exe:
        sys.exit("codex が見つかりません。python3 tools/setup.py <ワークスペース> --link --install-codex で入れてください")
    return exe


def openai_key(name: str = "openai-api", ws: Path | None = None) -> tuple[str | None, str]:
    """Read the OpenAI API key from the vault (never print the value). Returns (key, name used).

    Pasted keys get automatic names (api-key and so on), so without the requested name the latest saved
    OpenAI-style key is used, preferring names that mention "open". An older expired key then loses to its replacement."""
    import secrets_vault
    s = secrets_vault.load((ws or _workspace()) / "data")
    key = (s.get(name) or {}).get("value")
    if not key:
        cands = [n for n, v in s.items() if str(v.get("value") or "").startswith("sk-") and not str(v.get("value")).startswith("sk-ant-")]
        if cands:
            name = max(cands, key=lambda n: ("open" in n.lower(), str(s[n].get("updated") or s[n].get("created") or "")))
            key = s[name]["value"]
    if not key and (shared := _dev_login_key(Path(ws or _workspace()))):
        return shared, "codex-api login"
    return key, name


def _dev_login_key(ws: Path) -> str | None:
    """DayShirube Dev has its own vault but shares the AI sign-ins: reuse the key of the Codex (API key) login there."""
    import claude_api_chat
    if not claude_api_chat.enabled(ws):
        return None
    try:
        return json.loads((API.home() / "auth.json").read_text(encoding="utf-8")).get("OPENAI_API_KEY") or None
    except (OSError, ValueError, AttributeError):
        return None


def login(name: str = "openai-api") -> int:
    import setup
    key, used = openai_key(name)
    if key and used != name:
        print(f"保管庫の「{used}」を使います")
    if not key:
        print(f"秘密の保管庫に「{name}」がありません。画面のメモ帳で、API キーを {name} という名前で保管してください")
        return 1
    home = API.home()
    home.mkdir(parents=True, exist_ok=True)
    setup.install_codex_note(home / "AGENTS.md")   # ~/.codex/AGENTS.md と同じ Bridge の案内
    p = subprocess.run([_codex(), "login", "--with-api-key"], input=key + "\n", capture_output=True, text=True, env=_env())
    if p.returncode != 0:
        print("ログインできませんでした（キーが正しいか、OpenAI の画面で確かめてください）")
        return 1
    return status()


def status() -> int:
    p = subprocess.run([_codex(), "login", "status"], capture_output=True, text=True, env=_env())
    lines = [l for l in (p.stdout + p.stderr).splitlines() if l.strip() and not l.startswith("WARNING")]
    print(f"設定フォルダ: {API.home()}\nログイン: {lines[0] if lines else ('ログイン済み' if p.returncode == 0 else '未ログイン')}")
    return 0 if p.returncode == 0 else 1


def usage(days: int = 7, price: tuple[float, float, float] | None = None) -> int:
    import codex_stats
    os.environ.update(API.env())
    ss, _ = codex_stats.sessions(Path(os.devnull), None, set(), {})
    d0 = (dt.date.today() - dt.timedelta(days=days - 1)).isoformat()
    ss = [o for o in ss if (o.get("end") or "")[:10] >= d0]
    if not ss:
        print(f"直近 {days} 日の会話がありません")
        return 0
    tot, turns = [0, 0, 0, 0], 0
    for o in ss:
        tot = [a + b for a, b in zip(tot, o["tok"])]
        n = o["turns"] or 1   # 画面からの1回の実行（codex exec）は、発言の数え方に乗らないことがある
        turns += n
        print(f"{(o.get('end') or '')[:16]}  {n:>3}往復  {','.join(o['models']) or '?':<14}  入力 {o['tok'][0]:>9,}  キャッシュ {o['tok'][2]:>10,}  出力 {o['tok'][1]:>8,}  {(o.get('title') or o.get('first') or '')[:40]}")
    print(f"合計: {len(ss)}会話 {turns}往復  入力 {tot[0]:,}  キャッシュ {tot[2]:,}  出力 {tot[1]:,}")
    mt: dict[str, list[int]] = {}
    for o in ss:
        for m, v in (o.get("mtok") or {}).items():
            mt[m] = [a + b for a, b in zip(mt.get(m, [0, 0, 0, 0]), v)]
    over = {m: [price[0], price[1], price[0], price[2]] for m in mt} if price else None
    c, unknown = cost(mt, over)
    print(f"代金の目安: ${c:.3f}（1往復 ${c / max(1, turns):.4f}）" + (f"　単価の分からないモデル: {', '.join(unknown)}" if unknown else ""))
    return 0


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["login"]:
        sys.exit(login(a[1] if len(a) > 1 else "openai-api"))
    if a[:1] == ["usage"]:
        pr = tuple(float(x) for x in a[a.index("--price") + 1:a.index("--price") + 4]) if "--price" in a else None
        n = next((int(x) for x in a[1:] if x.isdigit()), 7)
        sys.exit(usage(n, pr))
    sys.exit(status())
