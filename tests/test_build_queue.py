"""Only foreground, expensive builds share a slot across chat projects."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import unittest

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import build_queue


class BuildQueue(unittest.TestCase):
    def test_classification(self):
        for command in ("cd 'folder name' && npm test", "npm run build 2>&1 | tee log",
                        "FOO=1 /usr/bin/xcodebuild -scheme Demo build", "xcrun xcodebuild test",
                        "cd src\nnpm run typecheck", "npm run test:coverage", "npm run export",
                        "env APP=local npm run build", "npm --prefix web test", "pnpm build", "yarn test"):
            with self.subTest(command=command):
                self.assertTrue(build_queue.heavy(command))
        for command in ("npm run test:focused -- test.ts", "npm run test:smoke", "npm --version",
                        "echo 'npm test'", "echo xcodebuild", "git status # npm test",
                        "xcodebuild -version", "xcodebuild -list", "node --version", "npm run builder",
                        "npm run ios", "npm run android", "npm test -- --watch", "yarn build --watch",
                        "printf 'unterminated", "cat <<'EOF'\nnpm test\nEOF"):
            with self.subTest(command=command):
                self.assertFalse(build_queue.heavy(command))

    @unittest.skipUnless(sys.platform == "darwin", "macOS shell")
    def test_two_projects_cancel_and_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("first", "second", "bin"):
                (root / name).mkdir()
            npm = root / "bin/npm"
            npm.write_text('#!/bin/sh\necho "$1"\nif [ "$2" = hold ]; then read answer; fi\nexit 7\n')
            npm.chmod(0o755)
            env = dict(os.environ, PATH=str(root / "bin") + os.pathsep + os.environ["PATH"])
            env.pop("DAYSHIRUBE_BUILD_SLOT", None)
            # Never compete with the user's real builds.
            launcher = ("import sys; sys.path.insert(0, sys.argv[1]); import build_queue, output_shell; "
                        "build_queue.slot_path = lambda: sys.argv[2]; sys.exit(output_shell.main(sys.argv[3:]))")

            def start(command, project="second"):
                p = subprocess.Popen([sys.executable, "-ISB", "-c", launcher, str(TOOLS), str(root / "slot"),
                                      "/bin/sh", "-c", command], cwd=root / project, env=env,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                self.addCleanup(p.__exit__, None, None, None)
                self.addCleanup(p.kill)
                return p

            import select
            first = start("npm test hold", "first")
            self.assertTrue(select.select([first.stdout], [], [], 10)[0])
            self.assertEqual(first.stdout.readline(), b"test\n")
            waiting = start("npm run build")
            self.assertTrue(select.select([waiting.stderr], [], [], 10)[0])
            self.assertIn(b"DayShirube", waiting.stderr.readline())
            self.assertIsNone(waiting.poll())
            self.assertEqual(start("npm run test:focused").communicate(timeout=10)[0], b"run\n")
            waiting.terminate()
            self.assertEqual(waiting.communicate(timeout=10)[0], b"")
            second = start("npm test")
            self.assertTrue(select.select([second.stderr], [], [], 10)[0])
            self.assertIsNone(second.poll())
            self.assertEqual(first.communicate(input=b"ok\n", timeout=10)[0], b"")
            self.assertEqual(second.communicate(timeout=10)[0], b"test\n")
            self.assertEqual((first.returncode, second.returncode), (7, 7))
