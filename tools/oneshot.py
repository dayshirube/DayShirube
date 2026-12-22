#!/usr/bin/env python3
"""決まった仕事を「1回の呼び出しで済ませる」試作（有料プランの原価を下げる案。docs/agents.md）。

AI に何度もファイルを読みに行かせる代わりに、DayShirube が必要なデータを先に集め、OpenAI の API を1回だけ呼ぶ。
結果は比べるための下書きで、data/daily/ には書かない（<ワークスペース>/.bridge/oneshot/ に残す）。

  python3 tools/oneshot.py morning [YYYY-MM-DD] [--model gpt-6-luna]   朝の計画（既定のモデルは gpt-6-luna）
  python3 tools/oneshot.py list                                        今までの結果と代金

使った量は <ワークスペース>/.bridge/oneshot_usage.jsonl に1行ずつ残し、AI エージェントタブの DayShirube AI にも出す。
キーは秘密の保管庫の OpenAI の API キー（tools/codex_api.py の openai_key）。送る中身は保存しない設定（store: false）にする。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import codex_api  # noqa: E402

API_URL = "https://api.openai.com/v1/responses"
DEFAULT_MODEL = "gpt-6-luna"

# 変わらない部分（指示・ルール）を先に置くと、2回目からキャッシュが効く
INSTRUCTIONS = """あなたは DayShirube（AI 秘書と回す業務コックピット）の秘書です。結論ファースト・簡潔に答えます。
渡されたデータ（タスクのサマリ・日誌）だけを根拠にし、無いことは推測で埋めません。ファイルは読めず、コマンドも実行できません。
出力は Markdown で、次の順にします。
1. その日の daily ファイル（下の「daily ファイルの書式」どおり。見出し・表の列の順を変えない）。
   - daily に書く見出しは書式にあるものだけ。参考として渡した「タスクのサマリ」「前の日誌の棚卸」は写さない。
   - 今日の日誌が既にあれば、それを土台に、ずれだけ直した版にする（直したところは「## 変更履歴」に1行ずつ）。無ければゼロから作り、冒頭は `> 計画: 当日朝に作成（1回の呼び出しの試作）`。
2. `---` のあとに「確認したいこと」（臨時の予定・優先度の変化・要確認の定例など、本人に1回だけまとめて聞くこと。3つまで）。
3. 最後に一言（今日の最優先・催促すべき相手・放置気味のタスク）。"""


def _ws() -> Path:
    return codex_api._workspace()


def _rules() -> str:
    """本体の共通ルールから、時間割の組み方と daily の書式だけを抜き出す。"""
    t = (HERE.parent / "rules" / "BRIDGE.md").read_text(encoding="utf-8")
    out = []
    for head in ("## 時間割の組み方", "## daily ファイルの書式"):
        i = t.find(head)
        if i >= 0:
            j = t.find("\n## ", i + 3)
            out.append(t[i:j if j > 0 else None].strip())
    return "\n\n".join(out)


def _section(md: str, head: str) -> str:
    m = re.search(rf"^## {re.escape(head)}\s*\n(.*?)(?=^## |\Z)", md, re.S | re.M)
    return m.group(1).strip() if m else ""


def morning_context(ws: Path, day: dt.date) -> str:
    env = {**os.environ, "BRIDGE_HOME": str(ws)}
    summary = subprocess.run([sys.executable, str(HERE / "tasks.py"), "summary", day.isoformat()], capture_output=True, text=True,
                             env=env, cwd=ws, timeout=120).stdout.strip()
    daily = ws / "data" / "daily"
    today = daily / f"{day.isoformat()}.md"
    prev = next((daily / f"{(day - dt.timedelta(days=n)).isoformat()}.md" for n in range(1, 8)
                 if (daily / f"{(day - dt.timedelta(days=n)).isoformat()}.md").exists()), None)
    parts = [f"# 今日: {day.isoformat()}（今の時刻 {dt.datetime.now().strftime('%H:%M')}）", "## タスクのサマリ（tasks.py summary）", summary]
    parts += ["## 今日の日誌（既にあるもの）", today.read_text(encoding="utf-8").strip()] if today.exists() else ["## 今日の日誌", "（まだ無い）"]
    if prev:
        tana = _section(prev.read_text(encoding="utf-8"), "棚卸")
        parts += [f"## 前の日誌（{prev.stem}）の棚卸", tana or "（記入なし）"]
    return "\n\n".join(parts)


def call(model: str, instructions: str, user: str, key: str) -> dict:
    body = {"model": model, "instructions": instructions, "input": user, "store": False}
    req = urllib.request.Request(API_URL, data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.load(r)
    except urllib.error.HTTPError as ex:
        msg = ex.read().decode("utf-8", "replace")[:500]
        raise RuntimeError(f"OpenAI の API がエラーを返しました（{ex.code}）: {msg}") from None


def _text(resp: dict) -> str:
    out = []
    for it in resp.get("output") or []:
        if it.get("type") == "message":
            out += [c.get("text") or "" for c in it.get("content") or [] if c.get("type") == "output_text"]
    return "\n".join(out).strip()


def _tok(usage: dict) -> list[int]:
    """[入力（キャッシュ以外）, 出力, キャッシュ読み込み, 書き込み]（Claude・Codex の集計と同じ並び）"""
    inp = int(usage.get("input_tokens") or 0)
    d = usage.get("input_tokens_details") or {}
    cached = int(d.get("cached_tokens") or 0)
    wrote = int(d.get("cache_write_tokens") or d.get("cache_creation_tokens") or 0)
    return [max(inp - cached - wrote, 0), int(usage.get("output_tokens") or 0), cached, wrote]


def run(job: str, day: dt.date, model: str, *, language: str = "ja") -> dict:
    ws = _ws()
    key, _ = codex_api.openai_key(ws=ws)
    if not key:
        raise RuntimeError("秘密の保管庫に OpenAI の API キーがありません（docs/agents.md の DayShirube AI）")
    if job != "morning":
        raise ValueError(f"知らない仕事です: {job}")
    reply_language = (
        "Write user-facing prose in English by default, including the summary and questions after the daily draft. "
        "Follow explicit language requests. Keep the required daily Markdown headings and column names exactly as specified."
        if language == "en" else
        "本人向けの文章は日本語を既定とし、言語の指定があれば従います。日誌の見出しと表の列名は指定どおりに書きます。"
    )
    if language not in ("ja", "en"):
        import ui_languages
        reply_language = ui_languages.reply_instruction(language) + " Preserve required daily Markdown headings and column names."
    instructions = f"{INSTRUCTIONS}\n\n{reply_language}\n\n{_rules()}"
    user = morning_context(ws, day)
    t0 = time.monotonic()
    resp = call(model, instructions, user, key)
    sec = round(time.monotonic() - t0, 1)
    tok = _tok(resp.get("usage") or {})
    cost, _ = codex_api.cost({model: tok})
    gen = ws / ".bridge"
    out_dir = gen / "oneshot"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now().strftime("%H%M%S")
    f = out_dir / f"{day.isoformat()}-{job}-{model}-{stamp}.md"
    f.write_text(_text(resp) + "\n", encoding="utf-8")
    return record(gen, {"id": f"oneshot-{day.isoformat()}-{job}-{stamp}", "job": job, "day": day.isoformat(),
                        "model": model, "u": tok, "cost": round(cost, 6), "sec": sec, "file": str(f), "chars_in": len(instructions) + len(user)})


def record(gen: Path, rec: dict) -> dict:
    """使った量を1行残す（1回で済ませる試作・Decisions API・DayShirube AI の答え）。AI エージェントタブの DayShirube AI が読む。"""
    now = dt.datetime.now()
    rec = {"id": f"{rec.get('job')}-{now.strftime('%Y%m%d-%H%M%S-%f')}", "at": now.isoformat(timespec="seconds"), **rec}
    gen.mkdir(parents=True, exist_ok=True)
    with open(gen / "oneshot_usage.jsonl", "a", encoding="utf-8") as w:
        w.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return rec


def records(gen: Path) -> list[dict]:
    try:
        lines = (gen / "oneshot_usage.jsonl").read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for l in lines:
        try:
            out.append(json.loads(l))
        except ValueError:
            pass
    return out


JOB_LABEL = {"agent": "DayShirube AI", "morning": "朝の計画（1回で済ませる試作）", "next": "今なにする？（Decisions API）", "route": "チャットの振り分け（Decisions API）",
             "answer": "DayShirube AI の答え（1回で済ませる）"}


def sessions(gen: Path, ws: Path) -> list[dict]:
    """AI エージェントタブ（DayShirube AI）の会話の一覧に混ぜる形。"""
    out = []
    for r in records(gen):
        v = [int(x) for x in r.get("u") or [0, 0, 0, 0]][:4]
        try:   # Codex の記録（UTC の …Z）と並べるので、この PC の時刻から UTC に直す
            at = dt.datetime.fromisoformat(r["at"]).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        except (KeyError, ValueError):
            at = r.get("at")
        out.append({"id": r["id"], "title": JOB_LABEL.get(r.get("job"), r.get("job")), "first": f"{r.get('model')}・{r.get('sec')}秒",
                    "cwd": str(ws), "start": at, "end": at, "turns": 1, "tok": v, "days": {str(r.get("at"))[:10]: v},
                    "models": {r.get("model") or "?": v[0] + v[1]}, "mtok": {r.get("model") or "?": v}, "cost": r.get("cost") if r.get("job") == "agent" else float(r.get("cost") or 0),
                    "skills": {}, "tasks": {}, "entry": None, "running": False, "subagents": 0, "edited": 0, "oneshot": r.get("file")})
    return out


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["list"]:
        for r in records(_ws() / ".bridge"):
            v = r["u"]
            cost = f"${r['cost']:.4f}" if r.get("cost") is not None else "単価不明"
            print(f"{r['at'][:16]}  {r['job']:<8} {r['model']:<14} 入力 {v[0]:>6,}  キャッシュ {v[2]:>6,}  書き込み {v[3]:>6,}  出力 {v[1]:>6,}  {cost}  {r['sec']}秒")
        sys.exit(0)
    if not a or a[0] != "morning":
        print(__doc__)
        sys.exit(1)
    model = a[a.index("--model") + 1] if "--model" in a else DEFAULT_MODEL
    day = next((dt.date.fromisoformat(x) for x in a[1:] if re.match(r"^\d{4}-\d{2}-\d{2}$", x)), dt.date.today())
    try:
        r = run("morning", day, model)
    except (RuntimeError, ValueError, OSError) as ex:
        print(ex)
        sys.exit(1)
    print(Path(r["file"]).read_text(encoding="utf-8"))
    v = r["u"]
    print(f"---\n{model}: 入力 {v[0]:,}・キャッシュ {v[2]:,}・書き込み {v[3]:,}・出力 {v[1]:,} トークン / 約 ${r['cost']:.4f} / {r['sec']}秒\n保存: {r['file']}")
