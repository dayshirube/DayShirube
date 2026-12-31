# tasks.py の一部: 資料（Markdown）ビューア・資料庫の登録。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

from html import unescape as html_unescape

# ---------- 資料（Markdown）ビューア ----------
DOC_EXT = {".md", ".markdown"}
IMG_EXT = {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp"}
PDF_EXT = {".pdf"}   # 資料の一覧に並べ、画面の中で開く（資料ビューアの「PDF」で作ったもの・置いてあるもの）
OFFICE_EXT = {".pptx", ".docx"}   # PowerPoint・Word。一覧に並べ、画面の中で描いて見る（見るだけ。直すのは「アプリで開く」）
# コード（Terraform・シェル・設定ファイルなど）。読む場所は資料と同じ。編集は登録済みの作業フォルダに限る。
# .tfvars / .tfstate も読める（自分の画面で見るだけ。Git・GitHub に載せない／AI に読ませる扱いは、使う人が気を付ける）。.env は出さない
CODE_EXT = {".tf", ".hcl", ".tftpl", ".tfvars", ".tfstate", ".sh", ".bash", ".ps1", ".bicep", ".py", ".yaml", ".yml", ".json",
            ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".java", ".kt", ".go", ".rs", ".rb", ".php",
            ".c", ".h", ".cpp", ".hpp", ".cs", ".css", ".scss", ".sql", ".toml", ".xml", ".vue", ".svelte"}
# 開いて見る・直すだけのコード（一覧の索引対象は CODE_EXT）。チャットの「作った・直した資料」のカードから開く
CODE_VIEW_EXT = CODE_EXT | {".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".css", ".scss", ".go", ".java", ".kt", ".rb", ".rs", ".sql", ".xml",
                            ".toml", ".ini", ".cfg", ".txt", ".vue", ".svelte", ".cs", ".c", ".h", ".cpp", ".php", ".csv"}
# 一覧から外す: 生成物・依存・ロックファイル、ワークスペースのデータ（data/ は専用の画面で見る）
CODE_SKIP_NAMES = {"package-lock.json", "yarn.lock", "composer.lock"}
CODE_SKIP_DIRS = {"vendor", "dist", "build", ".terraform"}
HTML_EXT = {".html", ".htm"}   # 資料の一覧に並べ、画面の中で開く（サンドボックスの枠で。スクリプトは動くが Bridge には触れない）
# HTML の資料から読み込む部品（相対パスの CSS・画像・スクリプト）。/doc-file/<パス> で返す
DOC_FILE_MIME = {".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                 ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
                 ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                 ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf"}
DRAWIO_EXT = {".drawio", ".svg"}   # draw.io の図（.drawio と .drawio.svg。tools/drawio.py）。.svg は名前が .drawio.svg のものだけ
IMG_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp"}


def doc_roots() -> list[tuple[Path, str]]:
    """読んでよい場所 = personal 自身と、folders.yaml に登録した作業フォルダ。（ラベル, 大枠id）付き"""
    out = []
    for f in load_folders():
        p = Path(f["path"])
        if p.exists():
            out.append((p.resolve(), f.get("project") or ""))
    if ROOT.resolve() not in [r for r, _ in out]:  # personal が作業フォルダとして登録されていなくても読める
        out.insert(0, (ROOT.resolve(), ""))
    return out


def _ai_made(q: Path) -> bool:
    """登録フォルダの外でも、AI が会話の中で作った・直したファイルは読むだけで開ける（tools/ai_made.py。編集は doc_editable で止める）"""
    import ai_made
    import codenotes
    return q.is_file() and not codenotes.is_secret(q) and ai_made.made_by_ai(q, claude_sessions, CHAT_LOGS)


def doc_in_roots(f: Path) -> bool:
    return any(r == f or r in f.parents for r, _ in doc_roots())


DOC_OUTSIDE = "登録フォルダの外です（data/folders.yaml に登録すると読めます）"
DOC_HIDDEN = "隠しフォルダ（名前が . で始まるフォルダ）の中のファイルは開けません"


def doc_safe_path(raw: str, exts: set) -> Path:
    """Return the file when it is inside an allowed folder and has one of the suffixes. Hidden folders (.git and so on)
    are refused, except git worktrees of a registered folder (tools/doc_reach.py)."""
    import doc_reach
    inside = False
    q = Path(raw).resolve()
    if q.suffix.lower() not in exts or not q.is_file():
        raise FileNotFoundError("対象外のファイル")
    if ".private." in q.name:  # 自分用・秘密の保管庫（*.private.yaml）は資料として出さない
        raise PermissionError("このファイルは出せません")
    for r, _ in doc_roots():
        if r == q or r in q.parents:
            inside = True
            parts = doc_reach.without_worktree(q.relative_to(r).parts)
            if q.suffix.lower() in DOC_EXT and parts[:1] == (".claude",) and len(parts) > 2 and parts[1] in ("skills", "agents"):
                return q  # スキル・エージェントの手順書（AI エージェントタブから中身を見る）
            if doc_reach.hidden(parts):
                break
            return q
    if _ai_made(q):
        return q
    raise PermissionError(DOC_HIDDEN if inside else DOC_OUTSIDE)


def doc_outside_path(raw: str) -> Path | None:
    """A document or code file outside the registered folders, for reading on the screen of this PC (tools/doc_reach.py)."""
    import doc_reach
    q = Path(raw).resolve()
    ok = q.suffix.lower() in DOC_EXT | CODE_VIEW_EXT and q.is_file() and not doc_in_roots(q)
    return q if ok and doc_reach.readable_outside(q, Path.home().resolve()) else None


def doc_safe_any(raw: str, must_exist: bool = True) -> Path:
    """許可フォルダの中のファイルかフォルダ（コードの履歴・差分で使う）。隠しフォルダ・.env は不可。
    must_exist=False は、コミットの中で消えたファイルの差分を見るとき"""
    import doc_reach
    inside = False
    q = Path(raw).resolve()
    if must_exist and not q.exists():
        raise FileNotFoundError("見つかりません")
    if re.search(r"(^|/)\.env(\.|$)", q.name) or ".private." in q.name:
        raise PermissionError("このファイルは出せません")
    for r, _ in doc_roots():
        if r == q or r in q.parents:
            inside = True
            if doc_reach.hidden(q.relative_to(r).parts):
                break
            return q
    if _ai_made(q):
        return q
    raise PermissionError(DOC_HIDDEN if inside else DOC_OUTSIDE)


CODE_NO_EDIT = {".tfstate"}   # Terraform が書くファイル。画面からは直さない（壊すと状態がずれる）
CODE_MAX_BYTES = 2_000_000


MERMAID_RE = re.compile(r"^(?P<f>```|~~~)[ \t]*mermaid[^\n]*\n(?P<b>.*?)\n?(?P=f)[ \t]*$", re.M | re.S)


def doc_drawio_path(raw: str) -> Path:
    import drawio
    if not drawio.is_drawio(raw):
        raise FileNotFoundError("draw.io の図ではありません")
    return doc_safe_path(raw, DRAWIO_EXT)


def drawio_asset_dirs(f: Path | None = None) -> list[Path]:
    """図の素材庫（tools/drawio.py）: 図のある登録フォルダの diagram-assets/（内側の登録が先）→ ワークスペースの diagram-assets/。
    図を指定しないときは、ワークスペースと全部の登録フォルダ"""
    import drawio
    roots = [r for r, _ in doc_roots() if r != ROOT.resolve() and (f is None or r in f.parents)]
    roots.sort(key=lambda r: -len(r.parts))
    return [r / drawio.ASSET_DIR for r in roots] + [ROOT.resolve() / drawio.ASSET_DIR]


def doc_save_drawio(raw: str, rev: str, xml: str, svg: str = "") -> dict:
    """draw.io の図を書き換える（資料ビューアの「編集」→ draw.io のエディタの保存）。資料庫・読み取り専用の場所は書かない"""
    import drawio
    f = doc_drawio_path(raw)
    if not doc_editable(f):
        raise PermissionError("このファイルは読み取り専用です")
    return drawio.save(f, rev, xml, svg)


def doc_editable(f: Path, *, folders=None) -> bool:
    """Limit edits to writable roots and code edits to work folders. Reuse folder rules when listing documents."""
    import doc_reach
    if folders is None:
        if not doc_in_roots(f):
            return False
        folders = load_folders()
    work = False
    for fo in folders:
        r = Path(fo["path"]).resolve()
        if r == f or r in f.parents:
            twin = r.joinpath(*doc_reach.without_worktree(f.relative_to(r).parts))   # read_only also covers worktree copies
            if is_doc_folder(fo) or any(twin.is_relative_to(r / name) for name in (fo.get("read_only") or [])):
                return False
            work = True
    if not work and not f.is_relative_to(ROOT.resolve()):
        return False
    suf = f.suffix.lower()
    return suf not in CODE_VIEW_EXT or (work and suf not in CODE_NO_EDIT)


def _save_document_body(f, raw_text, out):
    if f.name == "SKILL.md":
        import skill_versions
        folders = [str(fo["path"]) for fo in work_folders() if not fo.get("read_only")]
        if skill_versions.save_document(ROOT, folders, f, raw_text, out):
            return
    f.write_bytes(out.encode("utf-8"))


def doc_save_text(raw: str, old: str, new: str) -> dict:
    """資料（Markdown）の本文を書き換える（資料ビューアの「編集」）。開いたときの中身（old）と今の中身が同じときだけ。
    資料庫は書かない。改行の形（CRLF）は元に合わせる。学習ノートの置き場なら Git にコミットする"""
    f = doc_safe_path(raw, DOC_EXT | CODE_VIEW_EXT)
    code = f.suffix.lower() in CODE_VIEW_EXT
    if not doc_editable(f):
        raise PermissionError("このファイルは読み取り専用です")
    if code and f.stat().st_size > CODE_MAX_BYTES:
        raise OSError("大きすぎるファイルです（2MB まで）")
    if not str(new).strip():
        raise ValueError("本文が空です（消すときはファイルを直接消してください）")
    raw_text = f.read_bytes().decode("utf-8")
    crlf = "\r\n" in raw_text
    if raw_text.replace("\r\n", "\n") != str(old).replace("\r\n", "\n"):
        raise ValueError("開いた後にファイルが書き換えられています（ほかの画面・エディタ・Claude）。開き直してから編集してください")
    # コードは書いたとおりに保存する（末尾の改行も変えない）。Markdown は末尾の改行を1つにそろえる
    out = str(new).replace("\r\n", "\n") if code else str(new).replace("\r\n", "\n").rstrip("\n") + "\n"
    if crlf:
        out = out.replace("\n", "\r\n")
    body = out.encode("utf-8")
    if code and len(body) > CODE_MAX_BYTES:
        raise ValueError("大きすぎるファイルです（2MB まで）")
    _save_document_body(f, raw_text, out)
    try:
        for fn in ([] if code else pack_hooks("doc_saved")):   # 入っているパックの後処理（学習ノートの Git など）
            fn(f)
    except Exception:
        pass
    return {"path": str(f), "mtime": dt.datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d %H:%M")}


def doc_save_mermaid(raw: str, index: int, old: str, new: str) -> dict:
    """資料の n 番目の Mermaid の図（```mermaid の中身）を書き換える。画面で開いたときの中身（old）と一致するときだけ。
    資料庫（role: 資料）は読むだけなので書かない。"""
    f = doc_safe_path(raw, DOC_EXT)
    if not doc_editable(f):
        raise PermissionError("このファイルは読み取り専用です")
    if not str(new).strip():
        raise ValueError("図の中身が空です")
    raw_text = f.read_bytes().decode("utf-8")
    crlf = "\r\n" in raw_text
    text = raw_text.replace("\r\n", "\n")
    blocks = list(MERMAID_RE.finditer(text))
    if not 0 <= index < len(blocks):
        raise ValueError("図が見つかりません（資料が変わった可能性があります。開き直してください）")
    b = blocks[index]
    if b.group("b").strip() != str(old).replace("\r\n", "\n").strip():
        raise ValueError("開いた後に資料が書き換えられています。開き直してから編集してください")
    body = str(new).replace("\r\n", "\n").strip("\n")
    rest = text[b.end("b"):]   # 「\n```」から（中身が空なら「```」から）
    out = text[:b.start("b")] + body + ("" if rest.startswith("\n") else "\n") + rest
    if crlf:
        out = out.replace("\n", "\r\n")
    _save_document_body(f, raw_text, out)
    return {"path": str(f), "index": index}


EDGE = "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"


def _pdf_browser() -> tuple[str, bool] | None:
    """PDF を作るブラウザ（実行ファイル、WSL から Windows のパス変換が要るか）。"""
    import shutil
    from windows_host import CHROME, NATIVE, PROGRAM_FILES
    if NATIVE:
        for base in (Path(os.environ.get("ProgramFiles(x86)", str(PROGRAM_FILES))), PROGRAM_FILES):
            edge = base / "Microsoft" / "Edge" / "Application" / "msedge.exe"
            if edge.is_file():
                return str(edge), False
        if Path(CHROME).is_file():
            return CHROME, False
    for p in (EDGE, "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe"):
        if Path(p).exists():
            return p, True
    for n in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
        if shutil.which(n):
            return shutil.which(n), False
    for p in ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
              "/Applications/Chromium.app/Contents/MacOS/Chromium"):   # Mac（画面を開いているブラウザが Safari でも、PDF はこれで作る）
        if Path(p).exists():
            return p, False
    return None


def _win_temp() -> Path:
    import subprocess
    r = subprocess.run(["/mnt/c/WINDOWS/System32/cmd.exe", "/c", "echo %TEMP%"], capture_output=True, cwd="/mnt/c", timeout=20)
    win = r.stdout.decode("utf-8", "replace").strip().splitlines()[-1].strip()
    return Path(subprocess.run(["wslpath", "-u", win], capture_output=True, text=True).stdout.strip())


def _win_downloads() -> Path:
    import subprocess
    r = subprocess.run(["/mnt/c/WINDOWS/System32/cmd.exe", "/c", "echo %USERPROFILE%"], capture_output=True, cwd="/mnt/c", timeout=20)
    win = r.stdout.decode("utf-8", "replace").strip().splitlines()[-1].strip()
    return Path(subprocess.run(["wslpath", "-u", win], capture_output=True, text=True).stdout.strip()) / "Downloads"


def _doc_export_dest(f: Path, suffix: str) -> tuple[Path, bool]:
    """資料から作ったもの（PDF・Word）の置き場: 資料と同じフォルダの「同じ名前<suffix>」。
    資料庫（読むだけ）・登録の外の資料は「ダウンロード」（WSL なら Windows の）。(置き場, ダウンロードか)"""
    lib = not doc_in_roots(f) or any(is_doc_folder(fo) and (Path(fo["path"]).resolve() == f.parent or Path(fo["path"]).resolve() in f.parents) for fo in load_folders())
    dest_dir = (_win_downloads() if Path("/mnt/c/WINDOWS").exists() else Path.home() / "Downloads") if lib else f.parent
    return dest_dir / (f.stem + suffix), lib


def doc_save_word(raw: str, b64: str, overwrite: bool = False) -> dict:
    """資料（Markdown）から画面で組み立てた Word（.docx、base64）を、PDF と同じ置き場に「同じ名前.docx」で保存する"""
    import base64, shutil
    f = doc_safe_path(raw, DOC_EXT)
    data = base64.b64decode(b64 or "")
    if len(data) > 80_000_000:
        raise ValueError("資料が大きすぎます（画像を減らしてください）")
    if data[:2] != b"PK":
        raise ValueError("Word のファイルになっていません")
    dest, lib = _doc_export_dest(f, ".docx")
    if dest.exists() and not overwrite:
        return {"exists": True, "path": str(dest)}
    existed = dest.exists()
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp")
    tmp.write_bytes(data)
    shutil.move(str(tmp), str(dest))
    return {"path": str(dest), "downloads": lib, "overwrote": existed, "size": dest.stat().st_size}


def doc_snap(raw: str, kind: str, width: int = 690, height: int = 0) -> dict:
    """Word に貼る画像: 埋め込みの draw.io・HTML を、この PC の Chrome で PNG にする（tools/doc_snap.py）。{png: base64, w, h}"""
    import doc_snap as ds
    if kind == "drawio":
        return ds.drawio(doc_safe_path(raw, {".drawio"}))
    if kind == "html":
        return ds.html(doc_safe_path(raw, HTML_EXT), int(width or 690), int(height or 0))
    raise ValueError("kind が不明です")


def doc_save_pdf(raw: str, html: str, overwrite: bool = False) -> dict:
    """資料（Markdown）を、画面で整えた HTML から PDF にして、資料と同じフォルダに「同じ名前.pdf」で保存する。
    資料庫（読むだけ）の資料は「ダウンロード」（WSL なら Windows の）に置く。PDF はブラウザ（Edge / Chrome。Mac は /Applications の）を画面を出さずに動かして作る。"""
    f = doc_safe_path(raw, DOC_EXT)
    if len(html) > 60_000_000:
        raise ValueError("資料が大きすぎます（画像を減らしてください）")
    dest, lib = _doc_export_dest(f, ".pdf")
    if dest.exists() and not overwrite:
        return {"exists": True, "path": str(dest)}
    existed = _write_doc_pdf(html, dest)
    return {"path": str(dest), "downloads": lib, "overwrote": existed, "size": dest.stat().st_size}


def _write_doc_pdf(html: str, dest: Path) -> bool:
    """Render a local document using a disposable profile. Return whether an existing file was replaced."""
    import shutil, subprocess, tempfile, uuid
    br = _pdf_browser()
    if not br:
        raise RuntimeError("PDF を作れるブラウザ（Edge・Chrome）が見つかりません")
    exe, win = br
    work = (_win_temp() if win else Path(tempfile.gettempdir())) / f"bridge-pdf-{uuid.uuid4().hex[:8]}"
    work.mkdir(parents=True)
    try:
        src, out = work / "doc.html", work / "doc.pdf"
        src.write_text(html, encoding="utf-8")
        conv = (lambda p: subprocess.run(["wslpath", "-w", str(p)], capture_output=True, text=True).stdout.strip()) if win else str
        from pathlib import PureWindowsPath
        url = PureWindowsPath(conv(src)).as_uri() if win else src.as_uri()
        args = [exe, "--headless=new", "--disable-gpu", "--no-first-run", "--no-pdf-header-footer",
                f"--user-data-dir={conv(work / 'profile')}", f"--print-to-pdf={conv(out)}", "--virtual-time-budget=8000", url]
        r = subprocess.run(args, capture_output=True, timeout=120, cwd=str(work) if not win else "/mnt/c")
        if not out.exists() or out.stat().st_size < 100:
            raise RuntimeError("PDF を作れませんでした: " + (r.stderr.decode("utf-8", "replace").strip()[-300:] or f"終了コード {r.returncode}"))
        dest.parent.mkdir(parents=True, exist_ok=True)
        existed = dest.exists()
        shutil.copyfile(out, dest)
        return existed
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _doc_title(path: Path) -> str:
    try:
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines()[:30]:
            if line.startswith("# "):
                return line[2:].strip()
    except OSError:
        pass
    return path.stem


def to_linux_path(raw: str) -> Path:
    """画面から入れたパスを実行環境のパスに直す。Windows のパスや file:// も受ける。"""
    from urllib.parse import unquote, urlparse
    from urllib.request import url2pathname
    s = str(raw or "").strip().strip('"').strip("'")
    if sys.platform == "win32":
        if s.startswith("file:"):
            u = urlparse(s)
            s = url2pathname((f"//{u.netloc}" if u.netloc and u.netloc != "localhost" else "") + u.path)
        elif re.match(r"^/[A-Za-z]:/", s):
            s = s[1:]
        return Path(s).expanduser()
    if s.startswith("file:"):
        u = urlparse(s)
        s = unquote((u.netloc and f"//{u.netloc}" or "") + u.path)
    s = s.replace("\\", "/")
    m = re.match(r"^//(?:wsl\.localhost|wsl\$)/[^/]+(/.*)?$", s, re.I)
    if m:
        s = m.group(1) or "/"
    m = re.match(r"^/?([A-Za-z]):(/.*)?$", s)
    if m:
        s = f"/mnt/{m.group(1).lower()}{m.group(2) or '/'}"
    if s.startswith("~"):
        s = str(Path.home()) + s[1:]
    return Path(s)


def doc_folder_add(raw: str, name: str = "") -> dict:
    """資料庫（role: 資料）を folders.yaml に足す。コメントを残すため、行を足すだけにする。"""
    d = to_linux_path(raw)
    if not d.is_absolute():
        raise ValueError(f"フルパスで入れてください（例: {path_example('docs')}）")
    d = d.resolve()
    if not d.is_dir():
        raise ValueError(f"フォルダが見つかりません: {d}")
    if too_broad_dir(d):
        raise ValueError("広すぎる場所は登録できません（資料が入っているフォルダを選んでください）")
    for f in load_folders():
        if Path(f["path"]).resolve() == d:
            raise ValueError(f"もう登録されています（{'資料' if is_doc_folder(f) else '作業フォルダ'}）")
    nm = re.sub(r"[\x00-\x1f\x7f]", " ", str(name or "")).strip()[:40]
    append_folder({"path": str(d), "role": "資料", **({"name": nm} if nm else {})})
    return {"path": str(d), "name": nm or d.name}


def folder_remove(raw: str) -> dict:
    """資料庫・作業フォルダの登録を外す（フォルダの中身は消さない。作業フォルダは、sync が作った TASKS.md だけ消す）。"""
    import json
    d = to_linux_path(raw).resolve()
    hit = next((f for f in load_folders() if Path(f["path"]).resolve() == d), None)
    if not hit:
        raise ValueError("登録されていません")
    f = DATA / "folders.yaml"
    lines = f.read_text(encoding="utf-8").splitlines(keepends=True)
    def same(l: str) -> bool:   # 1行の { … } を読んで、パスが同じか
        if not l.lstrip().startswith("- {"):
            return False
        try:
            x = (yaml.safe_load(l.strip()[1:]) or {})
            return isinstance(x, dict) and Path(local_path(str(x.get("path")))).resolve() == d
        except Exception:
            return False
    keep = [l for l in lines if not same(l)]
    if len(keep) != len(lines) - 1:
        raise ValueError("folders.yaml の書き方が1行ではないので、画面からは外せません（Claude に頼んでください）")
    new = "".join(keep)
    if not (yaml.safe_load(new) or {}).get("folders"):
        new = re.sub(r"^folders:\s*$", "folders: []", new, count=1, flags=re.M)
    f.write_text(new, encoding="utf-8")
    tasks_md = d / "TASKS.md"   # 作業フォルダの生成物。もう同期しないので、古い一覧を残さない
    if not is_doc_folder(hit) and tasks_md.is_file() and GEN_MARK in tasks_md.read_text(encoding="utf-8", errors="replace"):
        tasks_md.unlink()
    return {"path": str(d), "name": hit.get("name") or d.name}


def _html_title(f: Path) -> str:
    try:
        m = re.search(r"<title[^>]*>(.*?)</title>", f.read_text(encoding="utf-8", errors="replace")[:20000], flags=re.S | re.I)
        t = re.sub(r"\s+", " ", m.group(1)).strip() if m else ""
        return html_unescape(t) or f.stem
    except OSError:
        return f.stem


def doc_libraries() -> list[dict]:
    workspace = ROOT.resolve()
    folders = {Path(f["path"]).resolve(): f for f in load_folders()}
    libraries = []
    for root, pid in dict(doc_roots()).items():
        folder = folders.get(root, {})
        excluded = SKIP_DIRS | set(map(str, folder.get("exclude") or []))
        # 共通フォルダの有無は資料の件数上限に左右されない。
        common = [name for name in COMMON_DIRS if name not in excluded
                  and (root / name).is_dir() and not (root / name).is_symlink()]
        libraries.append({"id": str(root), "path": folder.get("path", str(root)), "project": pid,
                          "name": folder.get("name") or ("このワークスペース" if root == workspace else root.name),
                          "workspace": root == workspace, "removable": bool(folder) and root != workspace, "work": bool(folder) and not is_doc_folder(folder),
                          "common_dirs": common})
    return libraries


DOC_LIST_WORKERS = 16   # 資料の一覧を作るときの並列の数。/mnt/c（WSL の 9P）は1回の stat・scandir の待ち時間が長く、並列にするとほぼ消える


def _walk_prefetch(pool, top: str, skip: set, unreadable: set[str] | None = None):
    """os.walk(top) と同じ順（上から・フォルダ名の順）で (フォルダ, ファイル名の一覧) を返す。
    サブフォルダの中身の読み込み（scandir）は、見つけた時点でスレッドプールに先回りで頼む。途中でやめてもよい"""
    def ls(d: str):
        try:
            with os.scandir(d) as it:
                ents = list(it)
        except OSError:
            return None
        dirs, files = [], []
        for e in ents:
            try:
                isdir = e.is_dir()
            except OSError:
                isdir = False
            if not isdir:
                files.append(e.name)
                continue
            try:
                link = e.is_symlink()   # os.walk と同じく、リンクのフォルダの中には入らない（lstat ではなく scandir の情報で見る）
            except OSError:
                link = False
            if not link:
                dirs.append(e.name)
        return dirs, files
    stack = [(top, pool.submit(ls, top))]
    while stack:
        d, fut = stack.pop()
        r = fut.result()
        if r is None:
            if unreadable is not None:
                unreadable.add(d)
            continue
        dirs, files = r
        sub = sorted(n for n in dirs if n not in skip and not n.startswith((".", "_bak")))
        children = [(os.path.join(d, n), pool.submit(ls, os.path.join(d, n))) for n in sub]
        yield d, files
        stack.extend(reversed(children))


def list_docs(limit: int | None = None, *, library: str = "", entries_only: bool = False,
              unreadable: set[str] | None = None) -> list[dict]:
    from collections import deque
    from concurrent.futures import ThreadPoolExecutor
    from stat import S_ISREG
    import drawio
    if limit is not None and limit <= 0:
        return []
    names = {p["id"]: p.get("short") or p.get("name") for p in load_projects()}
    # 資料庫（role: 資料）は、その名前（name か フォルダ名）＋「資料」で出す
    lib = {Path(f["path"]).resolve(): f"{f.get('name') or Path(f['path']).name}（資料）" for f in load_folders() if is_doc_folder(f)}
    excl = {Path(f["path"]).resolve(): set(map(str, f.get("exclude") or [])) for f in load_folders()}
    out = []
    import codeview

    def entry(f: Path, suf: str, root: Path, label: str, pid: str, gst: dict, gdirs: tuple):
        """1件分（stat と見出しの読み込み）。スレッドプールで並列に動く。読めなければ None"""
        try:
            st = f.stat()
        except OSError:
            return None
        if not S_ISREG(st.st_mode):
            return None
        dio = drawio.is_drawio(f.name)
        return {"root": label, "library": str(root), "project": pid, "path": str(f), "rel": str(f.relative_to(root)),
                "title": drawio.title(f) if dio else _doc_title(f) if suf in DOC_EXT else _html_title(f) if suf in HTML_EXT else f.name if suf in CODE_EXT else f.stem, "mtime": dt.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d"), "ts": st.st_mtime,
                "size": st.st_size, **({"kind": "drawio"} if dio else {"kind": "pdf"} if suf in PDF_EXT else {"kind": "office"} if suf in OFFICE_EXT else {"kind": "html"} if suf in HTML_EXT else {"kind": "code"} if suf in CODE_EXT else {}),
                **({"git": gst.get(str(f)) or ("?" if str(f).startswith(gdirs) else "")} if gst and (str(f) in gst or str(f).startswith(gdirs)) else {})}

    roots = []
    for root, pid in doc_roots():
        if library and str(root) != library:
            continue
        label = lib.get(root) or names.get(pid) or ("ワークスペース（このデータ）" if root == ROOT.resolve() else root.name)
        gst = {} if entries_only else codeview.status_map(root)
        gdirs = tuple(k for k in gst if k.endswith("/"))
        roots.append((root, pid, label, gst, gdirs))

    # 一つのフォルダが上限を使い切っても、ほかの登録先の入口を開けるよう先に索引に入れる。
    def root_entries():
        for root, pid, label, gst, gdirs in roots:
            filenames = ["README.md"] if root in lib else [name for name, _ in FOLDER_CORE] + ["TASKS.md"]
            for n in filenames:
                yield root / n, Path(n).suffix, root, label, pid, gst, gdirs

    def other_files(pool, indexed_entries):
        for root, pid, label, gst, gdirs in roots:
            skip = SKIP_DIRS | excl.get(root, set())
            for dp, fn in _walk_prefetch(pool, str(root), skip, unreadable):
                for n in sorted(fn):
                    if ".private." in n.lower() or (dp == str(root) and (root, n) in indexed_entries):
                        continue
                    suf = Path(n).suffix.lower()
                    if suf in CODE_EXT:   # コードの生成物・ロックファイル・ワークスペースの data/ を外す
                        rp = Path(dp).relative_to(root).parts
                        if n in CODE_SKIP_NAMES or any(x in CODE_SKIP_DIRS for x in rp) or (root == ROOT.resolve() and rp[:1] == ("data",)):
                            continue
                    if suf in DOC_EXT or suf in PDF_EXT or suf in OFFICE_EXT or suf in HTML_EXT or suf in CODE_EXT or drawio.is_drawio(n):
                        yield Path(dp) / n, suf, root, label, pid, gst, gdirs

    # 先に stat と見出しの読み込みを頼み、上限に達するまで順に受け取る。
    def collect(pool, candidates):
        for args in candidates:
            pending.append(pool.submit(entry, *args))
            if (limit is not None and len(out) + len(pending) >= limit) or len(pending) >= DOC_LIST_WORKERS * 2:
                r = pending.popleft().result()
                if r:
                    out.append(r)
                if limit is not None and len(out) >= limit:
                    return
        while pending:
            r = pending.popleft().result()
            if r:
                out.append(r)

    pool = ThreadPoolExecutor(DOC_LIST_WORKERS)
    pending = deque()
    try:
        collect(pool, root_entries())
        if not entries_only and (limit is None or len(out) < limit):
            indexed_entries = {(Path(d["library"]), d["rel"]) for d in out}
            collect(pool, other_files(pool, indexed_entries))
    finally:
        pool.shutdown(wait=True, cancel_futures=True)
    return out


# ---------- 資料の一覧の覚え（サーバーのメモリ） ----------
# 一覧づくりは登録フォルダを全部たどる（/mnt/c を含むと数秒）。毎回は作らず、作ったものを「版」（中身のハッシュ）付きで覚えておく。
# 画面は版を添えて聞き、同じなら中身を返さない。Bridge から保存したときは docs_invalidate() で、次に聞かれたときに作り直す
DOCS_FRESH_SEC = 3   # この秒数より新しければ作り直さない（focus と visibilitychange が続けて来たときなど）
_DOCS_CACHE = {"list": None, "libraries": [], "rev": "", "at": 0.0, "gen": 0}
_DOCS_BUILD_LOCK = __import__("threading").Lock()   # 作り直しは1つずつ（同時に来たら、先のができるのを待って使う）
_DOCS_BROWSE = {}
_DOCS_BROWSE_LOCK = __import__("threading").Lock()


def docs_invalidate() -> None:
    """Bridge から資料を書いた・登録を変えたとき。次に聞かれたら作り直す"""
    _DOCS_CACHE["gen"] += 1
    _DOCS_CACHE["at"] = 0.0


def _docs_response(payload: dict, rev: str) -> dict:
    import hashlib, json
    version = hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]
    return {"rev": version, **({"same": True} if rev == version else payload)}


def docs_catalog(rev: str = "") -> dict:
    """登録先と入口のみ。資料庫の中身は開いたときに取得する。"""
    libraries = doc_libraries()
    return _docs_response({"view": "catalog", "libraries": libraries, "docs": list_docs(entries_only=True)}, rev)


def docs_browse(library: str, directory: str = "", *, recent: bool = False,
                limit: int = 200, rev: str = "", fresh: bool = False) -> dict:
    """指定した資料庫の一階層を返す。件数はその配下の表示対象ファイル数。"""
    import time
    libraries = {row["id"]: row for row in doc_libraries()}
    if library not in libraries:
        raise FileNotFoundError("登録済みの資料庫が見つかりません")
    if directory and any(part in ("", ".", "..") for part in directory.split("/")):
        raise FileNotFoundError("フォルダの指定が不正です")
    with _DOCS_BROWSE_LOCK:
        for key in _DOCS_BROWSE.keys() - libraries.keys():
            del _DOCS_BROWSE[key]
        gen = _DOCS_CACHE["gen"]
        cached = _DOCS_BROWSE.get(library)
        if not cached or cached[0] != gen or (fresh and time.monotonic() - cached[1] >= DOCS_FRESH_SEC):
            unreadable: set[str] = set()
            docs = list_docs(library=library, unreadable=unreadable)
            cached = gen, time.monotonic(), docs, unreadable
            _DOCS_BROWSE[library] = cached
    requested = f"{library}/{directory}" if directory else library
    if any(requested == path or requested.startswith(path + "/") for path in cached[3]):
        raise PermissionError("フォルダを読み込めません")
    entries = {name for name, _ in FOLDER_CORE} | {"TASKS.md"}
    rows = [d for d in cached[2] if d["rel"] not in entries]
    root_entries = [d for d in cached[2] if d["rel"] in entries] if not directory else []
    if recent:
        rows.sort(key=lambda d: (-d["ts"], d["rel"]))
        return _docs_response({"docs": rows[:limit], "total": len(rows), "entries": root_entries}, rev)

    prefix = directory + "/" if directory else ""
    children = {name: {"name": name, "count": 0, "mtime": ""}
                for name in libraries[library]["common_dirs"] if not directory}
    files = []
    for row in rows:
        if not row["rel"].startswith(prefix):
            continue
        name, slash, _ = row["rel"][len(prefix):].partition("/")
        if slash:
            child = children.setdefault(name, {"name": name, "count": 0, "mtime": ""})
            child["count"] += 1
            child["mtime"] = max(child["mtime"], row["mtime"])
        else:
            files.append(row)
    for path in cached[3]:
        if path.startswith(requested + "/"):
            name = path[len(requested) + 1:].split("/", 1)[0]
            children.setdefault(name, {"name": name, "mtime": ""})["count"] = None

    def natural_key(row):
        return tuple(int(part) if index % 2 else part.casefold()
                     for index, part in enumerate(re.split(r"(\d+)", row["rel"])))
    files.sort(key=natural_key)
    return _docs_response({"docs": files[:limit], "total": len(files), "dirs": list(children.values()),
                           "entries": root_entries}, rev)


def docs_cached(max_age: float | None = None) -> dict:
    """覚えている一覧（{list, rev, at}）を返す。max_age 秒より古い（None なら、まだ無いときだけ）なら作り直してから返す"""
    import hashlib, json, time

    def ok() -> bool:
        return _DOCS_CACHE["list"] is not None and (max_age is None or time.monotonic() - _DOCS_CACHE["at"] < max_age)
    if not ok():
        with _DOCS_BUILD_LOCK:
            if not ok():
                gen = _DOCS_CACHE["gen"]
                lst = list_docs()
                libraries = doc_libraries()
                rev = hashlib.sha256(json.dumps((lst, libraries), ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]
                # 作っている間に Bridge から書かれたら、古いかもしれないので「すぐ作り直す」印のまま
                _DOCS_CACHE.update(list=lst, libraries=libraries, rev=rev, at=time.monotonic() if gen == _DOCS_CACHE["gen"] else 0.0)
    return dict(_DOCS_CACHE)


def docs_refresh_bg() -> None:
    """裏で作り直す（作り直し中なら何もしない）"""
    import threading
    if _DOCS_BUILD_LOCK.locked():
        return
    threading.Thread(target=lambda: docs_cached(DOCS_FRESH_SEC), daemon=True).start()


_DOC_BRIEF = ("path", "rel", "root", "library", "title", "mtime", "ts", "kind")   # スマホに渡す一覧の項目
_DOCS_TOP: dict = {}   # (一覧の rev, limit) → 各フォルダの新しい順の上位（スマホ用。作り直したら捨てる）
_DOCS_OVERVIEW_LIMIT = 20000   # 既存のチャットなどが使う概要。資料画面は資料庫単位で取得する。


def _docs_top(c: dict, limit: int) -> dict:
    """フォルダ（library）ごとに新しい順で limit 件まで。rev はこの切り出しの中身から作る"""
    import hashlib, json
    key = (c["rev"], limit)
    if key not in _DOCS_TOP:
        by: dict = {}
        for d in sorted(c["list"] or [], key=lambda d: d.get("ts") or 0, reverse=True):
            xs = by.setdefault(d.get("library") or "", [])
            if len(xs) < limit:
                xs.append(d)
        lst = [{k: d[k] for k in _DOC_BRIEF if k in d} for d in sorted((d for xs in by.values() for d in xs), key=lambda d: d.get("ts") or 0, reverse=True)]
        rev = hashlib.sha256(json.dumps((lst, c["libraries"]), ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]
        _DOCS_TOP.clear()
        _DOCS_TOP[key] = {"list": lst, "rev": rev, "total": len(c["list"] or [])}
    return _DOCS_TOP[key]


def docs_api(rev: str = "", fresh: bool = False, limit: int = 0) -> dict:
    """/api/docs の答え。fresh: 古ければ作り直してから答える（画面に戻ったとき）。
    fresh でなければ、覚えているものをすぐ返し、古ければ stale を付けて裏で作り直す。rev が同じなら中身は返さない。
    limit: フォルダごとに新しい順でこの件数まで（スマホの画面。total に全体の件数）"""
    import time
    c = docs_cached(DOCS_FRESH_SEC if fresh else None)
    stale = not fresh and time.monotonic() - c["at"] >= DOCS_FRESH_SEC
    if stale:
        docs_refresh_bg()
    lst, cur = c["list"], c["rev"]
    extra = {}
    if limit > 0:
        t = _docs_top(c, limit)
        lst, cur, extra = t["list"], t["rev"], {"total": t["total"]}
    else:
        lst = lst[:_DOCS_OVERVIEW_LIMIT]
    out = {"rev": cur, **extra, **({"stale": True} if stale else {})}
    if rev and rev == cur:
        out["same"] = True
    else:
        out.update(docs=lst, libraries=c["libraries"])
    return out


# ---------- 資料の本文の検索 ----------
# 一覧（docs_cached）の Markdown・HTML・コードの本文を探す（PDF は対象外）。本文はサーバーのメモリに覚えておき、
# 更新日時・大きさが変わったものだけ読み直す（全部で数 MB。/mnt/c の資料庫があっても2回目からは速い）
DOC_SEARCH_MAX_BYTES = 1_000_000   # これより大きいファイル（モックの JSON など）は本文を探さない
DOC_SEARCH_LIMIT = 200
_DOC_TEXT: dict = {}   # path -> (ts, size, 小文字にした本文, 元の本文)


def _doc_text(d: dict):
    import re
    key = (d.get("ts"), d.get("size"))
    hit = _DOC_TEXT.get(d["path"])
    if hit and hit[:2] == key:
        return hit
    try:
        if d.get("kind") == "drawio":   # 図の中の文字だけ（XML のタグ・座標は探さない）
            import drawio
            raw = drawio.search_text(Path(d["path"]))
        else:
            raw = Path(d["path"]).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    if d.get("kind") == "html":   # タグ・スクリプト・スタイルを除いた、読める文字だけ
        raw = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", raw)
        raw = html_unescape(re.sub(r"(?s)<[^>]+>", " ", raw))
    raw = re.sub(r"[ \t\r\f\v]+", " ", raw)
    v = (key[0], key[1], raw.lower(), raw)
    _DOC_TEXT[d["path"]] = v
    return v


def _snippet(raw: str, low: str, words: list[str], width: int = 60) -> str:
    w = min((w for w in words if w in low), key=low.count, default="")   # いちばん珍しい言葉の辺りを見せる
    i = low.find(w) if w else 0
    s, e = max(0, i - width // 2), min(len(raw), i + width + width // 2)
    return ("…" if s else "") + raw[s:e].replace("\n", " ").strip() + ("…" if e < len(raw) else "")


def docs_search(q: str, meta: bool = False, *, projects: tuple[str, ...] = (), header_only: bool = False) -> dict:
    """/api/docs/search の答え。スペースで区切った言葉が全部入っている資料（タイトル・パス・本文のどこかに）。
    本文に当たったものは、最初に当たった辺りの一文（snip）と当たった数（n）を付ける。
    meta: タイトル・パスだけで当たったものも返し、一覧の項目（doc）を付ける（一覧を切り詰めているスマホの画面）"""
    from concurrent.futures import ThreadPoolExecutor
    from unicodedata import normalize
    words = normalize("NFKC", q).lower().split()
    if not words:
        return {"q": q, "hits": []}
    snapshot = docs_cached(60.0)
    every = snapshot["list"] or []
    names = {row["id"]: row["name"] for row in snapshot["libraries"]}
    def heading(d):
        return normalize("NFKC", f"{d['title']} {d['rel']} {d['root']} {names.get(d['library'], '')}").lower()
    docs = [d for d in every if d.get("kind") not in ("pdf", "office") and (d.get("size") or 0) <= DOC_SEARCH_MAX_BYTES]
    alive = {d["path"] for d in docs}
    for p in [p for p in _DOC_TEXT if p not in alive]:   # 消えた・外したファイルは忘れる
        _DOC_TEXT.pop(p, None)
    if projects:
        every = [d for d in every if d["project"] in projects]
        docs = [d for d in docs if d["project"] in projects]
    if header_only:
        docs = []
    with ThreadPoolExecutor(DOC_LIST_WORKERS) as pool:
        texts = list(pool.map(_doc_text, docs))
    hits = []
    for d, t in zip(docs, texts):
        if not t:
            continue
        head = heading(d)
        if not all(w in head or w in t[2] for w in words):
            continue
        body = [w for w in words if w in t[2]]
        if not body:
            continue   # タイトル・パスだけで当たるものは、画面がもう出している
        hits.append({"path": d["path"], "n": sum(t[2].count(w) for w in body), "snip": _snippet(t[3], t[2], body)})
        if len(hits) >= DOC_SEARCH_LIMIT:
            break
    if meta:   # タイトル・パスで当たるもの（PDF なども）を先に。一覧の項目を付ける
        brief = lambda d: {k: d[k] for k in _DOC_BRIEF if k in d}
        seen = {h["path"] for h in hits}
        head = []
        for d in every:
            title = heading(d)
            if d["path"] not in seen and all(w in title for w in words):
                head.append(d)
        head.sort(key=lambda d: d.get("ts") or 0, reverse=True)
        by = {d["path"]: d for d in every}
        hits = [{"path": d["path"], "n": 0, "snip": "", "doc": brief(d)} for d in head[:DOC_SEARCH_LIMIT]] + [{**h, "doc": brief(by[h["path"]])} for h in hits]
    return {"q": q, "hits": hits}
