"""The WSLg desktop window. The server and its data remain in the Ubuntu distribution."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

from PySide6.QtCore import QLockFile, QSettings, QStandardPaths, QUrl
from PySide6.QtGui import QAction, QIcon, QKeySequence
from PySide6.QtNetwork import QLocalServer, QLocalSocket
from PySide6.QtWebEngineCore import (
    QWebEnginePage,
    QWebEnginePermission,
    QWebEngineProfile,
)
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import QApplication, QFileDialog, QMainWindow, QMessageBox

BUNDLE = Path(__file__).resolve().parent
APP = Path.home() / ".local/share/dayshirube-wsl"
NAME = "DayShirube (WSL)"
PORT = 8765
BASE = f"http://127.0.0.1:{PORT}/"
ENDPOINT = str(APP / "instance.sock")


def start():
    config = json.loads((BUNDLE / "settings.json").read_text(encoding="utf-8"))
    core, workspace = Path(config["core"]), Path(config["workspace"])
    if config["existing"] and not (workspace / "data/profile.yaml").is_file():
        raise RuntimeError("保存済みの作業フォルダが見つかりません。場所を確認してください。")
    if not (workspace / "data/profile.yaml").is_file() and (workspace / ".bridge").exists():
        raise RuntimeError("作業フォルダの設定ファイルを確認してください。")
    # first_run owns setup, port conflict handling and the background server.
    env = dict(os.environ, BRIDGE_HOME=str(workspace))
    for key in ("QT_QPA_PLATFORM", "QTWEBENGINE_CHROMIUM_FLAGS", "LIBGL_ALWAYS_SOFTWARE", "QT_QUICK_BACKEND"):
        env.pop(key, None)
    result = subprocess.run(
        [
            "/usr/bin/python3",
            "-X",
            "utf8",
            str(core / "tools/first_run.py"),
            "--window",
            "--detach",
            "--workspace",
            str(workspace),
            "--port",
            str(PORT),
        ],
        env=env,
        check=False,
        cwd=core,
        capture_output=True,
        text=True,
        timeout=120,
    )
    if result.returncode:
        raise RuntimeError((result.stderr or result.stdout or "起動できませんでした。")[-600:])
    request = urllib.request.Request(BASE + "api/health", headers={"X-Focus": "1"})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=5) as response:
        info = json.loads(response.read(100000))
    for key, path in (("workspace", workspace), ("core", core)):
        if info.get(key) != hashlib.sha256(os.fsencode(path.resolve())).hexdigest():
            raise RuntimeError("ポート 8765 の本体または作業フォルダが違います。")
    return BASE + ("#/start?step=intro" if "#/start?step=intro" in result.stdout else "")


def internal(url):
    return url.scheme() == "http" and url.host() == "127.0.0.1" and url.port() == PORT and not url.userInfo()


def external(url):
    if (
        shutil.which("explorer.exe")
        and url.isValid()
        and url.scheme() in ("http", "https")
        and url.host()
        and not url.userInfo()
    ):
        subprocess.Popen(
            ["explorer.exe", bytes(url.toEncoded()).decode("ascii")],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


class Page(QWebEnginePage):
    def acceptNavigationRequest(self, url, kind, main):
        if not main or internal(url):
            return True
        if kind == self.NavigationType.NavigationTypeLinkClicked:
            external(url)
        return False


class Window(QMainWindow):
    def __init__(self, profile, url):
        super().__init__()
        self.setWindowTitle(NAME)
        self.setWindowIcon(QIcon(str(BUNDLE / "bridge-192.png")))
        self.prefs = QSettings(str(APP / "window.ini"), QSettings.Format.IniFormat)
        geo = self.prefs.value("geometry")
        if not geo or not self.restoreGeometry(geo):
            area = self.screen().availableGeometry()
            self.resize(min(1920, int(area.width() * 0.88)), min(1250, int(area.height() * 0.85)))
            self.move(area.center() - self.rect().center())
        self.view = QWebEngineView(self)
        self.setCentralWidget(self.view)
        self.page = Page(profile, self.view)
        self.view.setPage(self.page)
        self.page.newWindowRequested.connect(self.new_window)
        self.page.permissionRequested.connect(self.permission)
        self.view.loadFinished.connect(self.loaded)
        self.view.setZoomFactor(
            float(self.prefs.value("zoom", 1.25 if self.screen().size().width() >= 3000 else 1))
        )
        self.commands = []
        for label, keys, callback in [
            ("再読み込み", ["Ctrl+R", "F5"], self.view.reload),
            ("拡大", ["Ctrl++", "Ctrl+="], lambda: self.zoom(0.1)),
            ("縮小", ["Ctrl+-"], lambda: self.zoom(-0.1)),
            ("標準の大きさ", ["Ctrl+0"], lambda: self.zoom(0)),
            ("閉じる", ["Ctrl+W"], self.close),
        ]:
            action = QAction(label, self)
            action.setShortcuts([QKeySequence(k) for k in keys])
            action.triggered.connect(callback)
            self.addAction(action)
            self.commands.append(action)
        profile.downloadRequested.connect(self.download)
        self.view.setUrl(QUrl(url))

    def zoom(self, delta):
        self.view.setZoomFactor(max(0.5, min(3, self.view.zoomFactor() + delta)) if delta else 1.0)

    def new_window(self, request):
        url = request.requestedUrl()
        if internal(url):
            self.view.setUrl(url)
        elif request.isUserInitiated():
            external(url)

    def permission(self, request):
        kind = QWebEnginePermission.PermissionType
        names = {
            kind.MediaAudioCapture: "マイク",
            kind.MediaVideoCapture: "カメラ",
            kind.MediaAudioVideoCapture: "カメラとマイク",
            kind.ClipboardReadWrite: "クリップボード",
        }
        label = names.get(request.permissionType())
        if (
            label
            and internal(request.origin())
            and QMessageBox.question(
                self,
                NAME,
                f"{label}の利用を許可しますか？",
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                QMessageBox.StandardButton.No,
            )
            == QMessageBox.StandardButton.Yes
        ):
            request.grant()
        else:
            request.deny()

    def download(self, item):
        folder = Path(QStandardPaths.writableLocation(QStandardPaths.StandardLocation.DownloadLocation))
        filename, _ = QFileDialog.getSaveFileName(
            self, "保存先を選択", str(folder / Path(item.downloadFileName()).name)
        )
        if filename:
            item.setDownloadDirectory(str(Path(filename).parent))
            item.setDownloadFileName(Path(filename).name)
            item.accept()
        else:
            item.cancel()

    def loaded(self, ok):
        if ok:
            self.statusBar().hide()
        else:
            self.statusBar().show()
            self.statusBar().showMessage("画面を読み込めませんでした。Ctrl+R で再読み込みできます。")

    def restore(self):
        if self.isMinimized():
            self.showNormal()
        self.show()
        self.raise_()
        self.activateWindow()
        self.view.setFocus()

    def closeEvent(self, event):
        self.prefs.setValue("geometry", self.saveGeometry())
        self.prefs.setValue("zoom", self.view.zoomFactor())
        self.prefs.sync()
        super().closeEvent(event)


def main():
    app = QApplication([NAME])
    app.setApplicationName(NAME)
    app.setDesktopFileName("com.dayshirube.WSL")
    app.setWindowIcon(QIcon(str(BUNDLE / "bridge-192.png")))
    lock = QLockFile(str(APP / "desktop.lock"))
    lock.setStaleLockTime(0)
    acquired = lock.tryLock()
    peer = QLocalSocket()
    peer.connectToServer(ENDPOINT)
    if peer.waitForConnected(800):
        peer.disconnectFromServer()
        return 0
    if not acquired:
        return 0
    server = QLocalServer()
    server.setSocketOptions(QLocalServer.SocketOption.UserAccessOption)
    QLocalServer.removeServer(ENDPOINT)
    if not server.listen(ENDPOINT):
        raise RuntimeError(server.errorString())
    try:
        url = start()
    except (OSError, RuntimeError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        QMessageBox.warning(None, NAME, str(exc))
        return 1
    profile = QWebEngineProfile("DayShirubeWSL", app)
    profile.setPersistentStoragePath(str(APP / "profile"))
    profile.setHttpCacheType(QWebEngineProfile.HttpCacheType.MemoryHttpCache)
    profile.setHttpAcceptLanguage("ja,en;q=0.7")
    window = Window(profile, url)

    def present():
        while server.hasPendingConnections():
            server.nextPendingConnection().deleteLater()
        window.restore()

    server.newConnection.connect(present)
    window.restore()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
