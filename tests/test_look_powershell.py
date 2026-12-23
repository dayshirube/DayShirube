import os
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tools"))

import look_only  # noqa: E402
import look_powershell  # noqa: E402


class LookPowerShellTest(unittest.TestCase):
    def setUp(self):
        box = tempfile.TemporaryDirectory()
        self.addCleanup(box.cleanup)
        self.home = os.path.realpath(box.name)
        # A home of its own, so the result does not depend on where the tests are.
        for patcher in (patch.dict(os.environ, {"HOME": self.home, "USERPROFILE": self.home}),
                        patch.object(pathlib.Path, "home", lambda: pathlib.Path(self.home))):
            patcher.start()
            self.addCleanup(patcher.stop)
        for name in ("HOMEDRIVE", "HOMEPATH"):
            os.environ.pop(name, None)
        self.work = os.path.join(self.home, "work")
        for folder in ("work/src", "work/.git", "work/kept", "work/links", ".hidden", "AppData"):
            os.makedirs(os.path.join(self.home, folder))
        for name in ("a.txt", "b.txt", "src/c.py", "kept/token.txt", "kept/.dot", "../.hidden/x.txt", "../AppData/x.txt"):
            pathlib.Path(self.work, name).write_text("x\n", encoding="utf-8")
        pathlib.Path(self.work, ".git/config").write_text("[core]\n\tbare = false\n", encoding="utf-8")

    def check(self, expected, commands):
        for command in commands:
            with self.subTest(command=command):
                self.assertIs(look_powershell.allowed(command, self.work), expected)

    def test_looking_passes(self):
        self.check(True, [
            "Get-ChildItem", "gci src -Recurse -Filter *.py", "Get-Content a.txt -TotalCount 20",
            "Get-Content -Path '.\\src\\c.py' | Select-Object -First 5 -Skip 2", "Get-Content a.txt, b.txt", "gc *.txt",
            "Select-String -Path src/*.py -Pattern 'def (\\w+)' -Context 2,3", "gci src -Recurse -Filter *.py | sls 'x'",
            "gci | Where-Object { $_.Length -gt 1MB -and $_.Name -like '*.py' } | Sort-Object Length -Descending | Format-Table Name, Length -AutoSize",
            "gci src -ErrorAction SilentlyContinue 2>$null | foreach { $_.Name }", "Set-Location src; Get-Content c.py", "cd src && gc c.py",
            "Get-Content \"$HOME\\work\\a.txt\"", "gc $env:USERPROFILE/work/a.txt", "gc ~/work/a.txt | Measure-Object -Line",
            "Test-Path a.txt; Get-Location; Get-Date -Format 'yyyy-MM-dd'", "Get-Process -Name node | Select-Object Id, CPU",
            "git log --oneline -5; git log -3", "git log --format=%h -3", "git show HEAD~1:src/c.py", "rg -n 'foo\\(' src",
            "Write-Host 'done'; Write-Output \"---\"", "gc a.txt |\n  select -Last 3", "gc a.txt\r\ngc b.txt",
        ])

    def test_changes_and_programs_ask(self):
        self.check(False, [
            "", "Remove-Item a.txt", "ri a.txt", "Set-Content a.txt x", "gc a.txt > c.txt", "gc a.txt 2> c.txt", "gc a.txt | Out-File c.txt",
            "gc a.txt | Set-Clipboard", "gc a.txt | tee c.txt", "Invoke-WebRequest https://example.com", "iwr example.com", "iex 'gci'",
            "& gci", "& { gci }", ". ./x.ps1", "./x.ps1", "Start-Process x", "gci; rm a.txt", "gci && rm a.txt", "2>&1 rm a.txt",
            "gci | foreach { rm $_ }", "gci | foreach { $_.Delete() }", "gci | foreach Delete", "gci | ForEach-Object -MemberName Delete",
            "gci | ? { $_.Name -eq (rm a.txt) }", "gci | ? { $_.Name -like \"$(rm a.txt)\" }", "gci | ? { rm a.txt }", "gci | where { $_.Name; rm a.txt }",
            "gc $(rm a.txt)", "gc (rm a.txt)", "gc \"$(rm a.txt)\"", "gc @(rm a.txt)", "$x = 1", "[IO.File]::Delete('a')", "if (1) { gci }", "gci &",
        ])

    def test_unclear_words_ask(self):
        self.check(False, [
            "$x", "echo $env:API_KEY", "echo \"$env:API_KEY\"", "gc a.txt # x", "gc a`.txt", "git --% log", "echo --% ,a", "gci -OutVariable x", "gci -Rec",
            "gci -Path:src", "gci -Path:x ,a", "echo -Path:x ,a", "echo a, -x.y", "git log -S.b", "echo \u2019; rm a.txt; echo \u2019", "echo \u2018a\u2019",
            "gci \u2013Recurse", "echo \u201cx\u201d", "echo 'a'b", "echo a'b'", "echo 'a", "echo \"a", "gc 'a.txt'.Length", "gci |", "| gci", "gci ,", ", gci", "gci;; gci",
        ])

    def test_objects_with_more_in_them_ask(self):
        self.check(False, [
            "Get-Process | select *", "Get-Process | select CommandLine", "gps | select -ExpandProperty StartInfo", "Get-Command git", "Get-Variable",
            "gci env:", "gc env:API_KEY", "Format-Table x", "gc a.txt -Wait", "gc a.txt -Stream x", "gc", "sls x", "gc a.txt | gc", "gci | gc",
            "echo a.txt | gci", "gci | git log", "Get-Date -Date 1",
        ])

    def test_places_that_are_not_shown(self):
        self.check(False, [
            "gc ~/.hidden/x.txt", "gc ../.hidden/x.txt", "gc ..\\.hidden\\x.txt", "gc \"$HOME/.hidden/x.txt\"", "gci ~", "gci ..", "gci ../*", "gc /etc/hosts",
            "gc ../AppData/x.txt", "gc kept/token.txt", "gc kept/.dot", "gc kept/*", "gc -LiteralPath kept/token.txt", "gc *pt/*", "gc a.txt, kept/token.txt",
            "sls x kept/token.txt", "gc //server/share/x", "gc \\\\server\\share\\x", "gc FileSystem::/etc/hosts", "gc a.txt:stream", "cd ..; gc .hidden/x.txt",
            "cd ~/.hidden; gc x.txt", "cd nowhere; gc a.txt", "cd src || cd kept; gc x", "cd src | gc c.py", "cd -", "cd s*", "cd kept; gc token.txt",
            "git diff ../.hidden/x.txt a.txt", "git -C ../.hidden log", "rg x ../.hidden", "rg x ~/.hidden", "gc [k]ept/token.txt", "gc a.tx[t]",
        ])

    def test_files_handed_to_a_search_are_checked(self):
        self.check(False, ["gci kept -Recurse -Filter *.txt | sls x", "gci -Recurse | sls x", "gci -Recurse -Filter tok* | sls x", "gci src -Force | sls x"])
        self.check(True, ["gci -Recurse -Include *.py, *.md | sls x", "gci -Recurse -Filter *.txt"])
        if os.name != "nt":
            os.symlink(os.path.join(self.home, ".hidden/x.txt"), os.path.join(self.work, "links/z.py"))
            self.check(False, ["gci -Recurse -Filter *.py | sls x", "gci links | sls x", "gc links/z.py", "gc links/*", "sls x links/*.py"])

    @unittest.skipIf(os.name == "nt", "these are aliases there")
    def test_programs_that_share_a_name_with_an_alias(self):
        self.check(False, ["ls", "cat a.txt", "gc a.txt | sort", "ps"])

    def test_windows_spelling(self):
        def shown(path):
            return look_only._shown(path, r"C:\Users\Me", "", windows=True)
        for path in (r"C:\Users\Me\work\a.txt", r"c:\users\me\Work\a.txt", "C:/Users/Me/work/a.txt"):
            self.assertTrue(shown(path), path)
        for path in (r"C:\Users\Me", "C:\\", r"C:\Users\Me\APPDATA\Local\x", r"C:\Users\Me\work\.DOT", r"C:\Users\Me\.hidden\x", r"C:\Users\Other\x", r"D:\x",
                     r"C:\Users\Me\a.txt:s", r"C:\Users\Mean\x", r"\\server\share\x", r"\\?\C:\Users\Me\a.txt"):
            self.assertFalse(shown(path), path)


if __name__ == "__main__":
    unittest.main()
