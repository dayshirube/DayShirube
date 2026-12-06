"""チャットの依頼に合うスキルを、OpenAI の Decisions API で選んで AI に渡す（設定の skill_pick。docs/agents.md）。

AI は自分でもスキルを選ぶが、数が増えると選び間違い・使い忘れが出る。送る前に Decisions API（速く安い。tools/decide.py）で
その会話の場所で使えるスキルから 0〜2 個を選び、「まずこれを読んで」とシステムの指示に足す。チャットには「スキルの選択」と出す。

- 選ぶ元: ユーザー共通（~/.claude/skills・~/.agents/skills）・ワークスペース・作業フォルダの .claude/skills。同じ名前は近い場所を優先
- 送るもの: 依頼の文（先頭 2000 字）と、スキルの名前と説明だけ。手順書の本文は送らない
- キーが無いか認証に失敗し、Cloud につないだ DayShirube AI は、入口の skill_pick（Decisions API・代金は試用枠・利用枠）で選び、候補は AI が読める本体の skills・skills-global とワークスペースの skills
- 止める: 設定の skill_pick がオフ・profile.yaml の bridge_ai: false・OpenAI のキーも Cloud のつなぎも無い・API が遅い／失敗したとき（チャットはそのまま進む）
- 記録: .bridge/skill_picks.jsonl（いつ・どこで・何を選んだか。あとでスキルを育てる材料）
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path

NONE = "なし"
MAX_PICK = 2
MIN_PROB = 0.25        # 2つ目以降はこの確率以上だけ
MIN_FIRST = 0.35       # 1つ目もこれ未満なら渡さない
TIMEOUT = 4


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


def available(ws: Path, cwd: Path) -> list[dict]:
    """この場所の AI が使えるスキル（name・description・scope）。近い場所が先（同じ名前は上書き）。"""
    home = Path.home()
    dirs = [("user", home / ".claude" / "skills"), ("user", home / ".agents" / "skills"),
            ("workspace", ws / ".claude" / "skills"), ("folder", cwd / ".claude" / "skills")]
    if cwd.resolve() != ws.resolve():
        dirs = [d for d in dirs if d[0] != "workspace"]
    out: dict[str, dict] = {}
    for scope, d in dirs:
        for md in sorted(d.glob("*/SKILL.md")) if d.is_dir() else []:
            fm = _front(md)
            name = str(fm.get("name") or md.parent.name)
            desc = str(fm.get("description") or "").strip()
            if desc:
                out[name] = {"name": name, "description": desc[:500], "scope": scope}
    return list(out.values())


def _cloud_conf(ws: Path) -> dict | None:
    """OpenAI のキーが無く Cloud につないでいるなら、そのつなぎ（どの AI のチャットでも。選ぶのは入口の skill_pick）。"""
    import codex_api
    import cloud_link
    key, _ = codex_api.openai_key(ws=ws)
    return None if key else cloud_link.load(ws)


def cloud_skills(ws: Path) -> list[dict]:
    """Cloud 経由の DayShirube AI が読めるスキル（本体の skills・skills-global とワークスペースの skills）。"""
    import bridge_ai_agent
    return [{"name": n, "description": d[:500], "scope": "app"} for n, d in bridge_ai_agent.skills_list(ws) if d]


def enabled(prof: dict) -> bool:
    return prof.get("bridge_ai") is not False and bool((prof.get("preferences") or {}).get("skill_pick"))


def _cloud_answer(conf: dict, inp: str, choices: list[dict]) -> tuple[dict, float]:
    """OpenAI のキーが無い人: DayShirube Cloud の入口（skill_pick）に選んでもらう。答えは Decisions API の1問分の形にそろえる。"""
    import cloud_link
    import time
    t0 = time.monotonic()
    for c in choices:
        c["description"] = c["description"][:512]
    r = cloud_link.ask_ai(conf, "skill_pick", inp[:32000], choices=choices, timeout=TIMEOUT + 2)
    return {"answers": [{"type": "choice", "choice": r.get("choice"), "confidence": r.get("confidence"),
                         "probabilities": r.get("probabilities") or []}]}, round(time.monotonic() - t0, 2)


def pick(ws: Path, message: str, skills: list[dict], context: str = "", cloud: dict | None = None) -> dict:
    """{"skills": [{name, probability}], "cost", "sec"}。合うものが無ければ空。cloud: キーが無いとき使う Cloud のつなぎ。"""
    import decide
    if not skills:
        return {"skills": [], "cost": 0, "sec": 0}
    choices = [{"value": s["name"], "description": s["description"]} for s in skills][:250]
    choices.append({"value": NONE, "description": "どのスキルも合わない（雑談・短い質問・スキルの無い作業）"})
    inp = (f"直前のやり取り:\n{context}\n\n" if context else "") + f"今回の依頼:\n{message[:2000]}"
    if cloud:
        d, sec = _cloud_answer(cloud, inp, choices)
        cost = 0   # 代金は入口の試用枠・利用枠に数えられる
    else:
        d, sec = decide.call(inp, [{"type": "choice", "name": "skill", "choices": choices,
                                    "instructions": "この依頼を進めるときに、最初に読むべき手順書（スキル）を1つ選ぶ。説明に書かれた使う場面に合うものだけ。合うものが無ければ「なし」"}],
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
    return {"skills": out, "cost": cost, "sec": sec}


def hint(picked: list[dict]) -> str:
    if not picked:
        return ""
    names = "、".join(f"/{x['name']}" for x in picked)
    return (f"DayShirube がこの依頼に合いそうなスキルとして {names} を選びました（Decisions API の自動の選択）。"
            "依頼に合っていれば、作業を始める前にそのスキルを読んで手順に従ってください。合わなければ使わなくてかまいません。")


def record(ws: Path, cwd: Path, message: str, res: dict, agent: str) -> None:
    f = ws / ".bridge" / "skill_picks.jsonl"
    try:
        f.parent.mkdir(parents=True, exist_ok=True)
        with f.open("a", encoding="utf-8") as fp:
            fp.write(json.dumps({"at": dt.datetime.now().isoformat(timespec="seconds"), "agent": agent, "cwd": str(cwd),
                                 "q": message[:120], "skills": res.get("skills") or [], "sec": res.get("sec")}, ensure_ascii=False) + "\n")
    except OSError:
        pass


def for_chat(ws: Path, prof: dict, cwd: Path, message: str, agent: str, *, language: str = "ja") -> tuple[str, dict | None]:
    """(システムの指示に足す文, チャットに出すイベント)。使わないとき・失敗したときは ("", None か知らせ)。"""
    import cloud_link
    import decide

    if not enabled(prof) or not message.strip():
        return "", None
    cloud = _cloud_conf(ws)
    # 候補: DayShirube AI は自分が読めるスキル、Claude・Codex はその場所（cwd）で使えるスキル。Cloud でも同じ
    skills = cloud_skills(ws) if agent == "bridge-ai" and cloud else available(ws, cwd)
    if not skills:
        return "", None
    en = language == "en"
    try:
        try:
            res = pick(ws, message, skills, cloud=cloud)
        except decide.AuthenticationError:
            if agent != "bridge-ai" or cloud or not (cloud := cloud_link.load(ws)):
                raise
            skills = cloud_skills(ws)
            res = pick(ws, message, skills, cloud=cloud)
    except Exception:   # キーが無い・つながらない・遅い: チャットは止めない
        got = []
        text = "Automatic selection was unavailable. The chat will continue." if en else "自動選択ができなかったため、チャットを続けます"
    else:
        record(ws, cwd, message, res, agent)
        got = res["skills"]
        if got:
            fmt, sep = ("/{name} ({probability:.2f})", ", ") if en else ("/{name}（{probability:.2f}）", "、")
            text = sep.join(fmt.format(**skill) for skill in got)
        else:
            text = "No matching skill for this request" if en else "この依頼に合うスキルはありませんでした"
    source = "DayShirube Cloud" if cloud else ("Personal OpenAI API key" if en else "個人の OpenAI API キー")
    name = f"Skill selection ({source})" if en else f"スキルの選択（{source}）"
    return hint(got), {"k": "skill_pick", "name": name, "text": text}
