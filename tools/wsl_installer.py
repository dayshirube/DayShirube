"""Build the Windows download for DayShirube's Ubuntu/WSLg desktop."""

import hashlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "tools/wsl_desktop"
FILES = ("Install-WSL.cmd", "README.txt", "install.sh", "install.py", "requirements.txt", "launch", "app.py")
NAME = "DayShirube-WSL-Setup"


def build(output):
    output.mkdir(parents=True, exist_ok=True)
    path = output / (NAME + ".zip")
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
        for name in (*FILES, "LICENSE"):
            source = (ROOT if name == "LICENSE" else SOURCE) / name
            data = source.read_text(encoding="utf-8")
            if name in ("Install-WSL.cmd", "README.txt"):
                data = data.replace("\n", "\r\n")
            member = ZipInfo(NAME + "/" + name)
            member.create_system = 3
            member.external_attr = (0o100755 if name in ("launch", "install.sh") else 0o100644) << 16
            archive.writestr(member, data.encode("utf-8"), compress_type=ZIP_DEFLATED)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    path.with_suffix(".zip.sha256").write_bytes(f"{digest}  {path.name}\n".encode("ascii"))
    return path


if __name__ == "__main__":
    print(build(ROOT / "dist/wsl"))
