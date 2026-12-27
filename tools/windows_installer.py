"""Build a per-user Windows setup executable from the standard Windows payload."""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile

import release
import windows_app


BOOTSTRAPPER = "MicrosoftEdgeWebview2Setup.exe"
BOOTSTRAPPER_URL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
# Microsoft republishes the evergreen bootstrapper behind this fixed link, so a pinned SHA-256
# breaks the build whenever it changes. Accept it by its Authenticode signature instead.
MICROSOFT_SIGNER = "CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US"
SETUP = "DayShirube-Setup.exe"


def _powershell() -> list[str]:
    if os.name == "nt":
        return ["powershell.exe"]
    found = shutil.which("powershell.exe")
    if not found:
        raise RuntimeError("Checking the WebView2 bootstrapper signature needs Windows PowerShell (run on Windows or WSL)")
    return [found]


def _signature(path: Path) -> tuple[str, str]:
    """Return the Authenticode status and signer subject of a file, as Windows PowerShell reports them."""
    target = str(path.resolve())
    if os.name != "nt":
        target = subprocess.check_output(["wslpath", "-aw", target], text=True).strip()
    literal = target.replace("'", "''")
    # No double quotes in the script: they do not survive the Windows command line intact.
    script = (f"$s = Get-AuthenticodeSignature -LiteralPath '{literal}'; "
              "Write-Output ([string]$s.Status); Write-Output ([string]$s.SignerCertificate.Subject)")
    # A PSModulePath inherited from PowerShell 7 stops Windows PowerShell from loading its own Security module.
    environment = {k: v for k, v in os.environ.items() if k.upper() != "PSMODULEPATH"}
    result = subprocess.run([*_powershell(), "-NoProfile", "-NonInteractive", "-Command", script],
                            capture_output=True, text=True, env=environment)
    lines = [line.strip() for line in result.stdout.splitlines()]
    if result.returncode or not lines or not lines[0]:
        raise ValueError(f"Could not read the signature of {path.name}: {(result.stderr or result.stdout).strip()[:500]}")
    return lines[0], (lines[1] if len(lines) > 1 else "")


def _check_microsoft_signed(path: Path) -> None:
    status, subject = _signature(path)
    if status != "Valid" or subject != MICROSOFT_SIGNER:
        raise ValueError(f"{path.name} is not validly signed by Microsoft (status: {status or 'none'}, signer: {subject or 'none'})")


def fetch_bootstrapper() -> Path:
    windows_app.CACHE.mkdir(parents=True, exist_ok=True)
    path = windows_app.CACHE / BOOTSTRAPPER
    if path.is_file():
        try:
            _check_microsoft_signed(path)
            return path
        except ValueError:
            path.unlink()
    with tempfile.TemporaryDirectory(dir=windows_app.CACHE) as directory:
        staged = Path(directory) / BOOTSTRAPPER
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(staged), BOOTSTRAPPER_URL], check=True)
        _check_microsoft_signed(staged)
        staged.replace(path)
    return path


def checksum(installer: Path) -> Path:
    checksum_file = installer.with_suffix(".exe.sha256")
    # Bytes, not text: Windows would write CRLF, and sha256sum --check then looks for a file name that ends in \r
    checksum_file.write_bytes(f"{hashlib.sha256(installer.read_bytes()).hexdigest()}  {installer.name}\n".encode("ascii"))
    return checksum_file


def build(*, preview: bool, compiler: str, bundle: Path | None = None) -> Path:
    version = release.version()
    release.vtuple(version)
    bootstrapper = fetch_bootstrapper()
    bundle = bundle or windows_app.build(preview=preview)
    output = release.DIST / ("windows-preview" if preview else "windows")
    output.mkdir(parents=True, exist_ok=True)
    win_compiler = os.name == "nt" or compiler.lower().endswith(".exe")

    def compiler_path(path: Path) -> str:
        path = path.resolve()
        if win_compiler and os.name != "nt":
            return subprocess.check_output(["wslpath", "-aw", str(path)], text=True).strip()
        return str(path)

    with tempfile.TemporaryDirectory(dir=output) as staging:
        stage = Path(staging)
        with ZipFile(bundle) as package:
            package.extractall(stage)
        payload = stage / "bridge"
        if (payload / "VERSION").read_text(encoding="utf-8").strip() != version or not (payload / "DayShirube.exe").is_file():
            raise ValueError("The Windows ZIP does not match the installer version")
        prefix = "/" if win_compiler else "-"
        values = {"PAYLOAD": compiler_path(payload), "SETUP_EXE": compiler_path(stage / SETUP),
                  "BOOTSTRAPPER": compiler_path(bootstrapper), "APP_VERSION": version,
                  "APP_ID": "DayShirubePreview" if preview else "DayShirube",
                  "APP_LABEL": "DayShirube Preview" if preview else "DayShirube"}
        setup_script = release.APP / "tools" / "windows_desktop" / "DayShirube.nsi"
        subprocess.run([compiler, f"{prefix}INPUTCHARSET", "UTF8", *(f"{prefix}D{k}={v}" for k, v in values.items()),
                        compiler_path(setup_script)], check=True)
        (stage / SETUP).replace(output / SETUP)
    checksum(output / SETUP)
    return output / SETUP


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", action="store_true", help="Build a separate local preview install")
    parser.add_argument("--makensis", default=shutil.which("makensis") or shutil.which("makensis.exe"), help="Path to the NSIS compiler")
    options = parser.parse_args()
    if not options.makensis:
        parser.error("Install NSIS or pass --makensis PATH")
    print(build(preview=options.preview, compiler=options.makensis))
