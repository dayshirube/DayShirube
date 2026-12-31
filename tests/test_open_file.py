"""Taking a file out of the chat: show it in the file manager, or copy the file itself (tools/open_file.py)."""
import base64
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import open_file


class OpenFileTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.file = Path(self.dir.name) / "it's \"my\" clip.mp4"
        self.file.write_bytes(b"x")

    def test_mac_reveal_selects_the_file(self):
        with mock.patch.object(open_file.sys, "platform", "darwin"), mock.patch.object(open_file.subprocess, "Popen") as run:
            self.assertEqual(open_file.reveal(self.file), self.file.name)
        self.assertEqual(run.call_args.args[0], ["open", "-R", str(self.file)])

    def test_mac_copy_passes_the_path_as_data(self):
        with mock.patch.object(open_file.sys, "platform", "darwin"), mock.patch.object(open_file.subprocess, "run") as run:
            self.assertEqual(open_file.copy_file(self.file), self.file.name)
        argv = run.call_args.args[0]
        self.assertEqual(argv[-1], str(self.file))
        self.assertNotIn(self.file.name, "".join(argv[:-1]))

    def test_a_failed_copy_is_reported(self):
        failed = subprocess.CalledProcessError(1, "osascript")
        with mock.patch.object(open_file.sys, "platform", "darwin"), mock.patch.object(open_file.subprocess, "run", side_effect=failed):
            with self.assertRaises(OSError):
                open_file.copy_file(self.file)

    def test_windows_copy_cannot_be_ended_by_a_quote(self):
        for quote in "'\u2018\u2019\u201a\u201b":
            script = base64.b64decode(open_file.powershell_copy(f"C:\\a{quote}; calc; b.mp4")[-1]).decode("utf-16-le")
            self.assertTrue(script.endswith(f"-LiteralPath 'C:\\a{quote}{quote}; calc; b.mp4'"), script)

    def test_linux_opens_the_folder_and_copies_with_a_clipboard_tool(self):
        with mock.patch.object(open_file.sys, "platform", "linux"), mock.patch.object(open_file, "EXPLORER", "/none"), \
                mock.patch.object(open_file, "POWERSHELL", "/none"), mock.patch.object(open_file.os, "name", "posix"), \
                mock.patch.object(open_file.linux_session, "ensure"), \
                mock.patch.object(open_file.subprocess, "Popen") as run:
            open_file.reveal(self.file)
            self.assertEqual(run.call_args.args[0], ["xdg-open", str(self.file.parent)])
            with mock.patch.object(open_file.shutil, "which", return_value=None), self.assertRaisesRegex(OSError, "xclip"):
                open_file.copy_file(self.file)
            with mock.patch.object(open_file.shutil, "which", side_effect=lambda name: "/bin/" + name), \
                    mock.patch.dict(open_file.os.environ, {"WAYLAND_DISPLAY": "wayland-0"}), \
                    mock.patch.object(open_file.subprocess, "run") as copy:
                self.assertEqual(open_file.copy_file(self.file), self.file.name)
        self.assertEqual(copy.call_args.args[0], ["/bin/wl-copy", "--type", "text/uri-list"])
        self.assertEqual(copy.call_args.kwargs["input"], self.file.resolve().as_uri().encode() + b"\r\n")


if __name__ == "__main__":
    unittest.main()
