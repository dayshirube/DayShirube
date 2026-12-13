# tasks.py の一部: メモ帳・議事録。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- メモ帳（data/memos/YYYY-MM-DD_HHMM.md。先頭に YAML の front matter） ----------
MEMO_DIR = DATA / "memos"
MEMO_ID = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{4}(-\d+)?$")
MEMO_STATUS = {"raw": "未整理", "organized": "整理済み"}


def _memo_path(mid: str) -> Path:
    if not MEMO_ID.match(mid or ""):
        raise ValueError(f"メモの id が不正: {mid}")
    return MEMO_DIR / f"{mid}.md"


def read_memo(path: Path) -> dict:
    """{id, meta, body}。meta: created / updated / status / context（書いた時間帯の会議・作業）"""
    text = path.read_text(encoding="utf-8")
    meta, body = {}, text
    m = re.match(r"^---\n(.*?)\n---\n?", text, re.S)
    if m:
        meta = yaml.safe_load(m.group(1)) or {}
        body = text[m.end():]
    return {"id": path.stem, "meta": meta, "body": body}


def _memo_title(body: str, meta: dict | None = None) -> str:
    """タイトル: front matter の title（画面のタイトル欄）。無ければ本文の最初の行"""
    t = str((meta or {}).get("title") or "").strip()
    if t:
        return t[:120]
    for l in body.splitlines():
        l = re.sub(r"^\s*(#+|[-*]|\d+\.)\s*", "", l).strip()
        if l:
            return l[:60]
    return "（無題）"


def memo_visible_meta(meta: dict) -> dict:
    """議事録のファイルがあるときだけ、画面にリンクを出す。復元に備えて保存済みの参照は残す。"""
    path = meta.get("minutes")
    hide = {"request"} | ({"minutes"} if path and not Path(path).is_file() else set())   # request: tools/request_ids.py
    return {k: v for k, v in meta.items() if k not in hide}


MEMO_LINK = re.compile(r"\[\[([^\[\]\n|]{1,120})(?:\|[^\[\]\n]{0,120})?\]\]")   # [[タイトル]]・[[タイトル|見せる文字]]（ほかのメモへのリンク）


def memo_links(body: str) -> list[str]:
    """本文の [[タイトル]] のタイトル（コードの中は除く。重複なし・出た順）"""
    body = re.sub(r"```.*?```|`[^`\n]*`", "", body, flags=re.S)
    out = []
    for m in MEMO_LINK.finditer(body):
        t = m.group(1).strip()
        if t and t not in out:
            out.append(t)
    return out


def _memo_parent_ok(mid: str | None, parent: str) -> None:
    """親ページ: あるメモで、自分自身や自分の子孫ではないこと"""
    f = _memo_path(parent)
    if not f.exists():
        raise ValueError("親のメモが見つかりません")
    seen, cur = set(), parent
    while cur and cur not in seen:
        if cur == mid:
            raise ValueError("自分の下のページは親にできません")
        seen.add(cur)
        try:
            cur = str(read_memo(_memo_path(cur))["meta"].get("parent") or "")
        except (OSError, ValueError):
            break


def _memo_relink(old: str, new: str, skip: str) -> list[str]:
    """タイトルを変えたとき、ほかのメモの [[旧タイトル]] を [[新タイトル]] にする。書き換えたメモの id を返す"""
    pat = re.compile(r"\[\[" + re.escape(old) + r"(\|[^\[\]\n]{0,120})?\]\]")
    done = []
    for f in sorted(MEMO_DIR.glob("*.md")):
        if f.stem == skip:
            continue
        text = f.read_text(encoding="utf-8")
        t2 = pat.sub(lambda m: f"[[{new}{m.group(1) or ''}]]", text)
        if t2 != text:
            f.write_text(t2, encoding="utf-8")
            done.append(f.stem)
    return done


def list_memos() -> list[dict]:
    out = []
    for f in sorted(MEMO_DIR.glob("*.md"), reverse=True):
        try:
            m = read_memo(f)
        except Exception:
            continue
        meta = memo_visible_meta(m["meta"])
        out.append({"id": m["id"], "title": _memo_title(m["body"], meta), "has_title": bool(meta.get("title")), "created": str(meta.get("created") or ""),
                    "updated": str(meta.get("updated") or ""), "status": meta.get("status") or "raw", "source": meta.get("source"), "minutes": meta.get("minutes"),
                    "tasks": [str(x) for x in meta.get("tasks") or []], "context": _jsonable(meta.get("context")), "chars": len(m["body"].strip()),
                    "parent": str(meta.get("parent") or ""), "links": memo_links(m["body"]),
                    "preview": re.sub(r"\s+", " ", m["body"]).strip()[:120]})
    return out


MEMO_TPL_DIR = MEMO_DIR / "templates"   # 自分のテンプレート（メモ帳の新しいページで選ぶ）。1ファイル1つ、ファイル名が名前


def _memo_tpl_name(v) -> str:
    name = re.sub(r"[\\/:*?\"<>|\x00-\x1f]", "", str(v or "")).strip().strip(".")[:40]
    if not name:
        raise ValueError("テンプレートの名前が空です")
    return name


def memo_templates() -> list[dict]:
    out = []
    for f in sorted(MEMO_TPL_DIR.glob("*.md")) if MEMO_TPL_DIR.is_dir() else []:
        try:
            out.append({"name": f.stem, "text": f.read_text(encoding="utf-8")})
        except Exception:
            continue
    return out


MEMO_IMG_DIR = MEMO_DIR / "img"   # メモに貼った画像。本文には ![画像](/api/memo-img/<名前>) で入る
MEMO_IMG_NAME = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?\.(png|jpg|gif|webp)$")
MEMO_IMG_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}
MEMO_IMG_MAX = 10_000_000


def memo_image_save(data_url: str) -> dict:
    """画面で貼り付け・ドラッグした画像（data URL）を data/memos/img/ に置き、本文に入れる URL を返す"""
    import base64
    m = re.match(r"^data:(image/[a-z]+);base64,(.+)$", data_url or "", re.S)
    if not m or m.group(1) not in MEMO_IMG_EXT:
        raise ValueError("画像は PNG・JPEG・GIF・WebP だけです")
    raw = base64.b64decode(m.group(2))
    if len(raw) > MEMO_IMG_MAX:
        raise ValueError("画像が大きすぎます（10MB まで）")
    MEMO_IMG_DIR.mkdir(parents=True, exist_ok=True)
    base, ext, n = dt.datetime.now().strftime("%Y-%m-%d_%H%M%S"), MEMO_IMG_EXT[m.group(1)], 2
    name = f"{base}.{ext}"
    while (MEMO_IMG_DIR / name).exists():
        name, n = f"{base}-{n}.{ext}", n + 1
    (MEMO_IMG_DIR / name).write_bytes(raw)
    return {"url": f"/api/memo-img/{name}", "path": f"data/memos/img/{name}"}


def memo_image_path(name: str) -> Path:
    if not MEMO_IMG_NAME.match(name or ""):
        raise FileNotFoundError("対象外のファイル")
    f = MEMO_IMG_DIR / name
    if not f.is_file():
        raise FileNotFoundError(name)
    return f


def _clean_context(c) -> dict | None:
    """画面から来た時間帯（会議・作業の枠）。決まった項目・文字列だけ残す"""
    if not isinstance(c, dict) or not c.get("title"):
        return None
    out = {}
    for k in ("date", "time", "title", "kind", "task"):
        v = c.get(k)
        if v not in (None, ""):
            out[k] = str(v)[:120]
    if out.get("kind") not in ("meeting", "comm", "focus", "other"):
        out["kind"] = "other"
    if out.get("date") and not re.match(r"^\d{4}-\d{2}-\d{2}$", out["date"]):
        out.pop("date")
    return out


def memo_action(req: dict) -> dict:
    """画面のメモ帳から: save（新規は id なし）/ delete。保存したら Git にもバックアップされる"""
    act = req.get("action")
    if act == "delete":
        mid = str(req.get("id"))
        f = _memo_path(mid)
        if f.exists():
            up = str(read_memo(f)["meta"].get("parent") or "")
            f.unlink()
            import memo_versions
            memo_versions.drop(MEMO_DIR, mid)   # 版の履歴とコメントも消す（Git のバックアップには残る）
            for c in MEMO_DIR.glob("*.md"):   # 子ページは、消したページの親の下へ（親がなければいちばん上へ）
                m = read_memo(c)
                if str(m["meta"].get("parent") or "") == mid:
                    meta = dict(m["meta"])
                    if up:
                        meta["parent"] = up
                    else:
                        meta.pop("parent", None)
                    head = yaml.safe_dump(_jsonable(meta), allow_unicode=True, sort_keys=False, default_flow_style=False).strip()
                    c.write_text(f"---\n{head}\n---\n{m['body'].rstrip()}\n", encoding="utf-8")
        return {"deleted": req.get("id")}
    if act == "move":   # 親ページだけ変える（一覧のドラッグ）。本文・更新日時はそのまま
        mid, par = str(req.get("id")), str(req.get("parent") or "").strip()
        f = _memo_path(mid)
        if not f.exists():
            raise ValueError("メモが見つかりません")
        if par:
            _memo_parent_ok(mid, par)
        m = read_memo(f)
        meta = dict(m["meta"])
        if par:
            meta["parent"] = par
        else:
            meta.pop("parent", None)
        head = yaml.safe_dump(_jsonable(meta), allow_unicode=True, sort_keys=False, default_flow_style=False).strip()
        f.write_text(f"---\n{head}\n---\n{m['body'].rstrip()}\n", encoding="utf-8")
        return {"id": mid, "meta": _jsonable(meta)}
    if act == "comment":   # コメント（tools/memo_versions.py）
        mid = str(req.get("id") or "")
        if not _memo_path(mid).exists():
            raise ValueError("メモが見つかりません")
        import memo_versions
        return {"id": mid, "comments": memo_versions.comment(MEMO_DIR, mid, req)}
    if act == "template":   # 今のページをテンプレートに（data/memos/templates/<名前>.md）。text が空なら消す
        name = _memo_tpl_name(req.get("name"))
        f = MEMO_TPL_DIR / f"{name}.md"
        text = str(req.get("text") or "").replace("\r\n", "\n").strip("\n")   # 行末の空白（「- 」など書き始めの印）は残す
        if text.strip():
            if len(text) > 200_000:
                raise ValueError("テンプレートが大きすぎます")
            MEMO_TPL_DIR.mkdir(parents=True, exist_ok=True)
            f.write_text(text + "\n", encoding="utf-8")
        elif f.exists():
            f.unlink()
        return {"id": f"テンプレート {name}", "templates": memo_templates()}
    if act != "save":
        raise ValueError("action は save / delete / move / template / comment")
    if req.get("request_id") is not None:   # resend-safe new memo from the phone (tools/request_ids.py)
        import request_ids
        from file_lock import exclusive
        if not request_ids.valid(req["request_id"]) or req.get("id"):
            raise ValueError("request_id は新しいメモの保存だけに使えます")
        with exclusive(GEN / "memo-request.lock"):
            f = request_ids.find_memo(MEMO_DIR, req)
            if f:
                m = read_memo(f)
                return {"id": m["id"], "meta": _jsonable(m["meta"]), "title": _memo_title(m["body"], m["meta"]), "replayed": True}
            rest = {k: v for k, v in req.items() if k != "request_id"}
            return memo_action({**rest, "_request": request_ids.marker(req)})
    body = str(req.get("text") or "").replace("\r\n", "\n")
    if len(body) > 500_000:
        raise ValueError("メモが大きすぎます")
    import secrets_vault  # 生の秘密（トークン・パスワード）は保管庫へ移し、本文には `🔒名前` だけ残す（AI に値を渡さない）
    body, moved = secrets_vault.mask_text(DATA, body, str(req.get("title") or req.get("id") or "メモ")[:40])
    now = dt.datetime.now().isoformat(timespec="minutes")
    MEMO_DIR.mkdir(parents=True, exist_ok=True)
    par = str(req.get("parent") or "").strip()   # 親ページ（ページの階層）。空なら いちばん上
    if "parent" in req and par:
        _memo_parent_ok(str(req.get("id") or ""), par)
    old_title, before = "", None
    if req.get("id"):
        f = _memo_path(str(req["id"]))
        old = read_memo(f) if f.exists() else None
        meta = old["meta"] if old else {"created": now}
        old_title = str(meta.get("title") or "").strip()
        if old:
            before = {"body": old["body"], "title": _memo_title(old["body"], meta), "updated": meta.get("updated")}
    else:
        base = dt.datetime.now().strftime("%Y-%m-%d_%H%M")
        w = (req.get("_extra") or {}).get("when")  # 取り込み: 会議の日時をファイル名に
        if w and re.match(r"^\d{4}-\d{2}-\d{2}_\d{4}$", w):
            base = w
        mid, n = base, 2
        while (MEMO_DIR / f"{mid}.md").exists():
            mid, n = f"{base}-{n}", n + 1
        f, meta = MEMO_DIR / f"{mid}.md", {"created": now}
        if req.get("_request"):
            meta["request"] = req["_request"]
    if "parent" in req:
        if par:
            meta["parent"] = par
        else:
            meta.pop("parent", None)
    meta["updated"] = now
    meta.setdefault("status", "raw")
    for k, v in (req.get("_extra") or {}).items():  # サーバー内からだけ（取り込み元・リンク）
        if k in ("source", "links") and v:
            meta[k] = v
    if "title" in req:  # 画面のタイトル欄（空なら本文の最初の行を使う）
        t = re.sub(r"\s+", " ", str(req.get("title") or "")).strip()[:120]
        if t:
            meta["title"] = t
        else:
            meta.pop("title", None)
    if "context" in req:
        ctx = _clean_context(req.get("context"))
        if ctx:
            meta["context"] = ctx
        else:
            meta.pop("context", None)
    head = yaml.safe_dump(_jsonable(meta), allow_unicode=True, sort_keys=False, default_flow_style=False).strip()
    if req.get("_request"):   # one replace commits the memo and its request ID together
        _replace_task_file(f, f"---\n{head}\n---\n{body.rstrip()}\n")
    else:
        f.write_text(f"---\n{head}\n---\n{body.rstrip()}\n", encoding="utf-8")
    m = read_memo(f)
    res = {"id": m["id"], "meta": _jsonable(m["meta"]), "title": _memo_title(m["body"], m["meta"])}
    if not (req.get("_extra") or {}).get("source"):   # 版の履歴（取り込んだ要約は除く）。自動保存は 10 分以内なら同じ版に
        import memo_versions
        memo_versions.snapshot(MEMO_DIR, m["id"], m["body"], res["title"], force=not req.get("quiet"), before=before)
    new_title = str(m["meta"].get("title") or "").strip()
    if old_title and new_title and old_title != new_title:   # タイトルを変えたら、ほかのメモからのリンクも直す
        res["relinked"] = _memo_relink(old_title, new_title, m["id"])
    if moved:  # 画面は本文を置き換え後のものに差し替える
        res.update(masked=moved, text=m["body"].rstrip("\n"))
    return res


# 会議の AI の要約（貼り付け）の出どころ。source はメモの front matter に残す（"copilot" は以前からの値なので変えない）
RECAP_SRC = {
    "copilot": {"label": "Copilot", "service": "Teams", "link": "Teams の要約"},
    "gemini": {"label": "Gemini", "service": "Google Meet", "link": "Google Meet のメモ"},
    "ai": {"label": "AI", "service": "", "link": "要約"},
}
RECAP_HEADS = (r"会議のメモ|フォローアップ\s?タスク|決定事項|アクション\s?アイテム"           # Teams Copilot
               r"|概要|まとめ|詳細|推奨される次のステップ|次のステップ|提案された次のステップ"     # Google Meet Gemini（日本語）
               r"|Summary|Details|Suggested next steps|Next steps|Action items|Decisions")  # 英語


def recap_source(text: str) -> str:
    """貼り付けた要約が、どのサービスの AI のものか（copilot / gemini / ai）"""
    if re.search(r"teams\.microsoft\.com|Teams で会議|フォローアップ\s?タスク|\bCopilot\b", text):
        return "copilot"
    if re.search(r"Gemini|docs\.google\.com|meet\.google\.com|推奨される次のステップ|Suggested next steps", text):
        return "gemini"
    return "ai"


def recap_label(meta: dict) -> str:
    """メモの source から「Copilot の要約」などの名前"""
    return f"{RECAP_SRC.get(meta.get('source'), RECAP_SRC['ai'])['label']} の要約"


def parse_recap(text: str) -> dict:
    """会議の AI の要約（Teams の Copilot・Google Meet の Gemini など）を、メモ用の Markdown に直す。{title, url, date(推定), body, source}"""
    text = text.replace("\r\n", "\n").replace("\u00a0", " ").strip()
    src = recap_source(text)
    url, title, date = None, None, None
    m = re.search(r"\[要約:\s*([^\]|]+?)\s*\|[^\]]*\]\((https://teams\.microsoft\.com/[^)\s]+)\)", text)
    if m:
        title, url = m.group(1).strip(), m.group(2)
    if not url:  # Google ドキュメント・Meet・Teams のリンク（最初のもの）
        u = re.search(r"https://(?:docs\.google\.com|meet\.google\.com|teams\.microsoft\.com)/[^\s)\]>]+", text)
        url = u.group(0) if u else None
    if not title:  # Gemini: 1行目「会議名 - 2026/11/19 10:00 JST - Gemini によるメモ」
        first = next((l.strip().lstrip("# ").strip() for l in text.splitlines() if l.strip()), "")
        if src == "gemini" and " - " in first:
            title = first.split(" - ")[0].strip()
        elif src != "copilot" and first and len(first) <= 80 and not re.match(rf"^({RECAP_HEADS})\s*[:：]?$", first):
            title = re.sub(r"\s*[-–—]?\s*(Gemini によるメモ|Notes by Gemini)\s*$", "", first).strip() or None
    head = (title or "") + "\n" + text[:600]
    tm = re.search(r"\b([01]?\d|2[0-3]):([0-5]\d)\b", text.splitlines()[0] if text else "")
    start = f"{int(tm.group(1)):02d}:{tm.group(2)}" if tm else None   # Gemini の1行目の開始時刻
    today = dt.date.today()
    md_ = re.search(r"(20\d\d)[年/\-.](\d{1,2})[月/\-.](\d{1,2})", head)
    if md_:
        try:
            date = dt.date(int(md_.group(1)), int(md_.group(2)), int(md_.group(3))).isoformat()
        except ValueError:
            pass
    else:
        md_ = re.search(r"(\d{1,2})月(\d{1,2})日", head)
        if md_:
            try:
                d = dt.date(today.year, int(md_.group(1)), int(md_.group(2)))
                date = (d if d <= today + dt.timedelta(days=7) else d.replace(year=today.year - 1)).isoformat()
            except ValueError:
                pass
    out = []
    for line in text.splitlines():
        st = line.strip().lstrip("#").strip()
        if st.startswith("AI によって生成されます") or re.match(r"^(Gemini は不正確な情報|Gemini may make mistakes)", st):
            out += [f"> {st}", ""]
        elif st.startswith("Teams で会議の完全な要約を表示します"):
            if url:
                out.append(f"[Teams の要約（録画・文字起こし）]({url})")
        elif re.match(rf"^({RECAP_HEADS})\s*[:：]?$", st):
            out += ["", f"## {st.rstrip(':：').strip()}", ""]
        else:
            out.append(line.rstrip())
    name = re.sub(r"\s*(20\d\d[年/\-.])?\d{1,2}[月/\-.]\d{1,2}日?\s*$", "", title or "").strip() or "会議"
    body = f"# {name}（{RECAP_SRC[src]['label']} の要約）\n\n" + re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()
    return {"title": name, "url": url, "date": date, "body": body, "source": src, "start": start}


def import_recap(text: str, context: dict | None = None) -> dict:
    """会議の AI の要約をメモ（source: copilot / gemini / ai）として保存する。context が無ければ、日付と会議名から時間割・固定会議を探す"""
    r = parse_recap(text)
    if r["url"]:  # 同じ要約を二度取り込まない
        for f in MEMO_DIR.glob("*.md"):
            if any(l.get("url") == r["url"] for l in read_memo(f)["meta"].get("links") or []):
                raise ValueError(f"この要約はもう取り込み済みです（{f.stem}）")
    ctx = _clean_context(context) if context else None
    if not ctx and r["date"]:
        d = to_date(r["date"])
        key = re.sub(r"\s", "", r["title"])
        ms = meetings_for(load_profile(), d)
        hit = next((m for m in ms if re.sub(r"\s", "", m["title"]) in key or key in re.sub(r"\s", "", m["title"])), None)
        if hit:
            ctx = {"date": r["date"], "time": hit["time"], "title": "🗓 " + hit["title"], "kind": "meeting"}
    ctx = ctx or {"date": r["date"] or dt.date.today().isoformat(), "title": "🗓 " + r["title"], "kind": "meeting", **({"time": r["start"]} if r.get("start") else {})}
    res = memo_action({"action": "save", "text": r["body"], "context": ctx,
                       "_extra": {"when": f"{ctx['date']}_{ctx.get('time', '0000').split('-')[0].replace(':', '').zfill(4)}" if ctx.get("date") else None,
                                  "source": r["source"], "links": [{"title": RECAP_SRC[r["source"]]["link"], "url": r["url"]}] if r["url"] else []}})
    return res


# ---------- 議事録（整理したものは、大枠の作業フォルダの minutes/ に置く。メモ帳のメモは受け口） ----------
def _meeting_project(ctx: dict) -> str | None:
    """会議（メモの context）の大枠: profile の会議の project → 時間割の枠のタスクの大枠。分からなければ None"""
    if not ctx:
        return None
    if ctx.get("date"):
        name = re.sub(r"^\S+\s", "", ctx.get("title") or "")
        start = (ctx.get("time") or "").split("-")[0]
        for m in meetings_for(load_profile(), to_date(ctx["date"])):
            if m.get("project") and (m["title"] in name or name in m["title"] or (start and m["time"].startswith(start))):
                return m["project"]
    tid = ctx.get("task")
    if tid:
        tid = re.split(r"[\s/、,]", tid)[0]
        for pr, t in iter_tasks(load_projects()):
            if t.get("id") == tid:
                return pr["id"]
    return None


def minutes_dest(mid: str) -> Path:
    """議事録の置き場所: <大枠の作業フォルダ>/minutes/YYYY-MM-DD_会議名.md（作業フォルダが無ければ personal/minutes/）"""
    m = read_memo(_memo_path(mid))
    if m["meta"].get("minutes"):
        return Path(m["meta"]["minutes"])
    ctx = m["meta"].get("context") or {}
    pid = _meeting_project(ctx)
    folder = next((Path(f["path"]) for f in work_folders() if pid and f.get("project") == pid and Path(f["path"]).exists()), ROOT)
    name = re.sub(r"[\\/:*?\"<>|\s]+", "", re.sub(r"^\S+\s", "", ctx.get("title") or "") or _memo_title(m["body"], m["meta"]))[:40] or "会議"
    date = ctx.get("date") or mid[:10]
    f = folder / "minutes" / f"{date}_{name}.md"
    n = 2
    while f.exists() or (f.parent / ".trash" / f.name).exists():
        f = folder / "minutes" / f"{date}_{name}-{n}.md"
        n += 1
    return f


def publish_minutes(mid: str, organized: str) -> Path:
    """整理した議事録を minutes/ に書く（末尾に原文＝メモの本文）。メモは「整理済み」にし、議事録の場所を残す"""
    mp = _memo_path(mid)
    m = read_memo(mp)
    dest = minutes_dest(mid)
    meta = m["meta"]
    links = [l for l in meta.get("links") or [] if l.get("url")]
    src = recap_label(meta) if meta.get("source") else "会議中のメモ"
    raw = re.sub(r"^# .*\n+", "", m["body"].strip())  # 原文のタイトル行は「## 原文」と重なるので外す
    raw = re.sub(r"^(#+)", r"#\1", raw, flags=re.M)  # 原文の見出しは1段下げる
    note = f"> 元のメモ: `personal/data/memos/{mid}.md`（メモ帳）" + "".join(f" ・ [{l.get('title') or 'リンク'}]({l['url']})" for l in links)
    text = organized.strip().split("\n", 1)
    body = text[0] + "\n\n" + note + "\n" + ("\n" + text[1].strip() + "\n" if len(text) > 1 else "") + f"\n---\n\n## 原文（{src}）\n\n{raw}\n"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(body, encoding="utf-8")
    meta["status"] = "organized"
    meta["organized"] = dt.date.today().isoformat()
    meta["minutes"] = str(dest)
    head = yaml.safe_dump(_jsonable(meta), allow_unicode=True, sort_keys=False, default_flow_style=False).strip()
    mp.write_text(f"---\n{head}\n---\n{m['body'].rstrip()}\n", encoding="utf-8")
    return dest


def memo_tasked(mid: str, ids: list[str]) -> dict:
    """ふつうのメモをタスクにした印: メモを「整理済み」にし、作った・足したタスクの ID を `tasks` に残す（空ならタスクにしなかった）。本文はそのまま"""
    mp = _memo_path(mid)
    if not mp.exists():
        raise ValueError(f"メモが見つかりません: {mid}")
    m = read_memo(mp)
    meta = m["meta"]
    meta["status"] = "organized"
    meta["organized"] = dt.date.today().isoformat()
    meta["tasks"] = list(dict.fromkeys(str(i).strip() for i in ids if str(i).strip()))
    head = yaml.safe_dump(_jsonable(meta), allow_unicode=True, sort_keys=False, default_flow_style=False).strip()
    mp.write_text(f"---\n{head}\n---\n{m['body'].rstrip()}\n", encoding="utf-8")
    return {"id": mid, "tasks": meta["tasks"]}


def list_minutes() -> dict:
    """画面の「議事録」タブ用: 各作業フォルダ（＋ personal）の minutes/*.md と、整理待ち（AI の会議の要約・未整理の会議メモ）"""
    folders = [(Path(f["path"]), f.get("project") or "") for f in load_folders() if Path(f["path"]).exists()]
    if ROOT not in [x for x, _ in folders]:
        folders.append((ROOT, ""))
    prof = load_profile()
    mts = list(prof.get("every_weekday") or []) + [m for v in (prof.get("weekly_meetings") or {}).values() for m in v or []] + list(prof.get("biweekly_meetings") or [])
    mname = {}
    for m_ in mts:
        if m_.get("project"):
            mname.setdefault(m_["project"], m_["title"])
    pnames = {pr["id"]: pr.get("short") or pr.get("name") for pr in load_projects()}
    items, seen = [], set()
    for folder, pid in folders:
        for f in sorted((folder / "minutes").glob("*.md")):
            resolved = f.resolve()
            if resolved in seen:
                continue
            try:
                text = f.read_text(encoding="utf-8", errors="replace")
                modified = f.stat().st_mtime
            except FileNotFoundError:   # 別の画面で一覧の読み込み中にゴミ箱へ移された
                continue
            seen.add(resolved)
            m = re.match(r"^(\d{4}-\d{2}-\d{2})(?:_(.+?))?(-\d+)?$", f.stem)
            date = m.group(1) if m else ""
            meeting = (m.group(2) if m else None) or mname.get(pid) or pnames.get(pid) or folder.name
            h1 = next((l[2:].strip() for l in text.splitlines() if l.startswith("# ")), None) or f"{meeting} {date[5:].replace('-', '/')}".strip()
            items.append({"path": str(f), "date": date, "meeting": meeting, "title": h1,
                          "project": pid, "folder": folder.name, "mtime": dt.datetime.fromtimestamp(modified).isoformat(timespec="minutes"),
                          "text": text[:6000]})
    items.sort(key=lambda x: (x["date"], x["path"]), reverse=True)
    pending = [m for m in list_memos() if not m.get("minutes") and m["status"] != "organized"
               and (m.get("source") or (m.get("context") or {}).get("kind") == "meeting")]
    return {"minutes": items, "pending": pending}


def trash_minutes(raw: str) -> None:
    """登録フォルダ直下の議事録を、同じフォルダの minutes/.trash/ に移す。"""
    source = Path(raw)
    parent = source.parent
    allowed = {folder.resolve() / "minutes" for folder, _ in doc_roots()}
    if (not source.is_absolute() or source.suffix != ".md" or source.name.startswith(".")
            or parent.is_symlink() or parent.resolve() not in allowed or source.is_symlink()):
        raise ValueError("対象外の議事録です")
    source = doc_safe_path(raw, {".md"})
    if not doc_editable(source):
        raise PermissionError("このファイルは読み取り専用です")
    trash = source.parent / ".trash"
    if trash.is_symlink():
        raise PermissionError("議事録のゴミ箱を利用できません")
    trash.mkdir(exist_ok=True)
    dest = trash / source.name
    n = 2
    while dest.exists() or dest.is_symlink():
        dest = trash / f"{source.stem}-{n}{source.suffix}"
        n += 1
    source.rename(dest)


def meeting_notes() -> list[dict]:
    """画面用: 会議に結びついたメモ・議事録（タイムラインの会議の枠に出す）"""
    out = []
    for m in list_memos():
        c = m.get("context") or {}
        if c.get("date") and m.get("minutes") or c.get("kind") == "meeting" and c.get("date"):
            out.append({"date": c["date"], "start": (c.get("time") or "").split("-")[0], "title": c.get("title"),
                        "memo": m["id"], "minutes": m.get("minutes"), "source": m.get("source")})
    return out


def memos_text(all_: bool = False) -> str:
    ms = [m for m in list_memos() if all_ or m["status"] != "organized"]
    if not ms:
        return "未整理のメモはありません"
    rows = []
    for m in ms:
        c = m.get("context") or {}
        where = f"［{c.get('time', '')} {c.get('title')}{' / ' + c['task'] if c.get('task') else ''}］" if c else ""
        rows.append(f"- {m['id']} {MEMO_STATUS.get(m['status'], m['status'])} {where} {m['title']}（{m['chars']}字）  data/memos/{m['id']}.md" + (f" → 議事録 {m['minutes']}" if m.get("minutes") else "")
                    + (f" → タスク {'、'.join(m['tasks'])}" if m.get("tasks") else ""))
    return "\n".join(rows)
