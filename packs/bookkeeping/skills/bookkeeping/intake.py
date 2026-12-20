"""Review-only intake. Never writes a journal, evidence register or bank account."""
import argparse
import csv
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

JST = dt.timezone(dt.timedelta(hours=9))
ROOT = Path(os.environ.get("BRIDGE_HOME") or Path.cwd()).resolve()
PRIVATE = ROOT / "data/bookkeeping-intake"
BOOK = ROOT / "data/pack-store/bookkeeping"
STATUS = BOOK / "group-intake/status.json"
LIMIT = 32 * 1024 * 1024


class Hold(Exception):
    pass


def require(ok, message):
    if not ok:
        raise Hold(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(*parts):
    return sha(json.dumps(parts, sort_keys=True).encode())


def safe(p):
    require(p.is_relative_to(ROOT) and p.resolve() == p and not p.is_symlink(), "保存先を確認してください")
    return p


def read(p, default):
    return json.loads(p.read_text(encoding="utf-8")) if safe(p).exists() else default


def original(p):
    require(not p.is_symlink() and p.is_file() and 0 < p.stat().st_size <= LIMIT, "通常ファイル（32MB以内）を指定してください")
    return p.read_bytes()


def save(path, data, replace=False):
    safe(path).parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    safe(path)
    if not isinstance(data, bytes):
        data = (json.dumps(data, ensure_ascii=False, sort_keys=True) + "\n").encode()
    if not replace and path.exists():
        require(path.read_bytes() == data, "保存済みの内容と一致しません")
        return
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        if replace:
            os.replace(name, path)
        else:
            os.link(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def evidence():
    for p in sorted(safe(BOOK / "group-evidence").glob("????-??.json")):
        yield from read(p, {})["items"]


def publish(kind, result):
    summary = read(STATUS, {"v": 1})
    summary[kind] = dict(result, at=dt.datetime.now(JST).isoformat(timespec="seconds"))
    save(STATUS, summary, True)


def main(argv=None):
    import intake_mail, intake_bank, intake_scan
    cli = argparse.ArgumentParser(description="取込前の点検。保存は --commit 指定時のみ。")
    sub = cli.add_subparsers(dest="kind", required=True)
    jobs = {"mail": intake_mail, "bank": intake_bank, "scan": intake_scan}
    for kind, job in jobs.items():
        parser = sub.add_parser(kind, allow_abbrev=False)
        parser.add_argument("month")
        parser.add_argument("--commit", action="store_true")
        job.options(parser)
    args = cli.parse_args(argv)
    if args.kind == "mail" and args.queries and args.commit:
        cli.error("検索式の表示と保存は併用できません")
    require(re.fullmatch(r"20\d\d-(0[1-9]|1[012])", args.month), "対象月は YYYY-MM で指定してください")
    require(BOOK.is_dir() and safe(BOOK), "対象ワークスペースを確認してください")
    if args.commit and (ROOT / ".git").exists():
        for folder in (PRIVATE, STATUS.parent):
            require(subprocess.run(["git", "check-ignore", "-q", "--", str(folder / "probe")], cwd=ROOT).returncode == 0,
                    "保存前に取込資料と点検結果のGit除外設定を確認してください")
    # An intake lock only. Do not hold the main journal lock across Gmail requests.
    if args.commit:
        safe(PRIVATE).mkdir(mode=0o700, parents=True, exist_ok=True)
        lock = safe(PRIVATE / ".lock").open("a+b")
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    try:
        result, detail = jobs[args.kind].run(args)
    except (Hold, OSError, csv.Error, LookupError, ValueError, TypeError, subprocess.SubprocessError) as exc:
        reason = str(exc) if isinstance(exc, Hold) else "資料の形式・権限・接続を確認してください"
        if args.commit:
            publish(args.kind, dict(month=args.month, error=reason))
        raise Hold(reason) from None
    if args.commit:
        publish(args.kind, dict(result, month=args.month))
    print(json.dumps(dict(result, committed=args.commit, details=detail), ensure_ascii=False))


if __name__ == "__main__":
    import sys
    sys.modules["intake"] = sys.modules[__name__]
    try:
        main()
    except Hold as e:
        sys.exit(str(e))
    except (OSError, csv.Error, LookupError, ValueError, TypeError, subprocess.SubprocessError):
        sys.exit("保存先・同時実行・入力形式を確認してください")
