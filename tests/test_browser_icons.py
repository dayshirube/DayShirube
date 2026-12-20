"""Site icon lookup uses only the public hostname, never bookmark metadata."""
import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import browser_icons as icons

ICON = b"\x89PNG\r\n\x1a\n" + b"x" * 32
BOOKMARK = {"url": "https://docs.example.org/private/doc?secret=1#text"}


class BrowserIconTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(icons, "_CACHE", {}))

    def test_icons_are_pc_only(self):
        import remote
        self.assertFalse(remote.full_ok("GET", "/api/browser-icon"))

    def test_only_registered_hosts_and_no_private_paths(self):
        with patch.object(icons, "_get", return_value=("", ICON)) as request:
            self.assertFalse(icons.lookup("other.example.org", [BOOKMARK], []))
            for host in ("localhost", "127.0.0.1", "test.local", "user@host.example.org", "host.example.org/path"):
                self.assertFalse(icons.lookup(host, [{"url": "https://" + host}], []))
            request.assert_not_called()
            for _ in range(2):
                result = icons.lookup("docs.example.org", [BOOKMARK], [])
                self.assertTrue(result.startswith("data:image/png;base64,"))
            request.assert_called_once()
            self.assertEqual(request.call_args.args[0], "https://docs.example.org/favicon.ico")
            self.assertFalse(icons.lookup("docs.example.org", [], []))

    def test_declared_icon_after_missing_ico(self):
        page = b'<link rel="stylesheet" href="style"><link rel="apple-touch-icon" href="/images/mark.png">'
        with patch.object(icons, "_get", side_effect=[
            OSError(), ("https://docs.example.org/", page), ("", ICON)
        ]) as request:
            self.assertTrue(icons.lookup("docs.example.org", [], [BOOKMARK]))
            self.assertEqual(request.call_args.args[0], "https://docs.example.org/images/mark.png")

    def test_invalid_and_unavailable_icons_fall_back(self):
        self.assertFalse(icons._image(b"<html>Not an image</html>"))
        self.assertFalse(icons._image(ICON + bytes(icons._LIMIT)))
        with patch.object(icons, "_get", side_effect=TimeoutError()) as request:
            self.assertFalse(icons.lookup("docs.example.org", [], [BOOKMARK]))
            self.assertFalse(icons.lookup("docs.example.org", [], [BOOKMARK]))
            self.assertEqual(request.call_count, 2)

    def test_redirect_is_checked_before_connect(self):
        conn = MagicMock()
        reply = conn.getresponse.return_value
        reply.status = 302
        reply.getheader.return_value = "https://private.example.org/hidden"
        def addresses(host, *args, **kwargs):
            ip = "127.0.0.1" if host == "private.example.org" else "8.8.8.8"
            return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (ip, 443))]
        with patch.object(socket, "getaddrinfo", side_effect=addresses), patch.object(icons, "_PinnedHTTPS", return_value=conn) as pin:
            with self.assertRaises(ValueError):
                icons._get("https://docs.example.org/favicon.ico", float("inf"))
            pin.assert_called_once()
            conn.close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
