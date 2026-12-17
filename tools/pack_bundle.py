"""パックをファイル1つ（ZIP）で書き出す・取り込む。GitHub を使わずに、Slack やメールでパックを渡すため。

書き出せるのはワークスペースの packs/<id>（自作・人からもらったもの）。中身は「<id>/ のフォルダ」と、
運ぶ途中で壊れていないかを確かめる dayshirube-pack.json（id・版・中身のハッシュ）。
取り込んだパックはワークスペースの packs/<id> に写すだけで、入れはしない（置き場から写すときと同じく、権限を確かめてから入れる）。
詳しくは docs/packs.md の「ファイルで渡す」。
"""
from __future__ import annotations

import io
import json
import re
import shutil
import stat
import tempfile
import zipfile
from pathlib import Path

from contained_paths import check_tree, child
import packs
import yaml

MANIFEST = "dayshirube-pack.json"
FORMAT = 1
MAX_ZIP = 20 * 1024 * 1024        # 受け取るファイルの大きさ
MAX_UNZIPPED = 60 * 1024 * 1024   # 展開したあとの合計
MAX_FILES = 2000
SKIP = (".git", "__pycache__", ".DS_Store", ".base", ".prev")   # .base / .prev: this PC's copies for merging updates
# 渡した先で意味のない・手元の場所が分かる出どころは消す（GitHub の出どころは更新の確認に使うので残す）
SOURCE_KEYS = ("source", "source_ref", "source_sha256", "source_catalog")


def _skip(rel: Path) -> bool:
    return any(x in SKIP or x.startswith(".env") for x in rel.parts)


def _clean_manifest(d: Path) -> None:
    mf = d / "pack.yaml"
    data = yaml.safe_load(mf.read_text(encoding="utf-8")) or {}
    if str(data.get("source") or "").startswith("https://github.com/"):
        return
    if any(k in data for k in SOURCE_KEYS):
        for k in SOURCE_KEYS:
            data.pop(k, None)
        mf.write_text(yaml.safe_dump(data, allow_unicode=True, sort_keys=False), encoding="utf-8")


def export(ws: Path, pack_id: str) -> tuple[str, bytes]:
    """ワークスペースのパックを ZIP にする。(ファイル名, 中身) を返す"""
    if not packs.ID_RE.fullmatch(pack_id):
        raise ValueError("パックの id が不正です")
    src = packs.pack_path(packs.local_root(ws), pack_id)
    check_tree(src, skip=SKIP)
    if not (src / "pack.yaml").is_file():
        raise ValueError(f"書き出せるのはワークスペースのパックだけです（{pack_id} はありません）")
    manifest = yaml.safe_load((src / "pack.yaml").read_text(encoding="utf-8")) or {}
    if isinstance(manifest.get("based_on"), dict) and manifest["based_on"].get("mode") == "code":
        raise ValueError("自分用のコード派生は書き出せません（受け取る側で取り込めないため）")
    import pack_remix
    pack_remix.check_share(ws, src, manifest)
    pack_remix.sign(ws, pack_id)
    with tempfile.TemporaryDirectory(prefix="dayshirube-pack-") as tmp:
        d = packs.pack_path(Path(tmp), pack_id)
        shutil.copytree(src, d, ignore=lambda _, names: [n for n in names if _skip(Path(n))], symlinks=True)
        check_tree(d)
        _clean_manifest(d)
        info = {"format": FORMAT, "id": pack_id, "name": str(manifest.get("name") or pack_id),
                "version": str(manifest.get("version") or ""), "sha256": packs.tree_hash(d)}
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr(MANIFEST, json.dumps(info, ensure_ascii=False, indent=2))
            for f in sorted(d.rglob("*")):
                if f.is_file():
                    z.write(f, f"{pack_id}/{f.relative_to(d).as_posix()}")
    version = re.sub(r"[^0-9A-Za-z.-]", "", info["version"])
    return f"{pack_id}{'-' + version if version else ''}.zip", buf.getvalue()


def _extract(data: bytes, dst: Path) -> dict:
    """ZIP を安全に展開する（外へ出るパス・リンク・大きすぎるものは断る）。dayshirube-pack.json の中身を返す"""
    if len(data) > MAX_ZIP:
        raise ValueError(f"ファイルが大きすぎます（{MAX_ZIP // 1024 // 1024}MB まで）")
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ValueError("パックのファイル（ZIP）ではありません") from None
    with z:
        try:
            info = json.loads(z.read(MANIFEST))
        except (KeyError, ValueError):
            raise ValueError("DayShirube のパックのファイルではありません（dayshirube-pack.json がありません）") from None
        pid = str(info.get("id") or "") if isinstance(info, dict) else ""
        if not packs.ID_RE.fullmatch(pid):
            raise ValueError("パックのファイルの id が不正です")
        if int(info.get("format") or 0) > FORMAT:
            raise ValueError("新しい版の DayShirube で書き出されたファイルです。本体を更新してから取り込んでください")
        items = [x for x in z.infolist() if x.filename != MANIFEST]
        if len(items) > MAX_FILES or sum(x.file_size for x in items) > MAX_UNZIPPED:
            raise ValueError("中身が多すぎます")
        root = packs.pack_path(dst, pid)
        for x in items:
            parts = Path(x.filename).parts
            if x.filename.startswith(("/", "\\")) or "\\" in x.filename or ".." in parts or not parts or parts[0] != pid:
                raise ValueError(f"パックの外を指すファイルがあります（{x.filename}）")
            if stat.S_ISLNK(x.external_attr >> 16):
                raise ValueError(f"リンクのファイルは取り込めません（{x.filename}）")
            out = child(dst, x.filename)
            if not out.is_relative_to(root):
                raise ValueError(f"パックの外を指すファイルがあります（{x.filename}）")
            if x.is_dir():
                out.mkdir(parents=True, exist_ok=True)
                continue
            out.parent.mkdir(parents=True, exist_ok=True)
            if out.exists():
                raise ValueError("パックのファイル名が重複しています")
            with z.open(x) as r, out.open("xb") as w:
                shutil.copyfileobj(r, w)
    return info


def import_bytes(ws: Path, data: bytes) -> dict:
    """ZIP をワークスペースの packs/<id> に写す（まだ入れない）。一覧の1件を返す"""
    with tempfile.TemporaryDirectory(prefix="dayshirube-pack-") as tmp:
        info = _extract(data, Path(tmp))
        base = packs.pack_path(Path(tmp), info["id"])
        # Fetched は手元のフォルダとして、pack.yaml・id・本体との重なり・コード派生・ハッシュを確かめる
        with packs.Fetched(str(base), sha256=str(info.get("sha256") or "")) as fx:
            if fx.id != info["id"]:
                raise ValueError("ファイルの id と pack.yaml の id が違います")
            dst = packs.pack_path(packs.local_root(ws), fx.id)
            if dst.exists():
                raise FileExistsError(f"同じ ID（{fx.id}）のパックが手元にあります。新しい版にするときは、マイパックの「…」→「外す」で外してから取り込んでください")
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(base, dst, ignore=shutil.ignore_patterns(*SKIP))   # 出どころ（一時フォルダ）は残さない
    return next(x for x in packs.list_packs(ws) if x["id"] == info["id"])


def import_file(ws: Path, path: str) -> dict:
    return import_bytes(ws, Path(path).expanduser().read_bytes())


def default_out_dir() -> Path:
    down = Path.home() / "Downloads"
    return down if down.is_dir() else Path.cwd()


def cli(ws: Path, args: list[str]) -> int:
    """tasks.py pack export <id> [--out <フォルダかファイル>]"""
    if not args or args[0].startswith("-"):
        print("使い方: tasks.py pack export <id> [--out <フォルダかファイル>]")
        return 1
    name, data = export(ws, args[0])
    out = Path(args[args.index("--out") + 1]).expanduser() if "--out" in args[:-1] else default_out_dir()
    target = out / name if out.is_dir() else out
    target.write_bytes(data)
    print(f"書き出しました: {target}\n受け取った人は、画面の「パック」→「マイパック」の「ファイルから追加」か、"
          f"tasks.py pack add <ファイル> で取り込めます。")
    return 0
