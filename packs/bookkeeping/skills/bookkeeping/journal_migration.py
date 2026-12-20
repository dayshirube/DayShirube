"""Upgrade month metadata only. The caller holds the workspace lock."""
from contextlib import contextmanager
import json
from pathlib import Path
import shutil
import tempfile

import annual_export

CURRENT = 2


def version(record):
    if not isinstance(record,dict):
        raise ValueError("帳簿の形式を確認してください")
    level = record.get("schema_version", 1)
    if type(level) is not int or level not in (1, CURRENT) or record.get("v",1) not in (1,2):
        raise ValueError("未対応の帳簿の版です")
    return level


@contextmanager
def sandbox(ledger, write):
    ws = ledger.WS.resolve()
    if not write:
        # Preview must work before a key has been provisioned, without publishing a generation.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = [ledger.STORE/"bookkeeping.json", *ledger.JOURNAL.glob("*.json"),
                     *ledger.EVIDENCE.glob("*.json")]
            for src in files:
                if src.exists():
                    dst = root / src.relative_to(ledger.WS)
                    dst.parent.mkdir(parents=True,exist_ok=True)
                    shutil.copyfile(src,dst)
            yield root, None
        return
    # snapshot seals all files, verifies the encrypted chunks and unpacks only pack-store.
    meta = json.loads(ledger.receipt_backup("snapshot"))
    root = ws / meta["dest"]
    if root.parent != ws/".bookkeeping-local" or root.is_symlink() or not root.name.startswith("snapshot-"):
        raise ValueError("移行用の復元先を確認してください")
    try:
        ledger.receipt_backup("verify")
        yield root, meta["generation"]
    finally:
        shutil.rmtree(root)


def reports(ledger, root, years):
    result = {}
    for year in sorted(years):
        with tempfile.TemporaryDirectory() as tmp:
            # Compare just the journal reports. No seal report or audit index is issued during migration.
            result[year] = annual_export.generate(ledger, root, Path(tmp), year, False, None, books_only=True)["sha256"]
    return result


def verify(ledger, root, expected, reports_before):
    journal = root/"data/pack-store/bookkeeping/group-journal"
    if {p.name:p.read_bytes() for p in journal.glob("*.json")} != expected:
        raise ValueError("移行対象の仕訳が変わりました")
    if reports(ledger,root,reports_before) != reports_before:
        raise ValueError("移行前後の帳票が一致しません")


def prepare(ledger, batch, write):
    files = sorted(ledger.JOURNAL.glob("*.json"))
    plans, years = {}, set()
    for path in files:
        rec = batch.read(path,None)
        level = version(rec)
        if (not ledger.MONTH_RE.fullmatch(path.stem) or rec.get("month",path.stem)!=path.stem or
                not isinstance(rec.get("entries"),list) or any(
                e["date"][:7]!=path.stem for e in rec["entries"])):
            raise ValueError("仕訳の年月を確認してください "+path.stem)
        years.add(int(path.stem[:4]))
        if level < CURRENT:
            plans[path] = rec
    info = dict(target=CURRENT, months=[p.stem for p in plans], written=False)
    if not plans:
        return info
    s, approved = ledger.settings(), ledger.all_entries()
    opening = {y:ledger.opening_for(approved,s,y) for y in years}
    with sandbox(ledger,write) as (root,generation):
        journal = root/"data/pack-store/bookkeeping/group-journal"
        expected = {p.name:batch.before[p].encode() for p in files}
        if {p.name:p.read_bytes() for p in journal.glob("*.json")} != expected:
            raise ValueError("保存中に仕訳が変更されました")
        before = reports(ledger,root,years)
        for path, rec in plans.items():
            year = int(path.stem[:4])
            accounts = ledger.accounts(s,year)
            if any(e[k] not in accounts for e in rec["entries"] for k in ("dr","cr")):
                raise ValueError("未登録の科目があります "+path.stem)
            ledger.chart.freeze(s,path.stem,rec,dict(ledger.ACCOUNTS),opening[year])
            rec.update(schema_version=CURRENT)
            if generation:
                rec["migration_backup"] = generation
            if rec["entries"] != json.loads(batch.before[path])["entries"]:
                raise ValueError("仕訳が変更されました")
            text = json.dumps(rec,ensure_ascii=False,indent=1)+"\n"
            batch.stage(path,text)
            expected[path.name] = text.encode()
            (journal/path.name).write_bytes(expected[path.name])
        verify(ledger,root,expected,before)
        if not write:
            batch.after.clear()
        else:
            # Re-read before removing the undo file. The protected writer checks the
            # exact pre-validated bytes on the host, where pack code cannot run.
            batch.validate = lambda: verify(ledger,ledger.WS,expected,before)
        return dict(info, written=write, generation=generation, reports=before)
