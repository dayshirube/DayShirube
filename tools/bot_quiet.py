#!/usr/bin/env python3
"""AI bot の「控える」: 見送られた案・反応のない案を、その件の状況が変わるまで出さない（docs/bots.md の「控える」）。

  記録   : ワークスペースの data/bots/quiet.json（本人の判断なので data/ に置く。バックアップと PC 間の同期に乗る）
  同じ件 : 案の中のタスク番号（PROJ-123）で見分ける。無ければ案の種類と見出し
  解く   : 期限が過ぎた・タスクの状態や期限や作業ログが変わった（task_mark が違う値を返した）

bots.py から呼ぶだけ。画面・CLI からは bots.py の Bots を通す。
"""
from __future__ import annotations

import datetime as dt
import json
import re
import threading
from pathlib import Path

QUIET_DAYS = 7        # ［見送る］で出さない日数
IGNORE_WORKDAYS = 2   # この営業日数だれも決めない案は自動で片付けて「反応なし」と数える
IGNORE_LIMIT = 3      # 同じ件で「反応なし」がこの回数たまったら［見送る］と同じ扱い
SILENT_RUNS = 5       # 続けて反応のない回がこの数になった bot は、続けるかを本人に1回だけ聞く
ASK_AGAIN_DAYS = 30   # 「このまま」と答えたら、次に聞くまでの日数
TASK_ID = re.compile(r"\b[A-Z][A-Z0-9]*-\d+\b")


def key_of(p: dict) -> str:
    """同じ件かどうかの見分け: タスク番号 → 無ければ種類と見出し"""
    text = " ".join([str(p.get("title") or ""), *[str(a) for a in p.get("command") or []]])
    m = TASK_ID.search(text)
    if m:
        return "task:" + m.group(0)
    kind = "command" if p.get("command") else "draft" if p.get("draft") else "ask"
    return kind + ":" + re.sub(r"[\s、。・,.!?！？「」（）()]+", "", str(p.get("title") or ""))[:40]


def task_of(key: str) -> str | None:
    return key[5:] if key.startswith("task:") else None


class Quiet:
    def __init__(self, ws: Path, task_mark=None):
        self.file = Path(ws) / "data" / "bots" / "quiet.json"
        self.task_mark = task_mark or (lambda tid: None)   # タスクの今の様子（状態・期限・作業ログ）。変わったら控えを解く
        self.lock = threading.RLock()

    def _load(self) -> dict:
        try:
            d = json.loads(self.file.read_text(encoding="utf-8"))
        except Exception:
            d = {}
        d.setdefault("items", {})
        d.setdefault("asked", {})
        return d

    def _save(self, d: dict) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.file)

    def _mark(self, key: str) -> str | None:
        tid = task_of(key)
        return self.task_mark(tid) if tid else None

    def record(self, bot: str, p: dict, how: str, today: dt.date | None = None) -> None:
        """how: dismiss（見送る・7日）/ never（もう出さない）/ ignored（反応なし。たまったら見送ると同じ）"""
        today = today or dt.date.today()
        key = key_of(p)
        with self.lock:
            d = self._load()
            ent = d["items"].get(f"{bot}|{key}") or {"bot": bot, "key": key, "ignored": 0}
            ent.update(title=str(p.get("title") or "")[:120], at=today.isoformat(), mark=self._mark(key))
            if how == "ignored":
                ent["ignored"] = ent.get("ignored", 0) + 1
                if ent["ignored"] >= IGNORE_LIMIT and not ent.get("never"):
                    ent["until"] = (today + dt.timedelta(days=QUIET_DAYS)).isoformat()
            elif how == "never":
                ent.update(never=True, until=None)
            else:
                ent["until"] = (today + dt.timedelta(days=QUIET_DAYS)).isoformat()
            d["items"][f"{bot}|{key}"] = ent
            self._save(d)

    def active(self, bot: str, today: dt.date | None = None) -> list[dict]:
        """今控えている件（期限切れ・状況が変わったものは消す）"""
        today = today or dt.date.today()
        with self.lock:
            d = self._load()
            out, changed = [], False
            for k, ent in list(d["items"].items()):
                stale = ent.get("mark") is not None and self._mark(ent["key"]) != ent.get("mark")
                expired = not ent.get("never") and (not ent.get("until") or ent["until"] <= today.isoformat())
                if stale or (expired and ent.get("until")):
                    del d["items"][k]   # 状況が変わった・7日たった: また出してよい（反応なしの数も0から）
                    changed = True
                    continue
                if ent.get("bot") == bot and (ent.get("never") or not expired):
                    out.append(ent)
            if changed:
                self._save(d)
            return out

    def filter(self, bot: str, props: list[dict]) -> tuple[list[dict], int]:
        """控えている件と、同じ回の中で重なる件を落とす。落とした数も返す"""
        keys = {e["key"] for e in self.active(bot)}
        out, seen = [], set()
        for p in props:
            k = key_of(p)
            if k in keys or k in seen:
                continue
            seen.add(k)
            out.append(p)
        return out, len(props) - len(out)

    def forget(self, bot: str, key: str) -> None:
        with self.lock:
            d = self._load()
            if d["items"].pop(f"{bot}|{key}", None) is not None:
                self._save(d)

    # ---------- 反応のない bot ----------
    def asked_ok(self, bot: str, today: dt.date | None = None) -> bool:
        """「このまま」と答えてから ASK_AGAIN_DAYS 日は聞かない"""
        today = today or dt.date.today()
        at = self._load()["asked"].get(bot)
        return bool(at) and today < dt.date.fromisoformat(at) + dt.timedelta(days=ASK_AGAIN_DAYS)

    def set_asked(self, bot: str, today: dt.date | None = None) -> None:
        with self.lock:
            d = self._load()
            d["asked"][bot] = (today or dt.date.today()).isoformat()
            self._save(d)


def prompt_section(quiet: list[dict], last_summary: str) -> str:
    """bot に渡す: 控えている件と、前回の結論"""
    out = []
    if quiet:
        out.append("## 本人が見送った件（案にしない。状況が変わっていなければ触れない）\n" + "\n".join(f"- {e['title']}" for e in quiet[:20]))
    if last_summary:
        out.append("## 前回のあなたの結論\n" + last_summary.strip()[:600]
                   + "\n前回と結論が変わらないなら、summary は「変わりなし」の一言にし、同じ案は出さない。")
    return "\n\n".join(out)
