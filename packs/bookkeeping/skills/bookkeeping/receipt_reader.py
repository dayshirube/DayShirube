"""Constrain the optional local receipt model to a read-only preview."""
from datetime import date
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import re
import unicodedata
import credential_text


def preview(path, runner=subprocess.run, *, fields=False):
    path = Path(path)
    if (not path.is_file() or path.is_symlink() or path.stat().st_size > 20 * 1024 * 1024
            or path.suffix.lower() not in (".txt", ".png", ".jpg", ".jpeg", ".heic", ".pdf")):
        raise SystemExit("単票のPDF・画像・テキスト（20MB以内）を指定してください")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    try:
        if fields and path.suffix.lower() == ".txt":
            text = path.read_text(encoding="utf-8-sig")
            return extract(text, digest) if hashlib.sha256(path.read_bytes()).hexdigest() == digest else {"state":"hold"}
        run = runner(["/usr/bin/swift", "-module-cache-path", str(Path(tempfile.gettempdir()) / "bk024-module-cache"),
                      str(Path(__file__).with_suffix(".swift")), str(path.resolve())] + (["--lines"] if fields else []),
                     stdin=subprocess.DEVNULL, capture_output=True, timeout=300, check=True)
        result = json.loads(run.stdout)
        if fields:
            if (not isinstance(result, dict) or set(result) != {"ocr"} or not isinstance(result["ocr"], str)
                    or hashlib.sha256(path.read_bytes()).hexdigest() != digest):
                return {"state":"hold"}
            return extract(result["ocr"], digest)
        if result == {"state":"unavailable"}:
            raise SystemExit("端末内AIを利用できません。原本を目視で確認してください")
        if (not isinstance(result, dict) or set(result) != {"state", "date", "yen"} or result["state"] != "review"
                or type(result["yen"]) is not int or not 0 < result["yen"] <= 999999999999999
                or date.fromisoformat(result["date"]).isoformat() != result["date"]
                or hashlib.sha256(path.read_bytes()).hexdigest() != digest):
            return {"state":"hold"}
        return dict(result, sha256=digest)
    except (ValueError, TypeError):
        return {"state":"hold"}
    except (OSError, subprocess.SubprocessError) as error:
        raise SystemExit("端末内読取ができません。macOS 26以降とSwift環境を確認してください") from error


def extract(text, digest):
    """Expose only bounded, source-anchored candidates, never model commands or full OCR."""
    if not text or len(text.encode()) > 6000:
        return {"state": "hold"}
    fields = {key: [] for key in ("date", "partner", "amount", "currency", "rates")}

    def add(key, value, match):
        if not any(item["value"] == value for item in fields[key]):
            fields[key].append(dict(value=value, line=index, excerpt=match.group(0)[-90:]))

    for index, line in enumerate(text.splitlines(), 1):
        line = credential_text.redact(unicodedata.normalize("NFKC", line).strip())
        if "[REDACTED]" in line:
            continue
        for m in re.finditer(r"(?<!\d)(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?!\d)", line):
            try:
                add("date", date(*map(int, m.groups())).isoformat(), m)
            except ValueError:
                continue
        m = re.fullmatch(r"(?:取引先|発行者|発行元|店舗名|販売者|vendor|seller|merchant)\s*[:：]\s*([\w .&・()ー-]{1,60})", line, re.I)
        if not m:
            m = re.fullmatch(r"((?:株式会社|有限会社|合同会社)[\w .&・()ー-]{1,48})", line)
        if m and m[1].strip():
            add("partner", m[1].strip(), m)
        for m in re.finditer(r"(?<![\d.])(\d{1,3})(?:\.0+)?\s*%", line):
            add("rates", int(m[1]), m)
        for m in re.finditer(r"(?<![A-Z])(JPY|USD|EUR|GBP|CAD|AUD|CNY|HKD|SGD)(?![A-Z])|[円€£¥$]", line.upper()):
            symbol = m[0]
            if symbol == "$" and re.search(r"USD|CAD|AUD|HKD|SGD", line.upper()):
                continue
            add("currency", {"円":"JPY", "¥":"JPY", "€":"EUR", "£":"GBP", "$":"不明"}.get(symbol,symbol), m)
        m = re.search(r"(?<!\S)(?:お支払金額|ご請求金額|請求額|税込合計|合計金額|合計|grand total|total|amount due)"
                         r"\s*[:：]?\s*(?:JPY|USD|EUR|GBP|CAD|AUD|CNY|HKD|SGD)?\s*[¥€£$]?\s*"
                         r"([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,15})(\.\d{1,2})?\s*(?:円|JPY|USD|EUR|GBP|CAD|AUD|CNY|HKD|SGD)?(?:\s*\(税込\))?$", line, re.I)
        if m:
            add("amount", m[1].replace(",", "") + (m[2] or ""), m)
    hold = [k for k, candidates in fields.items() if len(candidates) != 1]
    result = dict(state="hold", sha256=digest, fields=fields, unresolved=hold)
    if any(r["value"] not in (8, 10) for r in fields["rates"]):
        hold.append("unknown_rate")
    if len(fields["currency"]) == 1 and fields["currency"][0]["value"] != "JPY":
        hold.append("foreign_or_unknown")
    if len(fields["amount"]) == 1:
        amount = fields["amount"][0]["value"]
        if not amount.isdigit() or not 0 < int(amount) <= 999999999999999:
            hold.append("yen")
    if not hold:
        result.update(state="review", date=fields["date"][0]["value"], yen=int(amount))
    return result
