"""着せ替えを値だけで書く形（packs/<id>/theme.yaml）。読み込み・点検・CSS の生成。

作る人が書けるのは、色（#rrggbb）と、本体が用意した言葉から選ぶ項目だけ。CSS は本体がここで作る。
作る人の文字列がセレクタや CSS の関数に入らないので、なりすまし・外への通信・入力の読み取りができない。
設計: 事業資料の 09_設計_着せ替えの値だけの形.md。約束は本体の docs/packs.md（デザインパック）。
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
import re

import yaml

VERSION = 1
COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")
MODES = ("light", "dark")
REQUIRED = ("page", "surface", "ink", "accent")
OPTIONAL = ("surface-2", "ink-2", "ink-3", "line", "orbs", "hero")
TOP = {"version", "light", "dark", "shape", "texture", "font", "glass"}

# 選ぶだけの項目 → 本体の値
RADIUS = {"small": (6, 10, 14), "standard": (10, 16, 22), "large": (14, 20, 28)}
SHADOW = ("none", "soft", "standard")
TEXTURES = ("none", "paper", "dots", "grain", "aurora")
FONTS = {
    "standard": '"Inter", system-ui, -apple-system, "Segoe UI", "Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", sans-serif',
    "rounded": 'ui-rounded, "Hiragino Maru Gothic ProN", "Hiragino Maru Gothic Pro", "M PLUS Rounded 1c", "Yu Gothic UI", "Hiragino Sans", sans-serif',
    "serif": '"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", "Noto Serif JP", "Noto Serif CJK JP", ui-serif, serif',
}


# ================= 色の計算 =================
def _rgb(c: str) -> tuple[int, int, int]:
    return int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16)


def _hex(rgb) -> str:
    return "#" + "".join(f"{max(0, min(255, round(x))):02x}" for x in rgb)


def mix(a: str, b: str, t: float) -> str:
    """a に b を t の割合で混ぜる。"""
    ra, rb = _rgb(a), _rgb(b)
    return _hex(x + (y - x) * t for x, y in zip(ra, rb))


def rgba(c: str, alpha: float) -> str:
    r, g, b = _rgb(c)
    return f"rgba({r}, {g}, {b}, {alpha:g})"


def contrast(a: str, b: str) -> float:
    """WCAG 2.1 のコントラスト比。"""
    def lum(c):
        def ch(v):
            v /= 255
            return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
        r, g, b = _rgb(c)
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


# ================= 読み込みと点検 =================
def check(raw) -> tuple[dict, list[str], list[str]]:
    """theme.yaml の中身を確かめ、足りない色を補った形・エラー・警告を返す。"""
    errors, warnings = [], []
    if not isinstance(raw, dict):
        return {}, ["theme.yaml の中身が空か、形が違います"], []
    if raw.get("version") != VERSION:
        errors.append(f"version は {VERSION} にしてください")
    for k in sorted(set(raw) - TOP):
        warnings.append(f"知らない項目 {k} は使いません")
    t = {"modes": {}}
    for mode in MODES:
        m = raw.get(mode)
        if not isinstance(m, dict):
            errors.append(f"{mode}（{'明るい' if mode == 'light' else '暗い'}テーマ）の色を書いてください")
            continue
        for k in sorted(set(m) - set(REQUIRED) - set(OPTIONAL)):
            warnings.append(f"{mode} の知らない項目 {k} は使いません")
        c = {}
        for k in REQUIRED + OPTIONAL[:4]:
            v = m.get(k)
            if v is None:
                if k in REQUIRED:
                    errors.append(f"{mode}.{k} を書いてください（#rrggbb）")
                continue
            if not isinstance(v, str) or not COLOR_RE.fullmatch(v):
                errors.append(f"{mode}.{k} は #rrggbb の形で書いてください（{v!r}）")
                continue
            c[k] = v.lower()
        for k, n in (("orbs", 3), ("hero", 3)):
            v = m.get(k)
            if v is None:
                continue
            if not (isinstance(v, list) and len(v) == n and all(isinstance(x, str) and COLOR_RE.fullmatch(x) for x in v)):
                errors.append(f"{mode}.{k} は #rrggbb を{n}つ並べてください")
                continue
            c[k] = [x.lower() for x in v]
        if any(k not in c for k in REQUIRED):
            continue
        # 書かなかった色は、書いた色から作る
        c.setdefault("surface-2", mix(c["surface"], c["ink"], .045))
        c.setdefault("ink-2", mix(c["ink"], c["surface"], .32))
        c.setdefault("ink-3", mix(c["ink"], c["surface"], .45))
        c.setdefault("line", mix(c["surface"], c["ink"], .12))
        t["modes"][mode] = c
        _readability(mode, c, errors, warnings)
    shape = raw.get("shape") or {}
    if not isinstance(shape, dict):
        errors.append("shape は radius・shadow を書く欄です")
        shape = {}
    t["radius"] = _pick(shape.get("radius", "standard"), RADIUS, "shape.radius", errors)
    t["shadow"] = _pick(shape.get("shadow", "standard"), SHADOW, "shape.shadow", errors)
    t["texture"] = _pick(raw.get("texture", "none"), TEXTURES, "texture", errors)
    t["font"] = _pick(raw.get("font", "standard"), FONTS, "font", errors)
    glass = raw.get("glass", True)
    if not isinstance(glass, bool):
        errors.append("glass は true か false にしてください")
    t["glass"] = glass is not False
    return t, errors, warnings


def _pick(v, allowed, name, errors):
    if v not in allowed:
        errors.append(f"{name} は {'・'.join(allowed)} から選んでください（{v!r}）")
        return next(iter(allowed))
    return v


def _readability(mode: str, c: dict, errors: list, warnings: list) -> None:
    """文字と背景の見やすさ（WCAG 2.1 AA）。本文の文字はエラー、それ以外は警告（公開前点検ではエラーにする予定）。"""
    for bg in ("page", "surface"):
        r = contrast(c["ink"], c[bg])
        if r < 4.5:
            errors.append(f"{mode}: 文字（ink）と {bg} のコントラスト比が {r:.1f} です。4.5 以上にしてください")
    for k, need in (("ink-2", 4.5), ("ink-3", 3.0)):
        r = contrast(c[k], c["surface"])
        if r < need:
            warnings.append(f"{mode}: {k} と surface のコントラスト比が {r:.1f} です（{need:g} 以上をすすめます）")
    for other, label in (("#ffffff", "ボタンの白い文字"), (c["page"], "背景（page）")):
        r = contrast(c["accent"], other)
        if r < 3:
            warnings.append(f"{mode}: 差し色（accent）と{label}のコントラスト比が {r:.1f} です（3 以上をすすめます）")


def load(path: Path) -> tuple[dict, list[str], list[str]]:
    try:
        raw = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as ex:
        return {}, [f"theme.yaml を読めません: {ex}"], []
    return check(raw)


def load_dir(pack_dir: Path, *, ws: Path | None = None) -> tuple[dict, list[str], list[str]]:
    """packs/<id>/ の着せ替え。派生（pack.yaml の based_on）なら、元の theme.yaml に差を重ねてから確かめる。"""
    import pack_fork
    try:
        raw = pack_fork.theme_raw(Path(pack_dir), ws=ws)
    except (OSError, ValueError, yaml.YAMLError) as ex:
        return {}, [f"theme.yaml を読めません: {ex}"], []
    return check(raw)


# ================= CSS の生成 =================
def _texture(kind: str, ink: str, dark: bool) -> str:
    a = .6 if dark else 1   # 暗いテーマでは控えめに
    if kind == "aurora":
        return "var(--aurora-night)" if dark else "var(--aurora-day)"
    if kind == "paper":
        return f"radial-gradient({rgba(ink, .03 * a)} .8px, transparent 1px) 0 0 / 6px 6px"
    if kind == "dots":
        return f"radial-gradient({rgba(ink, .07 * a)} 1px, transparent 1.4px) 0 0 / 16px 16px"
    if kind == "grain":
        return (f"radial-gradient({rgba(ink, .04 * a)} .6px, transparent .9px) 0 0 / 4px 4px, "
                f"radial-gradient({rgba(ink, .03 * a)} .6px, transparent .9px) 2px 3px / 5px 5px")
    return "linear-gradient(transparent, transparent)"


def _shadows(kind: str, ink: str, dark: bool) -> dict:
    if kind == "none":
        z = "0 0 #0000"
        return {"shadow-sm": z, "shadow": z, "shadow-lg": z}
    s = "#000000" if dark else ink
    k = (.6 if kind == "soft" else 1) * (6 if dark else 1)
    return {"shadow-sm": f"0 1px 2px {rgba(s, round(.05 * k, 3))}",
            "shadow": f"0 1px 2px {rgba(s, round(.04 * k, 3))}, 0 8px 24px -8px {rgba(s, round(.12 * k, 3))}",
            "shadow-lg": f"0 24px 64px -16px {rgba(s, round(.28 * k, 3))}"}


def _vars(t: dict, mode: str) -> dict:
    c, dark = t["modes"][mode], mode == "dark"
    orbs = c.get("orbs") or [c["accent"], mix(c["accent"], c["ink-3"], .5), c["ink-3"]]
    hero = c.get("hero") or [c["accent"], mix(c["accent"], "#ffffff", .3), mix(c["accent"], "#000000", .6)]
    v = {"page": c["page"], "surface": c["surface"], "surface-2": c["surface-2"],
         "glass": rgba(mix(c["surface"], c["page"], .5), .8), "ink": c["ink"], "ink-2": c["ink-2"], "ink-3": c["ink-3"],
         "line": c["line"], "ring": rgba(c["ink"], .1 if not dark else .09), "accent": c["accent"],
         "accent-soft": rgba(c["accent"], .18 if dark else .12),
         "orb-1": orbs[0], "orb-2": orbs[1], "orb-3": orbs[2],
         "hero-1": hero[0], "hero-2": hero[1], "hero-base": f"linear-gradient(135deg, {hero[2]}, {mix(hero[2], hero[0], .25)})",
         "skin-texture": _texture(t["texture"], c["ink"], dark)}
    if t["texture"] == "aurora" and c["page"] not in ("#101b2c", "#ecf4f7"):
        v["skin-texture"] = ("radial-gradient(ellipse at 50% 42%, " + rgba(orbs[0], .5) + ", transparent 52%), "
                             "radial-gradient(ellipse at 10% 95%, " + rgba(orbs[1], .45) + ", transparent 54%)")
    v.update(_shadows(t["shadow"], c["ink"], dark))
    if not dark:   # 形と書体は明暗で同じ
        r = RADIUS[t["radius"]]
        v.update({"r-sm": f"{r[0]}px", "r": f"{r[1]}px", "r-lg": f"{r[2]}px", "font": FONTS[t["font"]]})
    return v


def css(t: dict, pack_id: str = "") -> str:
    """点検を通った形から CSS を作る。中身は変数の宣言と、本体が決めた背景の形だけ。"""
    block = lambda mode: " ".join(f"--{k}: {v};" for k, v in _vars(t, mode).items())
    side = ("color-mix(in srgb, var(--surface-2) 88%, transparent)" if t["glass"] else "var(--surface-2)")
    top = ("color-mix(in srgb, var(--page) 86%, transparent)" if t["glass"] else "var(--page)")
    return "\n".join([
        f"/* 着せ替え {pack_id}（theme.yaml から本体が作った CSS。tools/theme.py） */",
        f":root {{ color-scheme: light; {block('light')} }}",
        f"@media (prefers-color-scheme: dark) {{ :root:where(:not([data-theme=\"light\"])) {{ color-scheme: dark; {block('dark')} }} }}",
        f":root[data-theme=\"dark\"] {{ color-scheme: dark; {block('dark')} }}",
        "body { background: var(--skin-texture), var(--page); }",
        f".sidebar {{ background: var(--skin-texture), {side}; }}",
        f".topbar {{ background: {top}; border-bottom-color: var(--line); }}",
        "",
    ])


@lru_cache(maxsize=32)
def _css_cached(path: str, stamp: tuple, pack_id: str) -> str:
    t, errors, _ = load_dir(Path(path))
    return "" if errors else css(t, pack_id)


def css_for(pack_dir: Path, pack_id: str) -> str:
    """packs/<id>/theme.yaml の CSS（自分か元の theme.yaml・pack.yaml が変わったら作り直す）。壊れていれば空。"""
    import pack_fork
    try:
        files = [d / name for d in pack_fork.chain(Path(pack_dir)) for name in ("theme.yaml", "pack.yaml")]
        stamp = tuple((str(f), f.stat().st_mtime_ns) for f in files)
        return _css_cached(str(pack_dir), stamp, pack_id)
    except (OSError, ValueError, yaml.YAMLError):
        return ""
