# tasks.py の一部: 時間割を Google カレンダーへ書き出す（スマホなど、Bridge を開けない所でも今日の枠が見える）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# `tasks.py gcal push [日付]`・画面の「時間割を書き出す」で動く。profile の preferences.gcal_push: true なら、serve が裏で、
# 今日・明日の時間割（data/daily/）が変わるたびに書き出す。Google に渡すのは、枠の時刻・題・タスクのID・一手だけ。
from __future__ import annotations

import json

GCAL_PUSH_STATE = GEN / "gcal_push_state.json"   # 日ごとに、最後に書き出した中身の印（生成物。Git に入れない）
GCAL_SKIP = ("空き", "昼休み")                   # 書き出さない枠（題に含む言葉）の既定。preferences.gcal_push_skip で置き換える
GCAL_SETTLE_SEC = 45                              # 時間割を書き換えてから、この秒数たってから書き出す（書いている途中を送らない）


def gcal_blocks(day: dt.date) -> list[dict]:
    """その日の時間割のうち、Google カレンダーへ書き出す枠。会議（🗓）は元からカレンダーにあるので出さない"""
    f = DATA / "daily" / f"{day.isoformat()}.md"
    if not f.exists():
        return []
    pref = load_profile().get("preferences") or {}
    skip = [str(x) for x in (pref.get("gcal_push_skip") if pref.get("gcal_push_skip") is not None else GCAL_SKIP)]
    clean = lambda t: re.sub(r"`|\*\*", "", t or "").strip()
    out = []
    for b in parse_daily(f)["blocks"]:
        if "🗓" in b["title"] or "不参加" in b["title"] or any(x and x in b["title"] for x in skip):
            continue
        body = "\n".join(x for x in [clean(b.get("task")), clean(b.get("action"))] if x)
        out.append({"start": b["start"], "end": b["end"], "title": clean(b["title"]), "body": (body + "\n\n" if body else "") + "DayShirube の時間割から"})
    return out


def gcal_push(day: dt.date, dry: bool = False) -> dict:
    """その日の時間割を書き出す。返り値: {day, added, removed, kept, blocks} か {day, error}"""
    import google_calendar
    pref = load_profile().get("preferences") or {}
    blocks = gcal_blocks(day)
    try:
        r = google_calendar.push_day(GEN, day, blocks, account=int(pref.get("gcal_push_account", 1)), dry=dry)
    except google_calendar.CalendarError as ex:
        return {"day": day.isoformat(), "error": str(ex)}
    return {"day": day.isoformat(), "blocks": len(blocks), **r}


def gcal_push_text(r: dict, dry: bool = False) -> str:
    if r.get("error"):
        return f"{r['day']}: {r['error']}"
    if not (r["added"] or r["removed"]):
        return f"{r['day']}: 変更なし（{r['kept']} 件はそのまま）"
    return f"{r['day']}: {'書き出すと ' if dry else ''}追加 {r['added']} 件・削除 {r['removed']} 件・そのまま {r['kept']} 件"


def _gcal_sig(day: dt.date) -> str:
    from hashlib import sha256
    return sha256(json.dumps(gcal_blocks(day), ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]


def gcal_push_tick(now: dt.datetime | None = None, push=None) -> list[dict]:
    """今日・明日の時間割が、最後に書き出したときから変わっていれば書き出す。push は試験用の差し替え"""
    import time
    now = now or dt.datetime.now()
    if not (load_profile().get("preferences") or {}).get("gcal_push") or local_off("gcal_push"):   # local_off: この PC では止める（data/local.yaml）
        return []
    try:
        state = json.loads(GCAL_PUSH_STATE.read_text(encoding="utf-8"))
    except Exception:
        state = {}
    out = []
    for day in (now.date(), now.date() + dt.timedelta(days=1)):
        f = DATA / "daily" / f"{day.isoformat()}.md"
        if not f.exists() and day.isoformat() not in state:
            continue
        if f.exists() and time.time() - f.stat().st_mtime < GCAL_SETTLE_SEC:
            continue
        sig = _gcal_sig(day)
        if state.get(day.isoformat()) == sig:
            continue
        r = (push or gcal_push)(day)
        out.append(r)
        if not r.get("error"):
            state[day.isoformat()] = sig
    if out:
        keep = sorted(state)[-7:]
        GEN.mkdir(parents=True, exist_ok=True)
        GCAL_PUSH_STATE.write_text(json.dumps({k: state[k] for k in keep}), encoding="utf-8")
    return out


# ---------- スマホからの一言メモ ----------
# スマホの Google カレンダーで、題が「メモ」で始まる予定（例: 「メモ 牛乳を買う」）を作ると、メモ帳（data/memos/）に取り込む。
# profile の preferences.gcal_memo: true のとき、serve が1分おきに見る。取り込んだ予定はカレンダーから消す（gcal_memo_keep: true なら ✓ を付けて残す）。
def gcal_memo_take() -> dict:
    """今ある「メモ」の予定を取り込む。返り値: {taken: [{id, title}], error?}。メモを保存できた予定だけを片づける"""
    if not builtin_active("memo"):
        return {"taken": []}
    import google_calendar
    pref = load_profile().get("preferences") or {}
    prefix = str(pref.get("gcal_memo_prefix") or "メモ").strip() or "メモ"
    account, keep = int(pref.get("gcal_push_account", 1)), bool(pref.get("gcal_memo_keep"))
    taken = []
    try:
        for e in google_calendar.memo_events(GEN, prefix, account):
            if not builtin_active("memo"):
                break
            body = "\n\n".join(x for x in [e["text"], e["note"]] if x) + f"\n\n（スマホのカレンダーから。予定の日時: {e['when']}）"
            m = memo_action({"action": "save", "text": body, "title": (e["text"] or e["note"].splitlines()[0])[:120]})
            google_calendar.memo_event_done(GEN, e["id"], e["summary"], account, keep)
            taken.append({"id": m["id"], "title": m["title"]})
    except google_calendar.CalendarError as ex:
        return {"taken": taken, "error": str(ex)}
    finally:
        if taken:
            backup("スマホのメモを取り込み: " + "、".join(t["title"][:20] for t in taken))
    return {"taken": taken}


def gcal_push_loop() -> None:
    """serve の裏で動かす。失敗（権限なし・圏外）は同じ文面を続けて出さず、次に変わるまで1分おきに試す"""
    import time
    last = ""
    while True:
        try:
            memo_err = ""
            if builtin_active("memo") and (load_profile().get("preferences") or {}).get("gcal_memo") and not local_off("gcal_memo"):
                r = gcal_memo_take()
                memo_err = r.get("error") or ""
                for t in r["taken"]:
                    sys.stderr.write(f"スマホのメモを取り込みました: {t['title']}\n")
            err = "；".join([r["error"] for r in gcal_push_tick() if r.get("error")] + ([memo_err] if memo_err else []))
            if err and err != last:
                sys.stderr.write(f"Google カレンダーへの書き出し 失敗: {err}\n")
            last = err or last
        except Exception as ex:
            sys.stderr.write(f"Google カレンダーへの書き出し 失敗: {ex}\n")
        time.sleep(60)
