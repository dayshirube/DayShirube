"""読書記録。画面とコマンドで同じ本棚、しおり、読書日、抜き書き、振り返りを扱う。"""
from __future__ import annotations

from contextlib import contextmanager
import json
import re
import tempfile
import uuid

_RL_COLORS = ("pine", "ochre", "clay", "slate")
# 振り返りの間隔（日）。思い出せたら次の間隔へ進み、最後まで進んだメモはもう出さない。
_RL_STEPS = (1, 7, 30, 90)
_RL_CONFLICT = "別の画面で同じ本が更新されました。最新の内容を確かめて、もう一度保存してください"
# 本の追加・読書の記録・抜き書きの追加は、ほかの変更と混ざらないので版がずれていても保存する。
_RL_APPEND = ("add", "log", "quote")


def _rl_path():
    return ROOT / "data" / "reading-log.json"


def _rl_covers_path():
    return ROOT / "data" / "reading-log-covers.json"


def _rl_day(value, days=0):
    return (dt.date.fromisoformat(value) + dt.timedelta(days=days)).isoformat()


def _rl_new_recall(day):
    return {"step": 0, "due": _rl_day(day, _RL_STEPS[0]), "last": None}


def _rl_normalize(state):
    """古い形の本棚（finishedOn・reviewedOn）を今の形にそろえる。読むたびに行い、保存時にそのまま書く。"""
    state.setdefault("goalRev", 0)
    for book in state["books"]:
        for key, value in (("isbn", ""), ("publisher", ""), ("published", ""), ("pressReviews", []),
                           ("cover", 0), ("upNext", False), ("quotes", []), ("rev", 0), ("author", ""),
                           ("intention", ""), ("totalPages", None), ("color", "pine")):
            book.setdefault(key, value)
        if "finishes" not in book:
            legacy = book.get("finishedOn") or None
            book["finishes"] = [legacy] if "finishedOn" in book or book.get("status") == "finished" else []
        book.pop("finishedOn", None)
        for session in book["sessions"]:
            session.setdefault("minutes", None)
            if "recall" not in session:
                reviewed = session.get("reviewedOn")
                session["recall"] = (None if not session.get("note") else
                                     {"step": 1, "due": _rl_day(reviewed, _RL_STEPS[1]), "last": reviewed} if reviewed
                                     else _rl_new_recall(session["date"]))
            session.pop("reviewedOn", None)
    return state


def reading_log_get(query=None):
    try:
        raw = _rl_path().read_text(encoding="utf-8")
    except FileNotFoundError:
        return {"revision": 0, "goal": 3, "goalRev": 0, "books": []}
    try:
        state = json.loads(raw)
        if (isinstance(state, dict) and type(state.get("revision")) is int and state["revision"] >= 0
                and type(state.get("goal")) is int and 1 <= state["goal"] <= 7
                and isinstance(state.get("books"), list)):
            return _rl_normalize(state)
    except (ValueError, KeyError, TypeError):
        pass
    raise ValueError("読書記録を読み込めません。data/reading-log.json を確認してください")


def reading_log_covers(query=None):
    try:
        covers = json.loads(_rl_covers_path().read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        covers = {}
    return {"covers": covers if isinstance(covers, dict) else {}}


@contextmanager
def _reading_log_lock():
    # サーバーと CLI で同じ版を同時に更新しないよう、版の確認から置換までロックする。
    path = ROOT / ".bridge" / "reading-log.lock"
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


def _rl_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    stream = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".reading-", mode="w", encoding="utf-8", delete=False)
    temporary = Path(stream.name)
    try:
        with stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def _reading_log_text(req, field, label, limit, required=False):
    value = req.get(field, "")
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise ValueError(f"{label}は{limit}文字以内で入力してください")
    if required and not value.strip():
        raise ValueError(f"{label}を入力してください")
    return value.strip()


def _reading_log_pages(value, *, total=False):
    if value is None:
        return None
    minimum = 1 if total else 0
    if type(value) is not int or not minimum <= value <= 999999:
        label = "総ページ数" if total else "読んだページ"
        raise ValueError(f"{label}は{minimum}〜999999の整数で入力してください")
    return value


def _rl_reviews(value):
    if not isinstance(value, list) or len(value) > 10:
        raise ValueError("書評の掲載を確認してください")
    out = []
    for item in value:
        if not isinstance(item, dict) or not isinstance(item.get("source"), str) or not item["source"].strip():
            raise ValueError("書評の掲載を確認してください")
        link = item.get("link") or ""
        out.append({"source": item["source"].strip()[:80], "reviewer": str(item.get("reviewer") or "").strip()[:120],
                    "date": str(item.get("date") or "")[:10],
                    "link": link if isinstance(link, str) and link.startswith("https://") and len(link) <= 500 else ""})
    return out


def _reading_log_metadata(book, req):
    fields = (("title", "書名", 240), ("author", "著者名", 240), ("intention", "読みたい理由", 1000),
              ("publisher", "出版社", 120), ("published", "出版年", 10))
    for field, label, limit in fields:
        if field in req or field not in book:
            book[field] = _reading_log_text(req, field, label, limit, required=(field == "title"))
    if "isbn" in req or "isbn" not in book:
        import reading_books
        raw = req.get("isbn") or ""
        isbn = reading_books.isbn_of(raw) if isinstance(raw, str) else ""
        if raw and not isbn:
            raise ValueError("ISBN は10桁か13桁で入力してください")
        book["isbn"] = isbn
    if "pressReviews" in req or "pressReviews" not in book:
        book["pressReviews"] = _rl_reviews(req.get("pressReviews") or [])
    color = req.get("color", book.get("color", "pine"))
    if color not in _RL_COLORS:
        raise ValueError("表紙の色を選んでください")
    book["color"] = color
    if "totalPages" in req or "totalPages" not in book:
        total = _reading_log_pages(req.get("totalPages"), total=True)
        if total is not None and ((book["page"] > total and book["status"] != "finished") or
                                  any((s["page"] or 0) > total for s in book["sessions"])):
            raise ValueError("総ページ数は記録済みのページ以上にしてください")
        book["totalPages"] = total
        if book["status"] == "finished" and total is not None:
            book["page"] = total


def _reading_log_note(session, req):
    if "note" in req:
        note = _reading_log_text(req, "note", "読書メモ", 6000)
        if note != session["note"]:
            session["note"] = note
            # 書き直したメモは、翌日からもう一度振り返る。
            session["recall"] = _rl_new_recall(max(session["date"], dt.date.today().isoformat())) if note else None
    if "next" in req:
        session["next"] = _reading_log_text(req, "next", "次に読むところ", 1000)


def _reading_log_session(book, req):
    day = req.get("date")
    try:
        date = dt.date.fromisoformat(day)
        if date.isoformat() != day or date > dt.date.today():
            raise ValueError
    except (ValueError, TypeError):
        raise ValueError("読書日は今日までの日付を YYYY-MM-DD で入力してください") from None
    finished = req.get("finished", False)
    if type(finished) is not bool:
        raise ValueError("読了の指定を確認してください")
    minutes = req.get("minutes")
    if minutes is not None and (type(minutes) is not int or not 1 <= minutes <= 1440):
        raise ValueError("読んだ時間は1〜1440分で入力してください")
    page = _reading_log_pages(req.get("page"))
    total = book["totalPages"]
    if page is not None and total is not None and page > total:
        raise ValueError("読んだページが総ページ数を超えています")
    if finished and total is not None:
        page = total
    session = {"id": uuid.uuid4().hex, "date": day, "page": page, "minutes": minutes, "recall": None, "note": "", "next": ""}
    _reading_log_note(session, req)
    if session["note"]:
        session["recall"] = _rl_new_recall(day)
    book["sessions"].append(session)
    # 同じ日の記録は入力順。後から過去の日を記録しても、最新のしおりを保つ。
    book["sessions"].sort(key=lambda s: s["date"])
    if finished:
        if book["status"] != "finished":
            book["finishes"].append(day)
        elif book["finishes"]:
            # 読了済みの本に過去の読了日を足したときは、最近の読了日を保つ。
            book["finishes"][-1] = max(day, book["finishes"][-1] or day)
        book["status"] = "finished"
    elif book["status"] != "finished":
        book["status"] = "reading"
    if book["status"] == "finished" and total is not None:
        book["page"] = total
    elif page is not None:
        book["page"] = next(s["page"] for s in reversed(book["sessions"]) if s["page"] is not None)


def _rl_quote(book, req):
    text = _reading_log_text(req, "text", "抜き書き", 1000, required=True)
    page = _reading_log_pages(req.get("page"))
    if page is not None and book["totalPages"] is not None and page > book["totalPages"]:
        raise ValueError("ページが総ページ数を超えています")
    today = dt.date.today().isoformat()
    return {"id": uuid.uuid4().hex, "text": text, "page": page, "addedOn": today, "recall": _rl_new_recall(today)}


def _rl_recall(item, remembered):
    """思い出せたら次の間隔へ。思い出せなければ明日もう一度。同じ日に二度答えても進めない。"""
    today = dt.date.today().isoformat()
    current = item.get("recall")
    if current is None or current["due"] is None or current["due"] > today:
        return
    step = current["step"] + 1 if remembered else 0
    due = None if step >= len(_RL_STEPS) else _rl_day(today, _RL_STEPS[step] if remembered else 1)
    item["recall"] = {"step": step, "due": due, "last": today}


def _rl_stale(state, req):
    if req["revision"] >= state["revision"] or req.get("action") in _RL_APPEND:
        return False
    if req.get("action") == "goal":
        return state["goalRev"] > req["revision"]
    book = next((b for b in state["books"] if b["id"] == req.get("id")), None)
    return book is not None and book["rev"] > req["revision"]


def _reading_log_change(state, req, cover=None):
    action = req.get("action")
    books = state["books"]
    now = dt.datetime.now().astimezone().isoformat(timespec="milliseconds")
    revision = state["revision"] + 1
    if action == "add":
        book = {"id": uuid.uuid4().hex, "status": "queued", "page": 0, "sessions": [], "quotes": [], "finishes": [],
                "upNext": False, "cover": 0, "rev": revision, "createdAt": now, "updatedAt": now}
        _reading_log_metadata(book, req)
        books.append(book)
        if cover:
            book["cover"] = 1
            return book["id"], cover
        return None
    if action == "goal":
        goal = req.get("goal")
        if type(goal) is not int or not 1 <= goal <= 7:
            raise ValueError("週の目標は1〜7日の整数で指定してください")
        state["goal"], state["goalRev"] = goal, revision
        return None
    actions = ("edit", "start", "log", "review", "recall", "edit-note", "afterword", "remove",
               "quote", "edit-quote", "remove-quote", "pin", "cover")
    if action not in actions:
        raise ValueError("読書記録の操作を選んでください")
    book = next((b for b in books if b["id"] == req.get("id")), None)
    if book is None:
        raise ValueError("本が見つかりません。本棚を更新してください")
    if action == "remove":
        books.remove(book)
        return book["id"], None
    if action in ("review", "recall"):
        # 振り返りは本の版を進めない（開いている編集画面と衝突させない）。
        remembered = req.get("remembered", True)
        if type(remembered) is not bool:
            raise ValueError("振り返りの答えを確認してください")
        key = "quoteId" if req.get("quoteId") else "sessionId"
        pool = book["quotes"] if key == "quoteId" else book["sessions"]
        item = next((x for x in pool if x["id"] == req.get(key)), None)
        if item is None or (key == "sessionId" and not item["note"]):
            raise ValueError("振り返るメモが見つかりません。本棚を更新してください")
        _rl_recall(item, remembered)
        return None
    book["rev"] = revision
    if action == "cover":
        if req.get("clear"):
            book["cover"] = 0
            return book["id"], None
        if not cover:
            raise ValueError("表紙の画像を選んでください")
        book["cover"] += 1
        return book["id"], cover
    if action == "pin":
        if type(req.get("upNext")) is not bool:
            raise ValueError("次に読む本の指定を確認してください")
        book["upNext"] = req["upNext"]
        return None
    if action == "edit":
        _reading_log_metadata(book, req)
    elif action == "start":
        book["status"] = "reading"
        book["upNext"] = False
    elif action == "afterword":
        if not book["finishes"] and not book.get("afterword"):
            raise ValueError("あとがきは読了した本に書けます")
        if "text" not in req or "passage" not in req:
            raise ValueError("あとがきの本文と場面を指定してください")
        text = _reading_log_text(req, "text", "あとがき", 3000)
        passage = _reading_log_text(req, "passage", "もう一度開きたい場面", 1000)
        if text or passage:
            book["afterword"] = {"text": text, "passage": passage, "updatedOn": dt.date.today().isoformat()}
        else:
            book.pop("afterword", None)
        return None
    elif action == "log":
        _reading_log_session(book, req)
    elif action in ("quote", "edit-quote", "remove-quote"):
        if action == "quote":
            book["quotes"].append(_rl_quote(book, req))
            return None
        quote = next((q for q in book["quotes"] if q["id"] == req.get("quoteId")), None)
        if quote is None:
            raise ValueError("抜き書きが見つかりません。本棚を更新してください")
        if action == "remove-quote":
            book["quotes"].remove(quote)
        else:
            fresh = _rl_quote(book, req)
            if fresh["text"] != quote["text"]:
                quote["recall"] = fresh["recall"]
            quote.update(text=fresh["text"], page=fresh["page"])
        return None
    elif action == "edit-note":
        session = next((s for s in book["sessions"] if s["id"] == req.get("sessionId")), None)
        if session is None:
            raise ValueError("読書記録が見つかりません。本棚を更新してください")
        _reading_log_note(session, req)
        # メモの追記では、最後に読んだ日や本棚の順番を保つ。
        return None
    book["updatedAt"] = now
    return None


def _rl_cover_data(value):
    if not isinstance(value, str) or len(value) > 560 * 1024:
        raise ValueError("表紙の画像は400KB以内にしてください")
    match = re.fullmatch(r"data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)", value)
    if not match:
        raise ValueError("表紙は JPEG・PNG・WebP の画像にしてください")
    import base64
    import reading_books
    body = base64.b64decode(match[2])
    if reading_books.image_kind(body) != match[1]:
        raise ValueError("表紙の画像を読み込めませんでした")
    return value


def reading_log_save(req):
    if not isinstance(req, dict) or type(req.get("revision")) is not int or req["revision"] < 0:
        raise ValueError("本棚を読み込んでから保存してください")
    cover = None
    # 通信はロックの外で済ませる（取得に時間がかかっても、ほかの保存を待たせない）。
    if req.get("action") in ("add", "cover"):
        if isinstance(req.get("coverData"), str):
            cover = _rl_cover_data(req["coverData"])
        elif req.get("coverUrl"):
            import reading_books
            try:
                cover = reading_books.fetch_cover(req["coverUrl"])
            except ValueError:
                if req["action"] == "cover":
                    raise
    with _reading_log_lock():
        state = reading_log_get()
        if req["revision"] > state["revision"]:
            raise ValueError("本棚を読み込んでから保存してください")
        if _rl_stale(state, req):
            raise ValueError(_RL_CONFLICT)
        changed = _reading_log_change(state, req, cover)
        state["revision"] += 1
        _rl_write(_rl_path(), state)
        if changed:
            key, image = changed
            covers = reading_log_covers()["covers"]
            if image:
                covers[key] = image
            else:
                covers.pop(key, None)
            _rl_write(_rl_covers_path(), covers)
    backup("読書記録を更新")
    return state


def reading_log_search(query):
    import reading_books
    return reading_books.search((query.get("q") or [""])[0])


def reading_log_cli(argv):
    import argparse
    parser = argparse.ArgumentParser(prog="tasks.py reading-log")
    parser.add_argument("operation", nargs="?", default="list", choices=("list", "apply", "search"),
                        help="list は本棚、apply は標準入力の JSON で記録を更新、search は書名か ISBN で本を探す")
    parser.add_argument("query", nargs="?", default="")
    args = parser.parse_args(argv[2:])
    try:
        if args.operation == "apply":
            result = reading_log_save(json.load(sys.stdin))
        elif args.operation == "search":
            result = reading_log_search({"q": [args.query]})
        else:
            result = reading_log_get()
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


pack_register("reading-log", get={"/api/reading-log": reading_log_get, "/api/reading-covers": reading_log_covers,
                                  "/api/reading-search": reading_log_search},
              post={"/api/reading-log": reading_log_save}, cli={"reading-log": reading_log_cli})
