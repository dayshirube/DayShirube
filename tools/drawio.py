"""draw.io の図（.drawio と .drawio.svg）を資料の画面で見る・直すための読み書き。

tasks.py serve の /api/md から呼ぶ。パスの検査（登録フォルダの中か）と書いてよいかは、呼ぶ側（12_docs.py）で済ませてから渡す。
- .drawio      … 中身がそのまま draw.io の XML（<mxfile>）。
- .drawio.svg  … 見た目は SVG。<svg> の content 属性に draw.io の XML が入っている（画像としても資料に貼れる）。
画面は XML を受け取り、表示は app/vendor/drawio-viewer.min.js、編集は draw.io 公式の埋め込みエディタ（embed.diagrams.net）で行う。
"""
from __future__ import annotations

import hashlib
import re
from html import unescape
from pathlib import Path

MAX_BYTES = 20_000_000   # 画像を埋め込んだ図もあるので、コードより大きめ
SVG_CONTENT = re.compile(r"""<svg\b[^>]*?\scontent=(["'])(.*?)\1""", re.S | re.I)


def is_drawio(name: str) -> bool:
    n = str(name).lower()
    return n.endswith(".drawio") or n.endswith(".drawio.svg")


def is_svg(f: Path) -> bool:
    return f.name.lower().endswith(".drawio.svg")


def title(f: Path) -> str:
    return re.sub(r"\.drawio(\.svg)?$", "", f.name, flags=re.I)


def rev(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:16]


def _xml_of(data: bytes, svg: bool) -> str:
    text = data.decode("utf-8", "replace")
    if not svg:
        return text
    m = SVG_CONTENT.search(text)
    if not m:
        raise OSError("draw.io の図の情報が入っていない SVG です（draw.io で「SVG（図を含める）」で保存したものだけ開けます）")
    return unescape(m.group(2))


def read(f: Path) -> dict:
    data = f.read_bytes()
    if len(data) > MAX_BYTES:
        raise OSError("大きすぎる図です（20MB まで）")
    return {"kind": "drawio", "xml": _xml_of(data, is_svg(f)), "rev": rev(data), "format": "svg" if is_svg(f) else "xml"}


def search_text(f: Path) -> str:
    """一覧の本文検索用: 図の中の文字（value・label）だけ。圧縮して保存された図は拾えない"""
    try:
        xml = _xml_of(f.read_bytes(), is_svg(f))
    except (OSError, ValueError):
        return ""
    vals = [unescape(v) for v in re.findall(r'\s(?:value|label)="([^"]*)"', xml)]
    return " ".join(re.sub(r"<[^>]+>", " ", v) for v in vals if v.strip())


def save(f: Path, old_rev: str, xml: str, svg: str = "") -> dict:
    """図を書き換える。開いたときの中身（old_rev）と今の中身が同じときだけ。.drawio.svg は svg（エディタが書き出した、図を含む SVG）で保存"""
    cur = f.read_bytes()
    if rev(cur) != str(old_rev):
        raise ValueError("開いた後に図が書き換えられています（ほかの画面・エディタ・Claude）。開き直してから編集してください")
    xml = str(xml or "").strip()
    if not re.match(r"<(mxfile|mxGraphModel)\b", xml):
        raise ValueError("draw.io の図ではありません")
    if is_svg(f):
        out = str(svg or "").strip()
        if not re.match(r"(<\?xml[^>]*>\s*)?(<!DOCTYPE[^>]*>\s*)?<svg\b", out) or not SVG_CONTENT.search(out):
            raise ValueError("SVG の書き出しに失敗しました（図の情報が入っていません）")
    else:
        out = xml
    body = (out + "\n").encode("utf-8")
    if len(body) > MAX_BYTES:
        raise ValueError("大きすぎる図です（20MB まで）")
    f.write_bytes(body)
    return {"path": str(f), "rev": rev(body)}



# ---------- 素材庫（diagram-assets/）: 自分で置いたロゴ・アイコンを、エディタの左の一覧と AI の図に使う ----------
# 置き場: 図のある作業フォルダの diagram-assets/ と、ワークスペースの diagram-assets/（同じ名前なら作業フォルダが先）。
# サブフォルダがまとまり（github/・terraform/ など）。名前は「まとまり/ファイル名（拡張子なし）」。
ASSET_DIR = "diagram-assets"
ASSET_MIME = {".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
ASSET_MAX = 2_000_000
ICON = 64   # 置いたときの大きさ（長い辺）。図の中で自由に変えられる
ASSET_REF = re.compile(r"image=asset:([^;\"'&<>\s]+)")


def _img_size(data: bytes, ext: str) -> tuple[float, float]:
    import struct
    try:
        if ext == ".png" and data[12:16] == b"IHDR":
            return struct.unpack(">II", data[16:24])
        if ext == ".gif":
            return struct.unpack("<HH", data[6:10])
        if ext == ".svg":
            head = data[:4000].decode("utf-8", "replace")
            svg = re.search(r"<svg\b[^>]*>", head, re.S)
            tag = svg.group(0) if svg else ""
            num = lambda k: (m := re.search(rf'\s{k}=["\']\s*([\d.]+)\s*(px)?["\']', tag)) and float(m.group(1))
            if num("width") and num("height"):
                return num("width"), num("height")
            vb = re.search(r'viewBox=["\']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)', tag)
            if vb:
                return float(vb.group(1)), float(vb.group(2))
    except Exception:
        pass
    return ICON, ICON


def asset_list(dirs: list[Path]) -> list[dict]:
    """[{name, group, title, path, mime, w, h}]。w・h は長い辺を ICON にそろえた大きさ"""
    out, seen = [], set()
    for d in dirs:
        if not d.is_dir():
            continue
        for f in sorted(d.rglob("*")):
            ext = f.suffix.lower()
            rel = f.relative_to(d)
            if ext not in ASSET_MIME or not f.is_file() or any(p.startswith(".") for p in rel.parts) or f.stat().st_size > ASSET_MAX:
                continue
            name = rel.with_suffix("").as_posix()
            if name in seen:
                continue
            seen.add(name)
            w, h = _img_size(f.read_bytes(), ext)
            k = ICON / max(w, h, 1)
            out.append({"name": name, "group": rel.parts[0] if len(rel.parts) > 1 else "素材", "title": f.stem, "path": str(f),
                        "mime": ASSET_MIME[ext], "w": round(w * k), "h": round(h * k)})
    return out


def _b64(path: str) -> str:
    import base64
    return base64.b64encode(Path(path).read_bytes()).decode()


def library(dirs: list[Path]) -> list[dict]:
    """エディタの左の一覧に出す形（まとまりごと）: [{id, title, dir, data: [{data, w, h, title, aspect}]}]"""
    groups: dict[str, list] = {}
    for a in asset_list(dirs):
        groups.setdefault(a["group"], []).append({"data": f"data:{a['mime']};base64,{_b64(a['path'])}", "w": a["w"], "h": a["h"], "title": a["title"], "aspect": "fixed"})
    return [{"id": f"ds-assets-{i}", "title": g, "data": items} for i, (g, items) in enumerate(groups.items())]


def image_style(a: dict) -> str:
    # draw.io の style は「;」で区切るので、データ URL の ";base64" は書かない（draw.io 自身もこの形で埋め込む）
    return f"image=data:{a['mime']},{_b64(a['path'])}"


def _find(assets: list[dict], ref: str) -> dict | None:
    hit = [a for a in assets if a["name"] == ref] or [a for a in assets if a["title"] == ref or a["name"].endswith("/" + ref)]
    return hit[0] if len(hit) == 1 else None


def _diagram_models(xml: str) -> list[tuple[str, str]]:
    """(ページ名, mxGraphModel の XML)。圧縮して保存されたページも開く"""
    import base64
    import zlib
    from urllib.parse import unquote
    import xml.etree.ElementTree as ET
    root = ET.fromstring(xml)
    if root.tag == "mxGraphModel":
        return [("", xml)]
    out = []
    for d in root.iter("diagram"):
        m = d.find("mxGraphModel")
        if m is not None:
            out.append((d.get("name") or "", ET.tostring(m, encoding="unicode")))
        elif (d.text or "").strip():
            out.append((d.get("name") or "", unquote(zlib.decompress(base64.b64decode(d.text.strip()), -15).decode("utf-8"))))
    return out


def check_xml(xml: str) -> list[str]:
    """図の作りの誤り（AI が書いた図の確かめ）。空なら問題なし"""
    import xml.etree.ElementTree as ET
    try:
        pages = _diagram_models(xml)
    except Exception as ex:
        return [f"XML として読めません: {ex}"]
    if not pages:
        return ["ページ（<diagram>）がありません"]
    probs = []
    for name, model in pages:
        where = f"ページ「{name}」" if name else "図"
        tree = ET.fromstring(model)
        cells = list(tree.iter("mxCell"))   # object・UserObject の中の mxCell も含む
        ids = {}
        for o in tree.iter():
            if o.tag in ("mxCell", "object", "UserObject") and o.get("id"):
                if o.get("id") in ids:
                    probs.append(f"{where}: id「{o.get('id')}」が重複")
                ids[o.get("id")] = o
        for c in cells:
            for k in ("parent", "source", "target"):
                v = c.get(k)
                if v and v not in ids:
                    probs.append(f"{where}: {k}=「{v}」の部品がありません（id={c.get('id')}）")
            if c.get("edge") == "1" and c.find("mxGeometry") is None:
                probs.append(f"{where}: 線 id={c.get('id')} に mxGeometry がありません")
            if c.get("vertex") == "1" and c.find("mxGeometry") is None:
                probs.append(f"{where}: 図形 id={c.get('id')} に mxGeometry がありません")
            if "\\n" in (c.get("value") or ""):   # 「\n」と書くと改行にならず、文字のまま出る
                probs.append(f"{where}: id={c.get('id')} の文字に「\\n」がそのまま入っています（改行は html=1 なら <br>、そうでなければ &#xa; と書く）")
            if "asset:" in (c.get("style") or ""):
                probs.append(f"{where}: 素材 {c.get('style').split('asset:')[1].split(';')[0]} が埋め込まれていません")
        probs += _off_page(where, tree, ids)
    return probs


def _off_page(where: str, tree, ids: dict) -> list[str]:
    """ページの枠（page="1" と pageWidth・pageHeight）からはみ出す図形。枠の無い図（page="0"）は見ない"""
    if tree.get("page") == "0" or not tree.get("pageWidth"):
        return []
    try:
        pw, ph = float(tree.get("pageWidth")), float(tree.get("pageHeight") or 0)
    except ValueError:
        return []
    layers = {i for i, o in ids.items() if o.get("parent") == "0"}
    out = []
    for c in tree.iter("mxCell"):
        g = c.find("mxGeometry")
        if c.get("vertex") != "1" or g is None or c.get("parent") not in layers:   # 入れ子の図形は親からの位置なので見ない
            continue
        try:
            x, y, w, h = (float(g.get(k) or 0) for k in ("x", "y", "width", "height"))
        except ValueError:
            continue
        if x < 0 or y < 0 or x + w > pw or (ph and y + h > ph):
            out.append(f"{where}: 図形 id={c.get('id')} がページの枠（幅 {pw:g}・高さ {ph:g}）からはみ出しています（配置を詰めるか、pageWidth・pageHeight を広げる）")
    return out


def build(f: Path, dirs: list[Path]) -> dict:
    """AI が書いた .drawio の image=asset:<名前> を、素材庫の画像を埋め込んだ形に置き換え、作りを確かめる。
    {embedded, missing, problems}。missing が無ければ書き戻す"""
    if is_svg(f):
        raise ValueError(".drawio.svg は draw.io のエディタで保存してください（AI が書くのは .drawio）")
    xml = f.read_text(encoding="utf-8")
    assets = asset_list(dirs)
    missing, n = [], 0

    def sub(m):
        nonlocal n
        a = _find(assets, m.group(1))
        if not a:
            missing.append(m.group(1))
            return m.group(0)
        n += 1
        return image_style(a)
    out = ASSET_REF.sub(sub, xml)
    if not missing and out != xml:
        f.write_text(out, encoding="utf-8")
    return {"path": str(f), "embedded": n, "missing": sorted(set(missing)), "problems": check_xml(out)}


def cli(args: list[str], dirs_for) -> int:
    """tasks.py drawio …（AI と本人向け）。dirs_for(図のパス or None) → 素材庫のフォルダ（先のものが優先）"""
    sub = args[0] if args else ""
    if sub == "assets":   # drawio assets [図のパス]: 使える素材の名前
        f = Path(args[1]).expanduser().resolve() if len(args) > 1 else None
        dirs = dirs_for(f)
        assets = asset_list(dirs)
        print("素材庫: " + "、".join(str(d) for d in dirs if d.is_dir()) if any(d.is_dir() for d in dirs) else f"素材庫がまだありません。{dirs[-1]} を作って SVG・PNG を置いてください")
        for a in assets:
            print(f"  {a['name']}  ({a['w']}x{a['h']})")
        if dirs and not assets:
            print("  （素材はまだありません）")
        return 0
    if sub == "logo":   # drawio logo search <word> | add <name>... [--for diagram]: company logos (brand_logos.py)
        import brand_logos
        rest, target = args[1:], None
        if "--for" in rest[:-1]:
            at = rest.index("--for")
            target = Path(rest[at + 1]).expanduser().resolve()
            rest = rest[:at] + rest[at + 2:]
        dirs = dirs_for(target)
        return brand_logos.cli(rest, dirs[0] if target else dirs[-1])
    if sub in ("build", "check") and len(args) > 1:   # drawio build <図.drawio>: 素材を埋め込んで確かめる / check: 確かめるだけ
        f = Path(args[1]).expanduser().resolve()
        if sub == "check":
            probs = check_xml(_xml_of(f.read_bytes(), is_svg(f)))
            print("問題なし" if not probs else "\n".join(probs))
            return 1 if probs else 0
        r = build(f, dirs_for(f))
        print(f"埋め込んだ素材: {r['embedded']}")
        for m in r["missing"]:
            print(f"見つからない素材: {m}（tasks.py drawio assets で名前を確かめる）")
        for p in r["problems"]:
            print("問題: " + p)
        if not r["missing"] and not r["problems"]:
            print("問題なし")
        return 1 if r["missing"] or r["problems"] else 0
    if sub == "png" and len(args) > 1:   # drawio png <図> [--page N] [--out パス] [--scale 2]: 画像にして見直す（AI が自分で見た目を確かめる）
        import drawio_png
        f = Path(args[1]).expanduser().resolve()
        opt = lambda k, d: args[args.index(k) + 1] if k in args and args.index(k) + 1 < len(args) else d
        page = int(opt("--page", "1")) - 1
        out = Path(opt("--out", "")).expanduser().resolve() if "--out" in args else drawio_png.default_out(f, page)
        xml = _xml_of(f.read_bytes(), is_svg(f))
        if "asset:" in xml:
            print("注意: まだ埋め込んでいない素材があります（先に tasks.py drawio build）")
        try:
            r = drawio_png.render(xml, out, page, float(opt("--scale", "1")))
        except (RuntimeError, ValueError, OSError) as ex:
            print(f"{ex}\n（AI のサンドボックスの中ではブラウザが起動できないことがあります。そのときはサンドボックスの外で実行してください）")
            return 1
        print(f"{r['out']}  （{r['width']}x{r['height']}・ページ {r['page'] + 1}/{r['pages']}{'「' + r['name'] + '」' if r['name'] else ''}）")
        return 0
    print("使い方: tasks.py drawio assets [図のパス] | logo search <語> | logo add <名前…> [--for 図] | build <図.drawio> | check <図> | png <図> [--page N] [--out パス] [--scale 2]")
    return 2
