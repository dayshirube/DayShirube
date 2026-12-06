"""学習ノートの章を「レッスン」として読むための読み取りと点検（学習パック）。本体の関数には頼らない。

章は Markdown のまま。見出しの名前で役割が決まる（書き方は skills/learn/lesson.md）:

  # 題
  > 科目: … ／ 分野: … ／ 最終更新: … ／ 理解度: … ／ 型: レッスン
  > 問い: この章で答えられるようになる問い
  ## ひとことで      章の問いへの答え
  ## 数字で          - ラベル: 値（補足） の箇条書き（2〜4個）
  ## 地図の中の位置  右の欄に出す
  ## （ほかの見出し） 本文。Markdown・Mermaid・画像・SVG（data-from で動く図解）・```calc（試算）・```scene3d（立体）
  ## 現場では        囲み
  ## よくある誤解…   - **題**: 説明 の箇条書き（カードにする）
  ## 確認問題        1. 問い（選ぶ問題は、その下に - [ ] / - [x] の選択肢）。解答は <details> の中
  ## ことば          - **ことば**: 説明
  ## 次に学ぶなら    箇条書き
  ## 学んだ日        箇条書き

parse(text, file, root) は画面が描く形、check(text, file, root) は (直す所, 気になる所) を返す。
"""
from __future__ import annotations

import ast
import re
from pathlib import Path

ROLE = {"ひとことで": "lead", "数字で": "kpis", "地図の中の位置": "where", "現場では": "field", "確認問題": "quiz",
        "ことば": "terms", "次に学ぶなら": "next", "続きのページ": "pages", "学んだ日": "history"}
META = "科目|分野|最終更新|理解度|型|章|前のページから"
IMG = re.compile(r'^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$')
BULLET = re.compile(r"^[-*]\s+(.+)$")
FUNCS = {"min", "max", "round", "floor", "ceil", "abs"}


def role_of(title: str) -> str:
    t = title.strip()
    return "traps" if t.startswith("よくある誤解") else ROLE.get(t, "body")


def _split(text: str) -> tuple[list[str], list[dict]]:
    """前書き（題と > の行）と、## の節に分ける。コードの囲みの中の ## は見出しにしない"""
    head, secs, cur, fence = [], [], None, None
    for ln in text.splitlines():
        s = ln.strip()
        if fence is None and re.match(r"^(```|~~~)", s):
            fence = s[:3]
        elif fence and s.startswith(fence) and not s.strip("`~"):
            fence = None
        elif fence is None and ln.startswith("## "):
            cur = {"title": ln[3:].strip(), "lines": []}
            secs.append(cur)
            continue
        (cur["lines"] if cur else head).append(ln)
    return head, secs


def _meta(head: list[str]) -> tuple[str, dict, str, list[str]]:
    title, meta, question, intro = "", {}, "", []
    for ln in head:
        if not title and ln.startswith("# "):
            title = ln[2:].strip()
            continue
        if intro or not ln.startswith(">"):
            if intro or ln.strip():
                intro.append(ln)
            continue
        t = ln.lstrip("> ").strip()
        m = re.match(r"^問い\s*[:：]\s*(.+)$", t)
        if m:
            question = m.group(1).strip()
            continue
        fields = {}
        for part in re.split(r"\s*／\s*", t):
            part = part.strip()
            m = re.match(rf"^({META})(?:\s*[:：]\s*|\s+)(.+)$", part)
            if m:
                fields[m.group(1)] = m.group(2).strip()
            elif re.match(r"^\d+ページ目$", part):
                fields["ページ"] = part
        if fields:
            meta.update(fields)
        else:
            intro.append(ln)
    return title, meta, question, intro


def _bullets(lines: list[str]) -> list[str]:
    """箇条書きの各項目（続きの行はつなげる）"""
    out = []
    for ln in lines:
        m = BULLET.match(ln.strip())
        if m and not ln.startswith(("  ", "\t")):
            out.append(m.group(1).strip())
        elif out and ln.strip() and ln.startswith(("  ", "\t")):
            out[-1] += " " + ln.strip()
    return out


def _pair(item: str) -> tuple[str, str]:
    """「**題**: 説明」「題: 説明」「題 — 説明」を、題と説明に分ける"""
    m = re.match(r"^\*\*(.+?)\*\*\s*[:：—–-]?\s*(.*)$", item) or re.match(r"^(.+?)\s*(?:[:：]|\s[—–]\s)\s*(.+)$", item)
    return (m.group(1).strip(), m.group(2).strip()) if m else ("", item.strip())


def _kpis(lines: list[str]) -> list[dict]:
    out = []
    for item in _bullets(lines):
        label, value = _pair(item)
        m = re.match(r"^(.+?)\s*（(.+)）$", value)
        out.append({"label": label, "value": (m.group(1) if m else value).strip(), **({"note": m.group(2).strip()} if m else {})})
    return out


def _structured(kind: str, body: str) -> dict:
    """```calc・```scene3d の中身（YAML）を読む"""
    try:
        import yaml
        d = yaml.safe_load(body)
    except Exception as ex:
        return {"type": "error", "kind": kind, "text": f"```{kind} の書き方を確かめてください: {str(ex).splitlines()[0]}"}
    if not isinstance(d, dict):
        return {"type": "error", "kind": kind, "text": f"```{kind} の中は「名前: 値」の形で書きます"}
    return {**d, "type": kind}


def _figure(m: re.Match, file: Path | None, root: Path | None) -> dict | None:
    """![題](図.svg): 図のファイルを読み、data-from があれば動く図解、無ければ図にする。置き場の外・読めないものは None"""
    if not file:
        return None
    try:
        f = (file.parent / m.group(2)).resolve()
        if root and root.resolve() not in f.parents:
            return None
        if not f.is_file() or f.stat().st_size > 400_000:
            return None
        svg = f.read_text(encoding="utf-8")
    except Exception:
        return None
    if "<svg" not in svg:
        return None
    svg = svg[svg.index("<svg"):]
    b = {"title": m.group(1).strip(), "src": m.group(2), "svg": svg, **({"caption": m.group(3).strip()} if m.group(3) else {})}
    marks = [int(n) for n in re.findall(r'data-(?:from|at|until)="(\d+)"', svg)]
    steps = re.search(r'<svg[^>]*\bdata-steps="([^"]*)"', svg)
    if marks or steps:
        names = [s.strip() for s in steps.group(1).split("|") if s.strip()] if steps else []
        return {**b, "type": "steps", "steps": names or [f"手順 {i + 1}" for i in range(max(marks, default=0) + 1)], "named": bool(names)}
    return {**b, "type": "svg"}


def _blocks(lines: list[str], file: Path | None, root: Path | None) -> list[dict]:
    """節の本文を、Markdown のかたまり（md）と、見せるブロック（steps・svg・calc・scene3d）に分ける"""
    out, buf, i = [], [], 0

    def flush():
        text = "\n".join(buf).strip("\n")
        buf.clear()
        if text.strip():
            out.append({"type": "md", "text": text})

    while i < len(lines):
        ln = lines[i]
        m = re.match(r"^```(calc|scene3d)\s*$", ln.strip())
        if m:
            j = i + 1
            while j < len(lines) and not lines[j].strip().startswith("```"):
                j += 1
            flush()
            out.append(_structured(m.group(1), "\n".join(lines[i + 1:j])))
            i = j + 1
            continue
        if ln.strip().startswith("```"):   # ほかの囲み（mermaid・コード）は、閉じるまでそのまま Markdown に渡す
            j = i + 1
            while j < len(lines) and not lines[j].strip().startswith("```"):
                j += 1
            buf.extend(lines[i:j + 1])
            i = j + 1
            continue
        m = IMG.match(ln.strip())
        if m and m.group(2).lower().endswith(".svg"):
            fig = _figure(m, file, root)
            if fig:
                flush()
                out.append(fig)
                i += 1
                continue
        buf.append(ln)
        i += 1
    flush()
    return out


def _quiz(lines: list[str]) -> list[dict]:
    """確認問題: 番号付きの行が問い。その下の - [ ] / - [x] が選択肢。<details> の中が解答（番号付きなら番号で対応）"""
    qs, answers, cur, inside = [], [], None, None
    for ln in lines:
        s = ln.strip()
        if s.startswith("<details"):
            inside = {"after": len(qs), "lines": []}
            continue
        if s.startswith("</details"):
            if inside:
                answers.append(inside)
            inside = None
            continue
        if inside is not None:
            if not s.startswith("<summary"):
                inside["lines"].append(ln)
            continue
        m = re.match(r"^(\d+)[.)]\s+(.+)$", s)
        if m and not ln.startswith((" ", "\t")):
            cur = {"q": m.group(2).strip(), "choices": [], "answer": None, "correct_count": 0, "explain": ""}
            qs.append(cur)
            continue
        m = re.match(r"^[-*]\s+\[( |x|X)\]\s+(.+)$", s)
        if m and cur is not None:
            if m.group(1) != " ":
                cur["correct_count"] += 1
                cur["answer"] = len(cur["choices"])
            cur["choices"].append(m.group(2).strip())
        elif cur is not None and s and not cur["choices"]:
            cur["q"] += " " + s
    text = lambda a: "\n".join(a["lines"]).strip()
    if len(answers) == len(qs) and len(qs) > 1:   # 問いごとに解答がある
        for q, a in zip(qs, answers):
            q["explain"] = re.sub(r"^\d+[.)]\s+", "", text(a))
    elif answers:   # 解答が1つにまとまっている（番号で分ける）
        body = "\n".join(text(a) for a in answers)
        parts = re.split(r"(?m)^(\d+)[.)]\s+", body)
        if len(parts) > 2:
            for n, t in zip(parts[1::2], parts[2::2]):
                if 0 < int(n) <= len(qs):
                    qs[int(n) - 1]["explain"] = t.strip()
        elif qs:
            qs[0]["explain"] = body.strip()
    return qs


def parse(text: str, file: Path | None = None, root: Path | None = None) -> dict:
    head, secs = _split(text)
    title, meta, question, intro = _meta(head)
    d = {"title": title, "meta": meta, "question": question, "format": "lesson" if meta.get("型") == "レッスン" else "note",
         "lead": "", "kpis": [], "where": "", "intro": _blocks(intro, file, root), "sections": [], "field": "", "traps": [], "quiz": [], "terms": [], "next": [], "history": [],
         "lines": len(text.splitlines()), "roles": []}
    for s in secs:
        role, body = role_of(s["title"]), "\n".join(s["lines"]).strip("\n")
        d["roles"].append(role)
        if role in ("lead", "where", "field"):
            d[role] = body.strip()
        elif role == "kpis":
            d["kpis"] = _kpis(s["lines"])
        elif role == "quiz":
            d["quiz"] = _quiz(s["lines"])
        elif role == "traps":
            d["traps"] = [{"title": t, "text": x} for t, x in map(_pair, _bullets(s["lines"]))]
        elif role == "terms":
            d["terms"] = [{"term": t, "text": x} for t, x in map(_pair, _bullets(s["lines"])) if t]
        elif role in ("next", "history"):
            d[role] = _bullets(s["lines"])
        elif role == "body":
            d["sections"].append({"title": s["title"], "blocks": _blocks(s["lines"], file, root)})
    return d


# ---------- 点検 ----------
def _expr_ok(expr, names: set[str]) -> bool:
    """試算の式: 数・つまみの名前・四則・かっこ・min max round floor ceil abs だけ"""
    try:
        tree = ast.parse(str(expr), mode="eval")
    except Exception:
        return False
    for n in ast.walk(tree):
        if isinstance(n, (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.USub, ast.Load)):
            continue
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool):
            continue
        if isinstance(n, ast.Name) and (n.id in names or n.id in FUNCS):
            continue
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in FUNCS and not n.keywords:
            continue
        return False
    return True


def _check_block(b: dict, where: str, E, W) -> None:
    t = b.get("type")
    if t == "error":
        E(f"{where}: {b.get('text')}")
    elif t == "calc":
        ins, outs = b.get("inputs"), b.get("outputs")
        if not isinstance(ins, list) or not ins or not isinstance(outs, list) or not outs:
            return E(f"{where}: 試算には inputs（つまみ）と outputs（結果）が要ります")
        ids = set()
        for i in ins:
            if not isinstance(i, dict) or not re.match(r"^[a-z]\w*$", str(i.get("id", ""))) or not i.get("label"):
                E(f"{where}: つまみには id（英小文字で始まる名前）と label が要ります")
                continue
            ids.add(i["id"])
            if not all(isinstance(i.get(k), (int, float)) for k in ("min", "max")) or i["min"] >= i["max"]:
                E(f"{where}: つまみ {i['id']} の min・max を数で書きます（min < max）")
        for o in outs:
            if not isinstance(o, dict) or not o.get("label") or not _expr_ok(o.get("expr"), ids):
                E(f"{where}: 結果には label と、つまみの名前だけを使った式（expr）が要ります（{(o or {}).get('expr') if isinstance(o, dict) else o}）")
        if not b.get("title"):
            W(f"{where}: 試算に title（題）を付けてください")
    elif t == "scene3d":
        if not isinstance((b.get("scene") or {}).get("objects"), list) or not b["scene"]["objects"]:
            E(f"{where}: 立体には scene.objects が要ります")
    elif t in ("steps", "svg"):
        svg = b.get("svg", "")
        if re.search(r"<script|\son\w+\s*=|javascript:", svg, re.I):
            E(f"{where}: 図（{b.get('src')}）にスクリプトを書けません")
        if re.search(r'(?:href|src)="https?:|url\(\s*[\'"]?https?:', svg, re.I):
            E(f"{where}: 図（{b.get('src')}）から外のファイルは読めません")
        if not b.get("title"):
            W(f"{where}: 図（{b.get('src')}）に題を付けてください（![題](図.svg)）")
        if t == "steps":
            marks = [int(n) for n in re.findall(r'data-(?:from|at|until)="(\d+)"', svg)]
            if not b.get("named"):
                E(f"{where}: 動く図解（{b.get('src')}）の <svg> に data-steps=\"手順1|手順2|…\" を書きます")
            elif not 2 <= len(b["steps"]) <= 6:
                E(f"{where}: 動く図解の手順は2〜6個にします（今 {len(b['steps'])}個）")
            elif not marks or max(marks) >= len(b["steps"]):
                E(f"{where}: 動く図解の data-from の番号は 0〜{len(b['steps']) - 1} にします")


def check(text: str, file: Path | None = None, root: Path | None = None) -> tuple[list[str], list[str]]:
    """レッスンの型の点検。型が「レッスン」でない章（今までの書き方）は、直す所を出さず、足りないものを気になる所に出す"""
    d, errors, warns = parse(text, file, root), [], []
    lesson = d["format"] == "lesson"
    E = errors.append if lesson else warns.append
    W = warns.append
    if not d["title"]:
        E("題（# の行）がありません")
    if not d["question"]:
        E("問い（> 問い: この章で答えられるようになる問い）がありません")
    if not d["lead"]:
        E("「## ひとことで」がありません")
    figures = 0
    for s in [{"title": "導入", "blocks": d["intro"]}, *d["sections"]]:
        for b in s["blocks"]:
            if b["type"] == "md":
                figures += len(re.findall(r"(?m)^```mermaid", b["text"])) + len(re.findall(r"(?m)^!\[", b["text"]))
            else:
                figures += b["type"] != "error"
                _check_block(b, f"「{s['title']}」", E, W)
    if not figures:
        E("図が1つもありません（Mermaid・図のファイル・動く図解・試算のどれかを入れます）")
    if d["kpis"] and not 2 <= len(d["kpis"]) <= 4:
        W(f"「数字で」は2〜4個にします（今 {len(d['kpis'])}個）")
    if any(not k["label"] for k in d["kpis"]):
        E("「数字で」は「- ラベル: 値（補足）」の形で書きます")
    if len(d["quiz"]) < 2:
        E(f"確認問題は2問以上にします（今 {len(d['quiz'])}問）")
    for i, q in enumerate(d["quiz"], 1):
        if not q["explain"]:
            E(f"確認問題 {i} の解答がありません（<details> の中に、番号を付けて書きます）")
        if q["choices"] and (len(q["choices"]) < 2 or q["answer"] is None):
            E(f"確認問題 {i} の選択肢は2つ以上で、正解に [x] を付けます")
        if q["correct_count"] > 1:
            E(f"確認問題 {i} の正解は1つにします")
    if d["quiz"] and all(not q["choices"] for q in d["quiz"]):
        E("選ぶ問題（- [ ] / - [x]）を1問以上入れます")
    if d["quiz"] and all(q["choices"] for q in d["quiz"]):
        E("自分の言葉で書く問題を1問以上入れます")
    for role, name in (("where", "地図の中の位置"), ("field", "現場では"), ("terms", "ことば"), ("next", "次に学ぶなら")):
        if not d[role]:
            W(f"「## {name}」がありません")
    return errors, warns
