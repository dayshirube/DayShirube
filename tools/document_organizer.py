"""資料整理の提案を保存し、本人が選んだ一件を適用・復元する。"""
from __future__ import annotations

from contextlib import contextmanager
import datetime as dt
import errno
from functools import partial
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile
from urllib.parse import urlsplit
import uuid

from codenotes import is_secret
from organizer_files import DOCUMENTS, MARKDOWN, MAX_TEXT, check_move_links, digest, libraries, metadata, relative, scan
import organizer_layout
from organizer_editorial import editorial_fields, editorial_result, records_only
from organizer_references import impacts

MOVES = {"move", "relocate"}


def _resolver(lib, kind):
    return partial(organizer_layout.resolve, lib) if kind == "relocate" else lib.resolve


def _atomic(path, body, check=None):
    temp = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".organize-", delete=False)
    tmp = Path(temp.name)
    try:
        with temp as stream:
            stream.write(body)
            stream.flush()
            os.fsync(stream.fileno())
        if path.exists():
            tmp.chmod(stat.S_IMODE(path.stat().st_mode))
        if check:
            check()
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def _text(value, label, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f"{label}は1〜{limit}文字で指定してください")
    return value


def _require_revision(path, revision):
    if path.is_symlink() or path.resolve() != path or not path.is_file() or digest(path) != revision:
        raise ValueError("資料が提案時から変わりました。最新の本文で提案を作り直してください")


def _check_sources(lib, row):
    for source in row.get("sources", []):
        if "path" in source:
            _require_revision(_evidence_path(lib, source["path"]), source["revision"])


def review_token(row):
    plan = {k: v for k, v in row.items() if k not in {"status", "at", "moving_file", "review_token"}}
    return hashlib.sha256(json.dumps(plan, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _evidence_path(lib, raw):
    rel = relative(raw)
    path = lib.root / rel
    # 出典には同じフォルダの原本（refs/ を含む）も選べる。
    if (path.suffix.lower() not in DOCUMENTS or is_secret(path) or path.resolve() != path
            or not path.is_file() or any(lib.blocked_dir(p) for p in path.parents if p != lib.root and p.is_relative_to(lib.root))):
        raise ValueError("出典の資料を確認できません")
    return path


def _sources(lib, raw, subject):
    if not isinstance(raw, list) or not 1 <= len(raw) <= 8:
        raise ValueError("実際に照合した出典を1〜8件指定してください")
    sources = []
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError("出典にページ名・場所・確認日を指定してください")
        checked = dt.date.fromisoformat(str(entry.get("checked", "")))
        if checked > dt.date.today():
            raise ValueError("出典の確認日に未来の日付は使えません")
        source = {"title": _text(entry.get("title"), "出典名", 200), "checked": checked.isoformat()}
        if "url" in entry and "path" not in entry:
            url = _text(entry["url"], "出典の URL", 2000)
            parts = urlsplit(url)
            if (parts.scheme not in {"http", "https"} or not parts.hostname or parts.username is not None
                    or re.search(r"[\s\\\x00-\x1f]", url)):
                raise ValueError("出典には資料へのリンクか、http(s) のページを指定してください")
            source["url"] = url
        elif "path" in entry and "url" not in entry:
            path = _evidence_path(lib, entry["path"])
            if path == subject:
                raise ValueError("照合に使った別の資料を出典に指定してください")
            source.update(path=entry["path"], revision=digest(path))
        else:
            raise ValueError("出典の場所を一つ指定してください")
        sources.append(source)
    return sources


def _locate(path, revision, before):
    if path.suffix.lower() not in MARKDOWN or path.stat().st_size > MAX_TEXT:
        raise ValueError("本文更新は2 MBまでの Markdown 資料が対象です")
    before = _text(before, "変更前の一節", 16000).replace("\r\n", "\n")
    body = path.read_bytes()
    body.decode("utf-8")  # UTF-8 の本文だけを対象にし、BOM や前後の改行はそのまま残す。
    if hashlib.sha256(body).hexdigest() != revision:
        raise ValueError("資料が提案時から変わりました")
    newline_pattern = rb"(?:\r\n|(?<!\r)\n)"
    pattern = re.compile(newline_pattern.join(re.escape(line.encode()) for line in before.split("\n")))
    first = pattern.search(body)
    if not first or pattern.search(body, first.start() + 1):
        raise ValueError("変更前の一節が本文の一か所に一致するように指定してください")
    return body, first


def _patch(path, revision, before, after, *, allow_delete=False, located=None):
    body, first = located or _locate(path, revision, before)
    if not (allow_delete and after == ""):
        after = _text(after, "変更後の一節", 16000).replace("\r\n", "\n")
    if before.replace("\r\n", "\n") == after:
        raise ValueError("変更前と変更後が同じです")
    newline = "\r\n" if b"\r\n" in (first[0] if b"\n" in first[0] else body) else "\n"
    new = after.replace("\n", newline).encode()
    result = body[:first.start()] + new + body[first.end():]
    return {"start": first.start(), "before": first[0].decode(), "after": new.decode(),
            "new_revision": hashlib.sha256(result).hexdigest()}


class Organizer:
    def __init__(self, ws, folders, entries):
        self.ws = Path(ws).resolve()
        self.folder_map = libraries(self.ws, folders, entries)
        self.records = self.ws / "data" / "document-organizer"

    def folder(self, key):
        if key not in self.folder_map:
            raise ValueError("対象の作業フォルダがありません。登録と読み書きの設定を確認してください")
        return self.folder_map[key]

    def folders(self):
        return [{"id": lib.key, "name": lib.name, "path": str(lib.root), "inside_docs": lib.inside_docs}
                for lib in self.folder_map.values()]

    def _selection_path(self, ident):
        if not isinstance(ident, str) or not re.fullmatch(r"[a-f0-9]{32}", ident):
            raise ValueError("画面で構成案を頼むファイルを選んでください")
        path = self.records / "selections" / (ident + ".json")
        if path.resolve() != path:
            raise ValueError("選択内容の保存先を確認してください")
        return path

    def select_layout(self, key, paths):
        lib = self.folder(key)
        if not isinstance(paths, list) or not 1 <= len(paths) <= organizer_layout.MAX_SCAN:
            raise ValueError("構成案を頼むファイルを選んでください")
        files = {}
        for raw in paths:
            path = organizer_layout.resolve(lib, raw)
            files[raw] = digest(path)
        ident = uuid.uuid4().hex
        target = self._selection_path(ident)
        target.parent.mkdir(parents=True, exist_ok=True)
        _atomic(target, json.dumps({"root": key, "files": files}, ensure_ascii=False).encode())
        return {"selection": ident, "count": len(files)}

    def selection(self, key, ident):
        self.folder(key)
        path = self._selection_path(ident)
        if not path.is_file():
            raise ValueError("構成案を依頼したときの選択が見つかりません")
        data = json.loads(path.read_text(encoding="utf-8"))
        if data["root"] != key:
            raise ValueError("別の作業フォルダの選択です")
        return data["files"]

    def layout_impacts(self, key, ident):
        lib = self.folder(key)
        row = next((r for r in self.rows(key) if r["id"] == ident and r["kind"] == "relocate"), None)
        if not row or row["status"] != "pending":
            raise ValueError("確認待ちの構成案を選んでください")
        source = organizer_layout.resolve(lib, row["path"])
        _require_revision(source, row["revision"])
        dest = organizer_layout.resolve(lib, row["to"], destination=True)
        return impacts(lib, self.ws, source, dest)

    @contextmanager
    def _lock(self):
        guard = self.ws / ".bridge" / "document-organizer.lock"
        guard.parent.mkdir(parents=True, exist_ok=True)
        with guard.open("a+b") as lock:
            if os.name == "nt":
                import msvcrt
                if lock.tell() == 0:
                    lock.write(b"0")
                    lock.flush()
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def _save(self, record, status):
        record.update(status=status, at=dt.datetime.now().astimezone().isoformat(timespec="microseconds"))
        if self.records.resolve() != self.records:
            raise ValueError("提案の保存先を確認してください")
        self.records.mkdir(parents=True, exist_ok=True)
        _atomic(self.records / (record["id"] + ".json"), (json.dumps(record, ensure_ascii=False, indent=2) + "\n").encode())

    def rows(self, key):
        if self.records.resolve() != self.records:
            raise ValueError("提案の保存先を確認してください")
        rows = (json.loads(p.read_text(encoding="utf-8")) for p in self.records.glob("*.json") if not p.is_symlink())
        return sorted((r for r in rows if r["root"] == key), key=lambda r: r["at"], reverse=True)

    def board(self, key, days=90, offset=0, *, all_documents=False):
        lib = self.folder(key)
        rows = self.rows(key)
        reviewed = {}
        for r in rows:
            if r["kind"] in {"keep", "update", "note"} and r["status"] == "applied":
                reviewed.setdefault(r["path"], {"revision": r.get("new_revision", r["revision"]),
                                                "checked": min(s["checked"] for s in r["sources"])})
        pending_paths = {r["path"] for r in rows if all_documents and r["kind"] == "editorial" and r["status"] == "pending"}
        return {**scan(lib, days, reviewed, offset, all_documents=all_documents, pending_paths=pending_paths),
                "rows": [dict(r, review_token=review_token(r)) for r in rows]}

    def propose(self, key, spec):
        lib = self.folder(key)
        if not isinstance(spec, dict):
            raise ValueError("提案を JSON オブジェクトで指定してください")
        kind = spec.get("kind")
        if not isinstance(kind, str):
            raise ValueError("提案の種類を指定してください")
        resolve = _resolver(lib, kind)
        path = resolve(spec.get("path"))
        base = spec.get("revision")
        _require_revision(path, base)
        row = {"root": key, "path": spec["path"], "revision": base, "kind": kind,
               "reason": _text(spec.get("reason"), "提案の理由", 1000)}
        if kind in MOVES:
            dest = resolve(spec.get("to"), destination=True)
            if dest == path or dest.suffix.lower() != path.suffix.lower():
                raise ValueError("元と異なる場所か名前を、同じファイル形式で指定してください")
            if dest.exists():
                raise ValueError("移動先に同名の項目があります")
            if kind == "relocate":
                files = self.selection(key, spec.get("selection"))
                if files.get(spec["path"]) != base:
                    raise ValueError("選択したファイルと版が一致しません。画面で選び直してください")
                row.update(selection=spec["selection"], category=organizer_layout.category(path),
                           impacts=impacts(lib, self.ws, path, dest))
            else:
                check_move_links(lib, self.ws, path, dest)
            row["to"] = spec["to"]
        elif kind == "editorial":
            sources = _sources(lib, spec["sources"], path) if spec.get("sources") else []
            row.update(editorial_fields(path, spec, sources, _text, _locate, _patch))
        elif kind in {"update", "keep", "note"}:
            row["sources"] = _sources(lib, spec.get("sources"), path)
            if kind == "update":
                row.update(_patch(path, base, spec.get("before"), spec.get("after")))
            elif kind == "note":
                row.update(before=_text(spec.get("before"), "見直す箇所", 16000),
                           after=_text(spec.get("after"), "改訂案", 16000))
        else:
            raise ValueError("提案の種類は move、update、note、keep、relocate、editorial のいずれかです")
        with self._lock():
            _require_revision(path, base)
            for existing in self.rows(key):
                if existing["status"] == "pending" and all(existing.get(k) == v for k, v in row.items()):
                    return existing
            row.update(id=uuid.uuid4().hex, title=path.name if kind == "relocate" else metadata(lib, path)["title"])
            self._save(row, "pending")
        return row

    def _prepare_move(self, lib, row, reverse, recovering):
        resolve = _resolver(lib, row["kind"])
        original = resolve(row["path"], missing_ok=True)
        proposed = resolve(row["to"], destination=True)
        source, dest = (proposed, original) if reverse else (original, proposed)

        def identity(path):
            st = path.stat()
            return [st.st_dev, st.st_ino]

        revision = row["revision"]
        if dest.exists():
            if not recovering or identity(dest) != row.get("moving_file"):
                raise ValueError("移動先に同名の項目があります。上書きせずに保留しました")
            _require_revision(dest, revision)
            if not source.exists():
                return lambda: None  # 移動後、履歴の確定前に終了していた。
            if not source.samefile(dest):
                raise ValueError("移動元または移動先が入れ替わっています")
        _require_revision(source, revision)
        if row["kind"] == "relocate":
            found = impacts(lib, self.ws, source, dest)
            if found:
                first = found[0]
                raise ValueError(f"移動の影響を先に確認してください（{first['path']} · {first['reason']}）")
        else:
            check_move_links(lib, self.ws, source, dest)
        row["moving_file"] = identity(source)

        def move():
            resolve(row["to"] if not reverse else row["path"], destination=not reverse, missing_ok=True)
            dest.parent.mkdir(parents=True, exist_ok=True)
            resolve(row["path"], missing_ok=True)
            resolve(row["to"], destination=True)
            _require_revision(source, revision)
            # 同一ボリュームの排他的なリンク作成。既存の名前を置き換えず、途中で止まっても原本が残る。
            if not (recovering and dest.exists() and source.samefile(dest)):
                try:
                    os.link(source, dest)
                except OSError as error:
                    if error.errno in {errno.EXDEV, errno.EOPNOTSUPP, errno.ENOSYS}:
                        raise ValueError("この保存先は同一ボリュームでのハードリンク移動に対応していません") from error
                    raise
            if identity(dest) != row["moving_file"] or not source.samefile(dest):
                raise ValueError("移動中に原本が変わりました")
            source.unlink()
        return move

    def _prepare(self, lib, row, reverse, recovering):
        if row["kind"] == "editorial" and row.get("line"):
            path = lib.resolve(row["path"])
            if reverse and records_only(row):
                return lambda: None
            body, result = editorial_result(path, row, self.rows(row["root"]), reverse, recovering)
            if not reverse and not (recovering and row["mode"] == "edit" and body == result):
                _check_sources(lib, row)
            if body == result:
                return lambda: None
            revision = hashlib.sha256(body).hexdigest()
            return lambda: _atomic(path, result, lambda: _require_revision(lib.resolve(row["path"]), revision))
        if not reverse:
            _check_sources(lib, row)
        if row["kind"] in MOVES:
            return self._prepare_move(lib, row, reverse, recovering)
        path = lib.resolve(row["path"])
        if records_only(row):
            if not reverse:
                _require_revision(path, row["revision"])
            return lambda: None
        old, new = (row["after"], row["before"]) if reverse else (row["before"], row["after"])
        base, desired = (row["new_revision"], row["revision"]) if reverse else (row["revision"], row["new_revision"])
        if recovering and digest(path) == desired:
            return lambda: None
        _require_revision(path, base)
        body = path.read_bytes()
        start = row["start"]
        result = body[:start] + new.encode() + body[start + len(old.encode()):]
        if hashlib.sha256(result).hexdigest() != desired:
            raise ValueError("本文が確認時と異なります")
        return lambda: _atomic(path, result, lambda: _require_revision(lib.resolve(row["path"]), base))

    def decide(self, key, ident, action, confirmed, token):
        if confirmed is not True or not isinstance(ident, str) or not re.fullmatch(r"[a-f0-9]{32}", ident):
            raise ValueError("画面で対象の提案を確認してください")
        lib = self.folder(key)
        with self._lock():
            record_file = self.records / (ident + ".json")
            if record_file.resolve() != record_file:
                raise ValueError("提案の保存先を確認してください")
            row = json.loads(record_file.read_text(encoding="utf-8"))
            if row["root"] != key or row["id"] != ident or token != review_token(row):
                raise ValueError("表示後に提案が変わりました。再読み込みして内容を確認してください")
            if action == "dismiss" and row["status"] in {"pending", "dismissed"}:
                if row["status"] == "pending":
                    self._save(row, "dismissed")
                return row
            transitions = {"apply": ("pending", "applying", "applied"), "undo": ("applied", "undoing", "undone")}
            if action not in transitions:
                raise ValueError("この状態では選べない操作です")
            before, busy, done = transitions[action]
            if row["status"] == done:
                return row
            if row["status"] not in {before, busy}:
                raise ValueError("別の画面で処理されました。最新の提案を確認してください")
            recovering = row["status"] == busy
            execute = self._prepare(lib, row, action == "undo", recovering)
            if not recovering:
                self._save(row, busy)
            try:
                execute()
            except (OSError, ValueError):
                # 書き込み前の失敗は元の状態に戻す。リンク作成後の中断はファイルの同一性を確認して再開する。
                if row["kind"] in MOVES:
                    src, dst = lib.root / row["path"], lib.root / row["to"]
                    if action == "undo":
                        src, dst = dst, src
                    if src.is_file() and not (dst.exists() and src.samefile(dst)):
                        self._save(row, before)
                else:
                    self._save(row, before)
                raise
            self._save(row, done)
            return row
