"""Income tax filing snapshots and append-only events. Called under ledger's workspace lock."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from datetime import date, datetime, timezone
from contextlib import contextmanager

import chart
import credential_text
import journal_seal
import return_form

HERE = Path(__file__).parent
BOOK = Path("data/pack-store/bookkeeping")
PRIVATE = Path("data/receipts/filing-v1")
CACHE = BOOK / "group-filing"
DOCS = ("copy", "notice", "payment", "refund")
ID = re.compile("[a-f0-9]{24}")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()


def read(p):
    return json.loads(p.read_bytes())


def safe(ws, rel):
    path = ws / rel
    require(path.resolve() == path and path.is_relative_to(ws), "保存先にリンクは使えません")
    return path


def inputs(root, year):
    base = root / BOOK
    config = base.with_suffix(".json")
    marks = base / "group-return" / f"{year}.json"
    months = {p.stem: read(p) for p in sorted((base / "group-journal").glob("*.json"))}
    return dict(settings=read(config) if config.exists() else {}, months=months,
                marks=read(marks) if marks.exists() else dict(v=1, year=year, items={}, deduction=None, check={}))


def calculate(L, root, year):
    data = inputs(root, year)
    months, marks = data["months"], data["marks"]
    settings = chart.load(dict(data["settings"]), root / BOOK / "group-journal")
    entries = [row for m in months.values() for row in m["entries"]]
    closed = [k for k, m in months.items() if (m.get("period_history") or [{}])[-1].get("action") == "close"]
    report = return_form.build(L, entries, settings, year, closed, marks)
    seal = journal_seal.status(root)["state"]
    result = subprocess.run(["node", str(HERE / "filing-check.cjs")], input=encode(dict(data, report=report, seal=seal)),
                            capture_output=True)
    require(not result.returncode, "画面の計算と帳簿を照合できません。保存を止めました")
    return dict(json.loads(result.stdout), report=report, marks=marks, inputs=sha(encode(data)))


@contextmanager
def books(L, generation=None):
    ws = L.WS.resolve()
    if generation:
        out = L.receipt_backup("books", generation)
        name = out.split(" ", 1)[1].split("（")[0]
    else:
        info = json.loads(L.receipt_backup("snapshot"))
        name, generation = info["dest"], info["generation"]
    root = safe(ws, name)
    require(root.parent == ws / ".bookkeeping-local" and re.fullmatch("(restore|snapshot)-[a-f0-9-]{36}", root.name),
            "復元先を確認してください")
    try:
        yield root, generation
    finally:
        shutil.rmtree(root)


def publish(ws, folder, item, raw=None):
    # Each directory is published once, with its proof and metadata together.
    folder.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=safe(ws, ".bookkeeping-local")) as tmp:
        stage = Path(tmp) / "new"
        stage.mkdir(mode=0o700)
        for name, data in [("record.json", encode(item)), ("original", raw)]:
            if data is not None:
                with (stage / name).open("xb") as f:
                    os.fchmod(f.fileno(), 0o600)
                    f.write(data)
                    f.flush()
                    os.fsync(f.fileno())
        require(not folder.exists(), "この操作は記録済みです")
        stage.rename(folder)


def records(ws, year):
    base = safe(ws, PRIVATE / str(year))
    rows = {}
    for folder in sorted(base.glob("*")):
        if folder.name.startswith("."):
            continue
        require(ID.fullmatch(folder.name), "保存した版の識別子を確認してください")
        row = read(safe(ws, folder.relative_to(ws) / "record.json"))
        require(row["id"] == folder.name and row["year"] == year, "年分または記録が一致しません")
        if row.get("digest"):
            require(sha(safe(ws, folder.relative_to(ws) / "original").read_bytes()) == row["digest"],
                    "申告資料が保存時と一致しません")
        rows[row["id"]] = row
    return rows


def versions(rows):
    return {k: r for k, r in rows.items() if r["kind"] in ("version", "unlinked")}


def events(rows, vid):
    return sorted([r for r in rows.values() if r.get("version") == vid], key=lambda r: (r["at"], r["id"]))


def public(row, rows):
    # No original paths, receipt identifiers, free text or raw journal rows in the index.
    item = {k: row[k] for k in ("year", "id", "kind", "at", "parent", "fields", "form_id") if k in row}
    item["events"] = [{k: e[k] for k in ("id","kind","date","amount","result","target","category","at","notice","submission") if k in e}
                      for e in events(rows, row["id"])]
    return item


def refresh(ws, rows):
    cache = safe(ws, CACHE)
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    if (ws / ".git").exists():
        # Workspaces predating this pack must not publish filing metadata to sync.
        ignored = subprocess.run(["git", "check-ignore", "--quiet", "--", str(CACHE / "probe.json")], cwd=ws)
        if ignored.returncode:
            exclude = safe(ws, CACHE / ".gitignore")
            if not exclude.exists():
                with exclude.open("x") as f:
                    f.write("*\n")
            require(not subprocess.run(["git", "check-ignore", "--quiet", "--", str(CACHE / "probe.json")], cwd=ws).returncode,
                    "画面の申告一覧を同期対象から除外してください")
    for key, row in versions(rows).items():
        payload = encode(public(row, rows))
        require(len(payload) < 256 * 1024, "版は保管済みです。画面の一覧の容量を超えました")
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as f:
            f.write(payload)
        os.replace(f.name, cache / (key + ".json"))


def validate_old(row, root):
    data = inputs(root, row["year"])
    require(sha(encode(data)) == row["inputs"] and journal_seal.status(root)["state"] == "ok",
            "保存した帳簿と版の内容が一致しません")
    return data


def journal(data, year):
    out = {}
    for month, book in data["months"].items():
        if month.startswith(str(year) + "-"):
            for e in book["entries"]:
                require(e["id"] not in out, "仕訳IDが重複しています")
                out[e["id"]] = e
    return out


def diff(a, b, amounts=False):
    changes = []
    for k in sorted(set(a) | set(b)):
        if a.get(k) == b.get(k):
            continue
        row = dict(key=k, before=a.get(k), after=b.get(k))
        if amounts:
            row["delta"] = b.get(k, 0) - a.get(k, 0)
        changes.append(row)
    return changes


def compare(first, second, old, new):
    year = first["year"]
    changes = diff(journal(old, year), journal(new, year))
    for item in changes:
        item["changed"] = [k for k in sorted(set(item["before"] or {}) | set(item["after"] or {}))
                           if (item["before"] or {}).get(k) != (item["after"] or {}).get(k)]
        for side in ("before","after"):
            if item[side]:
                item[side] = {k: item[side].get(k) for k in ("date","dr","cr","amount","status","reverses","reversed_by")}
    return dict(fields=diff(first["fields"], second["fields"], True), journal=changes, current_warnings=second["report"]["issues"],
                sections=[k for k in first["report"] if first["report"][k] != second["report"].get(k)],
                settings_changed=old["settings"] != new["settings"], marks_changed=old["marks"] != new["marks"])


def event(ws, args, row, rows):
    vid = row["id"]
    history = events(rows, vid)
    revoked = {x["target"] for x in history if x["kind"] == "cancel"}
    active = [x for x in history if x["id"] not in revoked and x["kind"] != "cancel"]
    kind, raw = args.action, None
    e = dict(kind=kind, version=vid)
    if kind == "cancel":
        require(any(x["id"] == args.target for x in active), "取り消せる記録がありません")
        credential_text.check(args.reason)
        require(0 < len(args.reason.strip()) <= 120, "取消理由を120文字以内で入力してください")
        e.update(target=args.target, reason=args.reason.strip())
    elif kind == "attach":
        path = Path(args.file).expanduser().absolute()
        require(path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= 50 * 1024**2,
                "50MB以内の通常ファイルを指定してください")
        require(path.suffix.lower() in (".pdf",".xml",".xtx",".png",".jpg",".jpeg",".eml",".html",".webp"),
                "申告資料のファイル形式を確認してください")
        with path.open("rb") as src:
            raw = src.read(50 * 1024**2 + 1)
        require(0 < len(raw) <= 50 * 1024**2, "資料を確認してください")
        e.update(category=args.category, digest=sha(raw), suffix=path.suffix.lower())
        require(not any(x.get("digest") == e["digest"] for x in active), "同じ資料が登録済みです")
        for other in (ws / PRIVATE).glob("[0-9][0-9][0-9][0-9]/*/record.json"):
            if other.parent.parent.name != str(row["year"]):
                require(read(safe(ws, other.relative_to(ws))).get("digest") != e["digest"],
                        "別の年分に同じ資料があります。対象年を確認してください")
    elif kind == "submit":
        require(not any(x["kind"] == kind for x in active), "送信は記録済みです。誤りなら取り消してください")
        when = datetime.fromisoformat(args.date)
        require(when.tzinfo is not None, "送信日時に時差を含めてください")
        e.update(date=when.isoformat())
    elif kind == "result":
        require(any(x["kind"] == "submit" for x in active), "先に送信を記録してください")
        require(args.result != "accepted" or any(x.get("category") == "notice" for x in active),
                "先に受信通知を追加してください")
        e.update(result=args.result, submission=next(x["id"] for x in reversed(active) if x["kind"]=="submit"),
                 notice=next((x["id"] for x in reversed(active) if x.get("category")=="notice"), None))
    elif kind == "settle":
        require(0 <= args.amount <= 999999999999 and (args.category == "none") == (args.amount == 0),
                "金額は正の整数で、納付なしは0円にしてください")
        e.update(category=args.category, amount=args.amount, date=date.fromisoformat(args.date).isoformat())
    return e, raw


def parse(argv):
    p = argparse.ArgumentParser(prog="ledger.py filing")
    subs = p.add_subparsers(dest="action", required=True)
    for name in ("preview","freeze","unlinked","list","rebuild","show","diff","submit","result","settle","attach","cancel","extract"):
        cmd = subs.add_parser(name)
        cmd.add_argument("year", type=int)
        if name not in ("preview","freeze","unlinked","list","rebuild"):
            cmd.add_argument("version")
        if name == "freeze":
            cmd.add_argument("token")
            cmd.add_argument("--parent")
        if name in ("submit","settle","result","cancel","unlinked","attach"):
            cmd.add_argument("--op", required=True)
        if name in ("submit","settle"):
            cmd.add_argument("date")
        if name == "result":
            cmd.add_argument("result", choices=["accepted","error","unknown"])
        if name == "settle":
            cmd.add_argument("category", choices=["due","expected","paid","received","none"])
            cmd.add_argument("amount", type=int)
        if name == "attach":
            cmd.add_argument("category", choices=DOCS)
            cmd.add_argument("file")
        if name in ("cancel","extract"):
            cmd.add_argument("target")
        if name == "cancel":
            cmd.add_argument("reason")
        if name == "diff":
            cmd.add_argument("other")
    return p.parse_args(argv)


def execute(L, args):
    ws, year, action = L.WS.resolve(), args.year, args.action
    require(2000 <= year <= 9999, "対象年を確認してください")
    if action == "preview":
        check = calculate(L, ws, year)
        return {k: check[k] for k in ("token","errors","fields")}
    # Guard the previous manifest before touching the archive. Live journal changes are allowed.
    L.receipt_backup("filing-guard")
    rows = records(ws, year)
    saved = versions(rows)
    if action in ("list","rebuild"):
        if action == "rebuild":
            for version in saved.values():
                if version["kind"] == "version":
                    with books(L, version["generation"]) as (root, _):
                        validate_old(version, root)
            L.receipt_backup("save")
            refresh(ws, rows)
        return [public(x, rows) for x in saved.values()]
    if hasattr(args, "version"):
        row = saved.get(args.version)
        require(row, "対象年に指定の版がありません")
    if action == "extract":
        attachment = rows.get(args.target)
        require(attachment and attachment.get("version") == args.version and attachment["kind"] == "attach",
                "対象版の資料を指定してください")
        local = safe(ws, ".bookkeeping-local")
        with tempfile.NamedTemporaryFile(dir=local, suffix=attachment["suffix"], delete=False) as out:
            out.write((ws / PRIVATE / str(year) / attachment["id"] / "original").read_bytes())
        return dict(file=out.name)
    if action in ("show","diff"):
        require(row["kind"] == "version", "この提出記録には帳簿の版がありません")
        with books(L, row["generation"]) as (root, _):
            old = validate_old(row, root)
        if action == "show":
            return dict(version=public(row, rows), report=row["report"], marks=row["marks"],
                        entries=list(journal(old, year).values()))
        if args.other == "current":
            second = calculate(L, ws, year)
            current = inputs(ws, year)
        else:
            second = saved.get(args.other)
            require(second and second["kind"] == "version", "同じ年の比較先を指定してください")
            with books(L, second["generation"]) as (root, _):
                current = validate_old(second, root)
        return compare(row, second, old, current)

    if action == "freeze":
        require(re.fullmatch("[0-9a-f]{64}", args.token), "確認用の値を確認してください")
        if args.parent:
            require(args.parent in saved and saved[args.parent]["kind"] == "version", "同じ年の元の版を指定してください")
            original = saved[args.parent]
            with books(L, original["generation"]) as (root, _):
                validate_old(original, root)
            require(args.token != original["token"], "元の版と同じ帳簿です。訂正後にもう一度確認してください")
        key = sha(encode([year, args.token, args.parent]))[:24]
    else:
        require(ID.fullmatch(args.op), "操作IDを確認してください")
        key = args.op
    request = sha(encode(vars(args)))
    if key in rows:
        require(rows[key]["request"] == request, "操作IDがすでに使用されています")
        item = rows[key]
    else:
        raw = None
        if action == "freeze":
            with books(L) as (root, generation):
                check = calculate(L, root, year)
                require(check["token"] == args.token, "確認後に帳簿が変わりました。再読み込みして確認してください")
                require(not check["errors"], "／".join(check["errors"]))
                form = return_form.form_for(year)
                item = dict(kind="version", parent=args.parent, generation=generation, form=form, form_id=form["id"],
                            pack=re.search(r'(?m)^version: +"?([0-9.]+)', (HERE.parents[1]/"pack.yaml").read_text())[1],
                            **check)
                require(sha(encode(inputs(ws, year))) == item["inputs"], "保存中に帳簿が変わりました")
        elif action == "unlinked":
            item = dict(kind="unlinked")
        else:
            if row["kind"] == "version":
                with books(L, row["generation"]) as (root, _):
                    validate_old(row, root)
            item, raw = event(ws, args, row, rows)
        item.update(v=1, year=year, id=key, request=request, at=datetime.now(timezone.utc).isoformat())
        publish(ws, safe(ws, PRIVATE / str(year) / key), item, raw)
    try:
        L.receipt_backup("save")
    except RuntimeError as error:
        raise RuntimeError("保存未完了。同じ依頼で再開してください。" + str(error)) from error
    if item["kind"] == "version":
        with books(L, item["generation"]) as (root, _):
            validate_old(item, root)
    rows = records(ws, year)
    refresh(ws, rows)
    return dict(id=key, year=year, kind=item["kind"], verified=True)


def main(L, argv):
    print(credential_text.redact(json.dumps(execute(L, parse(argv)), ensure_ascii=False)))
