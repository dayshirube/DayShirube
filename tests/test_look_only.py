import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tools"))

import look_only  # noqa: E402

HOME = str(pathlib.Path.home())


@unittest.skipIf(os.name == "nt", "commands are always asked about on Windows")
class LookOnlyTest(unittest.TestCase):
    def setUp(self):
        # A home of its own, so the result does not depend on where the tests are.
        self.box = tempfile.TemporaryDirectory()
        self.addCleanup(self.box.cleanup)
        self.home = os.path.realpath(self.box.name)
        old = os.environ.get("HOME")
        os.environ["HOME"] = self.home
        self.addCleanup(lambda: os.environ.__setitem__("HOME", old) if old is not None else os.environ.pop("HOME"))
        self.work = os.path.join(self.home, "work")
        for folder in ("work/src", "work/.git", ".ssh", "Library/Mail"):
            os.makedirs(os.path.join(self.home, folder))
        for name in ("a.txt", "b.txt", "src/c.py"):
            pathlib.Path(self.work, name).write_text("x\n", encoding="utf-8")
        pathlib.Path(self.work, ".git/config").write_text("[core]\n\tbare = false\n", encoding="utf-8")

    def ok(self, *commands):
        for command in commands:
            with self.subTest(command=command):
                self.assertTrue(look_only.allowed(command, self.work))

    def ask(self, *commands):
        for command in commands:
            with self.subTest(command=command):
                self.assertFalse(look_only.allowed(command, self.work))

    def test_looking_passes(self):
        self.ok("ls -la", "cat a.txt | head -5", "sed -n 1,20p a.txt; echo ===; sed -n '/x/,$p' b.txt", "grep -rn 'a|b' src --include='*.py' | cut -c1-200",
                "cd src && ls && wc -l c.py", "D=src; cat $D/c.py ${D}/c.py", "find . -name '*.py' -not -path './x/*' | sort | uniq -c",
                "tail -n 20 a.txt 2>/dev/null || echo none", "ps aux | grep serve", "lsof -nP -iTCP:8765 -sTCP:LISTEN", "sleep 3; date +%H:%M",
                "git log --oneline -5", "git show HEAD:src/c.py | head", "cat src/*.py", "ls |\n wc -l", "echo --- src; echo -----", "sed -E 's/a(b)/\\1/g' a.txt")

    def test_changes_and_other_programs_are_asked_about(self):
        self.ask("rm a.txt", "ls > out.txt", "ls >> /dev/nullx", "sort -o a.txt b.txt", "sort -oa.txt b.txt", "uniq a.txt b.txt", "uniq [a]*", "uniq a*",
                 "sed -i '' s/a/b/ a.txt", "sed -n 'w out' a.txt", "sed 's/a/b/w out' a.txt", "sed 's/a/b/e' a.txt", "sed -ne 's/a/b/w out' a.txt",
                 "sed '-es/a/b/w out' a.txt", "sed -n 'p\nw out' a.txt", "sed '/[/p;/]/w x/p' a.txt", "find . -delete", "find . -exec rm {} +", "find . -fprint out",
                 "awk '{system($0)}' a.txt", "python3 x.py", "node -e 1", "xargs rm", "env", "printenv", "export A=1", "eval ls", "tee a", "curl https://example.com",
                 "curl -s http://127.0.0.1:8765/", "rg --pre ./x y", "rg -z y", "rg x *", "date 010100002030", "file -C -m x", "ls & rm a.txt", "tail -f a.txt",
                 "jq env a.json", "jq -n '$ENV'", "jq -n input", "ps eww", "ps -E", "ps aux e", "command ls", "./ls", "/tmp/ls", "\\rm a.txt", "")

    def test_nothing_hides_in_the_shell_syntax(self):
        self.ask("echo $(rm a.txt)", "echo `rm a.txt`", 'echo "$(rm a.txt)"', 'echo "`rm a.txt`"', "cat <(rm a.txt)", "ls *(e:'rm a.txt':)", "echo ${(e)X}",
                 "echo $((1))", "echo $X", "PATH=/tmp/x ls", "PATH=/tmp/x; ls", "ls() { rm a.txt; }; ls", "A=1 ls", "for f in a; do rm $f; done", "if ls; then rm a; fi",
                 "{ rm a.txt; }", "(rm a.txt)", "cat <<E\nx\nE", "cat < a.txt", "echo a # '\nrm a.txt #'", "echo 'open", 'echo "open', "ls &&", "ls | | wc", "ls\r rm",
                 "printf %d 'x[$(rm a.txt)]'", "test 'x[$(rm a.txt)]' -eq 1", "echo {a,b}", "A=1; echo \"$A[$(rm a.txt)]\"", "A=; jq $A env", "$'rm' a.txt", "ls;;rm a")

    def test_hidden_places_are_asked_about(self):
        os.symlink(os.path.join(self.home, ".ssh"), os.path.join(self.work, "link"))
        os.symlink(os.path.join(self.home, "Library/Mail"), os.path.join(self.work, "src/mail"))
        self.ask("cat ~/.ssh/id_rsa", "cat ../.ssh/id_rsa", f"cat {self.home}/.s*/id_rsa", "cat link/id_rsa", "ls src/mail", "cat src/m*", "grep -r x ~", "grep -r x ..",
                 "cat /etc/passwd", "ls /", "cd ~ && cat .ssh/id_rsa", "cd ..; cd .ssh; cat id_rsa", "cat ~/Library/Mail/x", "cat .bridge/x", "cat secrets.private.yaml",
                 "cat .g*/config", "cat ~root/x", "cat 'a.txt' ~/.zsh_history", f"cat \"{self.home}/Libr\\\nary/Mail/x\"", "cat src/**/x")

    def test_names_about_secrets(self):
        pathlib.Path(self.work, "secrets_vault.py").write_text("x", encoding="utf-8")
        self.ok("cat secrets_vault.py", "cat ./*.py")
        pathlib.Path(self.work, "my-token.txt").write_text("x", encoding="utf-8")
        self.ask("cat my-token.txt", "cat ./*.txt", "cat server.key")

    def test_later_paths_need_a_folder_change_that_surely_happens(self):
        self.ok("cd src; cat c.py", "cd src && D=.. && cat $D/a.txt")
        self.ask("cd nowhere; ls", "false && cd src; ls", "ls || cd src", "cd src | ls", "ls && cd src && ls", "cd -", "cd", "D=a; D=b; cat $D", "false && D=src; cat $D/c.py",
                 "'D=src'; cat $D/c.py", "\\D=src; cat $D/c.py")

    def test_git_that_could_start_something(self):
        self.ask("git push", "git commit -m x", "git checkout .", "git branch -D x", "git branch new", "git tag v1", "git stash", "git -c core.pager=x log", "git log --output=x",
                 "git log --outp=x", "git diff --ext-diff", "git grep -Ox y", "git --git-dir=/tmp/x log", "git config a b", "git remote add a b", "git fetch", "git diff /etc/passwd a.txt")
        config = pathlib.Path(self.work, ".git/config")
        plain = config.read_text(encoding="utf-8")
        for setting in ("[core]\n\tfsmonitor = ./x", "[core]\n\tpager = ./x", '[diff "a"]\n\ttextconv = ./x', "[include]\n\tpath = x", "[extensions]\n\tpartialClone = o"):
            config.write_text(plain + setting + "\n", encoding="utf-8")
            self.ask("git log -1")
        config.write_text(plain, encoding="utf-8")
        self.ok("git log -1")
        os.makedirs(os.path.join(self.work, ".git/hooks"))
        pathlib.Path(self.work, ".git/hooks/post-index-change").write_text("x", encoding="utf-8")
        self.ask("git log -1")

    def test_git_status_with_a_repository_inside(self):
        repo = os.path.join(self.home, "repo")
        git = lambda *a: subprocess.run(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", *a], check=True, capture_output=True)
        git("init", "-q", repo)
        self.assertTrue(look_only.allowed("git status --short && git diff --stat", repo))
        git("init", "-q", repo + "/inner")
        git("-C", repo + "/inner", "commit", "-q", "--allow-empty", "-m", "x")
        git("-C", repo, "add", "inner")
        self.assertFalse(look_only.allowed("git status --short", repo))
        self.assertTrue(look_only.allowed("git log -1", repo))

    def test_needs_a_known_folder(self):
        for cwd in ("", ".", "/", self.home, os.path.join(self.home, ".ssh")):
            with self.subTest(cwd=cwd):
                self.assertFalse(look_only.allowed("ls", cwd))


if __name__ == "__main__":
    unittest.main()
