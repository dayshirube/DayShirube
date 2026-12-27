"""Measure the C drive from inside WSL: the other half of the "Disk" tab (tools/pc_disk.py).

Reading /mnt/c file by file from Linux takes many minutes, so a small reader runs on Windows at low priority and lists
folders with FindFirstFileEx (660,000 files in about 30 seconds). It only lists names and sizes: no file is opened, files
that exist only in the cloud are not counted, and links to other folders are not followed.
Folders are kept as /mnt/c/... so that the rest of the page works with them as usual.
"""
from __future__ import annotations

import base64
import subprocess
import threading

from windows_host import POWERSHELL

LIMIT = 900   # seconds
MOUNT = "/mnt/c"

_READER = r"""
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading; using System.Threading.Tasks;
public static class DiskWalk {
  [StructLayout(LayoutKind.Sequential, Pack = 4, CharSet = CharSet.Unicode)] struct Found {
    public uint attr; public long created, accessed, written; public uint high, low, tag, reserved;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string alt;
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindFirstFileExW(string p, int level, out Found f, int op, IntPtr filter, int flags);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool FindNextFileW(IntPtr h, out Found f);
  [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr h);
  const uint Dir = 0x10, Link = 0x400, RecallOnOpen = 0x40000, CloudOnly = 0x401000, Surrogate = 0x20000000;
  static int denied; static long keep, seen; static object gate = new object();
  static void Say(string line) { lock (gate) { Console.Out.WriteLine(line); Console.Out.Flush(); } }
  static List<string> Read(string dir, ref long size) {
    var dirs = new List<string>(); Found f; string at = dir.TrimEnd('\\') + "\\"; long own = 0;
    IntPtr h = FindFirstFileExW("\\\\?\\" + at + "*", 1, out f, 0, IntPtr.Zero, 2);
    if (h == new IntPtr(-1)) { Interlocked.Increment(ref denied); return dirs; }
    try { do {
      if (f.name == "." || f.name == "..") continue;
      if ((f.attr & Dir) != 0) { if ((f.attr & RecallOnOpen) == 0 && ((f.attr & Link) == 0 || (f.tag & Surrogate) == 0)) dirs.Add(at + f.name); }
      else if ((f.attr & CloudOnly) == 0) own += ((long)f.high << 32) + f.low;
    } while (FindNextFileW(h, out f)); } finally { FindClose(h); }
    size += own; Interlocked.Add(ref seen, own);
    return dirs;
  }
  static long Walk(string dir, int fan) {
    long size = 0; var dirs = Read(dir, ref size);
    if (fan > 0) Parallel.ForEach(dirs, new ParallelOptions { MaxDegreeOfParallelism = 4 }, d => { Interlocked.Add(ref size, Walk(d, fan - 1)); });
    else foreach (var d in dirs) size += Walk(d, 0);
    if (size >= keep) Say(size / 1024 + "\t" + dir);
    return size;
  }
  public static void Run(string root, long min) {
    keep = min;
    using (new Timer(x => Say("seen\t" + Interlocked.Read(ref seen) / 1024), null, 500, 500)) Walk(root, 3);
    Say("end\t" + denied);
  }
}
'@
[Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
[DiskWalk]::Run('C:\', __KEEP__)
"""


def measure(keep_kb: int, used_kb: int, progress=lambda done, total: None) -> dict:
    """The same shape as pc_disk.measure(). The starting folders are the ones directly under C:\\."""
    script = base64.b64encode(_READER.replace("__KEEP__", str(keep_kb * 1024)).encode("utf-16-le")).decode()
    proc = subprocess.Popen([POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand", script], cwd=MOUNT,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding="utf-8", errors="replace")
    limit = threading.Timer(LIMIT, proc.kill)
    limit.start()
    nodes: dict[str, int] = {}
    denied = None
    try:
        for line in proc.stdout:
            head, _, rest = line.rstrip("\r\n").partition("\t")
            if head == "seen":
                progress(min(int(rest), used_kb), used_kb)
            elif head == "end":
                denied = int(rest)
            elif head.isdigit():
                nodes[(MOUNT + rest[2:].replace("\\", "/")).rstrip("/")] = int(head)
    finally:
        limit.cancel()
        proc.stdout.close()
        proc.kill()
        proc.wait()
    if denied is None:
        raise RuntimeError("Windows did not finish reading the C drive")
    nodes.pop(MOUNT, None)
    return {"nodes": nodes, "roots": [p for p in nodes if p.count("/") == MOUNT.count("/") + 1], "denied": denied, "skipped": []}
