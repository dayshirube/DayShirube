"""Gmail API, GET only. Re-scan the selected month, checkpoint each matching message."""
import base64
import datetime as dt
import email.policy
from email.parser import BytesParser
import html
import json
import os
import re
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError

from intake import BOOK, JST, LIMIT, PRIVATE, ROOT, Hold, evidence, fingerprint, read, require, save, sha, safe, original


def options(p):
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument("--mailbox")
    group.add_argument("--queries", action="store_true", help="保存した条件から連携用の検索式のみ出力")
    group.add_argument("--rule", help="専用ラベル設定済みの収集条件を指定")
    p.add_argument("--label", help="専用の Gmail ユーザーラベルID")
    p.add_argument("--sender", action="append")
    p.add_argument("--mode", choices=["auto", "body", "attachment"], default=None)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def gmail(route, **params):
    token = os.getenv("BOOKKEEPING_GMAIL_TOKEN")
    require(token, "Gmail の読み取り用認証が未設定です")
    opener = build_opener(NoRedirect)
    opener.addheaders = [("Authorization", "Bearer " + token)]
    url = "https://gmail.googleapis.com/gmail/v1/users/me/" + route + "?" + urlencode(params)
    try:
        with opener.open(url, timeout=25) as response:
            data = response.read(2 * LIMIT + 1)
            require(len(data) <= 2 * LIMIT, "メールの容量を確認してください")
            return json.loads(data)
    except HTTPError as e:
        if e.code in (401, 403):
            raise Hold("Gmail の認証期限または読み取り権限を確認してください") from None
        raise Hold("Gmail の取得に失敗しました。再実行してください") from None
    except (URLError, TimeoutError):
        raise Hold("通信が中断しました。同じ条件で再実行してください") from None


def extract(raw, senders, mode):
    msg = BytesParser(policy=email.policy.default).parsebytes(raw)
    headers = msg.get_all("From", [])
    if len(headers) != 1 or headers[0].defects or len(headers[0].addresses) != 1:
        return None
    if headers[0].addresses[0].addr_spec.casefold() not in senders:
        return None
    files, text, unsupported, linked = [], [], False, False
    types = {"application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "text/csv": "csv", "application/xml": "xml"}
    for index, part in enumerate(msg.walk()):
        mime = part.get_content_type()
        if mime.startswith("message/"):
            return [], "転送メールを確認"
        if part.is_multipart():
            continue
        if part.get_content_disposition() == "attachment" or part.get_filename():
            if mime not in types:
                unsupported = True
                continue
            buf = part.get_payload(decode=True)
            require(buf and not part.defects, "添付の破損を確認してください")
            files.append((str(index), types[mime], buf))
        elif mime in ("text/html", "text/plain"):
            content = part.get_content()
            linked |= bool(re.search(r"https?://|href\s*=", content, re.I))
            text.append(html.unescape(re.sub(r"<[^>]*>", " ", content)) if mime == "text/html" else content)
    body = " ".join(text)
    amount = re.search(r"(?:[$¥￥]|USD|JPY|EUR|GBP)\s*[\d,]+|[\d,.]+\s*(?:円|USD|JPY|EUR|GBP)", body, re.I)
    if (mode == "body" and body.strip()) or (mode == "auto" and (amount or
            (not files and not unsupported and body.strip() and not linked))):
        files.append(("body", "eml", raw))
    if unsupported:
        return files, "添付形式を確認"
    if not files:
        return [], "原本未取得"
    return files, ""


ADDRESS = r"[a-z0-9_.+%-]+@[a-z0-9.-]+\.[a-z]{2,}"
LABEL = r"Label_[a-zA-Z0-9_-]+"


def configured_queries(period):
    data = read(PRIVATE / "mail-rules.json", {})
    require(isinstance(data, dict) and data.get("version") == 1 and isinstance(data.get("rules"), list)
            and data["rules"], "請求メールの収集条件を確認してください")
    result = {}
    for row in data["rules"]:
        require(isinstance(row, dict) and all(isinstance(row.get(k), str) for k in
                ("id", "mailbox", "sender", "subject", "product", "mode")), "収集条件の項目を確認してください")
        key = row["id"]
        require(re.fullmatch("[a-z0-9-]+", key) and key not in result
                and all(re.fullmatch(ADDRESS, row[k].casefold()) for k in ("mailbox", "sender"))
                and all(re.fullmatch(r'[\w .+、の・（）-]{1,128}', row[k]) and row[k].strip()
                        for k in ("subject", "product"))
                and row["mode"] in ("body", "attachment", "auto"), "収集条件の形式を確認してください")
        label = row.get("label_id")
        require(label is None or isinstance(label, str) and re.fullmatch(LABEL, label), "専用ラベルIDを確認してください")
        terms = ' has:attachment filename:pdf' if row["mode"] == "attachment" else ''
        query = f'{period} from:{row["sender"]} subject:"{row["subject"]}"{terms} "{row["product"]}" -in:spam -in:trash'
        result[key] = dict(mailbox=row["mailbox"], sender=row["sender"], mode=row["mode"],
                           label_id=label, query=query)
    return result


def run(a):
    start = dt.datetime.fromisoformat(a.month + "-01").replace(tzinfo=JST)
    end = (start + dt.timedelta(days=32)).replace(day=1)
    lo, hi = int(start.timestamp()), int(end.timestamp())
    period = f"after:{lo-1} before:{hi}"
    if a.queries or a.rule is not None:
        require(not (a.sender or a.label or a.mode), "保存した条件と個別指定は併用できません")
        rules = configured_queries(period)
        if a.queries:
            return dict(count=len(rules)), dict(queries=rules)
        require(a.rule in rules, "収集条件の名前を確認してください")
        rule = rules[a.rule]
        a.mailbox, a.label, a.mode = rule["mailbox"], rule["label_id"], rule["mode"]
        senders = [rule["sender"].casefold()]
        query = rule["query"]
        key = fingerprint(a.rule, a.label, a.mailbox, a.mode, query)
    else:
        senders = sorted(set(x.casefold() for x in a.sender or []))
        a.mode = a.mode or "auto"
        query = period + " {" + " ".join("from:" + x for x in senders) + "}"
        key = fingerprint(a.mailbox.casefold(), a.label, senders, a.mode, a.month)
    require(senders and all(re.fullmatch(ADDRESS, x) for x in [a.mailbox.casefold(), *senders])
            and re.fullmatch(LABEL, a.label or ""), "受信先・専用ラベルID・送信元を確認してください")
    path = PRIVATE / "mail" / (key + ".json")
    state = read(path, {"messages": {}})
    records = state["messages"]
    require(gmail("profile")["emailAddress"].casefold() == a.mailbox.casefold(), "Gmail の接続先が異なります")
    existing = {e["sha256"]: e for e in evidence() if e.get("status") == "ok"}
    seen, pages, token = set(), set(), ""
    new = 0
    while True:
        page = gmail("messages", labelIds=a.label, q=query, maxResults=100, **({"pageToken": token} if token else {}))
        for item in page.get("messages", []):
            mid = item["id"]
            require(re.fullmatch("[a-zA-Z0-9_-]+", mid), "メール番号を確認してください")
            if mid in seen:
                continue
            seen.add(mid)
            if mid in records:
                continue
            obj = gmail("messages/" + mid, format="raw")
            if a.label not in obj["labelIds"] or not lo*1000 <= int(obj["internalDate"]) < hi*1000:
                continue
            buf = base64.b64decode(obj["raw"] + "==", altchars=b"-_")
            require(0 < len(buf) <= LIMIT, "メールの容量を確認してください")
            parts = extract(buf, senders, a.mode)
            if parts is None:
                continue
            files, reason = parts
            refs = []
            for index, ext, data in files:
                digest = sha(data)
                dest = PRIVATE / "objects" / (digest+"."+ext)
                if digest not in existing:
                    if not safe(dest).exists():
                        new += 1
                    if a.commit:
                        save(dest, data)
                refs.append(dict(part=index, sha=digest, ext=ext))
            records[mid] = dict(received=obj["internalDate"], files=refs, issue=reason)
            state["last"] = mid
            if a.commit:
                save(path, state, True)
        token = page.get("nextPageToken")
        if not token:
            break
        require(token not in pages, "ページの重複を検出しました")
        pages.add(token)
    # Originals the review tied to a registered payment (another copy of the same receipt). Voiding that evidence brings them back.
    live = {e["id"] for e in existing.values()}
    reviewed = read(BOOK / "group-intake" / ("review-" + a.month + ".json"), {}).get("items", {})
    known = {digest for digest, hint in reviewed.items() if hint.get("same") in live}
    candidates, verified, count = {}, set(), 0
    for rec in records.values():
        for f in rec["files"]:
            count += 1
            digest = f["sha"]
            if digest in existing:
                if digest not in verified:
                    path = safe(ROOT / existing[digest]["file"])
                    require(any(path.is_relative_to(ROOT / base) for base in ("data/receipts", "data/docs/事業/証憑"))
                            and sha(original(path)) == digest, "登録済みの証憑原本を確認してください")
                    verified.add(digest)
                continue
            p = PRIVATE / "objects" / (digest + "." + f["ext"])
            if a.commit or p.exists():
                require(safe(p).is_file() and sha(p.read_bytes()) == digest, "保存原本の欠落または変更を確認してください")
            if digest not in known:
                candidates[digest] = str(p.relative_to(ROOT))
    issues = [r["issue"] for r in records.values() if r["issue"]]
    return dict(messages=len(records), files=count, pending=len(candidates), held=len(issues),
                added=new if a.commit else 0), dict(candidates=list(candidates.values()), issues=issues)
