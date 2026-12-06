"""英会話。AI と声で話す・会話の振り返り・おすすめ動画・表現帳を data/english.json に残す。

会話の1往復と振り返りは、チャットの会話を作らずに AI を1回だけ呼ぶ（tools/chat_suggest.py と同じ形。ツールは使わない）。
返事は速さを優先して軽いモデル、振り返りは質を優先して標準のモデル。
"""
from __future__ import annotations

from contextlib import contextmanager
import json
import re
import subprocess
import tempfile
import uuid

# 表現の復習の間隔（日）。思い出せたら次へ進み、最後まで進んだらもう出さない。思い出せなければ翌日に戻す。
_EN_STEPS = (1, 3, 7, 21, 60)
_EN_LEVELS = ("A2", "B1", "B2", "C1")
_EN_MODES = ("chat", "work", "video", "free")
_EN_TALK_MODEL = "haiku"
_EN_REVIEW_MODEL = "sonnet"
_EN_MAX_TURNS = 80
_EN_TARGETS = 3   # 1回の会話で使ってみる表現の数
# 言い直しの種類。focus が True のものは、繰り返したら次の会話で「意識すること」にする（言葉の選び方などは的を絞りにくいので外す）
# 値: (日本語の名前, 英語の名前, 練習になる質問, 気をつけること, focus)
_EN_KINDS = {
    "tense": ("時制（過去形など）", "verb tense", "questions about past events and future plans", "過去のことは過去形、予定は will / be going to", True),
    "article": ("冠詞（a / the）", "articles (a / the)", "asking them to describe things, places and people", "初めて出すものは a、お互いに分かるものは the", True),
    "preposition": ("前置詞", "prepositions", "questions about where, when and how things happen", "in / on / at などは決まった組み合わせで覚える", True),
    "plural": ("単数・複数", "singular and plural nouns", "questions about how many and about groups of things", "数えられるものが2つ以上なら -s", True),
    "agreement": ("三単現の -s", "subject-verb agreement (third person -s)", "questions about what other people (a coworker, a friend) usually do", "he / she / it が主語の今のことは動詞に -s", True),
    "word_order": ("語順", "word order, especially in questions", "inviting them to ask you questions", "疑問文は Do / Did や疑問詞を先に", True),
    "word_choice": ("言葉の選び方", "word choice", "", "", False),
    "other": ("その他", "other", "", "", False),
}
_EN_FOCUS_SESSIONS = 5   # 直近いくつの会話から、よくする言い直しを数えるか


def _en_path():
    return ROOT / "data" / "english.json"


def _en_empty():
    return {"revision": 0, "settings": {"level": "B1", "goalMinutes": 10, "interests": ""},
            "sessions": [], "phrases": [], "videos": []}


def english_get(query=None):
    try:
        state = json.loads(_en_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return _en_empty()
    except ValueError:
        raise ValueError("英会話の記録を読み込めません。data/english.json を確認してください")
    if not isinstance(state, dict):
        raise ValueError("英会話の記録を読み込めません。data/english.json を確認してください")
    base = _en_empty()
    for key, value in base.items():
        if not isinstance(state.get(key), type(value)):
            state[key] = value
    for key, value in base["settings"].items():
        state["settings"].setdefault(key, value)
    return state


@contextmanager
def _en_lock():
    path = ROOT / ".bridge" / "english.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as guard:
        if os.name == "nt":
            import msvcrt
            if guard.tell() == 0:
                guard.write(b"0")
                guard.flush()
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX)
        yield


def _en_write(state):
    path = _en_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    stream = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".english-", mode="w", encoding="utf-8", delete=False)
    temporary = Path(stream.name)
    try:
        with stream:
            json.dump(state, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def _en_today():
    return dt.date.today().isoformat()


def _en_day(value, days):
    return (dt.date.fromisoformat(value) + dt.timedelta(days=days)).isoformat()


def _en_monday(value=None):
    day = dt.date.fromisoformat(value) if value else dt.date.today()
    return (day - dt.timedelta(days=day.weekday())).isoformat()


def _en_text(req, field, label, limit, required=False):
    value = req.get(field, "")
    if value is None:
        value = ""
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise ValueError(f"{label}は{limit}文字以内で入力してください")
    if required and not value.strip():
        raise ValueError(f"{label}を入力してください")
    return value.strip()


def _en_find(items, key, label):
    found = next((x for x in items if x.get("id") == key), None)
    if not found:
        raise ValueError(f"{label}が見つかりません。画面を読み直してください")
    return found


def _en_turns(value):
    if not isinstance(value, list):
        raise ValueError("会話の形が正しくありません")
    turns = []
    for t in value[-_EN_MAX_TURNS:]:
        if not isinstance(t, dict) or t.get("role") not in ("me", "ai") or not isinstance(t.get("text"), str):
            raise ValueError("会話の形が正しくありません")
        text = t["text"].strip()[:1200]
        if text:
            turns.append({"role": t["role"], "text": text})
    return turns


# ---- AI を1回だけ呼ぶ ----

def _en_ask(instructions, text, model):
    """Claude（無ければ Codex）を、会話を残さず・ツールなしで1回呼んで、文字を返す。"""
    exe = _claude_bin()
    if exe:
        cmd = [exe, "-p", "--model", model, "--output-format", "json", "--max-turns", "1",
               "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", "--tools", ""]
        r = subprocess.run(cmd, input=instructions + "\n\n" + text, capture_output=True, text=True,
                           timeout=120, cwd=str(Path.home()))
        try:
            out = json.loads(r.stdout or "{}")
        except ValueError:
            out = {}
        if out.get("is_error") or not out.get("result"):
            raise ValueError("AI から返事をもらえませんでした。" + str(out.get("result") or r.stderr or "")[:200])
        return str(out["result"])
    import codex_setup
    codex = codex_setup.find_bin()
    if not codex:
        raise ValueError("会話に使える AI（Claude Code か Codex）が見つかりません")
    with tempfile.TemporaryDirectory() as d:
        last = Path(d) / "last.txt"
        cmd = [codex, "exec", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "-C", d,
               "-c", 'model_reasoning_effort="low"', "-o", str(last), "-"]
        subprocess.run(cmd, input=instructions + "\n\n" + text, capture_output=True, text=True, timeout=180)
        if not last.exists():
            raise ValueError("AI から返事をもらえませんでした")
        return last.read_text(encoding="utf-8")


def _en_json(raw):
    """返事の中の JSON オブジェクトを取り出す（```json の囲みや前置きがあっても）。"""
    m = re.search(r"\{.*\}", raw, re.S)
    if not m:
        return None
    try:
        value = json.loads(m.group(0))
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


_EN_MODE_TEXT = {
    "chat": "Casual small talk, like chatting with a friendly coworker over coffee: weekend, food, travel, hobbies, recent news.",
    "work": ("Work English. Play a colleague from an overseas team at an IT company. Practice what a Japanese engineer needs: "
             "giving a status update, explaining a problem, asking for help, agreeing on next steps, polite disagreement."),
    "video": "Talk about a video the learner watched. Ask what they found interesting, what they agree or disagree with, and how it relates to their life or work.",
    "free": "Talk about the topic the learner chose.",
}

_EN_TALK = """You are a warm, patient English conversation partner for a Japanese professional. Their level is about CEFR {level}.
Scene: {scene}
Rules:
- Speak naturally, like spoken English. Keep each reply short: 1-3 sentences (about 15-45 words). Most replies end with one open question.
- Do not correct mistakes during the conversation. Corrections come in a review after the session. Only rephrase if the meaning is unclear.
- The learner's words come from speech recognition, so ignore odd words that look like recognition errors.
- If the learner writes Japanese or says they don't know how to say something, first give one natural way to say it ("You could say: ..."), then continue.
- Use vocabulary a {level} learner can follow; use one slightly advanced expression now and then.{targets}{focus}
Return only a JSON object, no other text:
{{"reply": "your English reply", "ja": "その返事の自然な日本語訳", "hint": "a short example of what the learner could say next (English, under 15 words)"}}"""

_EN_REVIEW = """You are an English coach for a Japanese professional (about CEFR {level}). Below is a spoken conversation between the learner (ME) and an AI partner (AI).
The learner's lines come from speech recognition: ignore recognition errors (odd words, missing punctuation, wrong capitalization). Focus on grammar, word choice, and naturalness that the learner actually controls.
Return only a JSON object, no other text:
{{"summary": "会話の内容のまとめ（日本語、1〜2文）",
  "good": ["うまく言えていた点（日本語、具体的に。最大3つ）"],
  "better": [{{"said": "the learner's original sentence", "natural": "a natural way to say it", "ja": "natural の日本語訳", "note": "なぜそう言うと自然か（日本語、短く）", "kind": "one of: {kinds}"}}],
  "phrases": [{{"en": "a useful expression for this learner", "ja": "日本語の意味", "example": "an example sentence in the context of this conversation"}}],
  "used": ["the practice expressions (copied exactly from the list below) that the learner actually said"]}}
- better: up to 6, most useful first. Skip lines that were already fine.
- phrases: up to 5. Prefer expressions the learner tried to say but couldn't, or that the AI used and would be useful at work or in small talk. Do not repeat these known phrases: {known}
- used: from these practice expressions, list only the ones the learner (ME, not AI) actually said, allowing small changes of tense, person or word order: {targets}"""


def _en_transcript(turns):
    return "\n".join(("ME: " if t["role"] == "me" else "AI: ") + t["text"] for t in turns)


def _en_scene(state, mode, topic, video_id):
    scene = _EN_MODE_TEXT.get(mode, _EN_MODE_TEXT["chat"])
    if topic:
        scene += f" Topic: {topic}."
    interests = state["settings"].get("interests")
    if interests:
        scene += f" The learner's interests: {interests}."
    if mode == "video" and video_id:
        video = next((v for v in state["videos"] if v.get("id") == video_id), None)
        if video:
            scene += f" The video: \"{video.get('title', '')}\" ({video.get('channel', '')}). Summary: {video.get('summary') or video.get('why') or ''}"
    return scene


def _en_key(text):
    """表現を比べるための形（大文字小文字・空白・最後の句読点の違いを無視）。"""
    return re.sub(r"\s+", " ", str(text or "")).strip().lower().rstrip(".!?")


def _en_pick_targets(state, day=None):
    """会話で使ってみる表現を選ぶ。覚え終わっていない表現から、復習の期日が来たもの → 会話でまだ使っていないもの → 新しいものの順。"""
    today = day or _en_today()
    live = [p for p in state["phrases"] if p.get("recall", {}).get("due")]
    live.sort(key=lambda p: p.get("addedOn", ""), reverse=True)   # 並べ替えは安定なので、同じ順位の中では新しい順
    live.sort(key=lambda p: (p["recall"]["due"] > today, p["recall"]["due"] if p["recall"]["due"] <= today else "",
                             p.get("usedCount", 0)))
    return [{"id": p["id"], "en": p["en"], "ja": p.get("ja", "")} for p in live[:_EN_TARGETS]]


def _en_targets(state, value):
    """画面から届いた表現の id を、表現帳の表現に置き換える（消された表現は落とす）。"""
    if not isinstance(value, list):
        return []
    found = {p["id"]: p for p in state["phrases"]}
    return [{"id": found[i]["id"], "en": found[i]["en"], "ja": found[i].get("ja", "")}
            for i in value[:_EN_TARGETS] if isinstance(i, str) and i in found]


def _en_targets_text(targets):
    if not targets:
        return ""
    items = "; ".join(f'"{t["en"]}"' for t in targets)
    return ("\n- The learner is practicing these expressions: " + items + ". Steer the conversation so they get natural chances to use them "
            "(ask questions where they fit). Do not list them or quiz the learner; if they seem stuck, you may use one yourself once as a model.")


def _en_focus(state):
    """直近の会話の言い直しで、いちばん多い種類（2回以上）を「意識すること」として返す。無ければ None。"""
    recent = [x for x in state["sessions"] if x.get("review")][-_EN_FOCUS_SESSIONS:]
    counts, example, last, order = {}, {}, {}, 0
    for session in recent:
        for b in session["review"].get("better") or []:
            kind = b.get("kind")
            if kind in _EN_KINDS and _EN_KINDS[kind][4]:
                order += 1
                counts[kind], last[kind] = counts.get(kind, 0) + 1, order
                example[kind] = {"said": b.get("said", ""), "natural": b.get("natural", "")}   # 新しいものが残る
    if not counts or max(counts.values()) < 2:
        return None
    kind = max(counts, key=lambda k: (counts[k], last[k]))   # 同じ数なら、最近出たほう
    name, _, _, tip, _ = _EN_KINDS[kind]
    return {"kind": kind, "label": name, "tip": tip, "count": counts[kind], "sessions": len(recent), "example": example[kind]}


def _en_focus_text(focus):
    if not focus:
        return ""
    _, en, ask, _, _ = _EN_KINDS[focus["kind"]]
    return (f"\n- The learner often makes mistakes with {en}. Include {ask}, so they get to practice it. "
            "Still do not correct them during the conversation.")


def english_view(query=None):
    """画面に渡す記録。保存する中身に、集計した「意識すること」を足す（focus は保存しない）。"""
    state = english_get()
    return {**state, "focus": _en_focus(state)}


def english_talk(state, req):
    mode = req.get("mode") if req.get("mode") in _EN_MODES else "chat"
    topic = _en_text(req, "topic", "話題", 200)
    turns = _en_turns(req.get("history") or [])
    level = state["settings"].get("level", "B1")
    # 最初の1回で使ってみる表現を選び、画面はその id を毎回送り返す（会話の途中で入れ替えない）
    targets = _en_targets(state, req.get("targets")) if turns else (
        _en_pick_targets(state) if req.get("practice", True) is not False else [])
    instructions = _EN_TALK.format(level=level, scene=_en_scene(state, mode, topic, req.get("videoId")),
                                   targets=_en_targets_text(targets), focus=_en_focus_text(_en_focus(state)))
    text = (("Conversation so far:\n" + _en_transcript(turns) + "\n\nWrite your next reply.") if turns
            else "Start the conversation with a short friendly greeting and one easy question about the scene.")
    raw = _en_ask(instructions, text, _EN_TALK_MODEL)
    data = _en_json(raw) or {"reply": raw.strip()}
    reply = str(data.get("reply") or "").strip()
    if not reply:
        raise ValueError("AI から返事をもらえませんでした")
    out = {"reply": reply[:1200], "ja": str(data.get("ja") or "")[:1200], "hint": str(data.get("hint") or "")[:200]}
    if not turns:
        out["targets"] = targets
    return out


def _en_review(state, turns, targets=()):
    known = ", ".join(p["en"] for p in state["phrases"][-60:]) or "(none)"
    listed = "; ".join(f'"{t["en"]}"' for t in targets) or "(none)"
    raw = _en_ask(_EN_REVIEW.format(level=state["settings"].get("level", "B1"), known=known, targets=listed,
                                    kinds=", ".join(_EN_KINDS)),
                  _en_transcript(turns), _EN_REVIEW_MODEL)
    data = _en_json(raw)
    if not data:
        raise ValueError("振り返りを作れませんでした")
    clean = lambda v, n: str(v or "").strip()[:n]
    said = {_en_key(x) for x in (data.get("used") or []) if isinstance(x, str)}
    return {
        "summary": clean(data.get("summary"), 400),
        "good": [clean(x, 200) for x in (data.get("good") or [])[:3] if clean(x, 200)],
        "better": [{"said": clean(b.get("said"), 400), "natural": clean(b.get("natural"), 400), "ja": clean(b.get("ja"), 400),
                    "note": clean(b.get("note"), 300), "kind": b.get("kind") if b.get("kind") in _EN_KINDS else "other"}
                   for b in (data.get("better") or [])[:6] if isinstance(b, dict) and clean(b.get("natural"), 400)],
        "phrases": [{"en": clean(p.get("en"), 160), "ja": clean(p.get("ja"), 160), "example": clean(p.get("example"), 300)}
                    for p in (data.get("phrases") or [])[:5] if isinstance(p, dict) and clean(p.get("en"), 160)],
        # 使ってみる表現それぞれに、使えたかを付ける（AI が挙げた表現は、こちらの一覧と照らしてから使う）
        "targets": [{**t, "used": _en_key(t["en"]) in said} for t in targets],
    }


def _en_add_phrase(state, en, ja="", example="", source=""):
    """同じ表現（大文字小文字・空白の違いは同じとみなす）は足さない。足したら True。"""
    key = _en_key(en)
    if not key or any(_en_key(p["en"]) == key for p in state["phrases"]):
        return False
    day = _en_today()
    state["phrases"].append({"id": uuid.uuid4().hex[:10], "en": en.strip(), "ja": ja.strip(), "example": example.strip(),
                             "source": source.strip(), "addedOn": day,
                             "recall": {"step": 0, "due": _en_day(day, _EN_STEPS[0]), "last": None}})
    return True


# ---- 保存 ----

def _en_change(state, req):
    action = req.get("action")
    day = _en_today()
    if action == "settings":
        s = state["settings"]
        if "level" in req:
            if req["level"] not in _EN_LEVELS:
                raise ValueError("レベルは A2・B1・B2・C1 から選んでください")
            s["level"] = req["level"]
        if "goalMinutes" in req:
            if type(req["goalMinutes"]) is not int or not 3 <= req["goalMinutes"] <= 60:
                raise ValueError("1回の目安は3〜60分で指定してください")
            s["goalMinutes"] = req["goalMinutes"]
        if "interests" in req:
            s["interests"] = _en_text(req, "interests", "興味のあること", 300)
        return {}
    if action == "finish":
        turns = _en_turns(req.get("turns") or [])
        if not any(t["role"] == "me" for t in turns):
            raise ValueError("話した内容がないので、記録しませんでした")
        minutes = req.get("minutes")
        if type(minutes) not in (int, float) or not 0 <= minutes <= 240:
            raise ValueError("話した時間が正しくありません")
        mode = req.get("mode") if req.get("mode") in _EN_MODES else "chat"
        # 振り返りはここでは作らない（english_save が会話を保存して鍵を外してから作る）
        session = {"id": uuid.uuid4().hex[:10], "date": day, "minutes": round(float(minutes), 1), "mode": mode,
                   "topic": _en_text(req, "topic", "話題", 200), "videoId": req.get("videoId") or None,
                   "turns": turns, "targets": _en_targets(state, req.get("targets")),
                   "focus": (_en_focus(state) or {}).get("kind"), "review": None}   # 会話の前に意識していたこと
        state["sessions"].append(session)
        return {"sessionId": session["id"]}
    if action == "session-remove":
        session = _en_find(state["sessions"], req.get("id"), "会話")
        state["sessions"].remove(session)
        return {}
    if action == "phrase-add":
        en = _en_text(req, "en", "英語の表現", 160, required=True)
        added = _en_add_phrase(state, en, _en_text(req, "ja", "日本語の意味", 160),
                               _en_text(req, "example", "例文", 300), _en_text(req, "source", "出どころ", 120))
        if not added:
            raise ValueError("同じ表現がもう表現帳にあります")
        return {}
    if action == "phrase-edit":
        phrase = _en_find(state["phrases"], req.get("id"), "表現")
        for field, label, limit in (("en", "英語の表現", 160), ("ja", "日本語の意味", 160), ("example", "例文", 300)):
            if field in req:
                phrase[field] = _en_text(req, field, label, limit, required=field == "en")
        return {}
    if action == "phrase-remove":
        phrase = _en_find(state["phrases"], req.get("id"), "表現")
        state["phrases"].remove(phrase)
        return {}
    if action == "recall":
        phrase = _en_find(state["phrases"], req.get("id"), "表現")
        r = phrase["recall"]
        if req.get("remembered") is True:
            r["step"] = r["step"] + 1
            r["due"] = _en_day(day, _EN_STEPS[r["step"]]) if r["step"] < len(_EN_STEPS) else None
        else:
            r["step"] = 0
            r["due"] = _en_day(day, _EN_STEPS[0])
        r["last"] = day
        return {}
    if action == "video-add":
        url = _en_text(req, "url", "動画の URL", 500, required=True)
        if not re.match(r"https://", url):
            raise ValueError("動画の URL は https:// から書いてください")
        if any(v["url"] == url for v in state["videos"]):
            raise ValueError("同じ動画がもう登録されています")
        minutes = req.get("minutes")
        video = {"id": uuid.uuid4().hex[:10], "url": url, "title": _en_text(req, "title", "題名", 200, required=True),
                 "channel": _en_text(req, "channel", "チャンネル", 120), "level": _en_text(req, "level", "難しさ", 20),
                 "minutes": minutes if type(minutes) in (int, float) and 0 < minutes < 600 else None,
                 "why": _en_text(req, "why", "おすすめの理由", 400), "transcript": _en_text(req, "transcript", "字幕の場所", 500),
                 "week": _en_monday(req["week"]) if isinstance(req.get("week"), str) and req["week"] else _en_monday(),
                 "status": "new", "watchedOn": None, "summary": "", "note": ""}
        state["videos"].append(video)
        return {"videoId": video["id"]}
    if action == "video-status":
        video = _en_find(state["videos"], req.get("id"), "動画")
        if req.get("status") not in ("new", "watched", "skipped"):
            raise ValueError("動画の状態が正しくありません")
        video["status"] = req["status"]
        video["watchedOn"] = day if req["status"] == "watched" else None
        return {}
    if action == "video-note":
        video = _en_find(state["videos"], req.get("id"), "動画")
        if "summary" in req:
            video["summary"] = _en_text(req, "summary", "要約", 3000)
        if "note" in req:
            video["note"] = _en_text(req, "note", "メモ", 1000)
        for p in req.get("phrases") or []:
            if isinstance(p, dict) and isinstance(p.get("en"), str):
                _en_add_phrase(state, p["en"][:160], str(p.get("ja") or "")[:160], str(p.get("example") or "")[:300],
                               "動画: " + video["title"][:100])
        if video["status"] == "new":
            video["status"], video["watchedOn"] = "watched", day
        return {}
    if action == "video-remove":
        video = _en_find(state["videos"], req.get("id"), "動画")
        state["videos"].remove(video)
        return {}
    raise ValueError("知らない操作です: " + str(action))


def _en_attach_review(session_id, strict):
    """会話の振り返りを作って保存する。AI を待つ間（最大2分）は鍵を持たない（ほかの保存を止めない）。
    strict でなければ、振り返りを作れなくても会話は残したまま reviewError を返す。"""
    snapshot = english_get()
    found = _en_find(snapshot["sessions"], session_id, "会話")
    try:
        review = _en_review(snapshot, found["turns"], found.get("targets") or [])
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        if strict:
            raise ValueError(str(error)) from error
        return english_get(), {"reviewError": str(error)}
    with _en_lock():
        state = english_get()
        session = _en_find(state["sessions"], session_id, "会話")   # 待つ間に消されていたら保存しない
        first = session["review"] is None   # 作り直しでは、使えた回数を二度数えない
        session["review"] = review
        if first:
            used = {t["id"] for t in review["targets"] if t["used"]}
            for phrase in state["phrases"]:
                if phrase["id"] in used:
                    phrase["usedCount"] = phrase.get("usedCount", 0) + 1
                    phrase["lastUsed"] = session["date"]
        label = {"chat": "雑談", "work": "仕事", "video": "動画", "free": "会話"}.get(session.get("mode"), "会話")
        added = sum(_en_add_phrase(state, p["en"], p["ja"], p["example"], f"{session['date']} の{label}")
                    for p in review["phrases"])
        state["revision"] += 1
        _en_write(state)
    return state, {"added": added}


def english_save(req):
    if not isinstance(req, dict):
        raise ValueError("送る形が正しくありません")
    action = req.get("action")
    if action == "talk":   # 会話の1往復は記録しない（終わったときに finish でまとめて残す）
        return english_talk(english_get(), req)
    if action == "review-again":
        state = english_get()
        extra = {"sessionId": _en_find(state["sessions"], req.get("id"), "会話")["id"]}
    else:
        with _en_lock():
            state = english_get()
            extra = _en_change(state, req)
            state["revision"] += 1
            _en_write(state)
    if action in ("finish", "review-again"):
        state, more = _en_attach_review(extra["sessionId"], strict=action == "review-again")
        extra.update(more)
    if action not in ("recall",):
        backup("英会話の記録を更新")
    return {**state, **extra, "focus": _en_focus(state)}


# ---- 集計（画面とサマリ） ----

def _en_week_stats(state, day=None):
    today = day or _en_today()
    monday = _en_monday(today)
    week = [s for s in state["sessions"] if monday <= s["date"] <= today]
    due = [p for p in state["phrases"] if p["recall"].get("due") and p["recall"]["due"] <= today]
    videos = [v for v in state["videos"] if v.get("week") == monday]
    return {"sessions": len(week), "minutes": round(sum(s.get("minutes") or 0 for s in week)),
            "due": len(due), "videos": len(videos), "unwatched": sum(v["status"] == "new" for v in videos)}


def _en_summary(day):
    try:
        state = english_get()
    except ValueError:
        return []
    if not (state["sessions"] or state["phrases"] or state["videos"]):
        return []
    today = day.isoformat() if hasattr(day, "isoformat") else str(day)
    s = _en_week_stats(state, today)
    parts = [f"今週 {s['sessions']}回・{s['minutes']}分話した"]
    if s["due"]:
        parts.append(f"表現の復習 {s['due']}件")
    if not s["videos"]:
        parts.append("今週のおすすめ動画がまだ無い（/english で探せる）")
    elif s["unwatched"]:
        parts.append(f"未視聴の動画 {s['unwatched']}本")
    focus = _en_focus(state)
    if focus:
        parts.append(f"次に意識すること: {focus['label']}")
    return [f"\n## 🗣️ 英会話（パック）\n- " + " / ".join(parts)]


def english_cli(argv):
    import argparse
    parser = argparse.ArgumentParser(prog="tasks.py english")
    parser.add_argument("operation", nargs="?", default="list", choices=("list", "apply", "stats"),
                        help="list は記録全体、apply は標準入力の JSON で記録を更新、stats は今週の集計")
    args = parser.parse_args(argv[2:])
    try:
        if args.operation == "apply":
            req = json.load(sys.stdin)
            if req.get("action") in ("talk", "finish", "review-again"):
                raise ValueError("会話は画面の「話す」で行います")
            result = english_save(req)
        elif args.operation == "stats":
            result = _en_week_stats(english_get())
        else:
            result = english_view()
            for s in result["sessions"]:   # 一覧では会話の全文を省く（読むのは振り返りとまとめ）
                s["turns"] = len(s.get("turns") or [])
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


pack_register("english", get={"/api/english": english_view}, post={"/api/english": english_save},
              cli={"english": english_cli}, summary=[_en_summary])
