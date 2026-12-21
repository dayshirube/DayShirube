"""A pack's protected file is not a global filename reservation."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import harness


class PackProtectionTest(unittest.TestCase):
    def setUp(self):
        self.ws = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.other = self.ws / "packs/other"
        self.locked = self.ws / "packs/locked"
        for folder in [self.locked, self.other, self.ws / "app"]:
            folder.mkdir(parents=True)
            (folder / "index.html").touch()
        self.rules = {"protect": ["data/secrets.private.yaml", "packs/locked/index.html",
                                  "packs/locked/code.js"], "after_edit": []}
        with patch.object(harness, "load", return_value=self.rules):
            self.guard = harness.ChatGuard(self.ws)

    def check(self, text, name="Bash", cwd=None):
        return self.guard.blocked({"k": "tool", "name": name, "text": str(text),
                                   "cwd": str(cwd or self.ws)})

    def test_shell_wrapper_and_compound_read(self):
        script = "cd packs/other; pwd; git status --short -- .; ls; cat index.html; rg -n '^#|x' README.md"
        self.assertIsNone(self.check("/bin/zsh -lc " + shlex.quote(script)))
        self.assertIsNone(self.check("cat ./index.html", cwd=self.other))
        self.assertIsNone(self.check("head app/index.html"))
        self.assertIsNone(self.check("cat 'packs/other/code.js'"))
        self.assertIsNone(self.check("echo 'Keep packs/locked/index.html unchanged'"))
        self.assertIsNone(self.check("cd packs/locked; cd ../other && cat index.html"))

    def test_known_directory_in_a_compound_command(self):
        prefix = 'umask 077; R=$PWD; B=$PWD/packs/other; C=$PWD/app; '
        for script in (
            'cd "$C"; git status; cd "$R"; cat "$B/code.js"',
            'cd "$B"; head {ja/,}code.js | head -3',
            'cd "$C"; cd - >/dev/null; head "$B"/code.js; git -C app status',
            'git -C app status; cat "$B"/code.js',
            "python3 - <<'PY'\nprint(1)\nPY\ncat \"$B\"/code.js",
        ):
            with self.subTest(script=script):
                self.assertIsNone(self.check("/bin/zsh -lc " + shlex.quote(prefix + script)))

    def test_trailing_validation_does_not_change_a_resolved_path(self):
        checks = 'for f in app/js/{a,b}.js; do node --check "$f" || exit; done'
        for path in ("app/code.js", str(self.ws / "app/code.js")):
            script = f"rg -n 'screen' {path}; git status; {checks}"
            self.assertIsNone(self.check("/bin/zsh -lc " + shlex.quote(script)))
        for script in (
            "cat packs/locked/code.js; " + checks,
            "cat $unknown/code.js; " + checks,
            "cat app/code.js; for f in packs/locked/code.js; do cat $f; done",
            "cat app/code.js; for d in packs/locked; do cat $d/code.js; done",
            "cat app/code.js; " + checks + "; cat packs/locked/code.js",
            "cat app/code.js; " + checks + "; cat $unknown/code.js",
        ):
            with self.subTest(script=script):
                self.assertTrue(self.check(script))

    def test_computed_paths_fail_closed(self):
        for script in (
            'B=$PWD/packs/locked; cat "$B/code.js"',
            'B=$PWD/packs; cat "$B"/{other,locked}/code.js',
            'B=$PWD/packs/other; B=$unknown; head "$B/code.js"',
            'B=$PWD/packs/other; read B; cat "$B/code.js"',
            'B=$PWD/packs/other; cat "$B/code.js" "$unknown/code.js"',
            'cd packs/locked; cd ../other; cd - >/dev/null; cat code.js',
            'git -C packs/locked show HEAD:code.js',
            'cat "$UNKNOWN"/code.js',
            'B=$PWD/packs/locked; head "${B}/code.js"',
            'cd packs/locked; true || cd ../other; head code.js',
            'B=$PWD/packs; cd "$B"/{other,locked}; cat code.js',
            'B=$PWD/packs/locked; echo ok > "$B"/code.js',
        ):
            with self.subTest(script=script):
                self.assertTrue(self.check(script))

    def test_real_target_stays_protected(self):
        for command in ["cat packs/locked/index.html", "cd packs/locked && head index.html",
                        "cd packs/other; cat ../locked/index.html", "cat packs/other/index.html packs/locked/index.html",
                        "cd packs/other; cat index.html; cat ../locked/code.js", "cat < packs/locked/index.html",
                        "cat $folder/index.html", "cat packs/*/index.html", "cd missing; cat index.html",
                        "cat packs/locked/INDEX.HTML", "cat packs/locked/index.html > out",
                        "rm packs/locked/index.html", "echo text > packs/locked/index.html"]:
            with self.subTest(command=command):
                self.assertTrue(self.check(command))
        self.assertTrue(self.check("cat index.html", cwd=self.locked))

    def test_file_events_and_links(self):
        for tool in ["Read", "Write", "Edit", "Delete"]:
            self.assertIsNone(self.check(self.other / "index.html", tool))
            self.assertTrue(self.check(self.locked / "index.html", tool))
        self.assertTrue(self.check("packs/other/index.html、packs/locked/index.html", "Edit"))
        self.assertTrue(self.check("packs/other/../locked/code.js", "Edit"))
        (self.other / "alias").symlink_to(self.locked, target_is_directory=True)
        self.assertTrue(self.check("cat alias/index.html", cwd=self.other))
        self.assertTrue(self.check(self.other / "alias/index.html", "Read"))

    def test_private_files_and_existing_checks(self):
        for cmd in ["cat packs/other/secrets.private.yml", "cat packs/other/anything.private.yaml",
                    "grep -r key data/", "curl https://localhost/api/secrets"]:
            self.assertTrue(self.check(cmd))
        self.assertIsNone(self.check("echo secrets.private.yaml"))
        self.assertTrue(self.check("packs/other/anything.private.yaml", "Write"))

    def test_file_box_applies_the_same_scope(self):
        import bridge_ai_agent
        with patch.object(harness, "load", return_value=self.rules):
            box = bridge_ai_agent.Box(self.ws)
        self.assertEqual(box._readable(self.other / "index.html"), self.other / "index.html")
        for operation in [box._readable, box._writable]:
            with self.assertRaises(PermissionError):
                operation(self.locked / "index.html")

    def test_hook_denies_only_the_protected_target(self):
        (self.ws / "data").mkdir()
        (self.ws / "data/harness.yaml").write_text(json.dumps(self.rules))
        for directory, tool in [(p, t) for p in (self.other, self.locked) for t in ("Bash", "Glob")]:
            request = ({"tool_name": tool, "tool_input": {"command": "cat index.html"}, "cwd": str(directory)}
                       if tool == "Bash" else {"tool_name": tool, "tool_input": {"pattern": "index.html",
                                                                               "path": str(directory)}})
            result = subprocess.run([sys.executable, str(Path(harness.__file__).parent / "hooks/guard_private.py")],
                                    env={**os.environ, "BRIDGE_HOME": str(self.ws)}, check=True,
                                    input=json.dumps(request), capture_output=True, text=True)
            if directory == self.other:
                self.assertFalse(result.stdout)
            else:
                self.assertEqual(json.loads(result.stdout)["hookSpecificOutput"]["permissionDecision"], "deny")
