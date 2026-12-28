#!/usr/bin/env python3
"""ダブルクリックで DayShirube を始める。

  python3 tools/first_run.py [--workspace <パス>] [--port 8765] [--no-open] [--detach] [--window]
  python3 <DayShirube.app>/Contents/Resources/bridge/tools/first_run.py --from-app   DayShirube.app から（tools/mac_app.py が作る）

--from-app: アプリの中の本体を ~/Library/Application Support/DayShirube/bridge に写し（無いか、アプリのほうが新しい版のとき）、
            そこから --detach で起動する。アプリは署名で中身を変えられないため、書き換わる本体はアプリの外に置く。
            うまくいかないときは、ターミナルの代わりにダイアログで知らせる。
--detach:   serve を裏で動かしたまま終わる（Mac は現在の GUI セッションの LaunchAgent。ログは <ワークスペース>/.bridge/serve.log）。
--desktop: Windows の DayShirube.exe 用。serve の応答を確認し、ブラウザを開かず URL を渡す。
--window:  Mac の DayShirube.app の窓用。ブラウザを開かず、serve の応答を確認して DAYSHIRUBE_READY=<URL> を標準出力に出して終わる。

1. PyYAML が無ければ ~/.config/bridge/python に入れる（pip --target。OS の Python を汚さない）
2. ワークスペースを決める: BRIDGE_HOME → ~/.config/bridge/home → 無ければ ~/DayShirube を作る（tools/setup.py）
3. 編集モード（tasks.py serve）を起動し、初回はようこそ画面（#/start?step=intro）を開く
   同じワークスペースの serve が既に動いていれば、開くだけ。この窓を閉じると serve も止まる。
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
CFG = Path.home() / ".config" / "bridge"
PYLIB = CFG / "python"            # PyYAML などを入れる場所（Bridge.command も PYTHONPATH に足す）
PYYAML_REQ = Path(__file__).resolve().parent / "requirements-pyyaml.txt"   # PyYAML の版と SHA-256（固定）
DEFAULT_WS = Path.home() / "DayShirube"
APP_CORE = Path.home() / "Library" / "Application Support" / "DayShirube" / "bridge"   # DayShirube.app が本体を置く場所


def say(msg: str) -> None:
    print(msg, flush=True)


def ensure_yaml(env: dict, creationflags: int) -> None:
    """PyYAML が読めるようにする。無ければ PYLIB に入れ、子の環境の PYTHONPATH に足す。"""
    env["PYTHONPATH"] = os.pathsep.join(x for x in (str(PYLIB), env.get("PYTHONPATH", "")) if x)
    probe = [sys.executable, "-c", "import yaml"]
    if subprocess.run(probe, env=env, capture_output=True, creationflags=creationflags).returncode == 0:
        return
    say("必要な部品（PyYAML）を入れています…")
    PYLIB.mkdir(parents=True, exist_ok=True)
    # 版とハッシュを固定して入れる（その時点の最新を入れない。上げるのは requirements-pyyaml.txt を直したときだけ）
    r = subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
                        "--require-hashes", "--only-binary", ":all:", "--no-deps",
                        "--target", str(PYLIB), "-r", str(PYYAML_REQ)], env=env, creationflags=creationflags)
    if r.returncode != 0 or subprocess.run(probe, env=env, capture_output=True, creationflags=creationflags).returncode != 0:
        raise SystemExit("PyYAML を入れられませんでした。ネットにつながっているか確かめて、もう一度開いてください。\n"
                         f"（手で入れるとき: {sys.executable} -m pip install --require-hashes --target {PYLIB} -r {PYYAML_REQ}）")


def is_workspace(p: Path) -> bool:
    return (p / "data" / "profile.yaml").is_file()


def find_workspace(arg: str | None) -> Path | None:
    for v in (arg, os.environ.get("BRIDGE_HOME")):
        if v:
            return Path(v).expanduser().resolve()
    try:
        v = (CFG / "home").read_text(encoding="utf-8").strip()
    except OSError:
        v = ""
    if v and is_workspace(Path(v).expanduser()):
        return Path(v).expanduser().resolve()
    return None


def hidden_console() -> dict:
    """Windows の Git などにも同じ隠れたコンソールを引き継がせる。"""
    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = subprocess.SW_HIDE
    return {"creationflags": subprocess.CREATE_NEW_CONSOLE, "startupinfo": startup}


def create_workspace(ws: Path, env: dict, *, desktop: bool, window: bool, keep_default: bool) -> None:
    if ws.exists() and any(ws.iterdir()) and not is_workspace(ws):
        raise SystemExit(f"{ws} は DayShirube 以外のファイルがあるので使えません。--workspace <空のフォルダ> で場所を指定してください。")
    say(f"データのフォルダ（ワークスペース）を作ります: {ws}")
    args = [sys.executable, "-X", "utf8", str(APP / "tools" / "setup.py"), str(ws)]
    if keep_default:
        args.append("--keep-default")
    if sys.platform == "darwin" and not window:
        args.append("--mac-launcher")
    r = subprocess.run(args, env=env, **(hidden_console() if desktop else {}))
    if r.returncode != 0 or not is_workspace(ws):
        raise SystemExit("ワークスペースを作れませんでした（上のメッセージを見てください）")


def desktop_workspace_default() -> Path:
    location = os.environ.get("BRIDGE_WINDOWS_WORKSPACE_DEFAULT")
    if location and not is_workspace(DEFAULT_WS):
        return Path(location)
    return DEFAULT_WS


def check_store_workspace(ws: Path) -> None:
    """Windows keeps new AppData files of a Store app in a private folder and deletes them on uninstall."""
    target = os.path.normcase(ws.resolve())
    for name in ("LOCALAPPDATA", "APPDATA"):
        folder = os.environ.get(name)
        if folder and Path(target).is_relative_to(os.path.normcase(Path(folder).resolve())):
            raise SystemExit(
                f"データが AppData の中にあります: {ws}\n"
                f"Microsoft Store 版では、アンインストールするとデータが消えるおそれがあるため開けません。"
                f"DayShirube をすべて終了し、このフォルダを {DEFAULT_WS} に移してから開き直してください。\n\n"
                f"Your data is inside AppData: {ws}\n"
                f"The Microsoft Store version cannot keep it safe there. Exit every DayShirube, move this folder to "
                f"{DEFAULT_WS}, then open DayShirube again.")


def serving_root(port: int, ws: Path | None = None) -> str | None:
    """port で動いている serve のワークスペース（data.js の "root"）。動いていなければ None、別のアプリなら ""。
    ws を渡すと、先に /api/health のワークスペースの印（パスの SHA-256）と比べる（data.js は大きくなるので読まずに済ませる）"""
    if ws is not None:
        import hashlib
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{port}/api/health", headers={"X-Focus": "1"})
            with urllib.request.urlopen(req, timeout=2) as r:
                if json.loads(r.read(100_000)).get("workspace") == hashlib.sha256(os.fsencode(ws.resolve())).hexdigest():
                    return str(ws)
        except Exception:
            pass
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/data.js", timeout=3) as r:
            body = r.read().decode("utf-8", "replace")   # "root" は後ろのほうにある（ワークスペースが育つと 1MB を超える）
    except Exception:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=1)
            return ""
        except Exception:
            return None
    import re
    m = re.search(r'"root":\s*("(?:\\.|[^"\\])*")', body)
    return json.loads(m.group(1)) if m else ""


def desktop_server(ws: Path, port_file: Path) -> tuple[int, str | None]:
    """既に開いた同じワークスペースを優先し、WSL などと競合するときは空きポートを使う。"""
    import socket

    try:
        last_port = int(port_file.read_text(encoding="ascii").strip())
    except (ValueError, OSError):
        last_port = 8765
    if 1 <= last_port <= 65535 and last_port != 8765 and serving_root(last_port, ws) == str(ws):
        return last_port, str(ws)

    for port in (8765, 0):  # 0 は Windows に空きポートを選んでもらう
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            try:
                probe.bind(("127.0.0.1", port))
            except OSError:
                if port == 0:
                    raise
            else:
                return probe.getsockname()[1], None
        if serving_root(port, ws) == str(ws):
            return port, str(ws)


def open_browser(url: str) -> None:
    if sys.platform == "win32":
        os.startfile(url)
    elif sys.platform == "darwin":
        subprocess.run(["/usr/bin/open", url], check=False)
    elif "microsoft" in os.uname().release.lower():   # WSL: Windows の既定のブラウザ
        subprocess.run(["cmd.exe", "/d", "/c", "start", "", url], check=False, cwd="/mnt/c")
    else:
        import webbrowser
        webbrowser.open(url)


def _version(core: Path) -> tuple:
    try:
        return tuple(int(x) for x in (core / "VERSION").read_text(encoding="utf-8").strip().split("."))
    except (OSError, ValueError):
        return ()


def install_core(src: Path, dst: Path = APP_CORE) -> Path:
    """アプリの中の本体（src）を dst に写す。dst が無いか、src のほうが新しい版のときだけ。前の本体は消す（データはワークスペース側）。"""
    if dst.is_dir() and _version(dst) >= _version(src):
        return dst
    import shutil
    say(f"DayShirube {'.'.join(map(str, _version(src)))} を用意しています…")
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp, old = dst.with_name(dst.name + ".new"), dst.with_name(dst.name + ".old")
    shutil.rmtree(tmp, ignore_errors=True)
    shutil.rmtree(old, ignore_errors=True)
    shutil.copytree(src, tmp, symlinks=True, ignore=shutil.ignore_patterns("__pycache__"))
    if dst.exists():
        try:   # a newer app was put in by hand: keep a copy of files edited inside the old core
            import core_edits
            if (ws := find_workspace(None)) and is_workspace(ws):
                core_edits.save(dst, ws)
        except Exception as ex:
            say(f"Could not keep a copy of the edited core files: {ex}")
        dst.rename(old)
    tmp.rename(dst)
    shutil.rmtree(old, ignore_errors=True)
    return dst


def alert(msg: str) -> None:
    """アプリから起動したとき（ターミナルが無い）のお知らせ。--window のときは、アプリの窓が見せるので標準出力に1行で渡す。"""
    if "--window" in sys.argv:
        say("DAYSHIRUBE_ERROR=" + json.dumps(msg, ensure_ascii=False))
        return
    script = 'on run argv\ndisplay dialog (item 1 of argv) with title "DayShirube" buttons {"OK"} default button 1 with icon caution\nend run'
    subprocess.run(["/usr/bin/osascript", "-e", script, msg], check=False)


def main(argv: list[str]) -> int:
    if "--from-app" in argv:
        try:
            core = install_core(APP)
            rest = [a for a in argv if a != "--from-app"]
            os.environ.pop("PYTHONDONTWRITEBYTECODE", None)   # アプリの中には書かない、写した本体では .pyc を使ってよい
            os.execv(sys.executable, [sys.executable, str(core / "tools" / "first_run.py"), *rest, "--detach", "--app"])
        except SystemExit as ex:
            alert(str(ex.code)); return 1
        except Exception as ex:   # 予想外のことも、黙って終わらずに知らせる
            alert(f"DayShirube を開けませんでした: {ex}"); return 1
    if "--app" in argv:
        try:
            return _main(argv)
        except SystemExit as ex:
            if ex.code not in (None, 0):
                alert(str(ex.code)); return 1
            return 0
    if sys.platform == "win32" and "--desktop" in argv:
        from file_lock import exclusive
        with exclusive(CFG / "desktop-start.lock"):
            return _main(argv)
    return _main(argv)


def wait_for_predecessor(pid: int, port: int) -> None:
    """引き継ぎ先は、古い serve が閉じてからポートを開く。"""
    if pid <= 1:
        raise SystemExit("引き継ぐ DayShirube のプロセスが不正です")
    for _ in range(80):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        # 同じ LaunchAgent を後日に起動したとき、再利用された PID を待たない。
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.25):
                pass
        except ConnectionRefusedError:
            return
        except TimeoutError:
            pass
        time.sleep(0.25)
    raise SystemExit("前の DayShirube が終了しなかったため、再起動できませんでした")


def _main(argv: list[str]) -> int:
    def opt(name: str) -> str | None:
        return argv[argv.index(name) + 1] if name in argv and argv.index(name) + 1 < len(argv) else None
    port_arg = opt("--port")
    port = int(port_arg or 8765)
    windows = sys.platform == "win32"
    desktop = windows and "--desktop" in argv
    managed = desktop and "--managed" in argv
    creationflags = subprocess.CREATE_NO_WINDOW if desktop else 0
    window = "--window" in argv   # DayShirube.app が自分の窓で開く。ブラウザは開かず、アドレスを DAYSHIRUBE_READY= で知らせる
    browser = not desktop and not window and "--no-open" not in argv
    if previous_pid := opt("--wait-for-pid"):
        wait_for_predecessor(int(previous_pid), port)
    if ".app/Contents/Resources/python-" in sys.executable:   # DayShirube.app の同梱の Python で動いている → AI の python3 もこれに向ける
        import python_shim
        say(python_shim.ensure(sys.executable))
    env = dict(os.environ)
    if windows:
        env["PYTHONUTF8"] = "1"   # serve から呼ぶ tasks.py なども UTF-8 で出力させる（既定の cp932 だと読み取りで落ちる）
    else:
        env["PATH"] = os.pathsep.join([str(Path.home() / ".local" / "bin"), "/opt/homebrew/bin", "/usr/local/bin", env.get("PATH", "")])
    import node_runtime
    env["PATH"] = node_runtime.with_path(env.get("PATH", ""))   # the packs and the AI find the Node.js inside the app
    ensure_yaml(env, creationflags)
    workspace_arg = opt("--workspace")
    ws = find_workspace(workspace_arg)
    if desktop and ws is None:
        ws = desktop_workspace_default()
    if desktop and os.environ.get("BRIDGE_WINDOWS_WORKSPACE_DEFAULT"):
        install = APP.parent.resolve()
        if ws == install or install in ws.resolve().parents:
            raise SystemExit("インストール先の外にあるワークスペースを指定してください。\nSelect a workspace outside the installation directory.")
    from windows_host import STORE
    if desktop and STORE:
        check_store_workspace(ws)
    fresh = ws is None or not is_workspace(ws)
    if fresh:
        ws = (ws or DEFAULT_WS).expanduser().resolve()
    port_file = ws / ".bridge" / "desktop-port" if desktop and port_arg is None else None
    if port_file is not None:
        port, root = desktop_server(ws, port_file)
    else:
        root = serving_root(port, ws)
    if root is not None and root != str(ws):
        raise SystemExit(f"ポート {port} は別のアプリ（か別のワークスペースの DayShirube）が使っています。止めてから開き直してください。")
    if fresh:
        keep_default = sys.platform == "darwin" and bool(workspace_arg or os.environ.get("BRIDGE_HOME"))
        create_workspace(ws, env, desktop=desktop, window=window, keep_default=keep_default)
    env["BRIDGE_HOME"] = str(ws)
    url = f"http://localhost:{port}/" + ("#/start?step=intro" if fresh else "")
    if root == str(ws):
        say("DayShirube は動いています。" + ("ブラウザで開きます。" if browser else ""))
        if desktop or window:
            say(f"DAYSHIRUBE_READY={url}")
        if browser:
            open_browser(url)
        return 0
    (ws / ".bridge").mkdir(exist_ok=True)
    say(f"DayShirube を起動します（データ: {ws}）")
    detach = desktop or "--detach" in argv
    if managed:
        env["BRIDGE_WINDOWS_DESKTOP_MANAGED"] = "1"
        env["BRIDGE_AUTORELOAD"] = "0"
    log_path = ws / ".bridge" / "serve.log"
    proc = None
    if detach and sys.platform == "darwin":
        import autostart_mac
        try:
            autostart_mac.start_session(ws, port, env)
        except (ValueError, OSError, subprocess.TimeoutExpired) as ex:
            raise SystemExit(str(ex)) from ex
    else:
        # Windows のログでも日本語を読めるよう、子プロセスに UTF-8 モードを指定する。
        args = [sys.executable, "-X", "utf8", str(APP / "tools" / "tasks.py"), "serve", str(port)]
        process_options = hidden_console() if desktop else {}
        if windows and detach and not desktop:
            process_options["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
        if managed and log_path.is_file() and log_path.stat().st_size >= 5 * 1024 * 1024:
            log_path.replace(log_path.with_suffix(".log.1"))
        log = log_path.open("ab") if detach else None
        try:
            proc = subprocess.Popen(args, cwd=str(ws), env=env, stdout=log, stderr=log,
                                    stdin=sys.stdin if managed else subprocess.DEVNULL if detach else None,
                                    start_new_session=detach and not windows,
                                    **process_options)
        finally:
            if log:
                log.close()
    for _ in range(120):
        if proc is not None and proc.poll() is not None:
            raise SystemExit(f"DayShirube を起動できませんでした（ログ: {log_path}）" if detach else proc.returncode or 1)
        if serving_root(port, ws) == str(ws):
            break
        time.sleep(0.25)
    else:
        if proc is not None:
            proc.terminate()
            proc.wait()
        detail = f"（ログ: {log_path}）" if detach else ""
        raise SystemExit(f"ポート {port} で DayShirube の起動を確認できませんでした{detail}")
    if desktop:
        if port_file is not None:
            port_file.write_text(f"{port}\n", encoding="ascii")
        if managed:
            say("DAYSHIRUBE_OWNED=1")
        say(f"DAYSHIRUBE_READY={url}")
        return proc.wait() if managed else 0
    if window:
        say(f"DAYSHIRUBE_READY={url}")
        return 0
    if browser:
        open_browser(url)
    if detach:
        say(f"開きました: {url}（裏で動いています。ログ: {log_path}）")
        return 0
    say(f"起動しました: {url}" if "--no-open" in argv else f"開きました: {url}\nこの窓を閉じると DayShirube も止まります（使っている間は開いたままに）。")
    try:
        return proc.wait()
    except KeyboardInterrupt:
        proc.terminate()
        return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
