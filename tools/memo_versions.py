"""メモ帳の版の履歴とコメント（tools/parts/14_memo_minutes.py の memo_action から呼ぶ）

版:      data/memos/history/<メモの id>/<YYYY-MM-DD_HHMMSS>.md（保存した本文。front matter に title）
         書いている間の自動保存は 10 分以内なら同じ版にまとめ、Ctrl+S（保存ボタン）では新しい版にする。1つのメモで最大 50 版。
コメント: data/memos/comments/<メモの id>.yaml（[{id, at, by, text, quote?, resolved?, replies: [{at, by, text}]}]）
         quote は本文の中のコメントを付けた文字（見つからなくなったら、ページへのコメントとして見せる）。
"""
from __future__ import annotations

import datetime as dt
import re
import shutil
from pathlib import Path

import yaml

KEEP = 50
MERGE_MIN = 10
VER = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}$")


def _hist(memo_dir: Path, mid: str) -> Path:
    return memo_dir / "history" / mid


def _write(f: Path, body: str, title: str, saved: str, sealed: bool = False) -> None:
    meta = {"title": title, "saved": saved, **({"sealed": True} if sealed else {})}
    head = yaml.safe_dump(meta, allow_unicode=True, sort_keys=False).strip()
    f.write_text(f"---\n{head}\n---\n{body.rstrip()}\n", encoding="utf-8")


def _read(f: Path) -> dict:
    text = f.read_text(encoding="utf-8")
    m = re.match(r"^---\n(.*?)\n---\n?", text, re.S)
    meta = (yaml.safe_load(m.group(1)) or {}) if m else {}
    return {"v": f.stem, "title": str(meta.get("title") or ""), "saved": str(meta.get("saved") or ""), "sealed": bool(meta.get("sealed")),
            "text": (text[m.end():] if m else text).rstrip("\n")}


def snapshot(memo_dir: Path, mid: str, body: str, title: str, *, force: bool, before: dict | None = None) -> None:
    """保存した本文を版に残す。force: 保存ボタン・Ctrl+S（版を閉じる。次の書き込みは新しい版）。
    before: 保存する前の本文（履歴がまだ無い古いメモなら、元の版として先に残す）"""
    d = _hist(memo_dir, mid)
    d.mkdir(parents=True, exist_ok=True)
    vs = sorted(d.glob("*.md"))
    now = dt.datetime.now()
    if not vs and before and str(before.get("body") or "").strip() and before["body"].rstrip() != body.rstrip():
        f0 = d / f"{(now - dt.timedelta(seconds=1)).strftime('%Y-%m-%d_%H%M%S')}.md"
        _write(f0, before["body"], str(before.get("title") or ""), str(before.get("updated") or ""), sealed=True)
        vs = [f0]
    last = _read(vs[-1]) if vs else None
    stamp = now.isoformat(timespec="seconds")
    if last and last["text"] == body.rstrip("\n") and last["title"] == title:
        if force and not last["sealed"]:
            _write(vs[-1], body, title, last["saved"] or stamp, sealed=True)
        return
    recent = last and vs[-1].stat().st_mtime > now.timestamp() - MERGE_MIN * 60
    if last and recent and not last["sealed"]:
        _write(vs[-1], body, title, stamp, sealed=force)   # 書いている途中の自動保存は、直前の版にまとめる
    else:
        _write(d / f"{now.strftime('%Y-%m-%d_%H%M%S')}.md", body, title, stamp, sealed=force)
    for old in sorted(d.glob("*.md"))[:-KEEP]:
        old.unlink()


def versions(memo_dir: Path, mid: str) -> list[dict]:
    d = _hist(memo_dir, mid)
    out = []
    for f in sorted(d.glob("*.md"), reverse=True) if d.is_dir() else []:
        try:
            r = _read(f)
        except Exception:
            continue
        out.append({"v": r["v"], "title": r["title"], "saved": r["saved"], "chars": len(r["text"].strip())})
    return out


def version(memo_dir: Path, mid: str, v: str) -> dict:
    if not VER.match(v or ""):
        raise ValueError("版の指定が不正です")
    f = _hist(memo_dir, mid) / f"{v}.md"
    if not f.exists():
        raise ValueError("その版は見つかりません")
    return _read(f)


# ---------------- コメント ----------------
def _cfile(memo_dir: Path, mid: str) -> Path:
    return memo_dir / "comments" / f"{mid}.yaml"


def comments(memo_dir: Path, mid: str) -> list[dict]:
    f = _cfile(memo_dir, mid)
    if not f.exists():
        return []
    data = yaml.safe_load(f.read_text(encoding="utf-8")) or []
    return [c for c in data if isinstance(c, dict)] if isinstance(data, list) else []


def _one(v, n=4000) -> str:
    t = str(v or "").replace("\r\n", "\n").strip()
    if not t:
        raise ValueError("コメントが空です")
    return t[:n]


def comment(memo_dir: Path, mid: str, req: dict) -> list[dict]:
    """op: add（quote があれば本文の文字へのコメント）/ reply / resolve（resolved: true|false）/ delete"""
    cs = comments(memo_dir, mid)
    op, cid = req.get("op"), str(req.get("cid") or "")
    now = dt.datetime.now().isoformat(timespec="minutes")
    by = re.sub(r"\s+", " ", str(req.get("by") or "")).strip()[:40] or "自分"
    if op == "add":
        n = max([int(c["id"][1:]) for c in cs if re.match(r"^c\d+$", str(c.get("id")))], default=0) + 1
        c = {"id": f"c{n}", "at": now, "by": by, "text": _one(req.get("text"))}
        q = re.sub(r"\s+", " ", str(req.get("quote") or "")).strip()[:300]
        if q:
            c["quote"] = q
        cs.append(c)
    else:
        c = next((x for x in cs if str(x.get("id")) == cid), None)
        if not c:
            raise ValueError("コメントが見つかりません")
        if op == "reply":
            c.setdefault("replies", []).append({"at": now, "by": by, "text": _one(req.get("text"))})
        elif op == "resolve":
            if req.get("resolved", True):
                c["resolved"] = True
            else:
                c.pop("resolved", None)
        elif op == "delete":
            cs.remove(c)
        else:
            raise ValueError("op は add / reply / resolve / delete")
    f = _cfile(memo_dir, mid)
    if cs:
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(yaml.safe_dump(cs, allow_unicode=True, sort_keys=False, default_flow_style=False), encoding="utf-8")
    elif f.exists():
        f.unlink()
    return cs


def drop(memo_dir: Path, mid: str) -> None:
    """メモを消したとき: 版とコメントも消す（Git のバックアップには残る）"""
    shutil.rmtree(_hist(memo_dir, mid), ignore_errors=True)
    _cfile(memo_dir, mid).unlink(missing_ok=True)


# ---------------- AI のコメント（tasks.py memo-comment） ----------------
def _flat(s: str) -> str:
    """引用を本文と照らすための形（Markdown の記号と空白をならす）"""
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"[*_`~]|^\s*(#+|[-*+]|\d+\.|>)\s+|\[[ x]\]\s", "", s, flags=re.M)
    return re.sub(r"\s+", " ", s).strip()


def cli(argv: list[str], memo_dir: Path) -> int:
    """memo-comment <メモid> "<コメント>" [--quote "<本文の文字>"] [--by AI] | memo-comment <メモid> --list
    AI がメモをレビューしてコメントを残す。本文は直さない。quote が本文に無ければページへのコメントにする。"""
    import argparse
    ap = argparse.ArgumentParser(prog="tasks.py memo-comment")
    ap.add_argument("id"); ap.add_argument("text", nargs="?")
    ap.add_argument("--quote", default=""); ap.add_argument("--by", default="AI"); ap.add_argument("--list", action="store_true")
    a = ap.parse_args(argv)
    f = memo_dir / f"{a.id}.md"
    if not re.match(r"^\d{4}-\d{2}-\d{2}_\d{4}(-\d+)?$", a.id) or not f.exists():
        print(f"メモが見つかりません: {a.id}"); return 1
    if a.list:
        for c in comments(memo_dir, a.id):
            print(f"{c['id']} [{'解決' if c.get('resolved') else '未解決'}] {c.get('by')}: {c.get('text')}" + (f"（「{c['quote']}」へ）" if c.get("quote") else ""))
        return 0
    if not (a.text or "").strip():
        print("コメントが空です"); return 1
    quote = re.sub(r"\s+", " ", a.quote).strip()
    if quote and _flat(quote) not in _flat(f.read_text(encoding="utf-8")):
        print(f"本文に「{quote}」が見つからないので、ページへのコメントにしました（引用は本文の1行の中から、記号を除いてそのまま写す）")
        quote = ""
    elif quote:
        quote = _flat(quote)
    cs = comment(memo_dir, a.id, {"op": "add", "text": a.text, "quote": quote, "by": a.by})
    print(f"コメント {cs[-1]['id']} を残しました（{a.id}）")
    return 0
