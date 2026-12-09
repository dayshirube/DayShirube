"""右パネルの Web（app/js/features/chat-web.js）: ページを1つ取ってきて、埋め込めるか（iframe）と本文を返す。

  GET /api/web?url=…  →  {url, status, ctype, frame_ok, html?, local?, login?}
  GET /api/web?q=…    →  {q, url, results: [{title, url, snippet}]}（Web 検索。Bing の結果を読んで返す）
  - ログインの画面（Microsoft・Google などの認証）は、埋め込みを断ったうえ、最初の1枚だけは断らない「転送中」のページを返すことが
    あり、そのまま iframe に出すと真っ白になる。login: True を返し、画面はブラウザの別ウィンドウで開く。
  - 多くのサイトは、ほかのページの中に埋め込まれるのを断る（X-Frame-Options・CSP の frame-ancestors）。
    断るサイトは、画面が本文だけを読みやすく出す（html を画面で DOMPurify に通してから使う。スクリプトは動かさない）。
  - この PC の中・家や会社のネットワーク（localhost・192.168.x.x など）には、ここからは取りに行かない（local: True を返し、
    画面がそのまま iframe で開く）。ページの中の転送（リダイレクト）先も、そのつど確かめる。
  - 使えるのはこの PC の画面からだけ（serve の _term_ok。スマホ・Cloud の入口 remote.py は /api/web を通さない）。
  - 取るのは1回に MAX_BYTES まで・TIMEOUT 秒まで。クッキーは送らない・覚えない。
"""
from __future__ import annotations

import ipaddress
import re
import socket
import urllib.error
import urllib.request
import base64
import html as _html
from urllib.parse import parse_qs, quote_plus, urlsplit

MAX_BYTES = 3 * 1024 * 1024
TIMEOUT = 12
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


def _check(url: str) -> tuple[str, bool]:
    """(正規化した URL, この PC・内側のネットワークか)。使えない URL は ValueError"""
    u = urlsplit(url.strip())
    if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password:
        raise ValueError("http か https のアドレスを入れてください")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise ValueError(f"{u.hostname} が見つかりません")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return u.geturl(), True
    return u.geturl(), False


class _Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _, local = _check(newurl)
        if local:   # 外のページが内側へ転送させるのは断る
            raise ValueError("内側のネットワークへの転送は開きません")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def frame_ok(headers) -> bool:
    """ほかのページの中（iframe）に出してよいとサイトが言っているか"""
    xfo = (headers.get("X-Frame-Options") or "").strip().lower()
    if xfo and xfo != "allowall":
        return False
    for csp in headers.get_all("Content-Security-Policy") or []:
        m = re.search(r"(?:^|;)\s*frame-ancestors\s+([^;]*)", csp, re.I)
        if m and "*" not in m.group(1).split():
            return False
    return True


# ログインの画面（埋め込みを断る・クッキーが要る）。ホストの末尾か、パスで見分ける
LOGIN_HOSTS = ("ciamlogin.com", "b2clogin.com", "login.microsoftonline.com", "login.live.com", "accounts.google.com",
               "appleid.apple.com", "okta.com", "auth0.com", "onelogin.com")
LOGIN_PATH = re.compile(r"/(oauth2?|openid-connect|saml2?)/|/authorize\b|/(auth/)?(login|signin|sign-in|sso)(?=/|\.|$)", re.I)


def is_login(url: str) -> bool:
    u = urlsplit(url)
    host = (u.hostname or "").lower()
    return any(host == h or host.endswith("." + h) for h in LOGIN_HOSTS) or bool(LOGIN_PATH.search(u.path or ""))


def _charset(ctype: str, head: bytes) -> str:
    m = re.search(r"charset=([\w-]+)", ctype or "", re.I) or re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", head, re.I)
    cs = m.group(1) if m else "utf-8"
    return cs.decode("ascii", "ignore") if isinstance(cs, bytes) else cs


def fetch(url: str) -> dict:
    url, local = _check(url)
    if local:
        return {"url": url, "local": True, "frame_ok": True}
    opener = urllib.request.build_opener(_Redirect())
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                                               "Accept-Language": "ja,en;q=0.8"})
    try:
        r = opener.open(req, timeout=TIMEOUT)
    except urllib.error.HTTPError as ex:   # 404 などのページも、本文があれば見せる
        r = ex
    except urllib.error.URLError as ex:
        raise ValueError(f"開けませんでした（{getattr(ex, 'reason', ex)}）")
    with r:
        final = r.geturl() if hasattr(r, "geturl") else url
        ctype = r.headers.get("Content-Type") or ""
        out = {"url": final, "status": getattr(r, "status", None) or r.code, "ctype": ctype.split(";")[0].strip().lower(),
               "frame_ok": frame_ok(r.headers)}
        if is_login(final) or is_login(url):
            out.update(login=True, frame_ok=False)
        if "html" in out["ctype"] or "xml" in out["ctype"] or not out["ctype"]:
            body = r.read(MAX_BYTES + 1)[:MAX_BYTES]
            try:
                out["html"] = body.decode(_charset(ctype, body[:4096]), "replace")
            except LookupError:
                out["html"] = body.decode("utf-8", "replace")
    return out


SEARCH_URL = "https://www.bing.com/search?setlang=ja&cc=JP&q="


def _bing_target(href: str) -> str:
    """Bing の転送リンク（/ck/a?…&u=a1<base64>）から行き先を取り出す"""
    href = _html.unescape(href)
    u = urlsplit(href)
    if u.hostname == "www.bing.com" and u.path.startswith("/ck/"):
        v = (parse_qs(u.query).get("u") or [""])[0]
        if v.startswith("a1"):
            try:
                return base64.urlsafe_b64decode(v[2:] + "=" * (-len(v[2:]) % 4)).decode("utf-8")
            except (ValueError, UnicodeDecodeError):
                pass
    return href


def _text(h: str) -> str:
    return re.sub(r"\s+", " ", _html.unescape(re.sub(r"<[^>]+>", "", h))).strip()


def parse_bing(page: str) -> list[dict]:
    out = []
    for block in page.split('<li class="b_algo"')[1:]:
        block = block.split("</li>", 1)[0] if "</li>" in block else block
        m = re.search(r"<h2[^>]*>\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", block, re.S)
        if not m:
            continue
        url = _bing_target(m.group(1))
        if not url.startswith(("http://", "https://")):
            continue
        p = re.search(r'<div class="b_caption"[^>]*>.*?<p[^>]*>(.*?)</p>', block, re.S)
        snippet = re.sub(r"\s*詳細を表示$", "", _text(p.group(1))) if p else ""
        out.append({"title": _text(m.group(2)), "url": url, "snippet": snippet})
    return out


def search(q: str) -> dict:
    q = (q or "").strip()[:300]
    if not q:
        raise ValueError("検索する言葉を入れてください")
    url = SEARCH_URL + quote_plus(q)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                                               "Accept-Language": "ja,en;q=0.8"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            page = r.read(MAX_BYTES).decode("utf-8", "replace")
    except (urllib.error.URLError, OSError) as ex:
        raise ValueError(f"検索できませんでした（{getattr(ex, 'reason', ex)}）")
    results = parse_bing(page)
    if not results:
        raise ValueError("検索の結果を読み取れませんでした")
    return {"q": q, "url": url, "results": results[:20]}
