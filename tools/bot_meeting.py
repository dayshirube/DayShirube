#!/usr/bin/env python3
"""AI bot の「まとめ役」の会議: 朝に1回、各 bot の結果を1枚にまとめる（docs/bots.md の「まとめ役」）。

  まとめ役 : data/bots/<id>.yaml に kind: chair と書いた bot。定時・モデル・会話の画面はほかの bot と同じ
  開く条件 : 今日、本人がまだ反応していない結果が2体分以上あるとき。足りなければ AI を呼ばずに「会議なし」
  できること: 案を選ぶ・並べる・落とす・分かれた点を判断するだけ。新しい案は作れない（実行の範囲は今と同じ）
  記録     : <ワークスペース>/.bridge/bots/meeting/<日付>.json（生成物）

bots.py から呼ぶだけ。
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path

MIN_BOTS = 2     # 会議を開くのに要る、今日の結果の bot の数
MAX_PICK = 3     # 朝に出す案の上限（朝のまとめと同じ）

CHAIR_RULES = """あなたは DayShirube（AI 秘書と回す業務コックピット）の中で、AI bot たちの「まとめ役」として働く。今は {now}。
今朝、役割の違う bot たちが結果と案を出した。本人が朝に読むのは1枚だけなので、それを作る。データの読み方は .claude/rules/bridge.md と CLAUDE.md に従う。
必要なら今日の時間割（data/daily/ の今日の分）と `python3 tools/tasks.py summary` を読んで、今日の空き時間と期限を確かめる。

## まとめ役への本人の注文
{role}

## 今朝の bot の結果（ref は案の番号）
{inputs}

## 守ること
- 新しい案は作らない。上の案から、今日本人に見せるものを最大 {max_pick} 件選んで並べる（pick）。時間や目的がぶつかる・重複する案は落とす（drop。理由を1文で）。
- bot どうしで言っていることがぶつかる点は conflicts に書き、どちらを取るか（または両方をどう縮めるか）を決めて理由を1文で書く。無ければ空の配列。
- headline は本人に見せる今日の結論を1文で。結論から。
- ファイルの書き換え・外への送信はしない（できない設定になっている）。

## 出力の形（必ず守る）
最後に、次の形の JSON を ```json のコードブロック1つで出す。ほかの文は書かなくてよい。
```json
{{"headline": "今日の結論（1文）",
  "pick": ["r1:0", "r2:1"],
  "drop": [{{"ref": "r3:0", "why": "理由"}}],
  "conflicts": [{{"topic": "何がぶつかったか", "sides": [{{"bot": "bot の id", "says": "その bot の言い分"}}], "decision": "決めたこと", "why": "理由"}}]}}
```
"""


def inputs(runs: list[dict], bots: dict, today: dt.date) -> list[dict]:
    """今日の、本人がまだ反応していない結果（bot ごとに最新の1回。まとめ役自身は除く）"""
    latest: dict[str, dict] = {}
    for r in runs:
        b = bots.get(r.get("bot"))
        if (not b or b.get("kind") == "chair" or r.get("delegated") or r.get("state") != "done" or r.get("closed")
                or r.get("reacted") or (r.get("at") or "")[:10] != today.isoformat()):
            continue
        pend = [(i, p) for i, p in enumerate(r.get("proposals") or []) if p.get("state") == "pending"]
        summary = str(r.get("summary") or "").strip()
        if not pend and (not summary or "変わりなし" in summary[:20]):
            continue
        latest[r["bot"]] = {"run": r, "pending": pend}
    return [{"bot": bid, "name": bots[bid]["name"], "run": x["run"]["id"], "summary": str(x["run"].get("summary") or "").strip()[:1200],
             "proposals": [{"ref": f"{x['run']['id']}:{i}", "title": p["title"], "why": p.get("why", ""),
                            "kind": "command" if p.get("command") else "draft" if p.get("draft") else "ask",
                            **({"command": p["command"]} if p.get("command") else {})} for i, p in x["pending"]]}
            for bid, x in latest.items()]


def prompt(now: dt.datetime, role: str, items: list[dict]) -> str:
    return CHAIR_RULES.format(now=f"{now:%Y-%m-%d %H:%M}（{'月火水木金土日'[now.weekday()]}）", role=role or "（特になし）",
                              inputs=json.dumps(items, ensure_ascii=False, indent=1), max_pick=MAX_PICK)


def parse(text: str, items: list[dict]) -> dict:
    """まとめ役の返事を読み、存在しない案・決まっていない案を指したものは捨てる"""
    data = None
    for raw in reversed(re.findall(r"```json\s*(\{.*?\})\s*```", text, re.S)):
        try:
            data = json.loads(raw)
            break
        except ValueError:
            continue
    if not isinstance(data, dict):
        raise ValueError("まとめ役の返事が読めませんでした")
    refs = {p["ref"] for x in items for p in x["proposals"]}
    names = {x["bot"]: x["name"] for x in items}

    def ref(v) -> str | None:
        v = str(v or "").strip()
        return v if v in refs else None

    pick = list(dict.fromkeys(r for r in map(ref, data.get("pick") or []) if r))[:MAX_PICK]
    drop = [{"ref": r, "why": str(d.get("why") or "")[:200]} for d in data.get("drop") or [] if isinstance(d, dict)
            for r in [ref(d.get("ref"))] if r and r not in pick]
    conflicts = []
    for c in data.get("conflicts") or []:
        if not isinstance(c, dict) or not c.get("topic"):
            continue
        sides = [{"bot": str(s.get("bot") or ""), "name": names.get(str(s.get("bot") or ""), str(s.get("bot") or "")),
                  "says": str(s.get("says") or "")[:300]} for s in c.get("sides") or [] if isinstance(s, dict)]
        conflicts.append({"topic": str(c["topic"])[:120], "sides": sides[:4], "decision": str(c.get("decision") or "")[:300],
                          "why": str(c.get("why") or "")[:300]})
    return {"headline": str(data.get("headline") or "").strip()[:200], "pick": pick, "drop": drop, "conflicts": conflicts[:5],
            "bots": [x["bot"] for x in items], "runs": [x["run"] for x in items]}


def summary_md(m: dict) -> str:
    """まとめ役の会話に出す本文"""
    out = [f"**{m['headline']}**" if m.get("headline") else "（結論なし）"]
    if m.get("conflicts"):
        out.append("\n意見が分かれた点:")
        for c in m["conflicts"]:
            sides = "／".join(f"{s['name']}「{s['says']}」" for s in c["sides"])
            out.append(f"- {c['topic']}: {sides} → **{c['decision']}**（{c['why']}）")
    if m.get("drop"):
        out.append(f"\n今朝は見せない案 {len(m['drop'])} 件（bot の画面には残ります）")
    return "\n".join(out)


class Meetings:
    def __init__(self, gen: Path):
        self.dir = Path(gen) / "meeting"

    def save(self, day: dt.date, m: dict) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        f = self.dir / f"{day.isoformat()}.json"
        tmp = f.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(f)
        for old in sorted(self.dir.glob("*.json"))[:-60]:   # 2か月分だけ残す
            old.unlink(missing_ok=True)

    def get(self, day: dt.date) -> dict | None:
        try:
            return json.loads((self.dir / f"{day.isoformat()}.json").read_text(encoding="utf-8"))
        except Exception:
            return None
