"""PC の状態の「アプリ別」（macOS）: 動いているアプリ（Dock に出るもの）ごとに、中のプロセス（ヘルパーなど）を足したメモリ・CPU と、終了。

- 動いているアプリは lsappinfo（管理者の権限・許可は要らない）。プロセスがどのアプリのものかは、実行ファイルのパスのいちばん外側の .app で決める。
- 終了は NSRunningApplication の terminate（Dock の「終了」と同じ。強制終了ではない）。保存していない内容があれば、アプリが確認を出す。
  ほかのアプリを操作する許可（オートメーション）は要らない。
- 終了できないもの: Finder など macOS の仕組みの一部（/System/Library/CoreServices/）、Bridge 自身の親（serve を動かしているターミナルなど。止めると Bridge も止まる）。
- 終了は、今動いているアプリの一覧にあるパスだけを受け付ける（画面から任意のパスは渡せない）。
"""
from __future__ import annotations

import os
import re
import subprocess

APP_RE = re.compile(r"^(.*?\.app)(/|$)")   # いちばん外側の .app


def _run(*args: str, timeout: int = 10, stdin: str | None = None) -> str:
    return subprocess.run(args, input=stdin, check=True, capture_output=True, timeout=timeout,
                          encoding="utf-8", errors="replace", env={**os.environ, "LC_ALL": "C"}).stdout


def foreground_apps() -> dict[str, str]:
    """{アプリのパス: 表示名}（Dock に出る、ふつうのアプリだけ）"""
    out, name, path = {}, None, None
    for line in _run("/usr/bin/lsappinfo", "list").splitlines():
        m = re.match(r'\s*\d+\) "(.*)" ASN:', line)
        if m:
            name, path = m[1], None
            continue
        m = re.match(r'\s*bundle path="(.*)"', line)
        if m:
            path = m[1]
            continue
        if path and 'type="Foreground"' in line:
            out[path] = name or os.path.basename(path)[:-4]
    return out


def _procs() -> dict[int, tuple[int, str]]:
    """{pid: (ppid, 実行ファイルのパス)}"""
    out = {}
    for line in _run("/bin/ps", "-axo", "pid=,ppid=,comm=").splitlines():
        m = re.match(r"\s*(\d+)\s+(\d+)\s+(.*)", line)
        if m:
            out[int(m[1])] = (int(m[2]), m[3].strip())
    return out


def _app_of(exe: str) -> str | None:
    m = APP_RE.match(exe)
    return m[1] if m else None


def _protected(procs: dict[int, tuple[int, str]]) -> set[str]:
    """終了させてはいけないアプリ: Bridge（このプロセス）の親たち"""
    out, pid, seen = set(), os.getpid(), set()
    while pid in procs and pid not in seen:
        seen.add(pid)
        app = _app_of(procs[pid][1])
        if app:
            out.add(app)
        pid = procs[pid][0]
    return out


def _can_quit(path: str, protected: set[str]) -> str:
    """終了できないわけ（できるなら空）"""
    if "/System/Library/CoreServices/" in path:   # Finder・Dock など（ミュージック・Safari などふつうのアプリは終了できる）
        return "macOS の仕組みの一部"
    if path in protected:
        return "Bridge を動かしているアプリ（終了すると Bridge も止まる）"
    return ""


def by_app(rows: list[dict]) -> list[dict]:
    """rows: top で測ったプロセス [{pid, cpu, mem(MB)}] → アプリごとの合計（メモリの多い順）"""
    apps = foreground_apps()
    procs = _procs()
    protected = _protected(procs)
    acc: dict[str, dict] = {}
    for r in rows:
        app = _app_of(procs.get(r["pid"], (0, ""))[1])
        if app not in apps:
            continue
        a = acc.setdefault(app, {"n": apps[app], "path": app, "v": 0.0, "cpu": 0.0, "c": 0})
        a["v"] += r["mem"]
        a["cpu"] += r["cpu"]
        a["c"] += 1
    out = []
    for a in sorted(acc.values(), key=lambda a: -a["v"]):
        why = _can_quit(a["path"], protected)
        out.append({**a, "v": round(a["v"]), "cpu": round(a["cpu"], 1), "quit": not why, **({"why": why} if why else {})})
    return out


QUIT_JS = """
function run() {
  ObjC.import("AppKit");
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const path = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
  const apps = $.NSWorkspace.sharedWorkspace.runningApplications.js.filter((a) => a.bundleURL.js && ObjC.unwrap(a.bundleURL.path) === path);
  if (!apps.length) return "none";
  return apps.every((a) => a.terminate) ? "ok" : "refused";
}
"""


def quit_app(path: str) -> str:
    """アプリを終了する（Dock の「終了」と同じ）。返す: アプリの表示名"""
    apps = foreground_apps()
    if path not in apps:
        raise ValueError("そのアプリは今動いていません（「取り直す」で一覧を読み直してください）")
    why = _can_quit(path, _protected(_procs()))
    if why:
        raise ValueError(f"{apps[path]} は画面から終了できません（{why}）")
    r = _run("/usr/bin/osascript", "-l", "JavaScript", "-e", QUIT_JS, stdin=path).strip()
    if r == "none":
        raise ValueError(f"{apps[path]} が見つかりませんでした（もう終了したかもしれません）")
    if r != "ok":
        raise ValueError(f"{apps[path]} が終了を受け付けませんでした。アプリの画面を確かめてください")
    return apps[path]
