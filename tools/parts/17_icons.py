# tasks.py の一部: ランチャーのアイコン。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- ランチャーのアイコン（アプリ本体のアイコン・サイトの favicon）。生成物は <ワークスペース>/.bridge/icons/ ----------
ICON_DIR = GEN / "icons"
ICON_INDEX = ICON_DIR / "index.json"
_ICON_CS = r"""
using System; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging;
public static class ShIcon {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
  [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public ushort bmPlanes, bmBitsPixel; public IntPtr bmBits; }
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)] static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
  [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int c, ref BITMAP b);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  public static void Save(string parse, int px, string outPath) {
    IShellItemImageFactory f; SHCreateItemFromParsingName(parse, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
    IntPtr hb; int hr = f.GetImage(new SIZE{cx=px,cy=px}, 0x1 | 0x4, out hb); if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    try {
      BITMAP b = new BITMAP(); GetObject(hb, Marshal.SizeOf(typeof(BITMAP)), ref b);
      using (var bmp = new Bitmap(b.bmWidth, b.bmHeight, PixelFormat.Format32bppArgb)) {
        var d = bmp.LockBits(new Rectangle(0,0,b.bmWidth,b.bmHeight), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        int n = b.bmWidthBytes; byte[] row = new byte[n];
        for (int y = 0; y < b.bmHeight; y++) { Marshal.Copy(new IntPtr(b.bmBits.ToInt64() + (long)y*n), row, 0, n);
          for (int x = 0; x < b.bmWidth; x++) { int a = row[x*4+3]; if (a > 0 && a < 255) { for (int k=0;k<3;k++) row[x*4+k] = (byte)Math.Min(255, row[x*4+k]*255/a); } }
          Marshal.Copy(row, 0, new IntPtr(d.Scan0.ToInt64() + (long)(b.bmHeight-1-y)*d.Stride), n); }
        bmp.UnlockBits(d); bmp.Save(outPath, ImageFormat.Png); }
    } finally { DeleteObject(hb); }
  }
}
"""


def _migrate_old_outputs() -> None:
    """1.0.0 より前は生成物を本体の app/ に置いていた。ワークスペース側（.bridge/）へ写す（1回だけ）。"""
    import shutil
    old = APP / "app" / "icons"
    if old.is_dir() and not ICON_DIR.exists():
        GEN.mkdir(parents=True, exist_ok=True)
        shutil.copytree(old, ICON_DIR)


def load_icons() -> dict:
    """{id: ファイル名}（.bridge/icons/ からの相対。画面は /icons/ で読む）。画面はこれがある項目だけ画像を出す"""
    import json
    try:
        doc = json.loads(ICON_INDEX.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return {k: v["file"] for k, v in doc.items() if v.get("file") and (ICON_DIR / v["file"]).exists()}


def _win_icons(reqs: list[tuple[str, str]]) -> dict:
    """Windows のシェルからアイコンを PNG で取る（読み取りのみ）。reqs=[(id, 解析名)]。解析名は shell:AppsFolder\\AppID か Windows パス"""
    import base64, json, subprocess
    if not reqs:
        return {}
    tmp = windows_path(str(ICON_DIR))
    items = [{"id": i, "p": p, "out": f"{tmp}\\{i}.png"} for i, p in reqs]
    ps = "$ErrorActionPreference = 'Stop'\nAdd-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'\n" + _ICON_CS + "\n'@\n" + r"""
$items = @'
%s
'@ | ConvertFrom-Json
$out = @{}
foreach ($i in $items) { try { [ShIcon]::Save($i.p, 64, $i.out); $out[$i.id] = 'ok' } catch { $out[$i.id] = "$($_.Exception.Message)" } }
$out | ConvertTo-Json -Compress
""" % json.dumps(items, ensure_ascii=True)
    enc = base64.b64encode(ps.encode("utf-16-le")).decode()
    r = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand", enc], capture_output=True, text=True, errors="replace", timeout=120)
    out = r.stdout.strip()
    if "{" not in out:
        raise RuntimeError(f"アイコンを取得できません: {r.stderr.strip()[:200]}")
    return json.loads(out[out.index("{"):])


def _favicon(item_id: str, url: str) -> str:
    """サイトの favicon をそのサイトから直接取る（外部の favicon サービスは使わない）。保存したファイル名を返す"""
    import urllib.request
    from html.parser import HTMLParser
    from urllib.parse import urljoin
    ua = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Safari/537.36"}

    def get(u, limit=600_000):
        with urllib.request.urlopen(urllib.request.Request(u, headers=ua), timeout=8) as r:
            return r.geturl(), (r.headers.get("Content-Type") or "").split(";")[0].strip().lower(), r.read(limit)

    cands = []
    try:
        base, ctype, body = get(url)
        if "html" in ctype:
            class P(HTMLParser):
                def handle_starttag(self, tag, attrs):
                    a = dict(attrs)
                    rel = (a.get("rel") or "").lower()
                    if tag == "link" and "icon" in rel and a.get("href"):
                        sz = max([int(x.split("x")[0]) for x in (a.get("sizes") or "").split() if "x" in x and x.split("x")[0].isdigit()] or [0])
                        score = (3 if a["href"].lower().split("?")[0].endswith(".svg") else 0) + (2 if "apple-touch" in rel else 0) + min(sz, 256) / 100
                        cands.append((score, urljoin(base, a["href"])))
            P().feed(body.decode("utf-8", "replace"))
    except Exception:
        base = url
    cands = [u for _, u in sorted(cands, reverse=True)] + [urljoin(base, "/favicon.ico"), urljoin(url, "/favicon.ico")]
    sigs = {b"\x89PNG": ".png", b"\x00\x00\x01\x00": ".ico", b"GIF8": ".gif", b"\xff\xd8\xff": ".jpg", b"RIFF": ".webp"}
    for u in dict.fromkeys(cands):
        try:
            _, ctype, data = get(u)
        except Exception:
            continue
        ext = next((e for k, e in sigs.items() if data.startswith(k)), None)
        if not ext and b"<svg" in data[:2000].lower():
            ext = ".svg"
        if ext and len(data) > 60:
            for old in ICON_DIR.glob(f"{item_id}.*"):
                old.unlink()
            (ICON_DIR / f"{item_id}{ext}").write_bytes(data)
            return f"{item_id}{ext}"
    raise RuntimeError("favicon が見つからない")


_ICON_BG = __import__("threading").Lock()


def refresh_icons_bg() -> None:
    """裏で、まだ無いアイコンだけ取る。取っている最中なら何もしない"""
    if not _ICON_BG.acquire(blocking=False):
        return
    try:
        refresh_icons()
    except Exception as ex:
        sys.stderr.write(f"icons 失敗: {ex}\n")
    finally:
        _ICON_BG.release()


def refresh_icons(force: bool = False) -> dict:
    """ランチャー（launcher.yaml の項目と自動で並べたアプリ。自分用は アプリだけ）のアイコンを取る。force でなければ、まだ無い項目だけ。{id: 結果}"""
    import json, subprocess
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    try:
        idx = json.loads(ICON_INDEX.read_text(encoding="utf-8"))
    except Exception:
        idx = {}
    have = load_icons()
    import launcher_home
    import wsl_env
    # 自分用は、外へ取りに行かないアプリのアイコンだけ（サイトの favicon は取らない）。自動で並べたアプリも
    items = [i for i in launcher_items_all() if (not i.get("private") or i.get("kind") == "app") and (force or i["id"] not in have)]
    if not force and net_quiet():   # site icons come from the sites; the icons of apps are on this PC
        items = [i for i in items if i.get("kind") != "url"]
    now = dt.datetime.now().isoformat(timespec="seconds")
    res, win = {}, []
    for i in items:
        iid, kind, target = i["id"], i.get("kind"), str(i.get("target") or "")
        if not re.match(r"^[\w.\-]+$", iid):
            continue
        if launcher_home.IS_MAC and kind in ("app", "open"):   # Mac: .app の .icns を PNG に（フォルダ・ファイルは記号のまま）
            app = launcher_home.resolve_mac_app(i) if kind == "app" else (target if target.endswith(".app") else None)
            if app and launcher_home.mac_icon(app, ICON_DIR / f"{iid}.png"):
                idx[iid], res[iid] = {"file": f"{iid}.png", "src": app, "at": now}, "ok"
            else:
                res[iid] = "アイコンが見つからない"
        elif wsl_env.native_linux() and kind in ("app", "open", "exe"):   # folders and files keep the drawn icon
            import linux_apps
            picture = linux_apps.icon_file(target) if kind == "app" else None
            if picture:
                for old in ICON_DIR.glob(f"{iid}.*"):
                    old.unlink()
                (ICON_DIR / f"{iid}{picture.suffix}").write_bytes(picture.read_bytes())
                idx[iid], res[iid] = {"file": f"{iid}{picture.suffix}", "src": str(picture), "at": now}, "ok"
            else:
                res[iid] = "アイコンが見つからない"
        elif kind == "app" and re.match(r"^[\w.!\-]+$", target):
            win.append((iid, "shell:AppsFolder\\" + target))
        elif kind in ("exe", "open") and Path(target).exists():
            win.append((iid, windows_path(target)))
        elif kind == "url" and re.match(r"^https?://", target):
            try:
                f = _favicon(iid, target)
                idx[iid], res[iid] = {"file": f, "src": target, "at": now}, "ok"
            except Exception as ex:
                res[iid] = str(ex)
    if win:
        for iid, r in _win_icons(win).items():
            res[iid] = r
            if r == "ok":
                for old in ICON_DIR.glob(f"{iid}.*"):
                    if old.suffix != ".png":
                        old.unlink()
                idx[iid] = {"file": f"{iid}.png", "src": dict(win)[iid], "at": now}
    ICON_INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=1), encoding="utf-8")
    return res


def launch_project_link(pid: str, idx: int, folder: str | None = None) -> str:
    """Resolve the same saved and registered links as the project screen."""
    import subprocess
    from urllib.parse import unquote
    pr = next((x for x in load_projects() if x["id"] == pid), None)
    links = project_links(pr, load_folders()) if pr else []
    if not pr or not (0 <= idx < len(links)):
        raise ValueError("リンクが見つかりません")
    l = links[idx]
    if folder is not None and folder != l.get("work_folder"):
        raise ValueError("作業フォルダの登録が変わりました。画面を更新してください")
    if l.get("work_folder") and not Path(l["work_folder"]).is_dir():
        raise ValueError("作業フォルダが見つかりません")
    url = str(l.get("url") or "")
    import launcher_home
    if launcher_home.IS_MAC:   # Mac は open で開く
        if re.match(r"^https?://", url):
            argv = launcher_home.mac_argv("url", url)
        elif url.startswith("file://"):
            argv = launcher_home.mac_argv("open", local_path(unquote(url.removeprefix("file://").split("#")[0])))
        elif url.startswith("onenote:"):
            argv = launcher_home.mac_argv("link", url)
        else:
            raise ValueError("このリンクは開けません（https / file / onenote のみ）")
        subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return l.get("title") or url
    import open_target
    if re.match(r"^https?://", url):
        argv = open_target.argv("url", url, chrome=str((load_launcher().get("settings") or {}).get("chrome_path") or ""))
    elif url.startswith("file://"):
        argv = open_target.argv("open", local_path(str(to_linux_path(url.split("#")[0]))))
    elif url.startswith("onenote:"):
        argv = open_target.argv("link", url)
    else:
        raise ValueError("このリンクは開けません（https / file / onenote のみ）")
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return l.get("title") or url
