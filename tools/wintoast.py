"""Windows 単体版と WSL で、DayShirube 名義の Windows 通知を出す。"""
from __future__ import annotations

import base64
import hashlib
import subprocess
import uuid
from pathlib import Path
from xml.etree import ElementTree as ET

from windows_host import NATIVE, POWERSHELL, STORE

ROOT = Path(__file__).resolve().parent.parent
HELPER = ROOT / "DayShirube.Notification.exe"
ICON = ROOT / "app" / "brand" / "bridge.ico"
SOURCE = Path(__file__).with_name("windows_desktop") / "DayShirubeNotification.cs"
SOUND_NAMES = ("Default", "IM", "Mail", "Reminder", "SMS")

# WSL からもユーザーの Windows セッションにある同じ通知プログラムを起動する。
SCRIPT = r"""
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Read-Bytes { return ,([Convert]::FromBase64String([Console]::ReadLine())) }
function Read-Value { return [Text.Encoding]::UTF8.GetString((Read-Bytes)) }
$bundled = Read-Value
$cacheKey = Read-Value
$sourceBytes = Read-Bytes
$iconBytes = Read-Bytes
$historyXml = Read-Value
$tag = Read-Value
$payload = @([Console]::ReadLine(), [Console]::ReadLine(), [Console]::ReadLine(), [Console]::ReadLine())
$cache = Join-Path $env:LOCALAPPDATA ("DayShirube\Notifications\shell-" + $cacheKey)
$helper = Join-Path $cache 'DayShirube.Notification.exe'
$icon = Join-Path $cache 'DayShirube.ico'
if (!(Test-Path -LiteralPath $helper -PathType Leaf)) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($cache)) | Out-Null
    $scratch = $cache + '-' + [Guid]::NewGuid().ToString('N')
    [IO.Directory]::CreateDirectory($scratch) | Out-Null
    try {
        $output = Join-Path $scratch 'DayShirube.Notification.exe'
        $buildIcon = Join-Path $scratch 'DayShirube.ico'
        [IO.File]::WriteAllBytes($buildIcon, $iconBytes)
        if ($bundled) {
            [IO.File]::Copy($bundled, $output)
        } else {
            $source = Join-Path $scratch 'DayShirubeNotification.cs'
            [IO.File]::WriteAllBytes($source, $sourceBytes)
            $compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
            & $compiler /nologo /target:winexe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/out:$output" "/win32icon:$buildIcon" $source | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'DayShirube notification helper could not be compiled.' }
            [IO.File]::Delete($source)
        }
        try { [IO.Directory]::Move($scratch, $cache) }
        catch [IO.IOException] { if (!(Test-Path -LiteralPath $helper -PathType Leaf)) { throw } }
    } finally {
        if ([IO.Directory]::Exists($scratch)) { [IO.Directory]::Delete($scratch, $true) }
    }
}
$eventName = 'Local\DayShirube.Notify.' + [Guid]::NewGuid().ToString('N')
$ready = [Threading.EventWaitHandle]::new($false, 'ManualReset', $eventName)
try {
    $start = [Diagnostics.ProcessStartInfo]::new($helper, ('"' + $icon + '" ' + $eventName))
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $child = [Diagnostics.Process]::Start($start)
    try {
        foreach ($value in $payload) { $child.StandardInput.WriteLine($value) }
        $child.StandardInput.Close()
        if (!$ready.WaitOne(4000)) { exit 1 }
    } finally { $child.Dispose() }
} finally { $ready.Dispose() }

# The shell balloon carries the visible logo. Keep the clickable entry in Notification Center, unless one is enough.
if ($historyXml) { try {
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] > $null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime] > $null
    $content = New-Object Windows.Data.Xml.Dom.XmlDocument
    $content.LoadXml($historyXml)
    $toast = [Windows.UI.Notifications.ToastNotification]::new($content)
    if ($tag) { $toast.Tag = $tag }
    $toast.SuppressPopup = $true
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('DayShirube').Show($toast)
} catch { Write-Warning $_ } }
"""
COMMAND = base64.b64encode(SCRIPT.encode("utf-16-le")).decode("ascii")


def _show_packaged(lines: tuple[bytes, ...]) -> bool:
    """Start the helper straight from the Store package: no copy in AppData and no PowerShell (Windows S mode blocks it)."""
    import ctypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateEventW.restype = ctypes.c_void_p
    kernel.CreateEventW.argtypes = (ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_wchar_p)
    kernel.WaitForSingleObject.argtypes = (ctypes.c_void_p, ctypes.c_uint32)
    kernel.CloseHandle.argtypes = (ctypes.c_void_p,)
    name = "Local\\DayShirube.Notify." + uuid.uuid4().hex
    ready = kernel.CreateEventW(None, True, False, name)
    if not ready:
        return False
    try:
        helper = subprocess.Popen([str(HELPER), str(ICON), name, "--packaged"], stdin=subprocess.PIPE,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        with helper.stdin as pipe:
            pipe.write(b"\n".join(map(base64.b64encode, lines)) + b"\n")
        return kernel.WaitForSingleObject(ready, 4000) == 0
    finally:
        kernel.CloseHandle(ready)


def available() -> bool:
    if STORE:
        return HELPER.is_file() and ICON.is_file()
    return Path(POWERSHELL).is_file() and ICON.is_file() and ((NATIVE and HELPER.is_file()) or SOURCE.is_file())


def show(title: str, body: str = "", url: str | None = None, tag: str | None = None,
         sound: bool = False, sound_name: str | None = None, history: bool = True) -> bool:
    """history=False shows the balloon alone, without a second entry in Notification Center."""
    if not available():
        return False
    text = "\n".join(line.strip() for line in body.splitlines() if line.strip())
    selected_sound = (sound_name if sound_name in SOUND_NAMES else "Default") if sound else ""
    message = tuple(value.replace("\0", "").encode() for value in (title, text, url or "", selected_sound))
    if STORE:
        try:
            return _show_packaged(message)
        except OSError:
            return False
    toast = ET.Element("toast", {"activationType": "protocol", "launch": url} if url else {})
    binding = ET.SubElement(ET.SubElement(toast, "visual"), "binding", template="ToastGeneric")
    for line in (title, *text.splitlines()[:2]):
        ET.SubElement(binding, "text").text = line.replace("\0", "")
    ET.SubElement(toast, "audio", silent="true")
    try:
        # The notification can remain on screen while the installed app is updated or removed.
        bundled = NATIVE and HELPER.is_file()
        helper_path = str(HELPER).encode() if bundled else b""
        icon = ICON.read_bytes()
        build_input = (HELPER if bundled else SOURCE).read_bytes()
        key = hashlib.sha256(build_input + icon).hexdigest()[:16].encode("ascii")
        assets = (helper_path, key, b"" if bundled else build_input, icon)
        entry = (ET.tostring(toast, encoding="utf-8") if history else b"", (tag or "")[:60].encode("utf-8"))
        payload = b"\n".join(map(base64.b64encode, (*assets, *entry, *message))) + b"\n"
        result = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand", COMMAND],
                                input=payload, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10,
                                creationflags=subprocess.CREATE_NO_WINDOW if NATIVE else 0)
        return result.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False
