"""資料の出典を確かめる（tasks.py doc cites <資料.md>）。

資料の中のリンクを1つずつ開き、開けるか（404 などでないか）と、ページの題名を一覧にする。
「出典」「参考」の章に URL の無い項目があれば知らせる。AI が書いた資料の出典の誤り（存在しない・題名が古い）を、
保存の前に見つけて直すために使う。

- 開くのは http・https の公開されたアドレスだけ。PC の中（localhost）・家や会社の中のネットワーク（192.168.x など）へは
  行かない（資料に書かれた URL で、この PC から内側の機器を触らせないため）。転送先も同じように確かめる。
- 1ページは最初の 3MB まで読む。PDF は中の文字（tools/doc_text.py）の最初の数行を題名の代わりに出す。
"""
from __future__ import annotations

import concurrent.futures as cf
import html
import ipaddress
import re
import socket
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MAX_URLS = 40
MAX_BYTES = 3_000_000
TIMEOUT = 15
UA = "Mozilla/5.0 (Macintosh; DayShirube cite check)"
LINK = re.compile(r"\[([^\]\n]*)\]\((https?://[^\s)]+)\)")
BARE = re.compile(r"(?<![(\[<])\bhttps?://[^\s)>\]|]+")
SOURCE_HEAD = re.compile(r"^#{1,6}\s*(出典|参考|参照|Sources?|References?)", re.I)


class Blocked(Exception):
    pass


def _public(host: str, port: int) -> None:
    """公開されたアドレスだけ通す（名前を引いた結果のすべてを確かめる）。"""
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise Blocked("名前を引けません（存在しないサイトの可能性）") from None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not ip.is_global or ip.is_multicast:
            raise Blocked("PC の中・内側のネットワークのアドレスなので開きません")


def _check_url(url: str) -> None:
    u = urllib.parse.urlsplit(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise Blocked("http・https の URL ではありません")
    _public(u.hostname, u.port or (443 if u.scheme == "https" else 80))


class _Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_url(newurl)   # 転送先も公開されたアドレスか確かめる
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(_Redirect)


def links(text: str) -> list[tuple[str, str]]:
    """(書かれた題名, URL)。同じ URL は1回。"""
    out, seen = [], set()
    for m in LINK.finditer(text):
        url = m.group(2).rstrip(".,、。")
        if url not in seen:
            seen.add(url)
            out.append((m.group(1).strip(), url))
    for m in BARE.finditer(LINK.sub("", text)):
        url = m.group(0).rstrip(".,、。")
        if url not in seen:
            seen.add(url)
            out.append(("", url))
    return out


def sources_without_url(text: str) -> list[str]:
    """「出典」「参考」の章の、URL の無い項目（箇条書き・番号・表の行。表の見出しの行は除く）。"""
    lines = text.splitlines()
    sep = re.compile(r"\|?[\s:|-]+\|?")
    out, inside = [], False
    for i, line in enumerate(lines):
        if line.startswith("#"):
            inside = bool(SOURCE_HEAD.match(line))
            continue
        s = line.strip()
        if not inside or not s or sep.fullmatch(s):
            continue
        if s.startswith("|") and i + 1 < len(lines) and sep.fullmatch(lines[i + 1].strip()):
            continue   # 表の見出しの行
        item = s.startswith(("- ", "* ")) or re.match(r"^(\d+\.\s|\[\w+\])", s)
        if s.startswith("|") and "http" not in s:
            out.append(s[:120])
        elif item and "http" not in s and "http" not in _continuation(lines, i):
            out.append(s[:120])
    return out


def _continuation(lines: list[str], i: int) -> str:
    """箇条書きの項目の続きの行（次の項目・見出し・空行の手前まで。URL を次の行に書く書き方のため）。"""
    out = []
    for line in lines[i + 1:]:
        s = line.strip()
        if not s or line.startswith("#") or s.startswith(("- ", "* ", "|")) or re.match(r"^(\d+\.\s|\[\w+\])", s):
            break
        out.append(s)
    return " ".join(out)


def _title(body: bytes, ctype: str) -> str:
    if "pdf" in ctype or body[:5] == b"%PDF-":
        import doc_text
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "x.pdf"
            f.write_bytes(body)
            try:
                text = doc_text.extract(f)
            except (RuntimeError, OSError, Exception):
                return "（PDF。中の文字を取り出せません）"
        lines = [x.strip() for x in text.splitlines() if x.strip() and not x.startswith("--- ")]
        return "PDF: " + " / ".join(lines[:3])[:200]
    m = re.search(rb"charset=([\w-]+)", ctype.encode()) or re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", body[:4000], re.I)
    enc = (m.group(1).decode() if m else "utf-8")
    try:
        page = body.decode(enc, errors="replace")
    except LookupError:
        page = body.decode("utf-8", errors="replace")
    t = re.search(r"<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)", page, re.I) \
        or re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S)
    return html.unescape(re.sub(r"\s+", " ", t.group(1))).strip()[:200] if t else "（題名なし）"


def fetch(url: str) -> dict:
    try:
        _check_url(url)
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/pdf,*/*"})
        with _OPENER.open(req, timeout=TIMEOUT) as r:
            body = r.read(MAX_BYTES)
            return {"url": url, "ok": True, "status": r.status, "final": r.geturl(),
                    "title": _title(body, r.headers.get("Content-Type", ""))}
    except Blocked as ex:
        return {"url": url, "ok": False, "status": "開かない", "why": str(ex)}
    except urllib.error.HTTPError as ex:
        # 403 などはサイトが自動の取得を断っているだけのことがある（ページが無いとは限らない）
        return {"url": url, "ok": False, "status": ex.code, "why": "ページがありません" if ex.code in (404, 410) else
                "サイトが自動の取得を断った可能性（手で開いて確かめる）" if ex.code in (401, 403, 429) else "開けません"}
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as ex:
        return {"url": url, "ok": False, "status": "開けない", "why": str(getattr(ex, "reason", ex))[:120]}


def check(f: Path) -> dict:
    text = f.read_text(encoding="utf-8", errors="replace")
    found = links(text)
    with cf.ThreadPoolExecutor(6) as ex:
        results = list(ex.map(fetch, [u for _, u in found[:MAX_URLS]]))
    for (label, _), r in zip(found, results):
        r["label"] = label
    return {"results": results, "skipped": max(len(found) - MAX_URLS, 0), "no_url": sources_without_url(text)}


def report(r: dict) -> str:
    out = []
    for x in r["results"]:
        if x["ok"]:
            out.append(f"OK {x['status']} {x['url']}")
            if x["final"] != x["url"]:
                out.append(f"   転送先: {x['final']}")
            out.append(f"   ページの題名: {x['title']}")
            if x["label"]:
                out.append(f"   資料の書き方: {x['label']}")
        else:
            out.append(f"NG {x['status']} {x['url']}（{x['why']}）")
    for s in r["no_url"]:
        out.append(f"NG URL が無い出典: {s}")
    if r["skipped"]:
        out.append(f"（ほかに {r['skipped']} 件は数が多いので確かめていません）")
    ng = sum(1 for x in r["results"] if not x["ok"]) + len(r["no_url"])
    out.append(f"\n確かめた: {len(r['results'])} 件・問題: {ng} 件" + (
        "。NG の出典は、開けるページに差し替えるか外す。ページの題名と資料の書き方が違うときは、ページに合わせて直す" if ng else
        "。ページの題名と資料の書き方が合っているかも見る"))
    return "\n".join(out) if r["results"] or r["no_url"] else "リンクも出典も見つかりませんでした"


def cli(args: list[str]) -> int:
    if not args:
        print("使い方: tasks.py doc cites <資料.md>")
        return 2
    f = Path(args[0]).expanduser()
    if not f.is_file():
        print(f"見つかりません: {f}")
        return 1
    r = check(f)
    print(report(r))
    return 1 if any(not x["ok"] for x in r["results"]) or r["no_url"] else 0


if __name__ == "__main__":
    sys.exit(cli(sys.argv[1:]))
