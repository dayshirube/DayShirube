"""フォルダを選ぶ: OS のフォルダ選択画面と、よく使う場所（クラウドの同期フォルダを含む）の候補。

資料庫を足すときに、パスを手で入れなくて済むようにする（tools/parts/18_serve.py の /api/folders から呼ぶ）。
- pick(): macOS は osascript の choose folder、WSL・Windows は PowerShell からエクスプローラーと同じ「フォルダーの選択」、Linux は zenity か kdialog。
  閉じた（キャンセル）ときは ""。選ぶ画面を出せない環境では RuntimeError（画面はパスの入力に戻る）。
- places(): 書類・デスクトップ・ダウンロードと、OneDrive・Google ドライブ・Dropbox・Box・iCloud Drive の同期フォルダ。
  クラウドの中身は、各サービスのアプリが PC に同期しているものだけ読める（API にはつながない）。
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import linux_session

TIMEOUT = 600   # 選ぶ画面を開いたまま放置されたら閉じる（秒）
POWERSHELL = "/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe"   # サービス起動時は PATH に無いため絶対パス


def _wsl() -> bool:
    return bool(os.environ.get("WSL_DISTRO_NAME")) or (hasattr(os, "uname") and "microsoft" in os.uname().release.lower())


def _ps_quote(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def _as_quote(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def pick(start: str = "", prompt: str = "資料庫にするフォルダを選んでください") -> str:
    """OS のフォルダ選択画面を出し、選んだフォルダの絶対パスを返す。キャンセルは ""。"""
    start = start if start and Path(start).is_dir() else ""
    if sys.platform == "darwin":
        loc = f" default location (POSIX file {_as_quote(start)})" if start else ""
        script = (f"activate\ntry\nset f to choose folder with prompt {_as_quote(prompt)}{loc}\nreturn POSIX path of f\n"
                  "on error number -128\nreturn \"\"\nend try")
        # 選ぶ画面を手前に出すため、System Events（自動操作の許可が要る）ではなく osascript 自身を前に出して開く
        r = subprocess.run(["/usr/bin/osascript", "-e", script], capture_output=True, text=True, timeout=TIMEOUT)
        if r.returncode:
            raise RuntimeError(r.stderr.strip() or "フォルダを選ぶ画面を開けませんでした")
        return r.stdout.strip().rstrip("/") or ""
    if _wsl() or sys.platform == "win32":
        ps = POWERSHELL if _wsl() else "powershell.exe"
        if _wsl() and not Path(ps).exists():
            raise RuntimeError("PowerShell が見つかりません")
        win = ""
        if start:
            win = subprocess.run(["wslpath", "-w", start], capture_output=True, text=True).stdout.strip() if _wsl() else start
        r = subprocess.run([ps, "-NoProfile", "-STA", "-Command", windows_script(win, prompt)], capture_output=True, timeout=TIMEOUT)
        out = r.stdout.decode("utf-8", "replace").strip()
        if r.returncode and not out:
            raise RuntimeError(r.stderr.decode("utf-8", "replace").strip()[-300:] or "フォルダを選ぶ画面を開けませんでした")
        if not out:
            return ""
        if _wsl():
            out = subprocess.run(["wslpath", "-u", out], capture_output=True, text=True).stdout.strip() or out
        return out
    linux_session.ensure()
    for tool, args in (("zenity", ["--file-selection", "--directory", f"--title={prompt}"] + ([f"--filename={start}/"] if start else [])),
                       ("kdialog", ["--getexistingdirectory", start or str(Path.home()), "--title", prompt])):
        if shutil.which(tool):
            r = subprocess.run([tool, *args], capture_output=True, text=True, timeout=TIMEOUT)
            return r.stdout.strip() if r.returncode == 0 else ""
    raise RuntimeError("この PC ではフォルダを選ぶ画面を出せません（パスを貼り付けてください）")


# Windows: エクスプローラーと同じ形の「フォルダーの選択」（IFileOpenDialog の FOS_PICKFOLDERS）。
# 古い「フォルダーの参照」（FolderBrowserDialog）は木の形で探しにくいため使わない。PowerShell から C# で COM を呼ぶ。
_WIN_DIALOG = r"""
using System;
using System.Runtime.InteropServices;
public static class DsFolderPick {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint c, IntPtr f); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i);
    void Advise(IntPtr e, out uint c); void Unadvise(uint c);
    void SetOptions(uint fos); void GetOptions(out uint fos);
    void SetDefaultFolder(IShellItem psi); void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem psi); void GetCurrentSelection(out IShellItem psi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string n); void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string n);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string t); void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string t);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string t); void GetResult(out IShellItem psi);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv); void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, out IShellItem item);
  // owner: 手前に出すための窓。dry: 画面は出さずに準備だけ確かめる（試験用）
  public static string Pick(IntPtr owner, string title, string start, bool dry) {
    var d = (IFileDialog)new FileOpenDialog();
    d.SetOptions(0x20 | 0x40 | 0x8);   // フォルダを選ぶ・ファイルシステムのものだけ・カレントを変えない
    d.SetTitle(title);
    if (!string.IsNullOrEmpty(start)) {
      try { var iid = typeof(IShellItem).GUID; IShellItem it; SHCreateItemFromParsingName(start, IntPtr.Zero, ref iid, out it); d.SetFolder(it); } catch {}
    }
    if (dry) return "ready";
    if (d.Show(owner) != 0) return "";   // キャンセル
    IShellItem r; d.GetResult(out r); string p; r.GetDisplayName(0x80058000, out p);   // SIGDN_FILESYSPATH
    return p;
  }
}
"""


def windows_script(start: str, prompt: str, dry: bool = False) -> str:
    """PowerShell で Windows の「フォルダーの選択」を出すスクリプト。選んだパスを UTF-8 で1行出す（キャンセルは空）"""
    return ("[Console]::OutputEncoding = [Text.Encoding]::UTF8;"
            "Add-Type -AssemblyName System.Windows.Forms;"
            f"Add-Type -TypeDefinition {_ps_quote(_WIN_DIALOG)};"
            "$o = New-Object System.Windows.Forms.Form -Property @{TopMost=$true; ShowInTaskbar=$false};"
            f"[DsFolderPick]::Pick($o.Handle, {_ps_quote(prompt)}, {_ps_quote(start)}, ${'true' if dry else 'false'})")


# 同期フォルダの名前 → サービス名。macOS は ~/Library/CloudStorage/<名前>、Windows は %USERPROFILE%\<名前>
SERVICES = (("OneDrive", "OneDrive"), ("GoogleDrive", "Google ドライブ"), ("Google Drive", "Google ドライブ"),
            ("Dropbox", "Dropbox"), ("Box", "Box"))


def _service(name: str) -> str:
    for prefix, label in SERVICES:
        if name == prefix or name.startswith(prefix + "-") or name.startswith(prefix + " "):
            return label
    return ""


def _homes() -> list[Path]:
    """探すホーム。WSL では Windows 側のユーザーフォルダも見る（OneDrive などは Windows 側にある）。"""
    out = [Path.home()]
    if _wsl():
        users = Path("/mnt/c/Users")
        try:
            for u in users.iterdir():
                if u.name not in ("Public", "Default", "Default User", "All Users") and (u / "Desktop").exists():
                    out.append(u)
        except OSError:
            pass
    return out


def places() -> list[dict]:
    """よく使う場所。{label, path, cloud}。存在するものだけ。クラウドを先に。"""
    cloud, local, seen = [], [], set()

    def add(dest: list, label: str, p: Path, is_cloud: bool):
        try:
            if not p.is_dir():
                return
            key = p.resolve()
        except OSError:
            return
        if key in seen:
            return
        seen.add(key)
        dest.append({"label": label, "path": str(p), "cloud": is_cloud})

    for home in _homes():
        cs = home / "Library" / "CloudStorage"   # macOS の File Provider（OneDrive・Google ドライブ・Dropbox・Box の新しい置き場）
        try:
            entries = sorted(cs.iterdir()) if cs.is_dir() else []
        except OSError:
            entries = []
        for e in entries:
            svc = _service(e.name)
            if not svc:
                continue
            # 「OneDrive-会社名」「GoogleDrive-アドレス」のように、アカウントを名前で見分ける
            acct = e.name.split("-", 1)[1] if "-" in e.name else ""
            if svc == "Google ドライブ" and (e / "マイドライブ").is_dir():
                add(cloud, f"{svc}（{acct}）" if acct else svc, e / "マイドライブ", True)
            elif svc == "Google ドライブ" and (e / "My Drive").is_dir():
                add(cloud, f"{svc}（{acct}）" if acct else svc, e / "My Drive", True)
            else:
                add(cloud, f"{svc}（{acct}）" if acct else svc, e, True)
        icloud = home / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
        add(cloud, "iCloud Drive", icloud, True)
        try:
            tops = sorted(home.iterdir()) if home.is_dir() else []
        except OSError:
            tops = []
        for e in tops:   # Windows・古い macOS の置き場（~/OneDrive - 会社名、~/Dropbox、~/Box）
            svc = _service(e.name)
            if svc:
                acct = e.name.split(" - ", 1)[1] if " - " in e.name else ""
                add(cloud, f"{svc}（{acct}）" if acct else svc, e, True)
        for sub, label in (("Documents", "書類"), ("Desktop", "デスクトップ"), ("Downloads", "ダウンロード")):
            add(local, label if home == Path.home() else f"{label}（Windows）", home / sub, False)
    return cloud + local
