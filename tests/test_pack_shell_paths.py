"""Path protection in compound shell commands and quoted Python input."""
from pathlib import Path
import shlex
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from pack_protection import PackPaths


class PackShellPaths(unittest.TestCase):
    def setUp(self):
        self.ws = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.other = self.ws / "packs/other"
        self.locked = self.ws / "packs/locked"
        for folder in (self.other, self.locked):
            folder.mkdir(parents=True)
        self.guard = PackPaths(self.ws, ["packs/locked/index.html"])

    def check(self, command, cwd=None):
        return self.guard.command_reason(command, cwd or self.ws) or None

    def test_pack_inspection_after_guarded_cd(self):
        for end in ('', '; for i in *.js; do node --check "$i" || break; done'):
            for folder, expected in (("other", None), ("locked", "pack_path")):
                script = ('B=$PWD; W=$PWD; export BRIDGE_HOME=$W; '
                          f'cd "$W/packs/{folder}" || exit; S="$W/check"; '
                          "git status; rg 'a|b' screen.js index.html pack.yaml | cut -c1-150" + end)
                with self.subTest(script=script):
                    self.assertEqual(self.check("/bin/zsh -lc " + shlex.quote(script)), expected)
        self.assertIsNone(self.check("cd -- packs/other || exit 1\ncat index.html"))
        self.assertIsNone(self.check("cd packs/other || exit; cat index.html; (echo done)"))

    def test_guarded_cd_does_not_hide_other_destinations(self):
        for script in (
            "cd missing || exit; cat index.html",
            "cd $unknown || exit; cat index.html",
            "cd packs/other || true; cat index.html",
            "cd packs/other || exit | cat; cat index.html",
            "cd packs/other || exit 1 & cat index.html",
            "cd packs/other || exit; cat index.html; cat ../locked/index.html",
            "cd packs/other || exit; cat index.html; for i in *.js; do cat $x/index.html; done",
            "cd packs/other || exit; cd ../locked || exit; cat index.html",
            "cd packs/other || exit; cat ../locked/index.html",
        ):
            with self.subTest(script=script):
                self.assertTrue(self.check(script))

    def test_python_edit_after_changing_pack_and_log_search(self):
        for folder in ("other", "locked"):
            script = f"cd packs/{folder} && python3 - <<'PY'\nwith open('index.html') as f: print(f)\nPY"
            self.assertEqual(bool(self.check(script)), folder == "locked")
        prefix = 'B=$PWD; W=$PWD; export BRIDGE_HOME=$W; cd "$W/packs/other"; S="$W/check"; '
        for script in (
            'rg "a|b" screen.js index.html | cut -c1-150; for i in *.js; do node --check "$i" || break; done',
            "python3 - <<'PY'\nfrom pathlib import Path\np=Path('index.html')\n"
            "s=p.read_text().replace('a','b')\np.write_text(s)\nPY",
            "python3 - <<'PY'\nfrom pathlib import Path\nPath('index.html').read_text()\nPY\ngit status",
            "python3 - <<'PY'\nfor line in open('log'):\n if 'index.html' in line: print(line)\nPY",
        ):
            with self.subTest(script=script):
                self.assertIsNone(self.check("/bin/zsh -lc " + shlex.quote(prefix + script)))

    def test_python_unresolved_paths_and_protected_targets_still_stop(self):
        (self.other / "alias").symlink_to(self.locked, target_is_directory=True)
        for body in (
            "Path('../locked/index.html').read_text()",
            "Path('alias/index.html').write_text('x')",
            "p=Path('index.html'); open('../locked/index.html')",
            "Path(root, 'index.html').read_text()",
            "Path(f'{root}/index.html').read_text()",
            "(Path(root) / 'index.html').read_text()",
            "p=Path('index.html'); (Path('../locked') / p).read_text()",
            "p=Path('index.html'); Path('../locked', p).read_text()",
            "p=Path('index.html'); open('../locked/' + str(p))",
            "import os; os.chdir('../locked'); Path('index.html').read_text()",
            "Path('index.html'); exec(code)",
            "read('index.html')",
            "Path('index.html').read_text(",
            "if 'index.html' in line: print(line)\nPY\ncat ../locked/index.html",
        ):
            with self.subTest(body=body):
                self.assertTrue(self.check("python3 - <<'PY'\nfrom pathlib import Path\n" + body + "\nPY",
                                           cwd=self.other))
        self.assertTrue(self.check("python3 - <<'PY'\nfrom pathlib import Path\nPath('index.html').unlink()\nPY",
                                   cwd=self.locked))
