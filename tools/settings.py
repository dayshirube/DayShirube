"""設定画面（画面の「設定」。/api/settings）の読み書き。docs/screens.md の「設定」。

欄: プロフィール（名前・勤務時間・食事の時間・出社日・集中したい時間帯・週の区切り。会議は表示だけ）、通知と連携（PREFS）、AI とデータ:
  - DayShirube AI を使うか（profile.yaml の bridge_ai。false で OpenAI の API に送る機能を止める）
  - OpenAI の API キーが保管庫にあるか（値は返さない）・Codex（API キー）のログイン・今月の代金の目安
  - 使える量の枠（profile.yaml の bridge_ai_quota。tools/bridge_ai_quota.py）
  - チャットで使える AI の一覧と接続の状態

書き込みは profile.yaml・people.yaml の該当の行だけ（set_value・set_top_scalar）。ほかの行・コメントには触らない。
"""
from __future__ import annotations

import base64
import datetime as dt
import json
import re
import threading
from pathlib import Path
import chat_quota
import developer_profile

WRITE_LOCK = threading.Lock()

BRIDGE_AI_NOTE = ("# DayShirube AI（OpenAI の API に送る機能: チャットの DayShirube AI・Codex（API キー）・今日の「今なにする？」の AI 判断）。\n"
                  "# false で止める（会社の業務など、外部の AI に送りたくないワークスペース）。画面の「設定」で切り替えられる")


def set_top_scalar(f: Path, key: str, value, note: str = "") -> None:
    """YAML の一番上の階層の `key: 値` を1行だけ書き換える（無ければ、コメントアウトした行を置き換えるか、末尾に足す）。"""
    v = "true" if value is True else "false" if value is False else str(value)
    t = f.read_text(encoding="utf-8") if f.exists() else ""
    line = f"{key}: {v}"
    pat = re.compile(rf"^{re.escape(key)}\s*:.*$", re.M)
    if pat.search(t):
        t = pat.sub(line, t, count=1)
    elif re.search(rf"^#\s*{re.escape(key)}\s*:.*$", t, re.M):
        t = re.sub(rf"^#\s*{re.escape(key)}\s*:.*$", line, t, count=1, flags=re.M)
    else:
        t = t.rstrip("\n") + ("\n\n" if t.strip() else "") + (note + "\n" if note else "") + line + "\n"
    tmp = f.with_suffix(".tmp")
    tmp.write_text(t, encoding="utf-8")
    tmp.replace(f)


WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
HM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$|^24:00$")


def _line_value(line: str, key: str, v: str) -> str:
    """`  key: 古い値  # コメント` の値だけを替える（コメントは残す）。"""
    m = re.match(rf"^(\s*{re.escape(key)}\s*:\s*)(.*?)(\s+#.*)?$", line)
    return f"{m.group(1)}{v}{m.group(3) or ''}" if m else line


def set_value(f: Path, keys: list[str], v: str) -> None:
    """YAML の `a: 値` か `a:\n  b: 値` の1行だけを書き換える（v は YAML の書き方の文字列。ほかの行・コメントは触らない）。
    一番上の値がブロック（次の行から字下げ）なら、そのブロックの行を消して1行にする。無ければ足す。"""
    lines = (f.read_text(encoding="utf-8") if f.exists() else "").split("\n")
    top = next((i for i, l in enumerate(lines) if re.match(rf"^{re.escape(keys[0])}\s*:", l)), None)
    if len(keys) == 1:
        if top is None:
            lines[-1:] = [f"{keys[0]}: {v}", ""] if lines and lines[-1] == "" else lines[-1:] + [f"{keys[0]}: {v}"]
        else:
            end = top + 1
            while end < len(lines) and (not lines[end].strip() or lines[end].startswith((" ", "\t"))):
                end += 1
            while end > top + 1 and not lines[end - 1].strip():
                end -= 1
            lines[top:end] = [_line_value(lines[top], keys[0], v) if end == top + 1 else f"{keys[0]}: {v}"]
    elif len(keys) == 2:
        if top is None:
            lines[-1:] = [f"{keys[0]}:", f"  {keys[1]}: {v}", ""]
        else:
            i, hit = top + 1, None
            while i < len(lines) and (lines[i].startswith((" ", "\t")) or not lines[i].strip()):
                if re.match(rf"^\s+{re.escape(keys[1])}\s*:", lines[i]):
                    hit = i
                    break
                i += 1
            if hit is not None:
                lines[hit] = _line_value(lines[hit], keys[1], v)
            else:
                lines.insert(top + 1, f"  {keys[1]}: {v}")
    else:
        raise ValueError("2段までです")
    tmp = f.with_suffix(".tmp")
    tmp.write_text("\n".join(lines), encoding="utf-8")
    tmp.replace(f)


def q(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)   # YAML のダブルクォートの文字列としても読める


ME_ICON_SIZE = 128


def me_icon(data: Path) -> str:
    """The person's own picture (data/profile_icon.png) as a data URL, or "". Unlike the developer icon, it never goes into a pack."""
    try:
        raw = (data / "profile_icon.png").read_bytes()
    except OSError:
        return ""
    return developer_profile.avatar(developer_profile.PNG + base64.b64encode(raw).decode(), (ME_ICON_SIZE,))


def save_me_icon(data: Path, value) -> None:
    """An empty value removes the picture."""
    f = data / "profile_icon.png"
    if not value:
        f.unlink(missing_ok=True)
        return
    icon = developer_profile.avatar(value, (ME_ICON_SIZE,))
    if not icon:
        raise ValueError("アイコンの画像を読み込めません")
    tmp = f.with_suffix(".tmp")
    tmp.write_bytes(base64.b64decode(icon[len(developer_profile.PNG):]))
    tmp.replace(f)


def profile_overview(profile: dict, me: dict) -> dict:
    wh = profile.get("work_hours") or {}
    meal_times = {
        f"{meal}_{edge}": str((profile.get(meal) or {}).get(edge) or "")
        for meal in ("lunch", "breakfast", "dinner") for edge in ("start", "end")
    }
    def line(m: dict, every: str, day: str = "") -> dict:   # the screen writes it in the display language
        return {"every": every, "day": day, "time": str(m.get("time") or ""), "title": str(m.get("title") or "")}

    meet = [line(m, "day") for m in profile.get("every_weekday") or [] if isinstance(m, dict)]
    for d, xs in (profile.get("weekly_meetings") or {}).items():
        meet += [line(m, "week", str(d)) for m in xs or [] if isinstance(m, dict)]
    meet += [line(m, "biweek", str(m.get("weekday") or "")) for m in profile.get("biweekly_meetings") or [] if isinstance(m, dict)]
    return {"name": str(me.get("name") or ""), "work_start": str(wh.get("start") or ""), "work_end": str(wh.get("end") or ""),
            **meal_times,
            "office_days": [d for d in profile.get("office_days") or [] if d in WEEKDAYS],
            "focus_time": str((profile.get("preferences") or {}).get("focus_time") or ""), "week_end": str(profile.get("week_end") or "thu"),
            "meetings": meet}


def save_profile(data: Path, req: dict) -> None:
    """画面のプロフィールの欄を、profile.yaml と people.yaml の該当の行だけに書く。"""
    if set(req) == {"icon"}:   # the picture is saved on its own, apart from a draft of the other fields
        save_me_icon(data, req["icon"])
        return
    name = str(req.get("name") or "").strip()
    ws_, we_ = str(req.get("work_start") or ""), str(req.get("work_end") or "")
    ls_, le_ = str(req.get("lunch_start") or ""), str(req.get("lunch_end") or "")
    meals = {"lunch": (ls_, le_)}
    for key, label in (("breakfast", "朝食"), ("dinner", "夕食")):
        if f"{key}_start" not in req and f"{key}_end" not in req:
            continue
        start, end = (str(req.get(f"{key}_{edge}") or "") for edge in ("start", "end"))
        if (start or end) and not (HM.fullmatch(start) and HM.fullmatch(end) and start < end):
            raise ValueError(f"{label}の開始と終了を HH:MM で入れてください（終了は開始より後）")
        meals[key] = start, end
    days = [d for d in req.get("office_days") or [] if d in WEEKDAYS]
    focus = str(req.get("focus_time") or "").strip()[:30]
    wend = str(req.get("week_end") or "thu")
    if not name or len(name) > 40:
        raise ValueError("名前を入れてください（40文字まで）")
    if not (HM.match(ws_) and HM.match(we_)):
        raise ValueError("勤務時間は HH:MM で入れてください")
    if bool(ls_) != bool(le_) or (ls_ and not (HM.match(ls_) and HM.match(le_))):
        raise ValueError("昼休みは開始と終了を HH:MM で（無ければ両方空に）")
    if wend not in WEEKDAYS:
        raise ValueError("週の区切りの曜日が不正です")
    prof = data / "profile.yaml"
    set_value(prof, ["work_hours", "start"], q(ws_))
    set_value(prof, ["work_hours", "end"], q(we_))
    for meal, (start, end) in meals.items():
        set_value(prof, [meal], f"{{start: {q(start)}, end: {q(end)}}}" if start else "null")
    set_value(prof, ["office_days"], "[" + ", ".join(days) + "]")
    if isinstance(req.get("public_holidays"), bool):
        set_value(prof, ["public_holidays"], "true" if req["public_holidays"] else "false")
    set_value(prof, ["preferences", "focus_time"], q(focus))
    set_value(prof, ["week_end"], wend)
    set_value(data / "people.yaml", ["me", "name"], q(name))


# 通知と連携の欄（profile.yaml の preferences の下）。値の型と、画面の名前
PREFS = {
    "notify_os": (bool, "計画を OS の通知で知らせる"),
    "notify_chat": (bool, "チャットの返答が終わったら OS の通知で知らせる"),
    "notify_ai_allowance": (bool, "AI の利用枠の使い切り予測と回復を画面で知らせる"),
    "notify_sound": (bool, "通知で音を鳴らす"),
    "notify_sound_name": (str, "通知音"),
    "notify_sound_windows": (str, "通知音"),
    "notify_meetings": (bool, "会議も知らせる"),
    "notify_minutes": (int, "会議の何分前に知らせるか"),
    "notify_review": (bool, "棚卸を知らせる"),
    "review_notify_minutes": (int, "終業の何分前に棚卸を知らせるか"),
    "review_notify_at": (str, "棚卸を知らせる時刻"),
    "gcal_push": (bool, "時間割を Google カレンダーへ書き出す"),
    "gcal_memo": (bool, "スマホのカレンダーの「メモ …」を取り込む"),
    "plan_draft": (bool, "計画がない日は時間割の下書きを作る"),
    "auto_worklog": (bool, "AI が作業ログを自動で記録する"),
    "auto_learning_notes": (bool, "作業中の質問を学習ノートに自動保存する"),
    "token_coach_history": (bool, "トークンの見直しに会話履歴を使う"),
    "pack_welcome": (bool, "パックの使い始めを AI が手伝う"),
    "chat_mode": (str, "新しい会話の許可"),
    "ask_mode": (str, "画面のボタンから AI に頼むとき"),
    chat_quota.PREFERENCE: (str, "Claude の利用上限に達したとき"),
    chat_quota.CODEX_PREFERENCE: (str, "Codex の利用上限に達したとき"),
    "outside_guard": (bool, "外の文章を読んだ会話では、送信の前に確認する"),
    "skill_pick": (bool, "依頼に合うスキルを DayShirube AI で選んで渡す"),
    "skill_grow": (bool, "スキルの気づきを記録し、改善案を自動で作る"),
    "skill_grow_auto_adopt": (bool, "スキルの小さな直しは確認せずに採用する"),
    "skill_seed": (bool, "合うスキルが無かった依頼から、新しいスキルの案を作る"),
}

PREFS_THIS_PC = {"chat_mode", "outside_guard", "skill_grow_auto_adopt"}   # they can switch a check off: not saved from a device outside
PREFS_ON = {"plan_draft", "outside_guard", "pack_welcome", "notify_sound", "notify_review"}
REVIEW_AT = re.compile(r"(?:1[2-9]|2[0-3]):[0-5]\d")   # 棚卸を時刻で知らせるとき（その日のうち。tools/parts/19_plan_notify.py と同じ）
CHAT_MODES = ("safe", "auto")   # 新しい会話の許可。safe＝データの変更は確認（使い始めはこちら）・auto＝おまかせ
ASK_MODES = ("draft", "send")   # 画面のボタンから AI に頼むとき。draft＝下書きに入れる・send＝すぐ送る
CHAT_RUNNING_CHOICES = tuple(range(1, 9))
CHAT_RUNNING_DEFAULT = 4
CHAT_SPEEDS = (("default", "標準"), ("fast", "高速"))


def _chat_defaults_map(profile: dict) -> dict:
    value = profile.get("chat_defaults")
    return value if isinstance(value, dict) else {}


def _chat_default_valid(agent: str, field: str, value) -> bool:
    from agents import AGENTS, CLAUDE_CHAT_MODES, CLAUDE_CONVERSATION_MODES, CLAUDE_EFFORTS, claude_model_id

    if field == "max_running":
        return type(value) is int and value in CHAT_RUNNING_CHOICES
    if field == "effort":
        options = CLAUDE_EFFORTS if agent == "claude" else dict(AGENTS[agent].efforts or ()) if agent in AGENTS else ()
        return isinstance(value, str) and (not value or value in options)
    if field == "speed":
        return agent in ("claude", "codex", "bridge-ai") and value in ("default", "fast")
    if field == "mode":
        options = CLAUDE_CHAT_MODES if agent == "claude" else AGENTS[agent].modes if agent in AGENTS else ()
        if agent == "claude" and value in CLAUDE_CONVERSATION_MODES:
            return False
        return isinstance(value, str) and (not value or value in dict(options))
    if field == "hidden_models":
        return (isinstance(value, list) and len(value) <= 300
                and all(model and _chat_default_valid(agent, "model", model) for model in value))
    if field == "model":
        if agent == "claude":
            return isinstance(value, str) and (not value or claude_model_id(value))
        return isinstance(value, str) and (not value or re.fullmatch(r"[^\W-][\w.:-]{0,59}", value) is not None)
    return False


def chat_defaults(profile: dict, agent: str) -> dict:
    entry = _chat_defaults_map(profile).get(agent)
    entry = entry if isinstance(entry, dict) else {}
    if entry.get("mode") == "no-confirm":   # merged into "auto" (out-of-scope operations ask with a card)
        entry = {**entry, "mode": "auto"}
    defaults = {"model": "", "effort": "", "mode": "", "max_running": CHAT_RUNNING_DEFAULT, "hidden_models": []}
    if agent in ("claude", "codex", "bridge-ai"):
        defaults["speed"] = "default"
    return {field: entry[field] if field in entry and _chat_default_valid(agent, field, entry[field]) else fallback
            for field, fallback in defaults.items()}


def save_chat_default(data: Path, profile: dict, req: dict) -> None:
    from agents import AGENTS

    agent, field, value = req.get("agent"), req.get("field"), req.get("value")
    if not isinstance(agent, str) or (agent != "claude" and (agent not in AGENTS or AGENTS[agent].hidden)):
        raise ValueError("チャットで使う AI を指定してください")
    if not _chat_default_valid(agent, field, value):
        raise ValueError("チャット設定の値を確認してください")
    all_defaults = _chat_defaults_map(profile)
    entry = all_defaults.get(agent)
    entry = entry if isinstance(entry, dict) else {}
    updated = {**all_defaults, agent: {**entry, field: value}}
    set_value(data / "profile.yaml", ["chat_defaults"], json.dumps(updated, ensure_ascii=False))


def chat_mode(profile: dict) -> str:
    v = (profile.get("preferences") or {}).get("chat_mode")
    return v if v in CHAT_MODES else "safe"   # 書いていなければオンとみなす設定


def ask_mode(profile: dict) -> str:
    v = (profile.get("preferences") or {}).get("ask_mode")
    return v if v in ASK_MODES else "draft"


def prefs_overview(profile: dict, notify: dict, gcal: list[dict], gcal_connected: bool = True) -> dict:
    import macnotify
    import wintoast

    p = profile.get("preferences") or {}
    values = {k: bool(p.get(k, k in PREFS_ON)) for k, (t, _) in PREFS.items() if t is bool}
    for key in ("auto_learning_notes", "token_coach_history"):
        values[key] = p.get(key) is True
    values["notify_minutes"] = int(p.get("notify_minutes") or 5)
    values["review_notify_minutes"] = int(p.get("review_notify_minutes") or 10)
    at = str(p.get("review_notify_at") or "").strip()
    values["review_notify_at"] = at if REVIEW_AT.fullmatch(at) else ""
    values["chat_mode"] = chat_mode(profile)
    values["ask_mode"] = ask_mode(profile)
    values[chat_quota.PREFERENCE] = chat_quota.handoff_choice(profile)
    values[chat_quota.CODEX_PREFERENCE] = chat_quota.handoff_choice(profile, "codex")
    # チャット終了まで再起動を待つ間は、先に読み込んだ macnotify が旧版の場合がある。
    available_sounds = getattr(macnotify, "available_sounds", None)
    sound_key = "notify_sound_name"
    sounds = []
    if notify.get("os") == "mac" and available_sounds:
        sounds = available_sounds()
        if sounds:
            values[sound_key] = macnotify.resolve_sound(p.get(sound_key))
    elif notify.get("os") == "windows" and notify.get("available"):
        sound_key = "notify_sound_windows"
        sounds = list(getattr(wintoast, "SOUND_NAMES", ()))
        if sounds:
            values[sound_key] = p.get(sound_key) if p.get(sound_key) in sounds else sounds[0]
    return {"values": values,
            "labels": {k: v[1] for k, v in PREFS.items()},
            "notify_available": bool(notify.get("available")), "notify_os_name": notify.get("os"),
            "notify_sounds": sounds, "notify_sound_key": sound_key,
            "gcal_connected": gcal_connected, "gcal_writable": any(a.get("writable") for a in gcal), "gcal_error": next((a["error"] for a in gcal if a.get("error")), "")}


def save_pref(data: Path, key: str, value) -> None:
    if key not in PREFS:
        raise ValueError(f"知らない設定です: {key}")
    t = PREFS[key][0]
    if t is bool:
        if not isinstance(value, bool):
            raise ValueError("true / false で指定してください")
        v = "true" if value else "false"
    elif key == "chat_mode":
        if value not in CHAT_MODES:
            raise ValueError("safe か auto で指定してください")
        v = value
    elif key == "ask_mode":
        if value not in ASK_MODES:
            raise ValueError("draft か send で指定してください")
        v = value
    elif key in (chat_quota.PREFERENCE, chat_quota.CODEX_PREFERENCE):
        if key == chat_quota.PREFERENCE and isinstance(value, bool):  # 前の設定画面から送られた値も受け取る
            value = "codex" if value else "off"
        targets = chat_quota.TARGETS if key == chat_quota.PREFERENCE else chat_quota.CODEX_TARGETS
        if value not in ("off", *targets):
            raise ValueError("利用上限に達したときの動作を一覧から選んでください")
        v = q(value)
    elif key == "review_notify_at":   # 空＝終業の何分前で知らせる
        if not isinstance(value, str) or (value and not REVIEW_AT.fullmatch(value)):
            raise ValueError("12:00〜23:59 の時刻で指定してください")
        v = q(value)
    elif t is str:
        import macnotify
        import wintoast

        notifier = wintoast if key == "notify_sound_windows" else macnotify
        if not isinstance(value, str) or value not in getattr(notifier, "SOUND_NAMES", ()):
            raise ValueError("一覧にある通知音を指定してください")
        v = q(value)
    else:
        try:
            n = int(value)
        except (TypeError, ValueError):
            raise ValueError("数で指定してください") from None
        if not 1 <= n <= 120:
            raise ValueError("1〜120 で指定してください")
        v = str(n)
    set_value(data / "profile.yaml", ["preferences", key], v)


def ai_overview(ws: Path, profile: dict, claude_info: dict, usage: dict | None) -> dict:
    import agents
    import bridge_ai_quota
    import codex_api
    month_cost = usage["total"] if usage is not None else None
    key, name = codex_api.openai_key(ws=ws)
    from agent_accounts import stores
    connections = stores()
    rows = [{"id": "claude", "label": "Claude Code", "ok": bool(claude_info.get("ok")), "bridge_ai": False, "how": "Claude の契約（定額）"}]
    how = {"codex": "ChatGPT の契約（定額）", "antigravity": "Google アカウント（無料・定額）", "bridge-ai": "振り分けて安く済ませる（従量課金）", "codex-api": "API キー（従量課金）", "claude-api": "開発版のみ（従量課金）"}
    for a in agents.AGENTS.values():
        if not a.hidden and a.available(ws):
            rows.append({"id": a.id, "label": a.label, "ok": bool(a.workspace_bin(ws)), "bridge_ai": a.id in ("bridge-ai", "codex-api"), "how": how.get(a.id, "")})
    for row in rows:
        if store := connections.get(row["id"]):
            row.update(connection={"cmd": store.cmd, "fields": list(store.setup_fields)},
                       accounts=store.account_rows(ws / ".bridge"))
    import cloud_link
    return {"bridge_ai": profile.get("bridge_ai") is not False, "key_saved": bool(key), "key_name": name if key else None,
            "cloud_linked": bool(cloud_link.load(ws)),
            "chat_uses_personal_api": bool(key),
            "codex_api_login": (agents.CodexAPI.home() / "auth.json").exists(), "month_cost": month_cost,
            "usage": usage, "quota": bridge_ai_quota.status(profile, month_cost), "topup_usd": bridge_ai_quota.TOPUP_USD,
            "month": dt.date.today().strftime("%Y-%m"), "agents": rows}
