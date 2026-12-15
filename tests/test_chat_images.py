"""チャットに表示できるワークスペースのプレビュー画像を確認する。"""
import base64
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_media


class ChatImages(unittest.TestCase):
    PNG = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    )

    def test_reply_snapshot_from_generated_subdirectory(self):
        with tempfile.TemporaryDirectory() as tmp:
            workspace = Path(tmp) / 'workspace'
            images = workspace / 'data' / 'chat_logs' / 'images'
            capture = workspace / '.bridge' / 'capture' / 'screen.png'
            capture.parent.mkdir(parents=True)
            capture.write_bytes(self.PNG)
            reply = f'![screen]({capture})'
            saved = chat_media.keep_reply_images(reply, images, 'message')
            self.assertNotEqual(saved, reply)
            self.assertEqual(next(images.iterdir()).read_bytes(), self.PNG)
            private = capture.parent / 'screen.private.png'
            private.write_bytes(self.PNG)
            self.assertEqual(chat_media.keep_reply_images(f'![x]({private})', images, 'private'), f'![x]({private})')

    def test_reply_snapshot_survives_source_deletion_and_is_scoped_to_message(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            scratch = root / "scratch"
            scratch.mkdir()
            images = root / "workspace" / "data" / "chat_logs" / "images"
            capture = scratch / "結果 1.PNG"
            capture.write_bytes(self.PNG)
            reply = f'![結果](<{capture}> "画面")'

            with (patch.object(chat_media.tempfile, "gettempdir", return_value=str(scratch)),
                  patch.object(chat_media, "SHARED_TEMP_DIR", scratch)):
                saved_reply = chat_media.keep_reply_images(reply, images, "first")
                self.assertNotEqual(saved_reply, reply)
                self.assertIn(images.as_posix(), saved_reply)
                self.assertTrue(saved_reply.endswith(' "画面")'))
                self.assertEqual([p.read_bytes() for p in images.iterdir()], [self.PNG])
                capture.unlink()
                self.assertEqual(chat_media.keep_reply_images(reply, images, "first"), saved_reply)
                self.assertEqual(chat_media.keep_reply_images(reply, images, "second"), reply)
                capture.write_bytes(self.PNG)
                self.assertNotEqual(chat_media.keep_reply_images(reply, images, "second"), saved_reply)

    def test_reply_images_leave_existing_links_and_ineligible_files_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            scratch = root / "scratch"
            scratch.mkdir()
            outside = root / "outside.png"
            outside.write_bytes(self.PNG)
            alias = scratch / "alias.png"
            alias.symlink_to(outside)
            invalid = scratch / "invalid.png"
            invalid.write_bytes(b"not a PNG")
            private = scratch / "capture.private.png"
            private.write_bytes(self.PNG)
            valid = scratch / "capture.png"
            valid.write_bytes(self.PNG)
            images = root / "workspace" / "images"
            reply = "\n\n".join([
                f"![通常]({outside})", f"![別の場所への参照]({alias})", f"![壊れた画像]({invalid})",
                f"![非公開]({private})", f"`![コード例]({valid})`", f"```md\n![コード例]({valid})\n```",
                "![](https://example.test/image.png)", "![](./relative.png)",
            ])
            with (patch.object(chat_media.tempfile, "gettempdir", return_value=str(scratch)),
                  patch.object(chat_media, "SHARED_TEMP_DIR", scratch)):
                self.assertEqual(chat_media.keep_reply_images(reply, images, "test"), reply)
            self.assertFalse(images.exists())

    def test_workspace_preview(self):
        with tempfile.TemporaryDirectory() as tmp:
            workspace = Path(tmp).resolve()
            generated = workspace / ".bridge"
            generated.mkdir()
            preview = generated / "週の画面.PNG"
            preview.touch()
            self.assertEqual(chat_media.workspace_preview_path(str(preview), generated), preview)

            nested = generated / "icons"
            nested.mkdir()
            for path in (generated / "diagram.svg", generated / ".hidden.png", generated / "a.private.png",
                         nested / "icon.png", workspace / "other.png"):
                path.touch()
                with self.subTest(path=path):
                    self.assertIsNone(chat_media.workspace_preview_path(str(path), generated))
            alias = generated / "alias.png"
            alias.symlink_to(nested / "icon.png")
            self.assertIsNone(chat_media.workspace_preview_path(str(alias), generated))
            self.assertIsNone(chat_media.workspace_preview_path(str(generated / "missing.png"), generated))

    def test_video_preview_uses_its_own_extensions(self):
        with tempfile.TemporaryDirectory() as tmp:
            generated = Path(tmp).resolve()
            video = generated / "clip one.WEBM"
            video.touch()
            private = generated / "clip.private.mp4"
            private.touch()
            self.assertIsNone(chat_media.workspace_preview_path(str(video), generated))
            self.assertEqual(chat_media.workspace_preview_path(str(video), generated, chat_media.VIDEO_MIME), video)
            self.assertIsNone(chat_media.workspace_preview_path(str(private), generated, chat_media.VIDEO_MIME))

    def test_video_range_for_playback_and_seeking(self):
        for header, expected in [("bytes=0-1", (0, 1)), ("bytes=4-", (4, 9)),
                                 ("bytes=-3", (7, 9)), ("bytes=8-20", (8, 9)), ("", None)]:
            with self.subTest(header=header):
                self.assertEqual(chat_media.video_range(header, 10), expected)
        for header in ("bytes=10-", "bytes=4-3", "bytes=-0"):
            with self.subTest(header=header), self.assertRaises(ValueError):
                chat_media.video_range(header, 10)
