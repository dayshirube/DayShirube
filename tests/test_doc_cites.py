"""tools/doc_cites.py（資料の出典を開いて確かめる）。ネットには出ない（開く部分は差し替える）。"""
import io
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import doc_cites  # noqa: E402

DOC = """# 調べ物

本文 [NCSC の指針](https://www.ncsc.gov.uk/collection/guidelines-secure-ai-system-development) と https://example.com/a 。

## 出典

| No. | 出典 | 内容 |
|---|---|---|
| S1 | IPA『手引書』2026年7月31日 | 被害の種類 |
| S2 | [OWASP](https://genai.owasp.org/x) | 上位10 |

- 文化庁『AIと著作権に関する考え方について』
- [NIST](https://nvlpubs.nist.gov/a.pdf)
1. NCSC, *Guidelines for secure AI system development*
   https://www.ncsc.gov.uk/b

**注意:** 出典は更新される。

## 次の章
- これは出典ではない
"""


class Resp:
    def __init__(self, body, ctype="text/html; charset=utf-8", url="https://example.com/a"):
        self.status, self._b, self._u = 200, body, url
        self.headers = {"Content-Type": ctype}

    def read(self, n):
        return self._b[:n]

    def geturl(self):
        return self._u

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class DocCitesTest(unittest.TestCase):
    def test_links_and_sources_without_url(self):
        found = doc_cites.links(DOC)
        self.assertEqual([u for _, u in found], ["https://www.ncsc.gov.uk/collection/guidelines-secure-ai-system-development",
                                                 "https://genai.owasp.org/x", "https://nvlpubs.nist.gov/a.pdf", "https://example.com/a", "https://www.ncsc.gov.uk/b"])
        self.assertEqual(found[0][0], "NCSC の指針")
        no_url = doc_cites.sources_without_url(DOC)
        self.assertEqual(len(no_url), 2)   # S1 の行と文化庁の行（表の見出し・ほかの章は入れない）
        self.assertIn("IPA", no_url[0])
        self.assertIn("文化庁", no_url[1])

    def test_private_addresses_are_not_opened(self):
        for url in ("http://localhost:8768/api", "http://127.0.0.1/", "http://192.168.1.1/", "http://10.0.0.5/",
                    "http://169.254.169.254/latest", "http://[::1]/", "file:///etc/passwd", "ftp://example.com/"):
            r = doc_cites.fetch(url)
            self.assertFalse(r["ok"], url)
            self.assertEqual(r["status"], "開かない", url)

    def test_redirect_to_private_address_is_refused(self):
        with self.assertRaises(doc_cites.Blocked):
            doc_cites._Redirect().redirect_request(None, None, 302, "", {}, "http://127.0.0.1/admin")

    def test_fetch_title_and_404(self):
        page = "<html><head><title> Guidelines  for secure AI </title></head></html>".encode()
        with mock.patch.object(doc_cites, "_public"), \
             mock.patch.object(doc_cites._OPENER, "open", return_value=Resp(page)):
            r = doc_cites.fetch("https://example.com/a")
        self.assertEqual((r["ok"], r["title"]), (True, "Guidelines for secure AI"))
        err = urllib.error.HTTPError("https://example.com/b", 404, "Not Found", {}, io.BytesIO(b""))
        with mock.patch.object(doc_cites, "_public"), mock.patch.object(doc_cites._OPENER, "open", side_effect=err):
            r = doc_cites.fetch("https://example.com/b")
        self.assertEqual((r["ok"], r["status"], r["why"]), (False, 404, "ページがありません"))

    def test_cli_report_and_exit_code(self):
        f = Path(tempfile.mkdtemp()) / "a.md"
        f.write_text(DOC, encoding="utf-8")
        ok = {"ok": True, "status": 200, "final": "", "title": "題名"}
        with mock.patch.object(doc_cites, "fetch", side_effect=lambda u: {**ok, "url": u, "final": u}), \
             mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            rc = doc_cites.cli([str(f)])
        self.assertEqual(rc, 1)   # URL の無い出典があるので NG
        self.assertIn("NG URL が無い出典", out.getvalue())
        self.assertIn("問題: 2 件", out.getvalue())


if __name__ == "__main__":
    unittest.main()
