"""Run the bundled accounting tools against synthetic books only."""
from __future__ import annotations

import hashlib
from copy import deepcopy
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch

import pack_switch
import packs
import journal_seal

PACK = "bookkeeping"
STORE = Path("data/pack-store/bookkeeping")
JOURNAL = STORE / "group-journal"
EVIDENCE = STORE / "group-evidence/2026-01.json"
SETTINGS = STORE.with_suffix(".json")
MONTH = "2026-01"
CLOSED = [{"action": "close", "at": "2026-02-01T00:00:00Z", "reason": "fixture"}]
SETTINGS_DATA = {"rules": [{"match": "phone", "account": "通信費"}]}


class Failure(Exception):
    """A safe description without any command output or environment details."""


def require(condition, reason):
    if not condition:
        raise Failure(reason)


def _write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def _read(path):
    return json.loads(path.read_bytes())


def _seed(ws):
    _write(ws / SETTINGS, SETTINGS_DATA)
    entries, items = [], []
    for i in (1, 2):
        entry = dict(id=f"entry-{i}", amount=1000*i, date=f"2026-0{i}-01", dr="通信費",
                     cr="事業主借", tax="out", status="ok", memo="demo", partner="Demo", history=[])
        entries.append(entry)
        name = f"data/receipts/demo-{i}.txt"
        content = f"Demo receipt {i} for {entry['amount']}\n".encode()
        (ws / name).parent.mkdir(parents=True, exist_ok=True)
        (ws / name).write_bytes(content)
        items.append(dict(id=f"demo-{i}", entries=[entry["id"]], file=name, amount=entry["amount"],
                          sha256=hashlib.sha256(content).hexdigest(), date=entry["date"], status="ok"))
    _write(ws / EVIDENCE, {"items": items})
    _write(ws / JOURNAL / "2026-01.json", dict(v=1, month=MONTH, entries=entries[:1], period_history=CLOSED))
    _write(ws / JOURNAL / "2026-02.json", dict(v=1, month="2026-02", entries=entries[1:]))
    _write(ws / JOURNAL / "2026-03.json", dict(v=1, month="2026-03", entries=[]))
    return entries, items


def _verify(ws, entries, items, *, migrated=False):
    records = {p.stem: _read(p) for p in (ws / JOURNAL).glob("*.json")}
    require(set(records) == {MONTH, "2026-02", "2026-03"}, "仕訳月が一致しません")
    require(all(record.get("month") == key and all(row["date"][:7] == key for row in record["entries"])
                for key, record in records.items()), "仕訳の月が変わりました")
    require(records[MONTH].get("period_history") == CLOSED, "締め状態が変わりました")
    rows = [row for key in sorted(records) for row in records[key]["entries"]]
    require(rows == entries, "仕訳の件数・金額・状態・内容が一致しません")
    require(_read(ws / SETTINGS) == SETTINGS_DATA, "取込設定が変わりました")
    require(_read(ws / EVIDENCE)["items"] == items, "証憑と仕訳の対応が変わりました")
    for item in items:
        path = ws / item["file"]
        require(path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == item["sha256"],
                "証憑原本が欠落または変化しました")
    if migrated:
        require(all(r.get("schema_version") == 2 for r in records.values()), "帳簿の移行が未完了です")


# Exit the isolated child immediately after replacing the first month, before undo cleanup.
_DRIVER = """
import os, runpy, sys
from pathlib import Path
target, interrupt = sys.argv[1:3]
sys.path.insert(0, str(Path(target).parent))
if interrupt == 'crash':
    import journal_batch
    replace = journal_batch.replace
    def interrupted(path, data):
        replace(path, data)
        if path.parent.name == 'group-journal':
            os._exit(79)
    journal_batch.replace = interrupted
sys.argv = [target, *sys.argv[3:]]
runpy.run_path(target, run_name='__main__')
"""


def _ledger(root, ws, *args, crash=False, rejected=None):
    tool = root / "skills/bookkeeping/ledger.py"
    env = {"HOME": str(root.parent.parent), "BRIDGE_HOME": str(ws), "TMPDIR": str(root.parent.parent),
           "PATH": os.environ.get("PATH", os.defpath), "PYTHONUTF8": "1"}
    cmd = [sys.executable, "-I", "-B", "-X", "utf8", "-c", _DRIVER, str(tool),
           "crash" if crash else "run", *args]
    run = subprocess.run(cmd, cwd=ws, env=env, timeout=45, capture_output=True)
    if rejected:
        require(run.returncode != 0 and rejected.encode() in run.stderr, "締め済みの月への書込みを拒否できません")
    else:
        require(run.returncode == (79 if crash else 0), f"帳簿の処理に失敗しました（{args[0]}、終了値 {run.returncode}）")
    return run.stdout


def _summary(root, ws, count=2, expense=3000):
    result = json.loads(_ledger(root, ws, "summary", "2026", "--json"))
    require(result["entries"] == count and result["expense"] == expense, "確定件数または経費合計が一致しません")


def _book(ws):
    records = [p for p in packs.list_packs(ws, check_updates=False) if p["id"] == PACK]
    require(len(records) == 1 and not records[0]["error"], "利用中の会計帳簿を特定できません")
    return records[0]


def _new_install(ws):
    packs.initialize_workspace(ws)
    require(not _book(ws)["enabled"], "新規環境で自動的に有効になりました")
    packs.set_enabled(ws, PACK, True)
    book = _book(ws)
    require(book["official"] and book["enabled"], "標準版を有効にできません")
    require(not (ws / STORE).exists() and not (ws / SETTINGS).exists(), "新規環境に既存の記録があります")


def _upgrade(base, version):
    # Model installed and disabled states before replacing the bundled pack.
    ws = base / "upgrade"
    expected = _seed(ws)
    previous = base / "previous"
    (previous / "packs/bookkeeping").mkdir(parents=True)
    _write(previous / "packs/bookkeeping/pack.yaml",
           {"id": PACK, "version": "0.1.0", "permissions": ["records"]})
    for enabled in (True, False):
        with patch.object(packs, "APP", previous):
            packs.initialize_workspace(ws)
            packs.set_enabled(ws, PACK, enabled)
            require(_book(ws)["enabled"] == enabled, "更新元の有効状態が不正です")
        book = _book(ws)
        require(book["official"] and book["version"] == version and book["enabled"] == enabled,
                "更新後の版または有効状態が変わりました")
        _verify(ws, *expected)


def _personal(base, version):
    ws = base / "personal"
    local = ws / "packs" / PACK
    _write(local / "pack.yaml", {"id": PACK, "version": "0.1.0", "permissions": ["records"],
                                 "screens": [{"route": PACK, "file": "index.html"}]})
    (local / "index.html").write_bytes(b"customized")
    expected = _seed(ws)
    for enabled in (False, True):
        _write(ws / "data/packs.yaml", {"installed_official": [], "enabled": [PACK] if enabled else []})
        book = _book(ws)
        require(not book["official"] and book["enabled"] == enabled and book["version"] == "0.1.0"
                and book.get("standard_version") == version, "個人版または有効状態が維持されません")
        require((local / "index.html").read_bytes() == b"customized", "個人版の変更が失われました")
    shelf = packs.shelf_root(ws) / PACK
    shelf.mkdir(parents=True)
    (shelf / "index.html").write_bytes(b"earlier")
    try:
        pack_switch.switch(ws, PACK)
    except ValueError:
        pass
    require((shelf / "index.html").read_bytes() == b"earlier" and local.exists()
            and not _book(ws)["official"], "切替時に以前の個人版が失われました")
    shelf.rename(base / "earlier")
    pack_switch.switch(ws, PACK)
    book = _book(ws)
    require(book["official"] and book["enabled"] and book["version"] == version
            and (shelf / "index.html").read_bytes() == b"customized", "標準版への切替または個人版の退避に失敗しました")
    _verify(ws, *expected)


def _migrate(root, ws, expected):
    _summary(root, ws)
    before = _stored(ws)
    preview = json.loads(_ledger(root, ws, "migrate"))
    require(not preview["written"] and preview.get("closed_months") == [MONTH] and _stored(ws) == before,
            "締め済み月の事前点検に失敗しました")
    _ledger(root, ws, "backup", "init")
    _ledger(root, ws, "migrate", "--write", crash=True)
    undo = ws / STORE / ".journal-undo"
    closed = ws / JOURNAL / "2026-01.json"
    require(undo.exists() and _read(closed).get("schema_version") == 2, "締め済み月の移行中断を確認できません")
    _summary(root, ws)
    require(not undo.exists() and _stored(ws) == before,
            "中断前の状態に戻りません")
    _verify(ws, *expected)
    for first in (True, False):
        result = json.loads(_ledger(root, ws, "migrate", "--write"))
        require(result["written"] is first, "移行の再実行で結果が変わりました")
        if first:
            require(result["reports"] == preview["reports"] and result["closed_months"] == [MONTH],
                    "事前点検と移行結果が一致しません")
            original = json.loads(before[JOURNAL / closed.name])
            require(_read(closed) == dict(original, schema_version=2, migration_backup=result["generation"]),
                    "締め済み月の記録が変わりました")
            migrated = _stored(ws)
        else:
            require(_stored(ws) == migrated, "再実行で帳簿が変わりました")
        _verify(ws, *expected, migrated=True)
    _reject_closed_import(root, ws)
    require(_stored(ws) == migrated, "移行後に締め済み月を書き換えられました")
    _summary(root, ws)


def _stored(ws):
    return {p.relative_to(ws): p.read_bytes() for p in (ws / "data/pack-store").rglob("*.json")}


def _restore(root, ws, expected):
    before = _stored(ws)
    for op in ("save", "verify", "restore"):
        _ledger(root, ws, "backup", op)
    restored, = (ws / ".bookkeeping-local").glob("restore-*")
    require(before == _stored(ws) == _stored(restored),
            "復元した帳簿の内容が一致しません")
    _verify(restored, *expected, migrated=True)
    require(journal_seal.status(restored)["state"] == "ok", "復元後の点検記録が一致しません")
    _summary(root, restored)
    return restored


def _statement(ws, day):
    statement = ws / "demo.csv"
    statement.write_text(f"日付,出金,入金,摘要,取引ID\n2026-{day},500,,phone,Demo-{day}\n", encoding="utf-8")
    return statement.name


def _reject_closed_import(root, ws):
    _ledger(root, ws, "bank", _statement(ws, "01-03"), rejected="締め")


def _import(root, ws):
    statement = _statement(ws, "03-03")
    for _ in range(2):
        _ledger(root, ws, "bank", statement)
    entries = _read(ws / JOURNAL / "2026-03.json")["entries"]
    require(len(entries) == 1 and entries[0]["status"] == "pending" and entries[0]["amount"] == 500,
            "承認待ちの重複または欠落があります")
    _reject_closed_import(root, ws)
    return entries[0]


def _approval(root, restored):
    # Exercise the host store in the restored fixture only, without an owner profile.
    _write(restored / "data/packs.yaml", {"installed_official": [PACK]})
    ref = dict(group="journal", key="2026-03")
    before = packs.store(restored, PACK, **ref)
    proposal = deepcopy(before)
    row = proposal["entries"][0]
    row.update(status="ok", tax="out")
    row["history"].append({"by": "screen", "at": "2026-03-04T00:00:00Z"})
    for reviewed, allowed in ((False, False), (True, True), (True, False)):
        try:
            packs.store(restored, PACK, deepcopy(proposal), True, screen_expected=before, reviewed=reviewed, **ref)
        except PermissionError:
            require(not allowed, "承認を保存できません")
        else:
            require(allowed, "未承認または重複の確定を受け付けました")
    _summary(root, restored, 3, 3500)


def run(root, version):
    """Use a private copy of the candidate. The CLI process is single-purpose."""
    passed = []
    stage = "実行環境"
    try:
        require(os.name == "posix" and shutil.which("node"), "POSIX と Node.js が必要です")
        with tempfile.TemporaryDirectory(prefix="book-test-") as tmp:
            base = Path(tmp).resolve()
            app = base / "app"
            candidate = app / "packs" / PACK
            shutil.copytree(root, candidate)
            ws = base / "workspace"
            # Never deploy skills or permission files into a user's installation.
            with patch.object(packs, "APP", app), patch.object(packs, "_redeploy", lambda _: None):
                stage = "新規導入"
                _new_install(ws)
                _summary(candidate, ws, 0, 0)
                passed.append(stage)
                stage = "模擬旧版からの更新と有効状態の維持"
                _upgrade(base, version)
                passed.append(stage)
                stage = "個人版の維持と切替"
                _personal(base, version)
                passed.append(stage)
            stage = "明細の再取込と締め済み月の保護"
            entries, items = _seed(ws)
            # Initialize only the synthetic books' integrity log before exercising backup.
            seal = journal_seal.status(ws)
            require(seal["state"] == "unstarted", "試験用帳簿の初期状態が不正です")
            journal_seal.accept(ws, seal["token"], "Synthetic test fixture")
            entries.append(_import(candidate, ws))
            expected = entries, items
            _verify(ws, *expected)
            passed.append(stage)
            stage = "締め済み月を含む旧形式からの移行と中断復旧"
            _migrate(candidate, ws, expected)
            passed.append(stage)
            stage = "暗号化バックアップと別フォルダへの復元"
            restored = _restore(candidate, ws, expected)
            passed.append(stage)
            stage = "未承認の拒否と承認後の再読込"
            with patch.object(packs, "APP", app):
                _approval(candidate, restored)
            _verify(ws, *expected, migrated=True)
            passed.append(stage)
    except (Failure, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        reason = str(exc) if isinstance(exc, Failure) else type(exc).__name__
        return {"passed": passed, "failed": stage, "reason": reason}
    return {"passed": passed, "failed": None, "approved": 2, "expense": 3000, "pending": 1,
            "receipts": 2, "after_approval": 3500, "closed_legacy": "migrated_locked"}
