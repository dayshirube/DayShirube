# 学習パックのサーバーの処理: 学習ノート（教科書）。科目ごとの地図・章・復習の予定。
#
# 単独では動かない。tasks.py が parts のあとに、tasks.py と同じ名前空間に読み込む（本体の関数をそのまま使える）。
# 本体へのつなぎは、いちばん下の pack_register（docs/packs.md）。
# 置き場は大枠 learning の作業フォルダ（data/folders.yaml）。中は科目ごとのフォルダ:
#   <科目>/map.yaml        地図（分野 → 項目。項目ごとに理解度 level 0〜3 と章へのリンク）
#   <科目>/chapters/NN_*.md 教科書の章（AI と学んだ内容を整理したもの）。これが章の1ページ目
#   <科目>/chapters/NN_*/MM_*.md 章の2ページ目から（長くなった・派生した続き）。番号の順に並べる
#   <科目>/log/YYYY-MM-DD.md 学習ログ（聞いたこと・分かったこと・次に知りたいこと）
#   <科目>/questions.md     疑問の積み残し
#   <科目>/inbox.md         未整理の学び（作業中の会話で聞いた「〇〇とは？」の要点。tasks.py learn-note が足し、/learn が章にまとめる）
#   review.yaml            章ごとの復習の予定（間隔をあけて 1→3→7→14→30→60 日）
from __future__ import annotations

LEARN_LEVELS = {0: "未", 1: "なんとなく", 2: "説明できる", 3: "教えられる"}
LEARN_INTERVALS = [1, 3, 7, 14, 30, 60]   # 復習の間隔（日）。覚えていたら次の段へ、あやしければ最初へ


def learning_dir() -> Path | None:
    """学習ノートの置き場（大枠 learning の作業フォルダ。profile の learning.dir があればそちら）"""
    p = (load_profile().get("learning") or {}).get("dir")
    if p:
        return Path(local_path(p)).expanduser()
    for f in work_folders():
        if f.get("project") == "learning":
            return Path(f["path"])
    return None


def _yaml_load(f: Path, default):
    try:
        return yaml.safe_load(f.read_text(encoding="utf-8")) or default
    except Exception:
        return default


def _yaml_save(f: Path, data) -> None:
    f.write_text(yaml.safe_dump(_jsonable(data), allow_unicode=True, sort_keys=False, default_flow_style=False), encoding="utf-8")


def learn_commit(message: str, file: Path, *more_files: Path) -> None:
    """Commit the files written by this learning operation."""
    import subprocess
    root = learning_dir()
    if not root or not (root / ".git").exists():
        return
    paths = [str(f.absolute()) for f in (file, *more_files)]
    git = ["git", "--literal-pathspecs", "-C", str(root)]
    added = subprocess.run([*git, "add", "--", *paths], capture_output=True)
    if added.returncode == 0:
        subprocess.run([*git, "commit", "--only", "-q", "-m", message, "--", *paths], capture_output=True)


def learning_subjects(root: Path) -> list[dict]:
    out = []
    for m in sorted(root.glob("*/map.yaml")):
        d = _yaml_load(m, {})
        d["_dir"] = str(m.parent)
        d.setdefault("subject", m.parent.name)
        d.setdefault("areas", [])
        out.append(d)
    return out


def _chapter_title(f: Path) -> str:
    try:
        for line in f.read_text(encoding="utf-8").splitlines():
            if line.startswith("# "):
                return line[2:].strip()
    except Exception:
        pass
    return f.stem


def _lines(f: Path) -> int:
    try:
        return f.read_text(encoding="utf-8").count("\n") + 1
    except Exception:
        return 0


def _chapter_summary(f: Path, n: int = 140) -> str:
    """章の「ひとことで」の最初の段落（画面のカード用）"""
    try:
        txt = f.read_text(encoding="utf-8")
    except Exception:
        return ""
    m = re.search(r"^## ひとことで\s*\n(.*?)(?=\n## |\Z)", txt, flags=re.S | re.M)
    body = m.group(1) if m else ""
    body = re.sub(r"\*\*|`|^[-*]\s*|^\d+\.\s*", "", body, flags=re.M)
    body = re.sub(r"\s+", " ", body).strip()
    return body if len(body) <= n else body[: n - 1] + "…"


def _bullets(f: Path) -> list[str]:
    try:
        return [l[2:].strip() for l in f.read_text(encoding="utf-8").splitlines()
                if l.startswith("- ") and not l[2:].strip().startswith("（")]
    except Exception:
        return []


def _inbox(f: Path) -> list[dict]:
    """inbox.md の未整理の学び（- [ ] の行）"""
    out = []
    try:
        lines = f.read_text(encoding="utf-8").splitlines()
    except Exception:
        return out
    for i, l in enumerate(lines):
        m = re.match(r"^- \[ \] (\d{4}-\d{2}-\d{2})\s*(?:（([^）]*)）)?\s*(.*)$", l)
        if m:
            q, _, gist = m.group(3).partition(" — ")
            out.append({"line": i + 1, "date": m.group(1), "from": m.group(2) or "", "q": re.sub(r"^Q:\s*", "", q).strip(), "gist": re.sub(r"^要点:\s*", "", gist).strip()})
    return out


def learn_note(subject: str, question: str, gist: str, src: str = "", day: dt.date | None = None) -> dict:
    """作業中の会話で聞いた「〇〇とは？」を、科目の inbox.md（未整理の学び）と今日の学習ログに残す。章にするのは /learn"""
    day = day or dt.date.today()
    root = learning_dir()
    if not root or not root.exists():
        raise ValueError("学習ノートの置き場がありません")
    sd = root / subject
    if not (sd / "map.yaml").exists():
        names = ", ".join(s["subject"] for s in learning_subjects(root)) or "なし"
        raise ValueError(f"科目 {subject} がありません（今ある科目: {names}。新しい科目なら /learn で地図から作る）")
    one = lambda t: re.sub(r"\s+", " ", t or "").strip()
    question, gist, src = one(question), one(gist), one(src)
    if not question:
        raise ValueError("問いが空です")
    f = sd / "inbox.md"
    if not f.exists():
        f.write_text(f"# 未整理の学び（{subject}）\n\n作業中の会話で聞いたことの要点。/learn（ノートの「章にまとめる」）で章に入れたら [x] にする。\n\n", encoding="utf-8")
    line = f"- [ ] {day.isoformat()}" + (f"（{src}）" if src else "") + f" Q: {question}" + (f" — 要点: {gist}" if gist else "")
    with f.open("a", encoding="utf-8") as w:
        w.write(line + "\n")
    lg = sd / "log" / f"{day.isoformat()}.md"
    lg.parent.mkdir(exist_ok=True)
    if not lg.exists():
        lg.write_text(f"# {day.isoformat()} 学習ログ\n\n", encoding="utf-8")
    with lg.open("a", encoding="utf-8") as w:
        w.write(f"- 作業中に聞いた" + (f"（{src}）" if src else "") + f": {question}" + (f" → {gist}" if gist else "") + "（未整理。inbox.md）\n")
    learn_commit("Record learning note", f, lg)
    return {"subject": subject, "file": str(f), "line": line}


def learning_overview(day: dt.date | None = None) -> dict:
    """画面・summary 用: 科目（地図・理解度の集計・章）、今日までの復習、進み具合（今週・続いた日数）"""
    day = day or dt.date.today()
    root = learning_dir()
    if not root or not root.exists():
        return {"dir": str(root) if root else None, "subjects": [], "due": [], "ready": False}
    rv = _yaml_load(root / "review.yaml", {}).get("chapters") or {}
    week0 = day - dt.timedelta(days=6)
    subjects, due, active = [], [], set()
    for r in rv.values():   # 学んだ日（章を作った・復習した日）
        for h in r.get("history") or []:
            d = to_date(h.get("date"))
            if d:
                active.add(d)
    for s in learning_subjects(root):
        sd = Path(s["_dir"])
        topics = [(a, t) for a in s["areas"] for t in a.get("topics") or []]
        count = {k: sum(1 for _, t in topics if int(t.get("level") or 0) == k) for k in LEARN_LEVELS}
        chapters = []
        for f in sorted((sd / "chapters").glob("*.md")):
            rel = str(f.relative_to(root))
            r = rv.get(rel) or {}
            hist = r.get("history") or []
            nxt = to_date(r.get("next"))
            rel_in = str(f.relative_to(sd.parent))
            links = [{"area": a.get("title"), "topic": t.get("title"), "id": t.get("id"), "level": int(t.get("level") or 0)}
                     for a, t in topics if t.get("chapter") in (rel, rel_in)]
            created = next((to_date(h.get("date")) for h in hist if h.get("result") == "new"), None)
            # ページ: 1ページ目は章のファイル。2ページ目からは同じ名前のフォルダ（chapters/NN_項目/02_話題.md）に、番号の順
            pages = [{"path": str(f), "title": _chapter_title(f), "lines": _lines(f)}]
            pages += [{"path": str(p), "title": _chapter_title(p), "lines": _lines(p)} for p in sorted(f.with_suffix("").glob("*.md"))]
            ch = {"path": str(f), "rel": rel, "title": _chapter_title(f), "summary": _chapter_summary(f), "topics": links, "pages": pages,
                  "next": nxt, "last": to_date(r.get("last")), "created": created, "step": int(r.get("step") or 0),
                  "reviews": sum(1 for h in hist if h.get("result") in ("ok", "again"))}
            chapters.append(ch)
            if nxt and nxt <= day:
                due.append({**ch, "subject": s["subject"], "subject_title": s.get("title") or s["subject"], "late": (day - nxt).days})
        chapters.sort(key=lambda c: (c["last"] or c["created"] or dt.date.min, c["rel"]), reverse=True)   # 新しく触った章が上
        logs = sorted((sd / "log").glob("*.md"), reverse=True)
        for f in logs:
            d = to_date(f.stem)
            if d:
                active.add(d)
        areas_sum = []
        for a in s["areas"]:
            ts = a.get("topics") or []
            areas_sum.append({"id": a.get("id"), "title": a.get("title"), "n": len(ts),
                              "ok": sum(1 for t in ts if int(t.get("level") or 0) >= 2), "touched": sum(1 for t in ts if int(t.get("level") or 0) >= 1)})
        subjects.append({"subject": s["subject"], "title": s.get("title") or s["subject"], "dir": str(sd), "areas": s["areas"], "areas_sum": areas_sum,
                         "count": count, "topics": len(topics), "chapters": chapters,
                         "logs": [{"path": str(f), "date": f.stem} for f in logs[:10]],
                         "questions": str(sd / "questions.md") if (sd / "questions.md").exists() else None,
                         "open_questions": _bullets(sd / "questions.md")[:5],
                         "notes": _inbox(sd / "inbox.md"), "inbox": str(sd / "inbox.md") if (sd / "inbox.md").exists() else None,
                         "map": str(sd / "map.yaml")})
    due.sort(key=lambda c: (c["next"], c["rel"]))
    streak, d = 0, day if day in active else day - dt.timedelta(days=1)   # 今日まだでも、昨日まで続いていれば数える
    while d in active:
        streak, d = streak + 1, d - dt.timedelta(days=1)
    all_ch = [c for s in subjects for c in s["chapters"]]
    stats = {"chapters": len(all_ch), "chapters_week": sum(1 for c in all_ch if c["created"] and c["created"] >= week0),
             "reviews_week": sum(1 for r in rv.values() for h in r.get("history") or [] if h.get("result") in ("ok", "again") and (to_date(h.get("date")) or dt.date.min) >= week0),
             "days_week": sum(1 for x in active if week0 <= x <= day), "streak": streak, "today": day in active}
    return {"dir": str(root), "subjects": subjects, "due": due, "ready": True, "stats": stats}


def learn_review(rel: str, result: str, day: dt.date | None = None) -> dict:
    """章の復習の結果を残し、次の復習日を決める。result: ok（覚えていた）/ again（あやしい）/ new（章を作った・書き足した）"""
    day = day or dt.date.today()
    root = learning_dir()
    if not root:
        raise ValueError("学習ノートの置き場がありません（大枠 learning の作業フォルダ）")
    p = Path(rel)
    rel = str(p.relative_to(root)) if p.is_absolute() else rel
    if not (root / rel).exists():
        raise ValueError(f"章が見つかりません: {rel}")
    f = root / "review.yaml"
    data = _yaml_load(f, {})
    chs = data.setdefault("chapters", {})
    r = chs.setdefault(rel, {"step": 0, "history": []})
    step = int(r.get("step") or 0)
    if result == "ok":
        step = min(step + 1, len(LEARN_INTERVALS) - 1)
    elif result in ("again", "new"):
        step = 0
    else:
        raise ValueError("result は ok / again / new")
    r["step"] = step
    r["last"] = day.isoformat()
    r["next"] = (day + dt.timedelta(days=LEARN_INTERVALS[step])).isoformat()
    r.setdefault("history", []).append({"date": day.isoformat(), "result": result})
    _yaml_save(f, data)
    learn_commit("Record learning review", f)
    return {"rel": rel, "next": r["next"], "step": step}


def learn_level(subject: str, topic: str, level: int, chapter: str | None = None) -> dict:
    """地図の項目の理解度（0〜3）を変える。chapter を渡すと、その項目に章を結びつける"""
    root = learning_dir()
    if not root:
        raise ValueError("学習ノートの置き場がありません")
    f = root / subject / "map.yaml"
    d = _yaml_load(f, {})
    for a in d.get("areas") or []:
        for t in a.get("topics") or []:
            if t.get("id") == topic:
                t["level"] = max(0, min(3, int(level)))
                t["updated"] = dt.date.today().isoformat()
                if chapter:
                    t["chapter"] = chapter
                _yaml_save(f, d)
                learn_commit("Update learning level", f)
                return {"subject": subject, "topic": topic, "level": t["level"]}
    raise ValueError(f"地図に項目がありません: {subject}/{topic}")


def learning_text(day: dt.date | None = None) -> str:
    """CLI・Claude 用の一覧（科目ごとの理解度・章・今日の復習）"""
    o = learning_overview(day)
    if not o["ready"]:
        return "学習ノートの置き場がありません（tasks.py new-project learning LEARN \"学習\" --folder ~/projects/learning）"
    out = [f"学習ノート: {o['dir']}"]
    for s in o["subjects"]:
        c = s["count"]
        out.append(f"\n## {s['title']}（{s['subject']}）: 項目 {s['topics']}・" + "・".join(f"{LEARN_LEVELS[k]} {c[k]}" for k in LEARN_LEVELS) + f"・章 {len(s['chapters'])}")
        for a in s["areas"]:
            out.append(f"- {a.get('title')}: " + "、".join(f"{t.get('title')}[{LEARN_LEVELS.get(int(t.get('level') or 0))}]" for t in a.get("topics") or []))
    notes = [(s["subject"], n) for s in o["subjects"] for n in s.get("notes") or []]
    out.append(f"\n## 未整理の学び（作業中に聞いたこと。/learn で章にまとめる）（{len(notes)}件）")
    out += [f"- {sub}: {n['date']} {('（' + n['from'] + '）') if n['from'] else ''}{n['q']}" for sub, n in notes] or ["- なし"]
    out.append(f"\n## 今日の復習（{len(o['due'])}件）")
    out += [f"- {d['rel']} {d['title']}" + (f"（{d['late']}日遅れ）" if d["late"] else "") for d in o["due"]] or ["- なし"]
    return "\n".join(out)


# ---------- 章をレッスンとして読む・点検する（読み取りは lesson.py。本体の関数に頼らない部品） ----------
_LESSON = {"mtime": None, "mod": None}


def _lesson():
    """lesson.py を読み込む（書き換えたら読み直す）"""
    import importlib.util
    f = pack_source_dir("learning") / "lesson.py"
    if _LESSON["mtime"] != f.stat().st_mtime:
        spec = importlib.util.spec_from_file_location("learning_lesson", f)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _LESSON.update(mtime=f.stat().st_mtime, mod=mod)
    return _LESSON["mod"]


def _chapter_file(path: str) -> tuple[Path, Path]:
    """章・ページのファイル（置き場の中の <科目>/chapters/….md だけ）。置き場と一緒に返す"""
    root = learning_dir()
    if not root or not root.exists():
        raise ValueError("学習ノートの置き場がありません")
    f = Path(path).expanduser()
    f = (f if f.is_absolute() else root / f).resolve()
    rel = f.relative_to(root.resolve()).as_posix() if root.resolve() in f.parents else ""
    if not re.match(r"^[^/]+/chapters/.+\.md$", rel) or not f.is_file():
        raise ValueError("学習ノートの章ではありません")
    return f, root


def learn_lesson(path: str) -> dict:
    """章・ページを、レッスンの形（題・問い・数字・節ごとのブロック・確認問題・ことば）にして返す"""
    f, root = _chapter_file(path)
    text = f.read_text(encoding="utf-8")
    errors, warns = _lesson().check(text, f, root)
    return {**_lesson().parse(text, f, root), "path": str(f), "rel": f.relative_to(root.resolve()).as_posix(),
            "mtime": dt.datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d %H:%M"), "errors": errors, "warnings": warns}


def learn_check(target: str = "") -> list[dict]:
    """章の点検。target は章のパスか科目（無ければ全部）。[{rel, format, errors, warnings}]"""
    root = learning_dir()
    if not root or not root.exists():
        raise ValueError("学習ノートの置き場がありません")
    if target.endswith(".md"):
        files = [_chapter_file(target)[0]]
    else:
        files = sorted(f for f in root.glob(f"{target or '*'}/chapters/**/*.md"))
    out = []
    for f in files:
        text = f.read_text(encoding="utf-8")
        errors, warns = _lesson().check(text, f, root)
        out.append({"rel": f.relative_to(root).as_posix() if root in f.parents else str(f), "format": _lesson().parse(text, f, root)["format"], "errors": errors, "warnings": warns})
    return out


def _learn_check_cli(argv) -> int:
    """learn-check [章のパス | 科目]: 章がレッスンの型どおりかを点検する（✗ 直す所・△ 気になる所）"""
    try:
        rows = learn_check(argv[2] if len(argv) > 2 else "")
    except ValueError as ex:
        print(ex)
        return 1
    bad = 0
    for r in rows:
        kind = "レッスン" if r["format"] == "lesson" else "今までの書き方"
        print(f"{'✗' if r['errors'] else '○'} {r['rel']}（{kind}）")
        for e in r["errors"]:
            print(f"    ✗ {e}")
        for w in r["warnings"]:
            print(f"    △ {w}")
        bad += bool(r["errors"])
    if not rows:
        print("章がありません")
    return 1 if bad else 0


def _learn_check_hook(errors: list, warnings: list) -> None:
    """tasks.py check に足す: レッスンの型の章に、直す所が無いか（今までの書き方の章は見ない）"""
    try:
        rows = learn_check()
    except ValueError:
        return
    for r in rows:
        if r["format"] == "lesson":
            errors.extend(f"学習ノート {r['rel']}: {e}" for e in r["errors"])


# ---------- 本体へのつなぎ（tasks.py の pack_register。docs/packs.md） ----------
def _learn_cli(argv) -> int:
    """learn [path]: 科目・理解度・章・今日の復習（path で置き場だけ）"""
    if len(argv) > 2 and argv[2] == "path":
        print(learning_dir() or "")
        return 0
    print(learning_text())
    return 0


def _learn_review_cli(argv) -> int:
    """learn-review <章のパス> <ok|again|new>: 復習の結果を残し、次の復習日を決める"""
    if len(argv) < 4:
        print("使い方: learn-review <章のパス（科目/chapters/NN_xxx.md）> <ok|again|new>")
        return 1
    try:
        r = learn_review(argv[2], argv[3])
    except ValueError as ex:
        print(ex)
        return 1
    print(f"{r['rel']}: 次の復習 {r['next']}（{LEARN_INTERVALS[r['step']]}日後）")
    refresh_outputs()
    return 0


def _learn_note_cli(argv) -> int:
    """Old hooks use the bare command. Only an explicit save may skip the automatic preference."""
    manual = argv[2:3] == ["--manual"]
    if manual:
        argv = argv[:2] + argv[3:]
    else:
        try:
            enabled = (load_profile().get("preferences") or {}).get("auto_learning_notes") is True
        except (AttributeError, OSError, ValueError, yaml.YAMLError):
            enabled = False
        if argv[2:] == ["--status"]:
            print("on" if enabled else "off")
            return 0
        if not enabled:
            print("学習メモの自動保存はオフです。記録していません。")
            return 1
    if len(argv) not in (5, 6):
        print('使い方: learn-note [--manual] <科目> "<問い>" "<要点>" [どこで]')
        return 1
    try:
        r = learn_note(argv[2], argv[3], argv[4], argv[5] if len(argv) > 5 else "")
    except ValueError as ex:
        print(ex)
        return 1
    print(f"残しました: {r['file']}\n{r['line']}")
    refresh_outputs()
    return 0


def _learn_level_cli(argv) -> int:
    """learn-level <科目> <項目id> <0-3> [章のパス]: 地図の理解度"""
    if len(argv) < 5:
        print("使い方: learn-level <科目> <項目id> <0-3> [章のパス]")
        return 1
    try:
        r = learn_level(argv[2], argv[3], int(argv[4]), argv[5] if len(argv) > 5 else None)
    except ValueError as ex:
        print(ex)
        return 1
    print(f"{r['subject']}/{r['topic']}: {LEARN_LEVELS[r['level']]}")
    refresh_outputs()
    return 0


def _learn_summary(day) -> list[str]:
    """tasks.py summary に足す: 未整理の学びと今日の復習"""
    lo = learning_overview(day)
    out = []
    nn = sum(len(s.get("notes") or []) for s in lo["subjects"]) if lo["ready"] else 0
    if nn:
        out.append(f"\n## 📚 未整理の学び（作業中に聞いたこと。学習の枠で /learn の「章にまとめる」）（{nn}件）")
    if lo["ready"] and lo["due"]:
        out.append(f"\n## 📚 今日の復習（学習ノート。/learn で復習する）（{len(lo['due'])}件）")
        out += [f"- {d['rel']} {d['title']}" + (f"（{d['late']}日遅れ）" if d["late"] else "") for d in lo["due"][:8]]
    return out


def _learn_doc_saved(f: Path) -> None:
    """画面で学習ノートの章を直したら、学習ノートの Git にもコミットする"""
    lr = learning_dir()
    if lr and lr.resolve() in f.parents:
        learn_commit("Save learning document", f)


def _learn_post(req: dict) -> dict:
    """POST /api/learning: 地図の理解度を変える（画面の項目から）"""
    if req.get("action") != "level":
        raise ValueError("action が不明です")
    learn_level(str(req.get("subject")), str(req.get("topic")), int(req.get("level")))
    backup(f"学習: {req.get('subject')}/{req.get('topic')} の理解度")
    return _jsonable(learning_overview())


pack_register(
    "learning",
    payload={"learning": lambda: _jsonable(learning_overview())},
    get={"/api/learning": lambda q: _jsonable(learning_overview()), "/api/learning/lesson": lambda q: _jsonable(learn_lesson((q.get("path") or [""])[0]))},
    post={"/api/learning": _learn_post},
    cli={"learn": _learn_cli, "learn-review": _learn_review_cli, "learn-note": _learn_note_cli, "learn-level": _learn_level_cli, "learn-check": _learn_check_cli},
    summary=[_learn_summary],
    doc_saved=[_learn_doc_saved],
    check=[_learn_check_hook],
)
