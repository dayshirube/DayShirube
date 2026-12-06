"""共通の人体モデルの素材を作る。MakeHuman（CC0 の素材だけ）を取り寄せて app/assets/human/ に置く。

  python3 tools/human_assets.py          取り寄せて変換する（取り寄せたものは ~/.cache に残す）

素材は CC0（MakeHuman の LICENSE.md の C 節）。MakeHuman のプログラム（AGPL）は使わない。
出力:
  makehuman.json  頂点数・面の範囲・体型の変形（targets）・骨格の目録
  makehuman.bin   頂点・三角形・変形の差分（疎）・骨の重み
"""
from __future__ import annotations

import hashlib
import json
import struct
import sys
import urllib.request
from pathlib import Path

CORE = Path(__file__).resolve().parent.parent
OUT = CORE / "app" / "assets" / "human"
COMMIT = "a8bc2d54ff0ac92e78ff71431b1023eda42bf482"   # makehumancommunity/makehuman の master（2026-12-02 時点）
RAW = f"https://raw.githubusercontent.com/makehumancommunity/makehuman/{COMMIT}/makehuman/data/"
CACHE = Path.home() / ".cache" / "dayshirube" / "makehuman" / COMMIT

# 使う面のまとまり。体のほかに、服の下地（タイツ・スカート）と目。
GROUPS = ["body", "helper-tights", "helper-skirt", "helper-l-eye", "helper-r-eye"]

# 体型の変形。名前は画面側（app/js/human/）で使う短い名前。
def _targets() -> dict[str, str]:
    t = {}
    for g in ("female", "male"):
        for m in ("min", "average", "max"):
            for w in ("min", "average", "max"):
                if m == w == "average":
                    continue   # 中央は差分なし
                t[f"macro-{g}-{m}muscle-{w}weight"] = f"macrodetails/universal-{g}-young-{m}muscle-{w}weight.target"
        for r in ("african", "asian", "caucasian"):
            t[f"race-{r}-{g}"] = f"macrodetails/{r}-{g}-young.target"
        for h in ("min", "max"):
            t[f"height-{g}-{h}"] = f"macrodetails/height/{g}-young-averagemuscle-averageweight-{h}height.target"
        t[f"proportions-{g}"] = f"macrodetails/proportions/{g}-young-averagemuscle-averageweight-idealproportions.target"
    for c in ("min", "max"):
        t[f"cup-{c}"] = f"breast/female-young-averagemuscle-averageweight-{c}cup-averagefirmness.target"
    for m in ("bust", "underbust", "waist", "hips", "upperarm", "thigh", "neck", "calf", "wrist"):
        for d in ("incr", "decr"):
            t[f"measure-{m}-{d}"] = f"measure/measure-{m}-circ-{d}.target"
    for d in ("incr", "decr"):
        t[f"shoulder-{d}"] = f"measure/measure-shoulder-dist-{d}.target"
        t[f"stomach-{d}"] = f"stomach/stomach-pregnant-{d}.target"
        t[f"buttocks-{d}"] = f"buttocks/buttocks-volume-{d}.target"
        t[f"torso-depth-{d}"] = f"torso/torso-scale-depth-{d}.target"
    # 見た目の調整（look-*）。顔の形・表情・脚の長さ。左右があるものは1つにまとめる（app/js/human/looks.js が使う）
    both = lambda rel: [rel.format(s="l"), rel.format(s="r")]
    pairs = {   # 名前: (元の名前, 負の向き, 正の向き)
        "eye-scale": (both("eyes/{s}-eye-scale"), "decr", "incr"), "eye-height": (both("eyes/{s}-eye-height2"), "decr", "incr"),
        "eye-corner": (both("eyes/{s}-eye-corner1"), "down", "up"),
        "nose-width": ("nose/nose-scale-horiz", "decr", "incr"), "nose-length": ("nose/nose-scale-vert", "decr", "incr"),
        "nose-point": ("nose/nose-point-width", "decr", "incr"), "nose-volume": ("nose/nose-volume", "decr", "incr"),
        "chin-width": ("chin/chin-width", "decr", "incr"), "chin-height": ("chin/chin-height", "decr", "incr"),
        "chin-prominent": ("chin/chin-prominent", "decr", "incr"), "jaw": ("chin/chin-jaw-drop", "decr", "incr"),
        "head-age": ("head/head-age", "decr", "incr"), "head-height": ("head/head-scale-vert", "decr", "incr"),
        "head-width": ("head/head-scale-horiz", "decr", "incr"), "cheek": (both("cheek/{s}-cheek-volume"), "decr", "incr"),
        "mouth-width": ("mouth/mouth-scale-horiz", "decr", "incr"), "lower-lip": ("mouth/mouth-lowerlip-volume", "decr", "incr"),
        "upper-lip": ("mouth/mouth-upperlip-volume", "decr", "incr"), "mouth-angle": ("mouth/mouth-angles", "down", "up"),
        "brow-height": ("eyebrows/eyebrows-trans", "down", "up"), "brow-angle": ("eyebrows/eyebrows-angle", "down", "up"),
        "shin": (both("armslegs/{s}-lowerleg-scale-vert"), "decr", "incr"), "thigh-length": (both("armslegs/{s}-upperleg-scale-vert"), "decr", "incr"),
    }
    for name, (rel, neg, pos) in pairs.items():
        for sign, d in (("decr", neg), ("incr", pos)):
            t[f"look-{name}-{sign}"] = [f"{r}-{d}.target" for r in rel] if isinstance(rel, list) else f"{rel}-{d}.target"
    for name, rel in {"oval": "head/head-oval", "square": "head/head-square", "round": "head/head-round",
                      "chin-triangle": "chin/chin-triangle", "smile": "expression/units/asian/mouth-corner-puller"}.items():
        t[f"look-{name}"] = f"{rel}.target"
    return t


def fetch(rel: str) -> bytes:
    p = CACHE / rel
    if p.exists():
        return p.read_bytes()
    with urllib.request.urlopen(RAW + rel, timeout=60) as r:
        data = r.read()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return data


def parse_obj(text: str):
    """頂点・面のまとまり・体の肌の貼り方。skin は体の三角形と同じ順の (頂点, 貼り方の番号) の三つ組"""
    verts, faces, vt, skin = [], {g: [] for g in GROUPS}, [], []
    group = None
    for line in text.splitlines():
        if line.startswith("v "):
            verts.append(tuple(float(x) for x in line.split()[1:4]))
        elif line.startswith("vt "):
            vt.append(tuple(float(x) for x in line.split()[1:3]))
        elif line.startswith("g "):
            group = line.split()[1]
        elif line.startswith("f ") and group in faces:
            corners = [x.split("/") for x in line.split()[1:]]
            idx = [int(c[0]) - 1 for c in corners]
            for k in range(1, len(idx) - 1):   # 四角形を三角形2つに
                faces[group].append((idx[0], idx[k], idx[k + 1]))
                if group == "body":
                    skin.append(tuple((int(corners[j][0]) - 1, int(corners[j][1]) - 1) for j in (0, k, k + 1)))
    return verts, faces, vt, skin


def parse_target(text: str):
    rows = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) == 4 and not line.startswith("#"):
            rows.append((int(parts[0]), float(parts[1]), float(parts[2]), float(parts[3])))
    return rows


def build() -> dict:
    verts, faces, vt, skin = parse_obj(fetch("3dobjs/base.obj").decode())
    skel = json.loads(fetch("rigs/default.mhskel"))
    weights = json.loads(fetch("rigs/default_weights.mhw"))["weights"]
    n = len(verts)
    if n >= 65536:
        raise RuntimeError("頂点が多すぎます（Uint16 に入りません）")
    blob = bytearray()

    def put(data: bytes, align: int = 4) -> int:
        while len(blob) % align:
            blob.append(0)
        at = len(blob)
        blob.extend(data)
        return at

    man: dict = {"source": f"makehumancommunity/makehuman@{COMMIT}", "license": "CC0-1.0",
                 "unit": "decimeter", "vertices": n}
    man["positions"] = put(struct.pack(f"<{n * 3}f", *[c for v in verts for c in v]))
    man["groups"] = {}
    for g in GROUPS:
        tri = [i for f in faces[g] for i in f]
        man["groups"][g] = {"offset": put(struct.pack(f"<{len(tri)}H", *tri)), "count": len(tri)}
    # 肌の画像の貼り方: 貼り方が違えば別の頂点にする（描く頂点 → 元の頂点）。三角形は groups.body と同じ順
    corner, source, uv, tri = {}, [], [], []
    for face in skin:
        for key in face:
            if key not in corner:
                corner[key] = len(source); source.append(key[0]); uv.extend((vt[key[1]][0], 1 - vt[key[1]][1]))
            tri.append(corner[key])
    m = len(source)
    if m >= 65536:
        raise RuntimeError("肌の頂点が多すぎます（Uint16 に入りません）")
    man["skin"] = {"corners": m, "source": put(struct.pack(f"<{m}H", *source)), "uv": put(struct.pack(f"<{m * 2}f", *uv)),
                   "index": put(struct.pack(f"<{len(tri)}H", *tri)), "count": len(tri)}
    man["targets"] = {}
    for name, rel in _targets().items():
        rows = [r for one in (rel if isinstance(rel, list) else [rel]) for r in parse_target(fetch("targets/" + one).decode())]
        if not rows:
            continue
        big = max(abs(c) for r in rows for c in r[1:]) or 1.0
        scale = big / 32767
        idx = struct.pack(f"<{len(rows)}H", *[r[0] for r in rows])
        delta = struct.pack(f"<{len(rows) * 3}h", *[round(c / scale) for r in rows for c in r[1:]])
        man["targets"][name] = {"count": len(rows), "scale": scale, "index": put(idx), "delta": put(delta)}
    # 骨: 名前・親・頭と尾（その骨の目印の頂点の平均）
    names = list(skel["bones"])
    man["bones"] = [{"name": b, "parent": skel["bones"][b]["parent"],
                     "head": skel["joints"][skel["bones"][b]["head"]],
                     "tail": skel["joints"][skel["bones"][b]["tail"]]} for b in names]
    # 頂点ごとに重みの大きい4本の骨（Uint8 の骨番号と 0〜255 の重み）
    per = [[] for _ in range(n)]
    for b, rows in weights.items():
        if b not in names:
            continue
        for v, w in rows:
            per[v].append((w, names.index(b)))
    bone_ids, bone_w = bytearray(n * 4), bytearray(n * 4)
    for v, lst in enumerate(per):
        lst.sort(reverse=True)
        top = lst[:4]
        total = sum(w for w, _ in top) or 1.0
        acc = 0
        for k, (w, b) in enumerate(top):
            q = round(255 * w / total) if k < len(top) - 1 else 255 - acc
            bone_ids[v * 4 + k], bone_w[v * 4 + k] = b, max(0, q)
            acc += q
    man["boneIndex"] = put(bytes(bone_ids))
    man["boneWeight"] = put(bytes(bone_w))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "makehuman.bin").write_bytes(bytes(blob))
    man["sha256"] = hashlib.sha256(bytes(blob)).hexdigest()
    (OUT / "makehuman.json").write_text(json.dumps(man, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return {"bytes": len(blob), "targets": len(man["targets"]), "bones": len(names)}


if __name__ == "__main__":
    print(build(), file=sys.stdout)
