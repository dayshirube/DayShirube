"""フォルダを選ぶ画面（tools/folder_pick.py）: Windows ではエクスプローラーと同じ「フォルダーの選択」を準備できる。
画面は出さない（dry）。PowerShell の無い PC では飛ばす。"""
from pathlib import Path
import shutil
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import folder_pick


def _powershell() -> str | None:
    if sys.platform == "win32":
        return shutil.which("powershell.exe")
    return folder_pick.POWERSHELL if folder_pick._wsl() and Path(folder_pick.POWERSHELL).exists() else None


class WindowsDialog(unittest.TestCase):
    def test_script_uses_modern_picker_and_quotes_values(self):
        s = folder_pick.windows_script("C:\\Users\\it's", "選んでください", dry=True)
        self.assertIn("FileOpenDialog", s)
        self.assertNotIn("FolderBrowserDialog", s)
        self.assertIn("'C:\\Users\\it''s'", s)   # PowerShell の単一引用符の中は '' で表す
        self.assertTrue(s.endswith("$true)"))

    @unittest.skipUnless(_powershell(), "PowerShell の無い PC")
    def test_dialog_can_be_prepared_on_windows(self):
        r = subprocess.run([_powershell(), "-NoProfile", "-STA", "-Command", folder_pick.windows_script("", "試験", dry=True)],
                           capture_output=True, timeout=120)
        self.assertEqual(r.stdout.decode("utf-8", "replace").strip(), "ready", r.stderr.decode("utf-8", "replace")[-400:])


if __name__ == "__main__":
    unittest.main()
