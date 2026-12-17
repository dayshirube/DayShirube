"""Company look for the slide-deck pack: read colours, fonts and logo candidates from a template.

  tasks.py slides brand import <name> <template.pptx|.potx> [--label 表示名]
  tasks.py slides brand set <name> key=value ...    (logo=images/x.png  footer="社外秘"  accent=#C8102E  font="BIZ UDPゴシック"  cover=light|dark)
  tasks.py slides brand list | show <name>

A brand is a record in data/pack-store/slide-deck/group-brands/<name>.json (the screen lists it) and its
images live in data/slide-deck/brands/<name>/. A deck uses it with "brand": "<name>".
"""
import json
import os
import re
import tempfile
import zipfile
from pathlib import Path
from xml.dom import minidom

EMU = 914400
NAME_RE = re.compile(r"^[a-z0-9_-]{1,30}$")
COLOR_KEYS = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"]
SETTABLE = {"label", "logo", "logo_dark", "footer", "accent", "dark", "font", "cover"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".tif", ".tiff"}


class Brands:
    def __init__(self, ws: Path, root: Path, node):
        self.store = ws / "data" / "pack-store" / "slide-deck" / "group-brands"
        self.files = root / "brands"
        self.root = root                     # data/slide-deck; records keep paths relative to it
        self.node = node                     # deck.node(script, *args, quiet=True)

    # ---- records -------------------------------------------------------------------------------
    def path(self, name: str) -> Path:
        if not NAME_RE.fullmatch(name):
            raise SystemExit(f"bad brand name: {name} (a-z 0-9 - _ , up to 30)")
        return self.store / f"{name}.json"

    def load(self, name: str) -> dict:
        p = self.path(name)
        if not p.exists():
            raise SystemExit(f"no brand: {name} (slides brand list)")
        return json.loads(p.read_text(encoding="utf-8"))["brand"]

    def save(self, name: str, b: dict) -> None:
        p = self.path(name)
        p.parent.mkdir(parents=True, exist_ok=True)
        rec = {"v": 1, "index": {"label": b.get("label") or name, "accent": b.get("accent", ""), "dark": b.get("dark", ""),
                                 "logo": b.get("logo", ""), "font": b.get("font", "")}, "brand": b}
        fd, tmp = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False, indent=1) + "\n")
        os.replace(tmp, p)

    # ---- reading a template --------------------------------------------------------------------
    @staticmethod
    def _theme(z: zipfile.ZipFile) -> str:
        rels = z.read("ppt/slideMasters/_rels/slideMaster1.xml.rels").decode()
        m = re.search(r'Target="\.\./theme/(theme\d+\.xml)"', rels)
        return z.read(f"ppt/theme/{m.group(1) if m else 'theme1.xml'}").decode()

    @staticmethod
    def _colors(theme: str) -> dict:
        out = {}
        for k in COLOR_KEYS:
            m = re.search(rf"<a:{k}>(.*?)</a:{k}>", theme, re.S)
            if m:
                v = re.search(r'srgbClr val="([0-9A-Fa-f]{6})"', m.group(1)) or re.search(r'lastClr="([0-9A-Fa-f]{6})"', m.group(1))
                if v:
                    out[k] = v.group(1).upper()
        return out

    @staticmethod
    def _fonts(theme: str) -> dict:
        out = {}
        for part, key in (("majorFont", "head"), ("minorFont", "body")):
            m = re.search(rf"<a:{part}>(.*?)</a:{part}>", theme, re.S)
            if not m:
                continue
            latin = re.search(r'<a:latin typeface="([^"]*)"', m.group(1))
            ea = re.search(r'<a:ea typeface="([^"]*)"', m.group(1))
            jpan = re.search(r'<a:font script="Jpan" typeface="([^"]*)"', m.group(1))
            out[key] = (latin.group(1) if latin else "")
            out[f"ea_{key}"] = (ea.group(1) if ea and ea.group(1) else (jpan.group(1) if jpan else ""))
        return out

    @staticmethod
    def _images(z: zipfile.ZipFile) -> list[dict]:
        """Pictures placed on the masters and layouts, with where they sit (logos are small and near a corner)."""
        sw, sh = 12192000, 6858000
        pres = z.read("ppt/presentation.xml").decode()
        m = re.search(r'<p:sldSz cx="(\d+)" cy="(\d+)"', pres)
        if m:
            sw, sh = int(m.group(1)), int(m.group(2))
        found = {}
        parts = [n for n in z.namelist() if re.match(r"ppt/(slideMasters/slideMaster|slideLayouts/slideLayout)\d+\.xml$", n)]
        for part in parts:
            rel_name = re.sub(r"/([^/]+)$", r"/_rels/\1.rels", part)
            if rel_name not in z.namelist():
                continue
            rels = dict(re.findall(r'Id="(rId\d+)"[^>]*Target="\.\./media/([^"]+)"', z.read(rel_name).decode()))
            rels.update({k: v for v, k in re.findall(r'Target="\.\./media/([^"]+)"[^>]*Id="(rId\d+)"', z.read(rel_name).decode())})
            xml = z.read(part).decode()
            for pic in re.findall(r"<p:pic>.*?</p:pic>", xml, re.S):
                rid = re.search(r'r:embed="(rId\d+)"', pic)
                off = re.search(r'<a:off x="(-?\d+)" y="(-?\d+)"', pic)
                ext = re.search(r'<a:ext cx="(\d+)" cy="(\d+)"', pic)
                if not rid or rid.group(1) not in rels:
                    continue
                media = rels[rid.group(1)]
                x, y = (int(off.group(1)), int(off.group(2))) if off else (0, 0)
                w, h = (int(ext.group(1)), int(ext.group(2))) if ext else (0, 0)
                area = (w * h) / (sw * sh) if sw and sh else 0
                corner = (x + w / 2 < sw * 0.3 or x + w / 2 > sw * 0.7) and (y + h / 2 < sh * 0.25 or y + h / 2 > sh * 0.75)
                found.setdefault(media, {"media": media, "where": part.split("/")[-1].replace(".xml", ""),
                                         "w_in": round(w / EMU, 2), "h_in": round(h / EMU, 2), "area": round(area, 3),
                                         "logo_like": area < 0.05 and corner})
        return sorted(found.values(), key=lambda c: (not c["logo_like"], c["area"]))

    def import_template(self, name: str, src: str, label: str = "") -> int:
        f = Path(src).expanduser()
        if not f.is_file():
            raise SystemExit(f"no such file: {src}")
        try:
            z = zipfile.ZipFile(f)
            theme = self._theme(z)
        except (zipfile.BadZipFile, KeyError):
            raise SystemExit("not a .pptx / .potx file (Keynote and .key files cannot be read; save as .pptx first)")
        minidom.parseString(theme)  # must be valid XML
        colors, fonts = self._colors(theme), self._fonts(theme)
        pres = z.read("ppt/presentation.xml").decode()
        m = re.search(r'<p:sldSz cx="(\d+)" cy="(\d+)"', pres)
        ratio = (int(m.group(1)) / int(m.group(2))) if m else 16 / 9
        out_dir = self.files / name / "images"
        out_dir.mkdir(parents=True, exist_ok=True)
        cands, skipped = [], []
        for c in self._images(z):
            ext = Path(c["media"]).suffix.lower()
            if ext not in IMAGE_EXT:
                skipped.append(c["media"])   # EMF / WMF: sharp cannot draw them
                continue
            raw = out_dir / ("src-" + c["media"])
            raw.write_bytes(z.read(f"ppt/media/{c['media']}"))
            png = out_dir / (Path(c["media"]).stem + ".png")
            try:
                self.node("media.cjs", "png", str(raw), str(png))
            finally:
                raw.unlink(missing_ok=True)
            cands.append({**c, "file": png.relative_to(self.root).as_posix()})
        b = self.load(name) if self.path(name).exists() else {}
        b.update({"name": name, "label": label or b.get("label") or name, "source": f.name, "colors": colors, "fonts": fonts,
                  "ratio": "16:9" if ratio > 1.5 else "4:3", "candidates": cands,
                  "accent": colors.get("accent1", ""), "font": fonts.get("ea_body") or fonts.get("ea_head") or ""})
        if not b.get("logo"):
            first = next((c for c in cands if c["logo_like"]), None)
            b["logo"] = first["file"] if first else ""
        b.setdefault("cover", "light" if b.get("logo") else "dark")
        self.save(name, b)
        self.print(name)
        if skipped:
            print(f"  skipped (EMF/WMF cannot be drawn): {', '.join(skipped)} → ask for the logo as PNG or SVG")
        if cands:
            sheet = Path(tempfile.mkdtemp(prefix="brand-")) / "images.jpg"
            self.node("media.cjs", "sheet", str(sheet), *[str(self.root / c["file"]) for c in cands])
            print(f"  images in the template (numbered as listed): {sheet}")
        if ratio <= 1.5:
            print("  note: the template is 4:3; the deck is still drawn 16:9")
        return 0

    # ---- editing -------------------------------------------------------------------------------
    def set(self, name: str, pairs: list[str]) -> int:
        b = self.load(name)
        for p in pairs:
            if "=" not in p:
                raise SystemExit(f"use key=value: {p}")
            k, v = p.split("=", 1)
            if k not in SETTABLE:
                raise SystemExit(f"cannot set {k}; one of {sorted(SETTABLE)}")
            if k in {"accent", "dark"} and v and not re.fullmatch(r"#?[0-9A-Fa-f]{6}", v):
                raise SystemExit(f"{k} must be #rrggbb")
            if k in {"accent", "dark"}:
                v = v.lstrip("#").upper()
            if k in {"logo", "logo_dark"} and v:
                src = Path(v).expanduser()
                if src.is_absolute():            # a file from elsewhere: copy it into the brand folder as PNG
                    dst = self.files / name / f"{k}.png"
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    self.node("media.cjs", "png", str(src), str(dst))
                    v = dst.relative_to(self.root).as_posix()
                elif v.isdigit():                # the number shown by import
                    cands = b.get("candidates") or []
                    if not 1 <= int(v) <= len(cands):
                        raise SystemExit(f"no image {v}")
                    v = cands[int(v) - 1]["file"]
                if not (self.root / v).exists():
                    raise SystemExit(f"no such image: {v}")
            if k == "cover" and v not in {"light", "dark"}:
                raise SystemExit("cover is light or dark")
            b[k] = v
        self.save(name, b)
        self.print(name)
        return 0

    def print(self, name: str) -> None:
        b = self.load(name)
        c = b.get("colors", {})
        print(f"✓ brand {name}（{b.get('label', '')}） from {b.get('source', 'manual')}")
        print(f"  accent #{b.get('accent', '')}  dark #{b.get('dark') or c.get('dk2', '')}  text #{c.get('dk1', '')}  "
              f"others {' '.join('#' + c[k] for k in ['accent2', 'accent3', 'accent4'] if k in c)}")
        f = b.get("fonts", {})
        print(f"  font {b.get('font') or '(profile office_font)'}  (template: head {f.get('head', '')}/{f.get('ea_head', '')}, body {f.get('body', '')}/{f.get('ea_body', '')})")
        print(f"  logo {b.get('logo') or '-'}  cover {b.get('cover', 'dark')}  footer {b.get('footer') or '-'}")
        for i, c in enumerate(b.get("candidates") or [], 1):
            print(f"  {i}. {c['file']}  {c['w_in']}x{c['h_in']}in on {c['where']}{'  ← looks like a logo' if c['logo_like'] else ''}")

    def list(self) -> int:
        for p in sorted(self.store.glob("*.json")):
            ix = json.loads(p.read_text(encoding="utf-8")).get("index", {})
            print(f"{p.stem}\t{ix.get('label', '')}\taccent #{ix.get('accent', '')}\tlogo {ix.get('logo') or '-'}")
        return 0

    def resolved(self, name: str) -> dict:
        """What build.cjs needs: the brand with absolute logo paths."""
        b = self.load(name)
        out = {k: b.get(k) for k in ["name", "label", "colors", "accent", "dark", "font", "cover", "footer"]}
        for k in ("logo", "logo_dark"):
            out[k] = str(self.root / b[k]) if b.get(k) else ""
        return out

    def command(self, args: list[str]) -> int:
        if not args or args[0] not in {"import", "set", "list", "show"}:
            print(__doc__)
            return 2
        cmd, rest = args[0], args[1:]
        if cmd == "list":
            return self.list()
        if not rest:
            print(__doc__)
            return 2
        if cmd == "show":
            self.print(rest[0])
            return 0
        if cmd == "set":
            return self.set(rest[0], rest[1:])
        label = rest[rest.index("--label") + 1] if "--label" in rest else ""
        if len(rest) < 2:
            print(__doc__)
            return 2
        return self.import_template(rest[0], rest[1], label)
