"""tools/icon_lint.py finds text-only routine buttons and hand-written icon buttons, and their number does not grow."""
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import icon_lint  # noqa: E402

BASELINE = ROOT / "tests" / "icon-actions-baseline.json"


def kinds(text):
    return [(h["kind"], h["label"]) for h in icon_lint.scan(text)]


class ScanTest(unittest.TestCase):
    def test_routine_actions_written_as_text(self):
        self.assertEqual(kinds('<button class="btn sm" data-a="${esc(x.id)}">${tr("編集")}</button>'), [("text", "編集")])
        self.assertEqual(kinds('<button class="btn sm">${I.copy}${esc(tr("コピー"))}</button>'), [("text", "コピー")])
        self.assertEqual(kinds("'<button type=\"button\">'+M.icon(\"edit\")+tr(\"編集\")+'</button>'"), [("text", "編集")])

    def test_hand_written_icon_buttons(self):
        self.assertEqual(kinds('<button class="icon-btn sm" aria-label="x">${I.trash}</button>'), [("hand", "(icon)")])
        self.assertEqual(kinds('<button class="ds-btn icon ghost"><svg viewBox="0 0 24 24"><path d="M0 0"/></svg></button>'), [("hand", "(icon)")])
        self.assertEqual(kinds('<button class="x" aria-label="閉じる">×</button>'), [("hand", "×")])

    def test_the_shared_look_written_by_hand_whatever_is_inside(self):
        for text in ('<button type="button" class="icon-btn sm" data-a>${open ? I.shrink : I.expand}</button>', '<a class="icon-btn" href="${esc(u)}">${I.link}</a>',
                     '<button class="ds-btn sm ghost icon" data-act="up">↑</button>', '<button class="ds-x">${ic}</button>'):
            self.assertEqual(kinds(text), [("hand", "(icon)")], text)
        self.assertEqual(kinds('<button class="ds-btn sm" title="icon">${tr("保存")}</button>'), [])

    def test_an_unfinished_tag_is_scanned_quickly(self):
        # Each "${}" once doubled the work, so this ran for hours
        started = time.perf_counter()
        self.assertEqual(kinds("<button " + "${}" * 2000), [])
        self.assertLess(time.perf_counter() - started, 2)

    def test_what_may_keep_its_text(self):
        for text in ('<button class="btn primary">${tr("閉じる")}</button>', '<button class="btn">${tr("この内容に戻す")}</button>',
                     '${DSUI.iconButton("edit", "編集")}', '${iconBtn(I.edit, tr("編集"))}'):
            self.assertEqual(kinds(text), [], text)

    def test_pack_advice_names_the_file_and_line(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "a.js").write_text('x;\nel.innerHTML = `<button class="ds-btn sm">直す</button>`;\n', encoding="utf-8")
            got = icon_lint.pack_warnings(Path(d))
        self.assertEqual(len(got), 1)
        self.assertIn("a.js", got[0]); self.assertIn("2 行目", got[0]); self.assertIn("DSUI.iconButton", got[0])


class RatchetTest(unittest.TestCase):
    def test_no_new_hand_written_buttons(self):
        known, grown = json.loads(BASELINE.read_text(encoding="utf-8")), []
        for name, now in icon_lint.counts().items():
            for kind, n in now.items():
                if n > known.get(name, {}).get(kind, 0):
                    grown.append(f"{name}: {kind} {known.get(name, {}).get(kind, 0)} -> {n}")
        self.assertEqual(grown, [], "Use iconBtn/closeBtn or DSUI.iconButton/closeButton (docs/development/icon-actions.md). "
                         "See the lines with: python3 tools/icon_lint.py <file>")


if __name__ == "__main__":
    unittest.main()
