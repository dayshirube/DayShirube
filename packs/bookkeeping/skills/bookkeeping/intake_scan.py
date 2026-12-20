"""Conservative review of a registered paper receipt. Never authorizes disposal."""
import datetime as dt
import json
from pathlib import Path
import re
import subprocess
from intake import JST, ROOT, PRIVATE, evidence, original, safe, sha, fingerprint, require, save

CHECKS = {"complete": "四隅・裏面の欠け", "clear": "文字・色の鮮明さ", "same": "紙と画像の同等性",
          "time": "時刻と期限内入力の証拠", "history": "訂正・削除の履歴", "search": "日付・金額・取引先の検索",
          "display": "整然・明瞭な表示と出力", "restore": "復元後の検索と出力", "docs": "機器・手順の備付け"}


def options(p):
    p.add_argument("receipt")
    p.add_argument("--review", type=Path)


def image_info(path):
    if not Path("/usr/bin/sips").exists():
        return {}
    proc = subprocess.run(["/usr/bin/sips", "-g", "format", "-g", "pixelWidth", "-g", "pixelHeight",
                           "-g", "bitsPerSample", "-g", "space", str(path)],
                          capture_output=True, timeout=20, text=True)
    if proc.returncode:
        return {}
    return dict(re.findall(r"^  (\w+): (\w+)$", proc.stdout, re.M))


def run(a):
    import ledger
    matches = [e for e in evidence() if e["id"] == a.receipt]
    require(len(matches) == 1, "登録済みの証憑IDを確認してください")
    e = matches[0]
    require(e["source"] == "paper" and e["kind"] == "receipt" and e["status"] == "ok"
            and e["date"].startswith(a.month+"-"), "対象月の有効な紙の領収書だけを指定できます")
    path = safe(ROOT / e["file"])
    require(any(path.is_relative_to(ROOT / base) for base in ("data/receipts", "data/docs/事業/証憑")),
            "証憑の保存場所を確認してください")
    require(sha(original(path)) == e["sha256"], "画像の差し替えまたは破損を検出しました。紙を保管してください")
    info = image_info(path)
    review = json.loads(original(a.review)) if a.review else {}
    require(isinstance(review, dict) and isinstance(review.get("checks", {}), dict), "点検票の形式を確認してください")
    require(not review or (review.get("receipt") == e["id"] and review.get("sha256") == e["sha256"]),
            "点検票の証憑IDと画像の照合値を確認してください")
    issues = []
    def check(ok, name):
        if not ok:
            issues.append(name)
    def filled(x):
        return isinstance(x, str) and bool(x.strip())
    check(all(filled(review.get(k)) for k in ("reviewer", "device", "settings", "basis")), "確認者・実機・設定・適用根拠")
    saved = dt.datetime.fromisoformat(e["saved_at"]).astimezone(JST).date()
    if review.get("deadline") and review.get("received"):
        received, deadline = [dt.date.fromisoformat(review[k]) for k in ("received", "deadline")]
        check(received <= saved <= deadline, "入力期限超過または日付の不整合")
    else:
        issues.append("受領日・入力期限")
    size = [review.get(k) for k in ("width_mm", "height_mm")]
    dpi = []
    if info.get("format") in ("png", "jpeg") and all(type(x) in (float, int) and 0 < x < 10000 for x in size):
        dpi = [int(info.get(k, 0))*25.4/n for k, n in zip(("pixelWidth", "pixelHeight"), size)]
    check(dpi and min(dpi) >= 200, "原寸に対する解像度")
    check(info.get("space") == "RGB" and int(info.get("bitsPerSample", 0)) >= 8, "RGB各色の階調")
    active = {x["id"] for x in ledger.stored_entries() if x.get("status") == "ok" and ledger.vouchers.active(x)}
    check(e.get("entries") and set(e["entries"]) <= active, "承認済み仕訳との関連")
    for key, label in CHECKS.items():
        row = review.get("checks", {}).get(key, {})
        check(isinstance(row, dict) and row.get("result") == "ok" and filled(row.get("proof")), label)
    result = dict(held=len(issues), issues=issues, retain=True, dpi=[round(v, 1) for v in dpi])
    detail = dict(receipt=e["id"], sha256=e["sha256"], saved=saved.isoformat(), image=info, checks=CHECKS)
    if a.commit:
        now = dt.datetime.now(JST).isoformat(timespec="microseconds")
        record = dict(detail, result=result, review=review, at=now)
        save(PRIVATE / "scans" / fingerprint(e["id"]) / (fingerprint(record) + ".json"), record)
    return result, detail
