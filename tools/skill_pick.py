"""チャットの依頼に合うスキルを、OpenAI の Decisions API で選んで AI に渡す（設定の skill_pick。docs/agents.md）。

AI は自分でもスキルを選ぶが、数が増えると選び間違い・使い忘れが出る。送る前に Decisions API（速く安い。tools/decide.py）で
その会話の場所で使えるスキルから 0〜2 個を選び、「まずこれを読んで」とシステムの指示に足す。チャットには「スキルの選択」と出す。

- Local candidates are scoped to the current agent, account and working directory.
- 送るもの: 依頼の文（先頭 2000 字）と、スキルの名前と説明だけ。手順書の本文は送らない
- Cloud に接続済みなら入口の skill_pick（代金は試用枠・利用枠）で選ぶ。未接続のときは個人の OpenAI の API キーを使う
- 止める: 設定の skill_pick がオフ・profile.yaml の bridge_ai: false・OpenAI のキーも Cloud のつなぎも無い・API が遅い／失敗したとき（チャットはそのまま進む）
- 選ばない: 「続けて」「はい」など相づちだけの返事（記録もしない）
- 表示: 選んだときと失敗したときだけチャットに出す。合うものが無いときは出さない
- 記録: .bridge/skill_picks.jsonl（いつ・どこで・何を選んだか。合うものが無かった依頼は新しいスキルの案の材料。tools/skill_seed.py）。30日を過ぎた行は1日1回消す
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import stat
import tempfile
import threading
from pathlib import Path

from contained_paths import linked

NONE = "なし"
MAX_PICK = 2
MIN_PROB = 0.25        # 2つ目以降はこの確率以上だけ
MIN_FIRST = 0.35       # 1つ目もこれ未満なら渡さない
TIMEOUT = 4
KEEP_DAYS = 30         # nothing reads older rows (skill_seed.DAYS, skill_grow._selection_counts)
_LOG_LOCK = threading.Lock()


def _front(md: Path) -> dict:
    try:
        t = md.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return {}
    m = re.match(r"---\s*\n(.*?)\n---", t, re.S)
    fm = {}
    for line in (m.group(1).splitlines() if m else []):
        k, _, v = line.partition(":")
        if v and not line.startswith((" ", "\t")):
            fm[k.strip()] = v.strip().strip('"\'')
    return fm


CORE = Path(__file__).resolve().parents[1]


def _roots(cwd: Path, agent: str):
    """Highest priority first. Isolated accounts must not borrow another account's skills."""
    import claude_accounts
    import codex_accounts
    home = Path.home()
    # Only the core checkout shares its bundled skills across local agents.
    bundled = [CORE] if cwd.resolve() == CORE else []
    if claude_accounts.is_claude(agent):
        config = (claude_accounts.ManagedClaude({"id": agent, "name": ""}).home
                  if agent != "claude" else Path(os.environ.get("CLAUDE_CONFIG_DIR") or home / ".claude"))
        return [cwd / ".claude", *bundled, config]
    shared = [cwd / ".agents", *bundled, home / ".agents"]
    if agent == "antigravity":
        return shared
    if agent == "codex":
        return shared + [Path(os.environ.get("CODEX_HOME") or home / ".codex")]
    if agent == "codex-api":
        from agents import CodexAPI
        return shared + [CodexAPI().home()]
    if codex_accounts.STORE.owns(agent):
        return shared + [codex_accounts.ManagedCodex({"id": agent, "name": ""}).home]
    return []


def _catalog(ws: Path, cwd: Path, agent: str) -> dict:
    """Local metadata only. A nearby copy shadows the user copy even without a description."""
    import packs
    hidden = packs.hidden_skills(ws)
    out = {}
    local_scope = "workspace" if cwd == ws else "folder"
    for root in reversed(_roots(cwd, agent)):
        for md in sorted((root / "skills").glob("*/SKILL.md")):
            if not md.is_file() or (md.parent.name in hidden and md.resolve().is_relative_to(CORE)):
                continue
            fm = _front(md)
            name = fm.get("name") or md.parent.name
            if re.fullmatch(r"[\w.-]{1,100}", name) and name not in (".", ".."):
                out[name] = {"name": name, "description": fm.get("description", "")[:500],
                             "scope": local_scope if root.parent == cwd or root == CORE else "user", "path": md}
    return out


def document(ws, cwd, agent, name):
    """Use the same search order for selection, delivery and measurement."""
    if agent == "bridge-ai":
        import bridge_ai_agent
        return bridge_ai_agent.find_skill(ws, name)
    return _catalog(ws, cwd, agent).get(name, {}).get("path")


def available(ws: Path, cwd: Path, agent: str = "") -> list[dict]:
    """The seed generator needs the union. Chats pass their actual agent."""
    if agent == "bridge-ai":
        return cloud_skills(ws)
    out = _catalog(ws, cwd, agent) if agent else {**_catalog(ws, cwd, "claude"), **_catalog(ws, cwd, "codex")}
    return [s for s in out.values() if s["description"]]


def cloud_skills(ws: Path) -> list[dict]:
    """Cloud 経由の DayShirube AI が読めるスキル（本体の skills・skills-global とワークスペースの skills）。"""
    import bridge_ai_agent
    return [{"name": n, "description": d[:500], "scope": "app"} for n, d in bridge_ai_agent.skills_list(ws) if d]


def enabled(prof: dict) -> bool:
    return prof.get("bridge_ai") is not False and bool((prof.get("preferences") or {}).get("skill_pick"))


def _cloud_answer(conf: dict, inp: str, choices: list[dict], plan: bool = False) -> tuple[dict, float]:
    """Cloud の skill_pick の応答を Decisions API の形にそろえる。plan: chat_plan also answers the setup questions
    (tools/chat_plan.py); an entrance without it falls back to skill_pick, and the setup answers stay empty."""
    import chat_plan
    import cloud_link
    import time
    t0 = time.monotonic()
    for c in choices:
        c["description"] = c["description"][:512]
    r = None
    if plan:
        try:
            r = cloud_link.ask_ai(conf, "chat_plan", inp[:32000], choices=choices, timeout=TIMEOUT + 2)
        except cloud_link.Unsupported:
            r = None
    if r is None:
        r = cloud_link.ask_ai(conf, "skill_pick", inp[:32000], choices=choices, timeout=TIMEOUT + 2)
    extra = [{"type": "choice", "choice": r.get(k)} for k in chat_plan.RANK] if plan else []
    return {"answers": [{"type": "choice", "choice": r.get("choice"), "confidence": r.get("confidence"),
                         "probabilities": r.get("probabilities") or []}, *extra]}, round(time.monotonic() - t0, 2)


def pick(ws: Path, message: str, skills: list[dict], context: str = "", cloud: dict | None = None,
         extra: list[dict] | None = None) -> dict:
    """{"skills": [{name, probability}], "cost", "sec", "extra"}。合うものが無ければ空。
    extra: the same call also answers these Decisions API questions (personal key only); "extra" holds their answers."""
    import decide
    from secrets_vault import redact
    context, message = redact(context), redact(message)
    inp = (f"直前のやり取り:\n{context}\n\n" if context else "") + f"今回の依頼:\n{message[:2000]}"
    if not skills:
        if not extra:
            return {"skills": [], "cost": 0, "sec": 0}
        if cloud:   # chat_plan needs a skill question; ask with only the "none" choice
            skills = [{"name": NONE + "_", "description": "-"}]
        d, sec = decide.call(inp, extra, decide._key(ws), timeout=TIMEOUT)
        return {"skills": [], "cost": decide._record(ws, "chat_plan", d, sec), "sec": sec, "extra": d.get("answers") or []}
    choices = [{"value": s["name"], "description": s["description"]} for s in skills][:250]
    choices.append({"value": NONE, "description": "どのスキルも合わない（雑談・短い質問・スキルの無い作業）"})
    if cloud:
        d, sec = _cloud_answer(cloud, inp, choices, plan=bool(extra))
        cost = 0   # 代金は入口の試用枠・利用枠に数えられる
    else:
        d, sec = decide.call(inp, [{"type": "choice", "name": "skill", "choices": choices,
                                    "instructions": "この依頼を進めるときに、最初に読むべき手順書（スキル）を1つ選ぶ。説明に書かれた使う場面に合うものだけ。合うものが無ければ「なし」"},
                                   *(extra or [])],
                             decide._key(ws), timeout=TIMEOUT)
        cost = decide._record(ws, "skill_pick", d, sec)
    a = (d.get("answers") or [{}])[0]
    if a.get("type") != "choice" or not a.get("choice"):
        raise ValueError("スキルの自動選択の結果を読み取れません")
    probs = {x.get("value"): x.get("probability") or 0 for x in a.get("probabilities") or []}
    first = a.get("choice")
    probs.setdefault(first, a.get("confidence") or 0)
    ranked = sorted(probs.items(), key=lambda x: -x[1])
    out = []
    for name, p in ranked:
        if name == NONE:
            break   # 「なし」より下は渡さない
        if (not out and p < MIN_FIRST) or (out and p < MIN_PROB) or len(out) >= MAX_PICK:
            break
        out.append({"name": name, "probability": round(p, 2)})
    out = [x for x in out if x["name"] != NONE + "_"]
    return {"skills": out, "cost": cost, "sec": sec, "extra": (d.get("answers") or [])[1:]}


def hint(picked: list[dict], paths: dict) -> str:
    if not picked:
        return ""
    labels = []
    for item in picked:
        name = item["name"]
        path = paths.get(name)
        labels.append(f"/{name} (" + json.dumps(str(path), ensure_ascii=False) + ")" if path else f"/{name}")
    names = "、".join(labels)
    return (f"DayShirube がこの依頼に合いそうなスキルとして {names} を選びました（Decisions API の自動の選択）。"
            "依頼に合っていれば、作業を始める前にそのスキルを読んで手順に従ってください。合わなければ使わなくてかまいません。")


def _open_log(path: str, flags: int) -> int:
    """Restrict the actual file before reading or appending, including older logs."""
    file = Path(path)
    if linked(file.parent) or linked(file):
        raise OSError("Refusing a linked skill selection log")
    fd = os.open(path, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0), 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise OSError("Expected a regular skill selection log with a single link")
        if os.name != "nt" and stat.S_IMODE(info.st_mode) != 0o600:
            os.fchmod(fd, 0o600)
            if stat.S_IMODE(os.fstat(fd).st_mode) != 0o600:
                raise OSError("Could not restrict the skill selection log")
        return fd
    except OSError:
        os.close(fd)
        raise


def record(ws: Path, cwd: Path, message: str, res: dict, agent: str) -> None:
    f = ws / ".bridge" / "skill_picks.jsonl"
    try:
        f.parent.mkdir(parents=True, exist_ok=True)
        with _LOG_LOCK, open(f, "a", encoding="utf-8", opener=_open_log) as fp:
            fp.write(json.dumps({"at": dt.datetime.now().isoformat(timespec="seconds"), "agent": agent, "cwd": str(cwd),
                                 "q": message[:120], "skills": res.get("skills") or [], "sec": res.get("sec")}, ensure_ascii=False) + "\n")
    except OSError:
        pass


def prune(ws: Path, today: dt.date | None = None) -> int:
    """Delete rows older than KEEP_DAYS (and unreadable ones), whatever the settings are. Returns how many."""
    f = ws / ".bridge" / "skill_picks.jsonl"
    oldest = ((today or dt.date.today()) - dt.timedelta(days=KEEP_DAYS)).isoformat()

    def fresh(line: str) -> bool:
        try:
            return str(json.loads(line)["at"])[:10] >= oldest
        except (ValueError, TypeError, KeyError):
            return False

    with _LOG_LOCK:
        if linked(f.parent) or linked(f) or not f.is_file() or f.stat().st_nlink != 1:
            return 0
        with open(f, encoding="utf-8", errors="replace", opener=_open_log) as fp:
            rows = fp.read().removesuffix("\n").split("\n")
        keep = [r for r in rows if fresh(r)]
        if len(keep) == len(rows):
            return 0
        fd, temp = tempfile.mkstemp(dir=f.parent)   # created readable by the owner only
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fp:
                fp.write("".join(r + "\n" for r in keep))
            os.replace(temp, f)
        finally:
            Path(temp).unlink(missing_ok=True)
        return len(rows) - len(keep)


def for_chat(ws: Path, prof: dict, cwd: Path, message: str, agent: str, *, language: str = "ja", measurement=None) -> tuple[str, dict | None]:
    """(システムの指示に足す文, チャットに出すイベント)。使わないとき・失敗したときは ("", None か知らせ)。"""
    text, ev, _ = for_claude(ws, prof, cwd, message, agent, language=language, plan=False, measurement=measurement)
    return text, ev


def for_claude(ws: Path, prof: dict, cwd: Path, message: str, agent: str, *, language: str = "ja",
               plan: bool = True, codex_auto: bool = False, measurement=None) -> tuple[str, dict | None, dict | None]:
    """for_chat plus the lean Claude Code setup (tools/chat_plan.py) from the same call: (text, event, plan or None).
    The setup needs the personal OpenAI key (the Cloud skill_pick answers only the skill question)."""
    import chat_plan
    import cloud_link
    import skill_seed

    if measurement is None:
        measurement = {}
    measurement["state"] = "skip" if enabled(prof) else "off"
    if not enabled(prof) or skill_seed.trivial(message):
        return "", None, None
    cloud = cloud_link.load(ws)
    questions = chat_plan.CODEX_QUESTIONS if codex_auto else chat_plan.QUESTIONS
    extra = list(questions) if plan else None
    skills = available(ws, cwd, agent)
    paths = {s["name"]: s.get("path") for s in skills[:250]}
    if skills:
        measurement["state"] = "failed"
    if not skills and not extra:
        return "", None, None
    en = language == "en"
    picked = None
    try:
        choices = [{k: s[k] for k in ("name", "description")} for s in skills]
        res = pick(ws, message, choices, cloud=cloud, extra=extra)
        if any(item["name"] not in paths for item in res["skills"]):
            raise ValueError("Picker returned an unknown skill")
        if any(paths[item["name"]] and not paths[item["name"]].is_file() for item in res["skills"]):
            raise ValueError("Selected skill disappeared")
    except Exception:   # キーが無い・つながらない・遅い: チャットは止めない
        got = []
        text = "Automatic selection was unavailable. The chat will continue." if en else "自動選択ができなかったため、チャットを続けます"
    else:
        picked = chat_plan.read_answers(res.get("extra") or []) if extra else None
        if skills:
            import ai_history
            measurement.update(state="selected" if res["skills"] else "none",
                               names=[item["name"] for item in res["skills"]])
            if not measurement.get("private") and not ai_history.no_record(message):
                record(ws, cwd, message, res, agent)
        got = res["skills"]
        if not got:
            return "", None, picked
        fmt, sep = ("/{name} ({probability:.2f})", ", ") if en else ("/{name}（{probability:.2f}）", "、")
        text = sep.join(fmt.format(**skill) for skill in got)
    source = "DayShirube Cloud" if cloud else ("Personal OpenAI API key" if en else "個人の OpenAI API キー")
    name = f"Skill selection ({source})" if en else f"スキルの選択（{source}）"
    return hint(got, paths), {"k": "skill_pick", "name": name, "text": text}, picked
