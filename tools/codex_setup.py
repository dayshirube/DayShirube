"""Bridge が使う Codex CLI（OpenAI 公式の単体版）の導入と状態。

  python3 tools/codex_setup.py status              今使われる codex の場所・版・ログイン・状態 DB
  python3 tools/codex_setup.py install [版|latest]  公式リリースから入れる（既定は検証した版 PINNED）

なぜ単体版か（docs/agents.md）:
  - WSL では Windows の npm 版 codex が PATH で先に見つかり、Linux 側に node が無いと動かない。
  - Codex のデスクトップアプリと状態 DB（state_*.sqlite）を共有すると、版の違いで移行に失敗し、会話の再開ができないことがある。
    Bridge が入れた単体版には、Bridge 専用の状態 DB の場所（sqlite_home）を渡す（agents.py）。デスクトップ側の DB には触らない。
  - ツールを使う依頼（ファイルを読む・議事録の整理など）には、同じ版の codex-code-mode-host が要る。

入れる場所: ~/.local/opt/codex/<版>/{codex, codex-code-mode-host}、~/.local/bin/codex はそこへのリンク。
確かめ方: GitHub のリリースの各ファイルに付いている SHA-256（API の digest）と、落としたファイルを照らし合わせる。
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

PINNED = "0.169.0"   # Bridge で新規・再開・ツール実行まで確かめた版（上げるときは docs/agents.md の確認をしてから）
REPO = "openai/codex"
PARTS = ("codex", "codex-code-mode-host")


def home() -> Path:
    return Path.home()


def opt_dir(version: str) -> Path:
    return home() / ".local" / "opt" / "codex" / version


def bin_link() -> Path:
    return home() / ".local" / "bin" / "codex"


def state_dir() -> Path:
    """Bridge から動かす Codex の状態 DB（sqlite_home）。デスクトップアプリとは分ける。"""
    return home() / ".local" / "share" / "bridge" / "codex-state"


def is_managed(exe: str | Path | None) -> bool:
    """Bridge が入れた単体版か（~/.local/opt/codex/ の下を指している）。"""
    if not exe:
        return False
    try:
        return (home() / ".local" / "opt" / "codex") in Path(exe).resolve().parents
    except OSError:
        return False


def find_bin() -> str | None:
    """チャットで使う codex。Bridge が入れたもの → PATH（Windows 側 /mnt/ は除く）→ nvm の順。"""
    if sys.platform == "win32":
        from windows_cli import find_executable, user_app_data

        # Use the npm package's native executable, since chat arguments are not shell commands.
        paths = [Path("codex.exe")]
        arch = {"amd64": ("x64", "x86_64"), "x86_64": ("x64", "x86_64"),
                "arm64": ("arm64", "aarch64"), "aarch64": ("arm64", "aarch64")}.get(platform.machine().lower())
        if arch:
            npm_arch, triple_arch = arch
            packages = Path("node_modules") / "@openai"
            vendor = Path("vendor") / f"{triple_arch}-pc-windows-msvc"
            for package in (packages / f"codex-win32-{npm_arch}", packages / "codex"):
                paths.extend(package / vendor / directory / "codex.exe" for directory in ("bin", "codex"))
        installed = user_app_data("LOCALAPPDATA", "Local") / "Programs/OpenAI/Codex/bin"
        npm = user_app_data("APPDATA", "Roaming") / "npm"
        return find_executable(tuple(paths), installed, npm)
    link = bin_link()
    if link.exists() and os.access(link, os.X_OK):
        return str(link)
    for d in os.environ.get("PATH", "").split(os.pathsep):
        if not d or d.startswith("/mnt/"):
            continue
        c = Path(d) / "codex"
        if c.is_file() and os.access(c, os.X_OK):
            return str(c)
    for c in sorted(home().glob(".nvm/versions/node/*/bin/codex"), reverse=True):
        return str(c)
    return None


def _target() -> str:
    m = platform.machine().lower()
    arch = {"x86_64": "x86_64", "amd64": "x86_64", "aarch64": "aarch64", "arm64": "aarch64"}.get(m)
    if not arch or sys.platform != "linux":
        raise RuntimeError(f"この環境（{sys.platform} {m}）の単体版は用意していません")
    return f"{arch}-unknown-linux-musl"


def _get(url: str, accept: str = "application/json"):
    req = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "bridge-setup"})
    return urllib.request.urlopen(req, timeout=60)


def _release(version: str) -> dict:
    url = f"https://api.github.com/repos/{REPO}/releases/" + ("latest" if version == "latest" else f"tags/rust-v{version}")
    with _get(url) as r:
        return json.load(r)


def _download(asset: dict, dst: Path) -> None:
    want = str(asset.get("digest") or "")
    if not want.startswith("sha256:"):
        raise RuntimeError(f"{asset['name']} に SHA-256 が付いていないので入れません")
    h = hashlib.sha256()
    with _get(asset["browser_download_url"], "application/octet-stream") as r, open(dst, "wb") as f:
        while chunk := r.read(1 << 20):
            h.update(chunk)
            f.write(chunk)
    if h.hexdigest() != want.split(":", 1)[1]:
        raise RuntimeError(f"{asset['name']} の SHA-256 が公開値と合いません（落とし直してください）")


def _extract_one(tgz: Path, dst: Path) -> None:
    """tar.gz の中の実行ファイル（1つ）を dst に置く。"""
    with tarfile.open(tgz) as t:
        files = [m for m in t.getmembers() if m.isfile()]
        if len(files) != 1:
            raise RuntimeError(f"{tgz.name} の中身が想定と違います（{len(files)} ファイル）")
        src = t.extractfile(files[0])
        with open(dst, "wb") as f:
            shutil.copyfileobj(src, f)
    dst.chmod(0o755)


def install(version: str = PINNED, log=print) -> dict:
    target = _target()
    rel = _release(version)
    ver = str(rel["tag_name"]).removeprefix("rust-v")
    assets = {a["name"]: a for a in rel.get("assets") or []}
    dest = opt_dir(ver)
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for part in PARTS:
            name = f"{part}-{target}.tar.gz"
            if name not in assets:
                raise RuntimeError(f"リリース {ver} に {name} がありません")
            if (dest / part).exists():
                log(f"  {part} {ver} は入っています")
                continue
            log(f"  {name} を取得中（{assets[name]['size'] // (1 << 20)} MB）…")
            tgz = Path(tmp) / name
            _download(assets[name], tgz)
            _extract_one(tgz, dest / part)
            log(f"  {part} {ver} を {dest} に置きました（SHA-256 一致）")
    link = bin_link()
    link.parent.mkdir(parents=True, exist_ok=True)
    if link.is_symlink() or not link.exists():
        link.unlink(missing_ok=True)
    else:
        bak = link.with_name("codex.bak")
        link.rename(bak)
        log(f"  既にあった {link} を {bak.name} に退避")
    link.symlink_to(dest / "codex")
    state_dir().mkdir(parents=True, exist_ok=True)
    return status()


def _run(argv: list[str], timeout: int = 20) -> tuple[int, str]:
    try:
        r = subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
        return r.returncode, (r.stdout + r.stderr).strip()
    except Exception as ex:
        return -1, str(ex)


def default_model(config_home: Path | None = None) -> str | None:
    """~/.codex/config.toml の model（無ければ CLI の既定で、名前は分からない）。"""
    f = (config_home or Path(os.environ.get("CODEX_HOME") or home() / ".codex")) / "config.toml"
    try:
        import tomllib
        return (tomllib.loads(f.read_text(encoding="utf-8")).get("model") or None) if f.exists() else None
    except Exception:
        return None


def status() -> dict:
    exe = find_bin()
    path_match = shutil.which("codex") if sys.platform != "win32" else None
    out = {"path": exe, "managed": is_managed(exe), "pinned": PINNED, "version": None, "login": None,
           "state_dir": str(state_dir()) if is_managed(exe) else None, "default_model": default_model(),
           "windows_shim": bool(path_match and path_match.startswith("/mnt/"))}
    if exe:
        import re
        code, txt = _run([exe, "--version"])
        m = re.search(r"\b(\d+\.\d+\.\d+(?:[-.][\w.]+)?)\b", "\n".join(l for l in txt.splitlines() if not l.startswith("WARNING")))
        out["version"] = m.group(1) if code == 0 and m else None
        code, txt = _run([exe, "login", "status"])
        lines = [l for l in txt.splitlines() if l.strip() and not l.startswith("WARNING")]
        out["auth_state"] = "signed_in" if code == 0 else "signed_out" if "not logged in" in txt.casefold() else "unknown"
        out["login"] = lines[0] if lines else ("ログイン済み" if code == 0 else "不明")
        out["logged_in"] = code == 0
    return out


def status_text() -> str:
    s = status()
    if not s["path"]:
        return ("codex が見つかりません。python3 tools/setup.py <ワークスペース> --link --install-codex で入れられます"
                + ("（Windows 側の codex は WSL からは使いません）" if s["windows_shim"] else ""))
    return "\n".join([
        f"codex: {s['path']}（{'Bridge が入れた単体版' if s['managed'] else 'Bridge 管理外'}・版 {s['version'] or '不明'}・検証済みの版 {s['pinned']}）",
        f"ログイン: {s['login']}",
        f"状態 DB: {s['state_dir'] or '（Codex の既定。デスクトップアプリと共有）'}",
        f"既定のモデル: {s['default_model'] or '（CLI の既定）'}",
    ])


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["install"]:
        install(a[1] if len(a) > 1 else PINNED)
        print(status_text())
    else:
        print(status_text())
