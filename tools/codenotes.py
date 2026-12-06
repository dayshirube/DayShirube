"""コードの構造と説明: ファイルの中のクラス・関数の一覧（アウトライン。AI なしですぐ出る）と、
AI（Claude Code の CLI）が書く説明（ファイル＝全体の役割と、クラス・関数ごとの役割／フォルダ＝責務と、中のフォルダ・ファイルごとの役割）。

tasks.py serve の /api/code（action=outline / note）と /api/code-note（作る）から呼ぶ。
- 説明はワークスペースの .bridge/code-notes/ に JSON で残す（作業フォルダのリポジトリは汚さない）。作った後に中身が変わったら「古いかも」を出す
- AI には、ファイルの中身（長いものは頭の方だけ）・フォルダの一覧とアウトラインを渡す。ツールは使わせない（読むだけ・速く・決まった形で返す）
- 秘密が入りうるファイル（.tfvars・.tfstate・.env など）の中身は AI に渡さない（名前だけ）
"""
from __future__ import annotations

import ast
import datetime as dt
import hashlib
import json
import re
import subprocess
import threading
from pathlib import Path

SECRET_SUFFIX = {".tfvars", ".tfstate", ".pem", ".key", ".pfx", ".p12"}
SKIP_DIRS = {"node_modules", "vendor", "dist", "build", ".terraform", "__pycache__", "venv", ".venv"}
MAX_FILE_CHARS = 80_000      # AI に渡すファイルの中身の上限（それより長いと頭の方だけ）
MAX_FOLDER_ITEMS = 120
JOBS: dict[str, dict] = {}
_LOCK = threading.Lock()


def is_secret(p: Path) -> bool:
    name = p.name.lower()
    return p.suffix.lower() in SECRET_SUFFIX or name == ".env" or name.startswith(".env.") or ".private." in name


# ---------- アウトライン（AI なし） ----------
def _comment_above(lines: list[str], i: int) -> str:
    """i 行目（0 始まり）の直前のコメント行（# か //）。説明の1行目として使う"""
    out = []
    j = i - 1
    while j >= 0 and re.match(r"^\s*(#|//)", lines[j]) and not re.match(r"^\s*#!", lines[j]):
        out.insert(0, re.sub(r"^\s*(#+|//+)\s?", "", lines[j]).strip())
        j -= 1
    return " ".join(x for x in out if x and not set(x) <= set("-=*# "))[:200]


def _py_outline(text: str) -> list[dict]:
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return _regex_outline(text, "py")
    lines = text.split("\n")

    def doc(n) -> str:
        d = ast.get_docstring(n) or ""
        return (d.strip().split("\n")[0] if d else _comment_above(lines, n.lineno - 1 - len(getattr(n, "decorator_list", []))))[:200]

    out = []
    for n in tree.body:
        if isinstance(n, ast.ClassDef):
            kids = [{"name": m.name, "kind": "method", "line": m.lineno, "doc": doc(m)} for m in n.body if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))]
            out.append({"name": n.name, "kind": "class", "line": n.lineno, "doc": doc(n), "children": kids})
        elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
            out.append({"name": n.name, "kind": "function", "line": n.lineno, "doc": doc(n)})
        elif isinstance(n, (ast.Assign, ast.AnnAssign)):
            tg = n.targets[0] if isinstance(n, ast.Assign) else n.target
            if isinstance(tg, ast.Name) and re.match(r"^[A-Z][A-Z0-9_]+$", tg.id):
                out.append({"name": tg.id, "kind": "const", "line": n.lineno, "doc": _comment_above(lines, n.lineno - 1)})
    return out


PATTERNS = {
    "js": [(r"^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)", "class"),
           (r"^(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)", "function"),
           (r"^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>", "function"),
           (r"^(?:export\s+)?const\s+([A-Z][A-Z0-9_]+)\s*=", "const")],
    "sh": [(r"^\s*(?:function\s+)?([A-Za-z_][\w:-]*)\s*\(\)\s*\{?", "function"), (r"^\s*function\s+([A-Za-z_][\w:-]*)", "function")],
    "ps1": [(r"^\s*function\s+([\w-]+)", "function"), (r"^\s*class\s+(\w+)", "class")],
    "tf": [(r'^(resource|data)\s+"([^"]+)"\s+"([^"]+)"', "resource"), (r'^(module|variable|output|provider)\s+"([^"]+)"', "block"), (r"^(locals|terraform)\s*\{", "block")],
    "bicep": [(r"^(resource|module)\s+(\w+)", "resource"), (r"^(param|var|output)\s+(\w+)", "block")],
    "yaml": [(r"^([A-Za-z0-9_.\"'-][^:#]*?):(?:\s|$)", "key")],
    "go": [(r"^func\s+(?:\([^)]*\)\s*)?(\w+)", "function"), (r"^type\s+(\w+)\s+(?:struct|interface)", "class")],
    "java": [(r"^\s*(?:public|private|protected)?\s*(?:abstract\s+|final\s+)?(?:class|interface|enum|record)\s+(\w+)", "class")],
}
EXT_KIND = {".js": "js", ".mjs": "js", ".ts": "js", ".tsx": "js", ".jsx": "js", ".sh": "sh", ".bash": "sh", ".ps1": "ps1",
            ".tf": "tf", ".hcl": "tf", ".tftpl": "tf", ".bicep": "bicep", ".yaml": "yaml", ".yml": "yaml", ".go": "go", ".java": "java", ".py": "py"}


def _regex_outline(text: str, kind: str) -> list[dict]:
    lines, out = text.split("\n"), []
    for i, ln in enumerate(lines):
        for pat, k in PATTERNS.get(kind, []):
            m = re.match(pat, ln)
            if not m:
                continue
            g = [x for x in m.groups() if x]
            name = " ".join(g[1:]) if k in ("resource", "block") and len(g) > 1 else g[-1]
            if kind == "tf" and k == "resource":
                name = f"{g[0]} {g[1]}.{g[2]}" if len(g) > 2 else name
            if kind == "tf" and k == "block" and len(g) > 1:
                name = f"{g[0]} {g[1]}"
            if kind == "bicep":
                name = f"{g[0]} {g[1]}"
            if name in ("if", "for", "while", "switch", "catch", "return"):
                break
            out.append({"name": name.strip("\"'"), "kind": k, "line": i + 1, "doc": _comment_above(lines, i)})
            break
    return out[:400]


def outline(f: Path) -> list[dict]:
    """ファイルの中のクラス・関数など（行番号・直前のコメントか docstring の1行目）"""
    kind = EXT_KIND.get(f.suffix.lower())
    if is_secret(f) or f.stat().st_size > 2_000_000:
        return []
    text = f.read_text(encoding="utf-8", errors="replace")
    if f.suffix.lower() == ".json":
        try:
            j = json.loads(text)
            return [{"name": k, "kind": "key", "line": 0, "doc": ""} for k in list(j)[:200]] if isinstance(j, dict) else []
        except Exception:
            return []
    if kind == "py":
        return _py_outline(text)
    return _regex_outline(text, kind) if kind else []


def _head_doc(f: Path) -> str:
    """ファイルの頭の説明（Python の docstring・先頭のコメント・Markdown の最初の段落）"""
    try:
        with f.open(encoding="utf-8", errors="replace") as stream:
            text = stream.read(4000)
    except OSError:
        return ""
    if f.suffix.lower() == ".py":   # 先頭の docstring（頭だけ読むので、閉じていなくてもよい）
        m = re.match(r"^\s*(?:#[^\n]*\n|\s)*[rRbBuU]*(\"\"\"|\'\'\')(.*?)(?:\1|$)", text, re.S)
        if m and m.group(2).strip():
            return re.sub(r"\s+", " ", m.group(2).strip().split("\n\n")[0])[:300]
    if f.suffix.lower() in (".md", ".markdown"):
        paras = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip() and not p.lstrip().startswith(("#", ">", "|", "-", "```"))]
        return (paras[0] if paras else "")[:300]
    ls = text.split("\n")
    i = 1 if ls and ls[0].startswith("#!") else 0
    out = []
    while i < len(ls) and re.match(r"^\s*(#|//|/\*|\*)", ls[i]):
        x = re.sub(r"^\s*(#+|//+|/\*+|\*+/?)\s?", "", ls[i]).strip()
        if not x and out:   # 最初の段落だけ（空のコメント行まで）
            break
        out.append(x)
        i += 1
    return " ".join(x for x in out if x)[:300]


def folder_items(d: Path) -> list[dict]:
    """フォルダの直下（フォルダとファイル。隠し・生成物は外す）"""
    out = []
    for p in sorted(d.iterdir(), key=lambda x: (x.is_symlink() or not x.is_dir(), x.name.lower())):
        if p.is_symlink() or p.name.startswith(".") or p.name in SKIP_DIRS or p.name.endswith((".pyc", ".lock")):
            continue
        if p.is_dir():
            try:
                n = sum(1 for _ in p.iterdir())
            except OSError:
                n = 0
            out.append({"name": p.name, "path": str(p), "kind": "dir", "count": n})
        elif p.is_file():
            out.append({"name": p.name, "path": str(p), "kind": "file", "size": p.stat().st_size, "doc": "" if is_secret(p) else _head_doc(p)})
        if len(out) >= MAX_FOLDER_ITEMS:
            break
    return out


# ---------- AI の説明（.bridge/code-notes/） ----------
def _note_file(gen: Path, path: Path, kind: str) -> Path:
    return gen / "code-notes" / (hashlib.sha1(f"{kind}:{path}".encode()).hexdigest()[:20] + ".json")


def _sig(path: Path, kind: str) -> float:
    """古くなったかの判定に使う時刻（ファイル＝更新時刻、フォルダ＝直下の中で一番新しい更新時刻）"""
    if kind == "file":
        return path.stat().st_mtime
    return max([path.stat().st_mtime] + [p.stat().st_mtime for p in path.iterdir() if not p.name.startswith(".")], default=0)


def note_get(gen: Path, path: Path, kind: str) -> dict:
    f = _note_file(gen, path, kind)
    note = None
    try:
        note = json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        pass
    stale = bool(note) and _sig(path, kind) > float(note.get("sig") or 0) + 1
    job = JOBS.get(f"{kind}:{path}")
    return {"path": str(path), "kind": kind, "note": note, "stale": stale, "job": {k: v for k, v in (job or {}).items() if k != "thread"} or None}


def _prompt(path: Path, kind: str, root: Path | None) -> str:
    where = f"（リポジトリ {root.name} の中の {path.relative_to(root)}）" if root and root in path.parents else ""
    if kind == "file":
        text = path.read_text(encoding="utf-8", errors="replace")
        cut = len(text) > MAX_FILE_CHARS
        ol = outline(path)
        names = [o["name"] for o in ol] + [c["name"] for o in ol for c in o.get("children") or []]
        return (f"次のファイル {path.name}{where} を、初めて読む人のために日本語で説明してください。\n"
                "出力は JSON だけ（前後に文章やコードブロックの記号を付けない）。形:\n"
                '{"summary": "このファイルの役割（2〜4文。何のためにあり、何を受け取り何を返す・書くか、ほかのどこから使われそうか）",\n'
                ' "items": [{"name": "クラス・関数などの名前（下の一覧の名前そのまま）", "role": "何をするか（1〜2文）"}],\n'
                ' "points": ["読むときの勘所・注意点（0〜4個。短く）"]}\n'
                f"items は次の名前について書く（多すぎるときは主なものだけ）: {json.dumps(names[:150], ensure_ascii=False)}\n"
                f"--- ファイルの中身{'（長いので頭の方だけ）' if cut else ''} ---\n{text[:MAX_FILE_CHARS]}")
    items = folder_items(path)
    lines = []
    for it in items:
        if it["kind"] == "dir":
            sub = [x["name"] for x in folder_items(Path(it["path"]))[:25]] if Path(it["path"]).is_dir() else []
            lines.append(f"- [フォルダ] {it['name']}/ （中身: {', '.join(sub)}）")
        else:
            p = Path(it["path"])
            ol = [] if is_secret(p) else [o["name"] for o in (outline(p) if p.suffix.lower() in EXT_KIND else [])][:25]
            lines.append(f"- [ファイル] {it['name']}" + (f" … {it['doc']}" if it.get("doc") else "") + (f" （中の名前: {', '.join(ol)}）" if ol else "") + (" （秘密が入りうるので中身は渡していない）" if is_secret(p) else ""))
    readme = next((p for p in (path / "README.md", path / "readme.md", path / "CLAUDE.md")
                   if not p.is_symlink() and p.is_file()), None)
    rd = ""
    if readme:
        with readme.open(encoding="utf-8", errors="replace") as stream:
            rd = stream.read(6000)
    return (f"次のフォルダ {path.name}/{where} の責務（何を受け持つフォルダか）を、初めて見る人のために日本語で説明してください。\n"
            "出力は JSON だけ（前後に文章やコードブロックの記号を付けない）。形:\n"
            '{"summary": "このフォルダの責務（2〜4文）", "children": [{"name": "下の一覧の名前そのまま", "role": "役割（1文）"}],\n'
            ' "flow": "主な流れ・読む順（1〜3文。無ければ空文字）"}\n'
            "children は下の一覧の全部について書く（README などの資料も1文で）。\n"
            f"--- 直下の一覧 ---\n" + "\n".join(lines) + (f"\n--- {readme.name}（抜粋） ---\n{rd}" if rd else ""))


def _parse_json(s: str) -> dict:
    s = s.strip()
    s = re.sub(r"^```(?:json)?\s*|\s*```$", "", s)
    m = re.search(r"\{.*\}", s, re.S)
    return json.loads(m.group(0) if m else s)


def _run(gen: Path, path: Path, kind: str, exe: str, root: Path | None, key: str) -> None:
    job = JOBS[key]
    try:
        sig = _sig(path, kind)
        prompt = _prompt(path, kind, root)
        cmd = [exe, "-p", "--model", "sonnet", "--output-format", "json", "--max-turns", "1", "--no-session-persistence",
               "--setting-sources", "", "--strict-mcp-config", "--tools", ""]
        r = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=300, cwd=str(path if kind == "dir" else path.parent))
        try:
            out = json.loads(r.stdout)
        except Exception:
            raise RuntimeError((r.stderr or r.stdout or "返事がありません")[-400:])
        if out.get("is_error"):
            raise RuntimeError(str(out.get("result") or out.get("subtype") or "失敗しました")[:400])
        data = _parse_json(str(out.get("result") or ""))
        note = {"path": str(path), "kind": kind, "data": data, "sig": sig, "model": "sonnet",
                "generated_at": dt.datetime.now().isoformat(timespec="seconds")}
        f = _note_file(gen, path, kind)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(note, ensure_ascii=False, indent=1), encoding="utf-8")
        job.update(status="done")
    except Exception as ex:
        job.update(status="error", error=str(ex)[:500])


def note_make(gen: Path, path: Path, kind: str, exe: str | None, root: Path | None) -> dict:
    """説明を作り始める（裏で動かす。終わるまで note_get の job.status が running）"""
    if not exe:
        raise RuntimeError("claude コマンドが見つかりません（Claude Code を入れてログインしてください）")
    if kind == "file" and is_secret(path):
        raise PermissionError("秘密が入りうるファイルなので、AI には渡しません")
    key = f"{kind}:{path}"
    with _LOCK:
        if (JOBS.get(key) or {}).get("status") == "running":
            return note_get(gen, path, kind)
        if sum(1 for j in JOBS.values() if j.get("status") == "running") >= 3:
            raise RuntimeError("説明を作っているものが3つあります。終わってから押してください")
        JOBS[key] = {"status": "running", "started": dt.datetime.now().isoformat(timespec="seconds")}
    threading.Thread(target=_run, args=(gen, path, kind, exe, root, key), daemon=True).start()
    return note_get(gen, path, kind)
