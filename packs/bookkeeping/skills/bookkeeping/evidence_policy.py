"""Classify originals and enforce the workspace's seven-year minimum."""
from datetime import date, datetime, timedelta
import re

CLASSES = {"electronic": "電子取引", "paper": "紙原本の控え", "book": "電子帳簿", "internal": "内部資料"}
FIELDS = ("source", "received_at", "received_basis", "filing_deadline", "retain_from", "retain_until",
          "extension_reason", "reference")
LABELS = ("保存区分", "受領日時", "受領根拠", "申告期限", "起算日", "保存期限", "延長理由", "帳簿・資料の参照先")


def options(parser):
    parser.add_argument("--source", choices=CLASSES)
    for name in ("received-at", "received-basis", "filing-deadline", "extend-until", "extension-reason", "reference"):
        parser.add_argument("--" + name)


def day(text):
    try:
        value = date.fromisoformat(text)
        if value.isoformat() == text:
            return value
    except (ValueError, TypeError):
        pass
    raise SystemExit("日付は YYYY-MM-DD で指定してください")


def minimum(start):
    try:
        return start.replace(year=start.year + 7) - timedelta(days=1)
    except ValueError:
        if start.year > 9992:
            raise SystemExit("起算日の年を確認してください")
        return date(start.year + 7, 2, 28)


def apply(item, args):
    if getattr(args, "paper", False) and args.source not in (None, "paper"):
        raise SystemExit("紙原本と保存区分が一致しません")
    source = "paper" if getattr(args, "paper", False) else args.source or item.get("source") or "electronic"
    item["source"] = source
    if args.reference is not None:
        item["reference"] = args.reference.strip()
    if source in ("book", "internal"):
        if not item.get("reference") or getattr(args, "entry", None) or item.get("entries"):
            raise SystemExit("電子帳簿・内部資料には --reference で対象帳簿や用途を記し、取引の証憑とは分けてください")
    if args.received_at is not None or args.received_basis is not None:
        raw = args.received_at or ""
        if not (args.received_basis or "").strip() or not re.fullmatch(
                r"\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)", raw):
            raise SystemExit("受領日時には時差を含む日時と受領根拠の両方が必要です")
        try:
            received = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            raise SystemExit("受領日時を確認してください")
        item.update(received_at=received.isoformat(), received_basis=args.received_basis.strip())
    previous = day(item["retain_until"]) if item.get("retain_until") else None
    if args.filing_deadline is not None:
        deadline = day(args.filing_deadline)
        if deadline < day(item["date"]) or deadline.year > 9991:
            raise SystemExit("取引日と申告期限を確認してください")
        start = deadline + timedelta(days=1)
        end = minimum(start)
        if previous and end < previous:
            raise SystemExit("保存期限を短縮できません")
        item.update(filing_deadline=deadline.isoformat(), retain_from=start.isoformat(), retain_until=end.isoformat())
    if item.get("filing_deadline") and day(item["filing_deadline"]) < day(item["date"]):
        raise SystemExit("変更後の取引日に対応した申告期限が必要です")
    if args.extend_until is not None or args.extension_reason is not None:
        if not item.get("retain_until") or not (args.extension_reason or "").strip():
            raise SystemExit("延長には起算日と延長理由が必要です")
        new_end = day(args.extend_until)
        if new_end <= day(item["retain_until"]):
            raise SystemExit("延長後の期限は現在の保存期限より後にしてください")
        item.update(retain_until=new_end.isoformat(), extension_reason=args.extension_reason.strip())


def protection(item):
    if not item.get("retain_until"):
        return "期限未設定・削除禁止"
    return ("保存期間中・削除禁止" if date.today() <= day(item["retain_until"])
            else "期限経過・要確認（削除禁止）")
