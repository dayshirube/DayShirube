#!/usr/bin/env python3
"""Mac 用の DayShirube.app を作り、署名・公証して DMG にする（docs/release.md の「Mac のアプリ」）。

  python3 tools/mac_app.py build [--sign <証明書の名前|->] [--notarize <notarytool のプロファイル名>] [--out <フォルダ>]
  python3 tools/mac_app.py identities        署名に使える証明書（Developer ID Application が要る）

  --sign       既定は「Developer ID Application」で始まる証明書を自動で選ぶ。`-` は自分の Mac で試すだけの仮の署名
  --notarize   xcrun notarytool store-credentials で保存したプロファイル名。付けると公証して、アプリと DMG に結果を留める（staple）
  --bundle-id  既定 com.dayshirube.app
  --arch       同梱する Python: both（既定。Apple シリコンと Intel の両方）・arm64・x86_64

アプリの中身:
  Contents/MacOS/DayShirube           アプリの本体（tools/mac_desktop/DayShirube.swift を swiftc で組み立てる。Apple シリコンと Intel の両方）。
                                      同梱の Python で first_run.py --from-app --window を動かし、出てきたアドレスを自分の窓（WKWebView）で開く
  Contents/Resources/bridge/         配布 ZIP と同じ本体（release.py build で作る）
  Contents/Resources/DayShirube.icns アイコン（app/brand/ から）
  Contents/Helpers/DayShirube Notifications.app 通知の送信元
  Contents/Resources/python-<arm64|x86_64>/  同梱の Python（python-build-standalone。PyYAML 入り）。起動時に Mac の種類で選ぶ
  Contents/Resources/node-<arm64|x86_64>/  同梱の Node.js と npm（tools/node_runtime.py。会計帳簿とスライドの書き出しで使う）
  Contents/Resources/licenses/       同梱物のライセンス文（Python に組み込まれた部品・PyYAML・THIRD_PARTY_NOTICES.md）
起動すると、本体を ~/Library/Application Support/DayShirube/bridge に写してそこで動かす（tools/first_run.py）。
アプリの中は署名で固めるので書き換えない（.pyc は ~/Library/Caches/DayShirube/pycache に書く）。
Python は同梱する（Mac に最初から入る /usr/bin/python3 は 3.9 で足りないため）。版は PY_RELEASE・PY_VERSION で固定し、
SHA256SUMS で中身を確かめる。取ってきたものは dist/cache/python/ に置いて使い回す。
"""
from __future__ import annotations

import plistlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP / "tools"))
import release  # noqa: E402
import macnotify_app  # noqa: E402
import node_runtime  # noqa: E402

NAME = "DayShirube"
PY_RELEASE, PY_VERSION = "20261201", "3.13.18"   # python-build-standalone の版（上げたら試し直す）
PY_BASE = f"https://github.com/astral-sh/python-build-standalone/releases/download/{PY_RELEASE}/"
PY_ARCH = {"arm64": "aarch64", "x86_64": "x86_64"}
CACHE = APP / "dist" / "cache" / "python"   # 取ってきた Python の置き場（dist/ は Git の対象外）
SWIFT_MAIN = APP / "tools" / "mac_desktop" / "DayShirube.swift"
ENTITLEMENTS = APP / "tools" / "mac_desktop" / "DayShirube.entitlements"
NODE_ENTITLEMENTS = ENTITLEMENTS.with_name("Node.entitlements")   # V8 needs JIT; native npm modules are signed by others
MIN_MACOS = "13.0"   # Xcode のコマンドラインツールの Swift は、これ未満だと Intel 用（x86_64）をリンクできない。右パネルの Web を重ねる段階で、ログインの置き場の分離（macOS 14〜）は #available で分ける




def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    print("$ " + " ".join(cmd), flush=True)
    return subprocess.run(cmd, check=True, **kw)


def identities() -> list[str]:
    r = subprocess.run(["security", "find-identity", "-v", "-p", "codesigning"], capture_output=True, text=True)
    return [line.split('"')[1] for line in r.stdout.splitlines() if '"' in line]


def pick_identity(arg: str | None) -> str:
    if arg:
        return arg
    dev = [i for i in identities() if i.startswith("Developer ID Application")]
    if not dev:
        raise SystemExit("「Developer ID Application」の証明書がありません。Xcode → 設定 → Accounts → Manage Certificates → ＋ →"
                         " Developer ID Application で作ってください（アカウント所有者の権限が要ります）。仮の署名で試すだけなら --sign -")
    return dev[0]


def _download(url: str, dst: Path) -> None:
    """curl で取る（途中で切れたら続きから取り直す。Python の urllib はプロキシ越しで黙って途中で切れることがあった）。"""
    print(f"取ってきます: {url}", flush=True)
    tmp = dst.with_suffix(dst.suffix + ".part")
    subprocess.run(["curl", "-fsSL", "--retry", "5", "--retry-all-errors", "-C", "-", "-o", str(tmp), url], check=True)
    tmp.replace(dst)


def fetch_python(arch: str) -> Path:
    """python-build-standalone の install_only_stripped を取ってきて（あれば使い回し）、SHA256SUMS で確かめる。"""
    import hashlib
    from urllib.parse import quote
    name = f"cpython-{PY_VERSION}+{PY_RELEASE}-{PY_ARCH[arch]}-apple-darwin-install_only_stripped.tar.gz"
    CACHE.mkdir(parents=True, exist_ok=True)
    sums, tar = CACHE / f"SHA256SUMS-{PY_RELEASE}", CACHE / name
    if not sums.exists():
        _download(PY_BASE + "SHA256SUMS", sums)
    want = next((line.split()[0] for line in sums.read_text(encoding="utf-8").splitlines() if line.endswith(" " + name)), None)
    if not want:
        raise SystemExit(f"SHA256SUMS に {name} がありません")
    for _ in range(2):
        if not tar.exists():
            _download(PY_BASE + quote(name), tar)
        if hashlib.sha256(tar.read_bytes()).hexdigest() == want:
            return tar
        tar.unlink()   # 壊れている・途中で切れた → 取り直す
    raise SystemExit(f"{name} の SHA256 が合いません")


WHEELS = ["pyyaml"]   # 同梱の Python に先に入れておく部品（初回にネットが要らないように）
PINS = str(Path(__file__).resolve().parent / "requirements-{}.txt")   # 部品ごとの版と SHA-256（固定。自動では上げない）


def pinned(pkg: str) -> tuple[str, set[str]]:
    """requirements-<pkg>.txt から、固定した版と許す SHA-256 の集まりを読む。"""
    import re
    text = Path(PINS.format(pkg)).read_text(encoding="utf-8")
    ver = re.search(rf"^{re.escape(pkg)}==(\S+)", text, re.M | re.I)
    if not ver:
        raise SystemExit(f"{Path(PINS.format(pkg)).name} に {pkg} の版がありません")
    return ver.group(1), set(re.findall(r"--hash=sha256:([0-9a-f]{64})", text))


def fetch_wheels(arch: str) -> Path:
    """WHEELS を、その種類の Mac・同梱の Python の版に合う wheel で dist/cache/wheels/<arch>/ に取っておく（あれば使い回す）。
    pip は通さず、PyPI の JSON を curl で読み、wheel を選んで SHA256 を確かめる（pip が証明書で通らない環境でも取れるように）。"""
    import hashlib
    import json
    d = CACHE.parent / "wheels" / arch
    d.mkdir(parents=True, exist_ok=True)
    tag = "cp" + PY_VERSION.rsplit(".", 1)[0].replace(".", "")
    plat = "arm64" if arch == "arm64" else "x86_64"
    for pkg in WHEELS:
        ver, hashes = pinned(pkg)
        for old in d.glob(f"{pkg}-*.whl"):   # 前の版や、固定したハッシュと違うものは使い回さない
            if f"-{ver}-" not in old.name or hashlib.sha256(old.read_bytes()).hexdigest() not in hashes:
                old.unlink()
        if any(d.glob(f"{pkg}-{ver}-*{tag}*{plat}*.whl")):
            continue
        meta = json.loads(subprocess.run(["curl", "-fsSL", "--retry", "3", f"https://pypi.org/pypi/{pkg}/{ver}/json"],
                                         check=True, capture_output=True).stdout)
        whl = next((u for u in meta["urls"] if u["filename"].endswith(".whl") and f"-{tag}-{tag}-" in u["filename"]
                    and "macosx" in u["filename"] and plat in u["filename"]), None)
        if not whl:
            raise SystemExit(f"{pkg} {ver} に {tag}・{plat} の wheel がありません")
        dst = d / whl["filename"].lower()
        _download(whl["url"], dst)
        if hashlib.sha256(dst.read_bytes()).hexdigest() not in hashes:   # PyPI の申告ではなく、手元に固定した値と照らす
            dst.unlink()
            raise SystemExit(f"{whl['filename']} の SHA256 が requirements-{pkg}.txt と合いません")
    return d


def fetch_python_licenses() -> Path:
    """Python に組み込まれた部品のライセンス文（python/licenses/）。install_only には無いので、同じ版の完全版から取り出す。
    取ってきた完全版（約 60MB）は dist/cache/python/ に置いて使い回す。"""
    from urllib.parse import quote
    import hashlib
    out = CACHE / f"licenses-{PY_RELEASE}"
    if out.is_dir() and any(out.glob("LICENSE.*.txt")):
        return out
    name = f"cpython-{PY_VERSION}+{PY_RELEASE}-aarch64-apple-darwin-pgo+lto-full.tar.zst"
    sums, tar = CACHE / f"SHA256SUMS-{PY_RELEASE}", CACHE / name
    if not sums.exists():
        _download(PY_BASE + "SHA256SUMS", sums)
    want = next((line.split()[0] for line in sums.read_text(encoding="utf-8").splitlines() if line.endswith(" " + name)), None)
    if not tar.exists():
        _download(PY_BASE + quote(name), tar)
    if not want or hashlib.sha256(tar.read_bytes()).hexdigest() != want:
        tar.unlink(missing_ok=True)
        raise SystemExit(f"{name} の SHA256 が合いません")
    with tempfile.TemporaryDirectory() as tmp:
        run(["tar", "-xf", str(tar), "-C", tmp, "python/licenses"])
        shutil.rmtree(out, ignore_errors=True)
        shutil.copytree(Path(tmp) / "python" / "licenses", out)
    return out


def add_licenses(res: Path) -> None:
    """アプリの Contents/Resources/licenses/ に、同梱の Python と部品のライセンス文を入れる（THIRD_PARTY_NOTICES.md の表と対応）。"""
    import zipfile
    dst = res / "licenses"
    shutil.copytree(fetch_python_licenses(), dst / "python")
    whl = next(fetch_wheels("arm64").glob("*.whl"))
    with zipfile.ZipFile(whl) as z:
        lic = next(n for n in z.namelist() if "/licenses/" in n and n.rsplit("/", 1)[-1].startswith("LICENSE"))
        (dst / "pyyaml.LICENSE.txt").write_bytes(z.read(lic))
    shutil.copy2(next(res.glob("node-*/LICENSE")), dst / "nodejs.LICENSE.txt")   # covers the parts inside Node.js, too
    shutil.copy2(res / "bridge" / "THIRD_PARTY_NOTICES.md", dst / "THIRD_PARTY_NOTICES.md")
    shutil.copy2(res / "bridge" / "LICENSE", dst / "DayShirube.LICENSE.txt")


def add_python(res: Path, arch: str) -> Path:
    """res/python-<arch>/ に Python を展開し、WHEELS（PyYAML）を入れる。"""
    dst = res / f"python-{arch}"
    with tempfile.TemporaryDirectory() as tmp:
        run(["tar", "-xzf", str(fetch_python(arch)), "-C", tmp])
        shutil.move(str(Path(tmp) / "python"), dst)
    site = next((dst / "lib").glob("python3.*/site-packages"))
    import zipfile
    for whl in sorted(fetch_wheels(arch).glob("*.whl")):   # wheel は zip。site-packages にそのまま展開すれば入る
        with zipfile.ZipFile(whl) as z:
            z.extractall(site)
    # 使わない部品を外す（小さくし、署名の手間も減らす）: 画面部品の Tcl/Tk、pip（PyYAML は先に入れてある）、試験・開発用
    for pat in ("share", "include", "lib/pkgconfig", "lib/tcl*", "lib/tk*", "lib/itcl*", "lib/thread*", "lib/libtcl*", "lib/libtk*",
                "lib/python3.*/test", "lib/python3.*/idlelib", "lib/python3.*/tkinter", "lib/python3.*/turtledemo",
                "lib/python3.*/turtle.py", "lib/python3.*/ensurepip", "lib/python3.*/pydoc_data", "lib/python3.*/lib2to3",
                "lib/python3.*/config-*", "lib/python3.*/lib-dynload/_tkinter*", "lib/python3.*/site-packages/pip*",
                "bin/pip*", "bin/idle*", "bin/pydoc*", "bin/*-config"):
        for p in dst.glob(pat):
            shutil.rmtree(p) if p.is_dir() and not p.is_symlink() else p.unlink()
    for p in dst.rglob("__pycache__"):
        shutil.rmtree(p, ignore_errors=True)
    return dst


def add_node(res: Path, arch: str) -> Path:
    """Put the official Node.js and npm into res/node-<arch>/, without the local symbols (about 20% smaller)."""
    exe = node_runtime.add(arch, res / f"node-{arch}")
    run(["strip", "-x", str(exe)], stderr=subprocess.DEVNULL)   # it warns that the signature is gone; sign() makes a new one
    return exe


MACHO = {b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\xfe\xed\xfa\xcf"}


def macho_files(root: Path) -> list[Path]:
    out = []
    for p in root.rglob("*"):
        if p.is_file() and not p.is_symlink():
            with open(p, "rb") as f:
                if f.read(4) in MACHO:
                    out.append(p)
    return out


def build_executable(exe: Path, archs, *, chrome_dev=False) -> None:
    """アプリの本体（Swift）を、使う Mac の種類ごとに組み立てて、1つの実行ファイルにまとめる。"""
    with tempfile.TemporaryDirectory() as tmp:
        sources = [str(SWIFT_MAIN)]
        if chrome_dev:
            entry = Path(tmp) / "main.swift"
            shutil.copyfile(SWIFT_MAIN, entry)
            sources = ["-D", "CHROME_DEV", str(entry), str(SWIFT_MAIN.with_name("ChromeBridge.swift"))]
        parts = []
        for arch in archs:
            out = Path(tmp) / f"{NAME}-{arch}"
            run(["swiftc", "-O", "-swift-version", "5", "-target", f"{arch}-apple-macos{MIN_MACOS}",
                 "-module-cache-path", str(Path(tmp) / "modules"), "-o", str(out), *sources])
            parts.append(out)
        if len(parts) == 1:
            shutil.copyfile(parts[0], exe)
        else:
            run(["lipo", "-create", *map(str, parts), "-output", str(exe)])
    exe.chmod(0o755)


def build_app(out: Path, bundle_id: str, archs: list[str] = ()) -> Path:
    v = release.version()
    app = out / f"{NAME}.app"
    shutil.rmtree(app, ignore_errors=True)
    (app / "Contents" / "MacOS").mkdir(parents=True)
    res = app / "Contents" / "Resources"
    res.mkdir()
    with tempfile.TemporaryDirectory() as tmp:   # 本体は配布 ZIP と同じもの（実行権限を残すため ditto で展開）
        release.DIST = Path(tmp)
        z = release.build()
        run(["ditto", "-x", "-k", str(z), str(res)])
    build_executable(app / "Contents" / "MacOS" / NAME, archs)
    icon = res / f"{NAME}.icns"
    macnotify_app.make_icns(icon)
    macnotify_app.build(
        app / "Contents/Helpers" / macnotify_app.APP_NAME, icon,
        arches=tuple(archs), bundle_id=f"{bundle_id}.notifications",
    )
    for arch in archs:
        add_python(res, arch)
        add_node(res, arch)
    add_licenses(res)
    # 標準ライブラリの .pyc を先に作って入れておく（起動中にアプリの中へ書くと署名が壊れるため。中身の照合で使う形にし、日時に頼らない）
    import platform
    py = res / f"python-{platform.machine()}" / "bin" / "python3"
    if py.exists():
        for arch in archs:
            subprocess.run([str(py), "-m", "compileall", "-q", "-j", "0", "--invalidation-mode", "unchecked-hash",
                            str(next((res / f"python-{arch}" / "lib").glob("python3.*")))], check=True, env={"PATH": "/usr/bin:/bin"})
    with open(app / "Contents" / "Info.plist", "wb") as f:
        plistlib.dump({
            "CFBundleName": NAME, "CFBundleDisplayName": NAME, "CFBundleIdentifier": bundle_id,
            "CFBundleExecutable": NAME, "CFBundleIconFile": NAME, "CFBundlePackageType": "APPL",
            "CFBundleShortVersionString": v, "CFBundleVersion": v, "LSMinimumSystemVersion": MIN_MACOS,
            "NSHumanReadableCopyright": "DayShirube",
            "NSPrincipalClass": "NSApplication", "NSHighResolutionCapable": True,
            "LSRequiresNativeExecution": "arm64" in archs,
            "NSLocationUsageDescription": "ブラウザの天気で現在地から近くの空港を選択するために使います。",
            "NSMicrophoneUsageDescription": "チャットの音声入力と録音のために、マイクを使います。",
            "NSSpeechRecognitionUsageDescription": "チャットの音声入力のために、音声認識を使います。",
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},   # 画面は http://localhost（この Mac の中）で開く
        }, f)
    return app


def sign(path: Path, identity: str) -> None:
    cmd = ["codesign", "--force", "--sign", identity]
    if identity != "-":
        cmd += ["--options", "runtime", "--timestamp"]
    if path.suffix == ".app":   # 中の実行ファイル（同梱の Python・ライブラリ）を先に1つずつ署名する（公証の条件）
        nested = macho_files(path / "Contents" / "Resources")
        helper = path / "Contents/Helpers" / macnotify_app.APP_NAME
        if helper.is_dir():
            nested.append(helper)
        print(f"中の実行ファイル {len(nested)} 個に署名します", flush=True)
        resources = path / "Contents" / "Resources"
        for p in nested:   # 1つずつ。時刻の証明（--timestamp）の問い合わせが一時的に失敗することがあるので、3回まで試す
            for attempt in range(3):
                extra = ["--entitlements", str(NODE_ENTITLEMENTS)] if p.name == "node" and p.parent.parent == resources else []
                r = subprocess.run(cmd + extra + [str(p)], capture_output=True, text=True)
                if r.returncode == 0:
                    break
                print(f"署名をやり直します（{attempt + 1}回目）: {p.name}: {r.stderr.strip()}", flush=True)
                __import__("time").sleep(3)
            else:
                raise SystemExit(f"{p} に署名できませんでした: {r.stderr.strip()}")
    if path.suffix == ".app":   # アプリの本体にだけ、マイクの権限を付ける
        cmd += ["--entitlements", str(ENTITLEMENTS)]
    run(cmd + [str(path)])
    run(["codesign", "--verify", "--strict", "--verbose=2", str(path)])


def notarize(path: Path, profile: str) -> None:
    """path（.zip か .dmg）を公証に出して、終わるまで待つ。"""
    run(["xcrun", "notarytool", "submit", str(path), "--keychain-profile", profile, "--wait"])


def build_dmg(app: Path, out: Path) -> Path:
    dmg = out / f"{NAME}-{release.version()}.dmg"
    dmg.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp) / NAME
        stage.mkdir()
        run(["ditto", str(app), str(stage / app.name)])
        (stage / "Applications").symlink_to("/Applications")   # ドラッグで入れる先
        # LZMA (macOS 10.15+). Converting a finished image packs it much better than "create -format ULMO" does.
        image = Path(tmp) / "image.dmg"
        run(["hdiutil", "create", "-volname", NAME, "-srcfolder", str(stage), "-format", "UDZO", str(image)], capture_output=True)
        run(["hdiutil", "convert", str(image), "-format", "ULMO", "-o", str(dmg)], capture_output=True)
    return dmg


def main(argv: list[str]) -> int:
    if not argv or argv[0] not in ("build", "identities"):
        print(__doc__); return 1
    if argv[0] == "identities":
        print("\n".join(identities()) or "（署名に使える証明書がありません）"); return 0
    def opt(name: str) -> str | None:
        return argv[argv.index(name) + 1] if name in argv and argv.index(name) + 1 < len(argv) else None
    out = Path(opt("--out") or APP / "dist").resolve()
    out.mkdir(parents=True, exist_ok=True)
    identity = pick_identity(opt("--sign"))
    profile = opt("--notarize")
    if profile and identity == "-":
        raise SystemExit("公証には Developer ID Application の署名が要ります（--sign - では出せません）")
    arch = opt("--arch") or "both"
    if arch not in ("both", *PY_ARCH):
        raise SystemExit("--arch は both・arm64・x86_64 のどれかです")
    app = build_app(out, opt("--bundle-id") or "com.dayshirube.app", list(PY_ARCH) if arch == "both" else [arch])
    sign(app, identity)
    if profile:
        with tempfile.TemporaryDirectory() as tmp:
            z = Path(tmp) / f"{NAME}.zip"
            run(["ditto", "-c", "-k", "--keepParent", str(app), str(z)])
            notarize(z, profile)
        run(["xcrun", "stapler", "staple", str(app)])
    dmg = build_dmg(app, out)
    if identity != "-":
        sign(dmg, identity)
    if profile:
        notarize(dmg, profile)
        run(["xcrun", "stapler", "staple", str(dmg)])
        subprocess.run(["spctl", "--assess", "--type", "execute", "--verbose=2", str(app)])
    print(f"アプリ: {app}\nDMG: {dmg}" + ("" if profile else "\n（公証はしていません。--notarize <プロファイル名> で公証します）"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
