"""Correction records shared by the evidence register and the rules appendix."""
import os
import re
import sys
import tempfile
import uuid
import foreign_money as money
import evidence_policy as policy
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

JST = timezone(timedelta(hours=9))
FIELDS = ("date", "partner", "amount", "entries", "status", "replacement", "fx") + policy.FIELDS
LABELS = ("取引日", "取引先", "金額", "仕訳", "状態", "訂正版", "外貨・換算根拠") + policy.LABELS
HEADERS = ("申請日", "取引伝票番号", "取引件名", "取引先名", "訂正・削除日付", "訂正・削除内容", "訂正・削除理由", "処理担当者名")


def document(index):
    business = index.parent / "事業" / "事務処理規程_電子取引データの訂正及び削除の防止.md"
    if index.is_file() and f"](事業/{business.name})" in index.read_text(encoding="utf-8"):
        return business
    return index if index.exists() else business


def snapshot(item):
    return {k: item.get(k) for k in FIELDS}


def display(value):
    if isinstance(value, dict):
        return money.label(value)
    if isinstance(value, list):
        return "、".join(value) or "なし"
    if value is None or value == "":
        return "なし"
    return {"ok": "有効", "void": "無効"}.get(value, str(value))


def cell(text):
    return re.sub(r"\s+", " ", str(text)).strip().replace("&", "&amp;").replace("|", "&#124;").replace("<", "&lt;").replace(">", "&gt;")


def replace_text(path, expected, updated):
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as tmp:
        tmp.write(updated)
        tmp.flush()
        os.fsync(tmp.fileno())
    try:
        if path.read_text(encoding="utf-8") != expected:
            raise SystemExit("規程が更新されました。申請書と台帳を照合してください。")
        Path(tmp.name).replace(path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


@contextmanager
def application(index, item, before, reason, subject, operator, confirmed):
    """Persist the request first. Interrupted operations stay visible for review."""
    if not confirmed or not reason.strip() or not subject.strip():
        raise SystemExit("本人確認後に --confirmed、--subject 取引件名、--reason 理由を指定してください")
    path = document(index)
    if not path.is_file() or path.is_symlink():
        raise SystemExit("事務処理規程の原本が見つかりません")
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines(keepends=True)
    head = next((n for n, line in enumerate(lines) if line.startswith("|") and all(h in line for h in HEADERS)), None)
    if head is None or head + 1 >= len(lines) or not lines[head + 1].startswith("|---"):
        raise SystemExit("規程の申請書に8項目の表がありません")
    match = re.search(r"^\| 事業者・管理責任者・処理担当者 \| ([^|（]+)", text, re.M)
    owner = match.group(1).strip() if match else ""
    if owner and operator and owner != operator:
        raise SystemExit("処理担当者名が規程と異なります")
    operator = owner or operator.strip()
    if not operator or operator.lower() == "ai" or operator == "（氏名）":
        raise SystemExit("--operator に処理担当者の氏名を指定してください")
    after = snapshot(item)
    if before == after:
        raise SystemExit("変更がありません")
    if not (before["partner"] or after["partner"]):
        raise SystemExit("取引先を確認してください")
    changes = "、".join(f"{label} {display(before[k])} → {display(after[k])}"
                       for k, label in zip(FIELDS, LABELS) if before[k] != after[k])
    ref = uuid.uuid4().hex[:12]
    ids = list(dict.fromkeys([item["id"], *(before["entries"] or []), *(after["entries"] or [])]))
    requested = datetime.now(JST).date().isoformat()
    record = dict(request=ref, requested=requested, subject=subject, operator=operator, reason=reason,
                  before=before, after=after, changes=changes, by="ai")
    def row(done):
        values = [requested, "、".join(ids), subject, before["partner"] or after["partner"],
                  done, f"{changes}（申請 {ref}）", reason, operator]
        return "| " + " | ".join(map(cell, values)) + " |\n"
    pos = head + 2
    while pos < len(lines) and lines[pos].startswith("|"):
        pos += 1
    pending = "".join(lines[:pos]).rstrip("\r\n") + "\n" + row("処理中") + "".join(lines[pos:])
    replace_text(path, text, pending)
    try:
        record["at"] = datetime.now(JST).isoformat(timespec="seconds")
        item.setdefault("history", []).append(record)
        yield
        replace_text(path, pending, pending.replace(row("処理中"), row(record["at"][:10]), 1))
    except BaseException:
        print(f"申請 {ref} の完了を確認できません。再実行前に申請書と台帳を照合してください。", file=sys.stderr)
        raise


def check(index, items):
    path = document(index)
    text = path.read_text(encoding="utf-8") if path.is_file() else ""
    if not any(all(h in line for h in HEADERS) for line in text.splitlines()):
        yield "規程又は訂正・削除申請書がありません"
    for line in text.splitlines():
        if line.startswith("|") and len(line.split("|")) == 10 and line.split("|")[5].strip() == "処理中":
            yield "未完了の申請を照合してください " + line[:120]
    for item in items:
        for entry in item.get("history", []):
            if entry.get("request") and f'（申請 {entry["request"]}）' not in text:
                yield f'{item["id"]} 申請書に記録がありません {entry["request"]}'
