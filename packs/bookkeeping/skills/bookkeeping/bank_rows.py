"""Bank row identity is independent of posting splits and display text truncation."""
from collections import Counter
import csv
from io import StringIO
import hashlib
import json
import re

MAX_YEN = 9007199254740991


def yen(value):
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,16}", value):
        value = int(value)
    if type(value) is not int or not 0 < value <= MAX_YEN:
        raise SystemExit("Bank amounts must be positive integer yen within the safe range")
    return value


def digest(fields):
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode()).hexdigest()


def with_ids(path, rows, normalize):
    # The shared statement reader supplies line numbers but does not yet
    # forward transaction IDs. Join only on verified source rows.
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp932")
    table = csv.DictReader(StringIO(text, newline=""))
    fields = [k for k in table.fieldnames or [] if normalize(k) in ("取引ID", "明細ID", "TRANSACTION_ID")]
    if len(fields) > 1:
        raise SystemExit("Multiple bank ID columns")
    if fields:
        data = list(table)
        if len(data) != len(rows) or any(row.get("line")!=i for i,row in enumerate(rows,2)):
            raise SystemExit("Statement lines and transaction IDs do not match")
        for row, record in zip(rows,data):
            row["transaction_id"] = record.get(fields[0]) or ""
    return rows


class Identities:
    def __init__(self, records):
        self.by_id = {e["ext"]:e for e in records if e.get("ext")}
        self.legacy_prefixes = {k.rsplit(":",1)[0] for k in self.by_id
                                if k.startswith("bank:") and not k.startswith("bank:v2:")}
        self.sources = {}
        for e in records:
            if e.get("bank_fingerprint") and e.get("bank_id"):
                self.sources.setdefault(e["bank_fingerprint"], {})[e["bank_id"]] = (
                    e.get("bank_has_id"), e.get("bank_has_balance"))
        self.seen = Counter()
        self.batch = {}

    def choose(self, row, account, text, candidates, source):
        fields = [account, row["d"], row["k"], row["amt"], text]
        self.seen[tuple(fields)] += 1
        suffix = ("balance", str(row["bal"])) if row.get("bal") is not None else ("ordinal", self.seen[tuple(fields)])
        unique = row.get("transaction_id")
        if unique is not None and (not isinstance(unique, str) or not unique.strip()):
            raise SystemExit("Invalid bank transaction ID")
        key = [account, unique.strip()] if unique else [*fields, *suffix]
        ref = "bank:v2:" + digest(key)
        fingerprint = digest(fields)
        # Never let a change of ID coverage bypass the pre-split identity.
        known = self.sources.setdefault(fingerprint, {})
        if ref not in known and known:
            if any(flag != bool(unique) for flag, _ in known.values()):
                raise SystemExit("取引IDの有無が異なる同一候補です。按分前の明細と既存の仕訳を確認してください")
            if not unique and any(has_balance != (row.get("bal") is not None)
                                  for _, has_balance in known.values()):
                raise SystemExit("残高欄の有無または旧明細の識別方法が異なります。按分前の明細と取引IDを確認してください")
        known[ref] = (bool(unique), row.get("bal") is not None)
        if ref in self.batch:
            if self.batch[ref] != fingerprint:
                raise SystemExit("Bank transaction ID conflict")
            if not unique:
                raise SystemExit("Ambiguous bank rows with the same balance; check transaction IDs")
        self.batch[ref] = fingerprint
        # Legacy keys cannot distinguish a common prefix. Never guess which
        # old posting to update if its retained description does not suffice.
        legacy = f"bank:{account}:{row['d']}:{row['k']}:{row['amt']}:{text[:24]}:{suffix[1]}"
        if legacy not in self.by_id and ref not in self.by_id and legacy.rsplit(":",1)[0] in self.legacy_prefixes:
            raise SystemExit("Ambiguous legacy transaction; check the original bank statement")
        if legacy in self.by_id and ref not in self.by_id:
            old = self.by_id[legacy]
            if unique or (len(text) >= 24 and (old.get("memo") != candidates[0]["memo"] or
                                              row.get("raw",row.get("memo","")).strip() not in old.get("memo",""))):
                raise SystemExit("Ambiguous legacy transaction; review the original bank row: " + legacy)
            ref = legacy
        previous = self.by_id.get(ref)
        if previous:
            if (not unique and row.get("bal") is None and previous.get("evidence")
                    and previous["evidence"] != source):
                raise SystemExit("Ambiguous cross-file match; check transaction IDs or running balances")
            if previous.get("bank_fingerprint", fingerprint) != fingerprint:
                raise SystemExit("Bank transaction ID conflict")
            if (ref+":1" in self.by_id) != (len(candidates)==2):
                raise SystemExit("Bank allocation changed; review the original transaction")
        return ref, fingerprint
