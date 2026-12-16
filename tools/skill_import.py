"""外のスキル（GitHub などで公開されている SKILL.md のフォルダ）を取り込む。画面は AIの道具箱の「スキルを入れる」。

  tasks.py skill                         取り込んだスキルの一覧（置き場所・出どころ・版）
  tasks.py skill add <出どころ> [--to user|workspace|<作業フォルダ>] [--name 名前] [--all] [--force]
  tasks.py skill update [名前]           出どころから取り直す（名前を省くと全部）
  tasks.py skill move <名前> --to <置き場所>
  tasks.py skill remove <名前>

<出どころ>: owner/repo（中のスキルを探す）・owner/repo/path/to/skill・GitHub のページの URL・手元のフォルダ。

置き場所（--to。既定は user）:
  user        どのフォルダの AI からも使う。実物はワークスペースの skills-user/<名前>/（バックアップ・PC 間の同期に入る）に置き、
              ~/.claude/skills/ と ~/.agents/skills/ にリンクする（別の PC では setup.py --link が張り直す）
  workspace   ワークスペースで開いた AI だけ。skills/<名前>/ に置き、.claude/skills/ と .agents/skills/ にリンク
  <フォルダ>  その作業フォルダで開いた AI だけ。<フォルダ>/.claude/skills/<名前>/ に置き、.agents/skills/ にリンク
出どころとコミットは <置き場所>/<名前>/.source.json に残す。スクリプト入りのスキルは知らせる（画面では中身を見せる）。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

from contained_paths import check_tree, child, existing_child, linked, registered_source

SOURCE = ".source.json"
UPSTREAM = ".upstream.md"
COPY_SKIP = (".git", "node_modules", "__pycache__", UPSTREAM)
SCRIPT_EXT = {".sh", ".py", ".js", ".ts", ".mjs", ".cjs", ".rb", ".ps1", ".bat", ".cmd"}
CORE = Path(__file__).resolve().parent.parent
HOME = Path.home()
USER_LINKS = (HOME / ".claude" / "skills", HOME / ".agents" / "skills")   # Claude Code / Codex など
# 画面のおすすめ（中身を確かめた、よく使われているもの）
RECOMMENDED = [
    {"src": "anthropics/skills", "label": "Anthropic 公式のスキル集", "note": "Word・PDF・スライド・MCP サーバーづくり・Web アプリの試験など"},
    {"src": "obra/superpowers", "label": "superpowers（開発の進め方）", "note": "原因から直すデバッグ・テスト先行・計画づくり・レビューの受け方など"},
]
_CACHE: dict[tuple[str, str], tuple[float, Path, str]] = {}   # 画面で「探す」→「入れる」の間、取ってきたものを使い回す
CACHE_SEC = 600


# ---------- 出どころ ----------
def parse_source(src: str) -> dict:
    s = src.strip()
    if not s or "\x00" in s:
        raise ValueError("スキルの出どころを指定してください")
    if "://" not in s:
        p = Path(s).expanduser()
        try:
            directory = p.is_dir()
        except OSError:
            directory = False
        if s.startswith(("/", "~", ".")) or directory:
            if not directory or linked(p):
                raise ValueError("スキルの出どころに実フォルダを指定してください")
            return {"kind": "local", "url": str(p.resolve()), "ref": "", "path": ""}
    return _github_source(s)


def _screen_source(ws: Path, folders, src: str) -> tuple[dict, Path, str]:
    """GitHub shorthand must not probe a relative path on the server."""
    s = src.strip()
    if not s or "\x00" in s:
        raise ValueError("スキルの出どころを指定してください")
    if Path(s).is_absolute() or s.startswith(("~/", "~\\", "./", ".\\")):
        root = registered_source(ws, folders, s)
        if not root.is_dir():
            raise ValueError("スキルの出どころに実フォルダを指定してください")
        return {"kind": "local", "url": str(root), "ref": "", "path": ""}, root, ""
    info = _github_source(s)
    return info, *_fetch_git(info)


def _github_source(s: str) -> dict:
    if "://" in s:
        url = urlsplit(s)
        if (url.scheme not in ("https", "http") or url.netloc.lower() != "github.com"
                or url.query or url.fragment or any(c in s for c in "\r\n\t")):
            raise ValueError("GitHub のリポジトリの URL を指定してください")
        parts = url.path.removeprefix("/").rstrip("/").split("/", 4)
        if len(parts) not in (2, 4, 5) or (len(parts) >= 4 and parts[2] not in ("tree", "blob")):
            raise ValueError("GitHub のリポジトリの URL を指定してください")
        ref = parts[3] if len(parts) >= 4 else ""
        if len(parts) >= 4 and (not ref or ref.startswith("-") or ref in (".", "..")):
            raise ValueError("GitHub のブランチ名を確認してください")
        subdir = parts[4] if len(parts) == 5 else ""
    else:
        parts = s.rstrip("/").split("/", 2)
        ref = ""
        subdir = parts[2] if len(parts) == 3 else ""
    if len(parts) < 2:
        raise ValueError("出どころに owner/repo を指定してください")
    owner, repo = parts[0], parts[1].removesuffix(".git")
    if not all(re.fullmatch(r"[A-Za-z0-9_.-]+", value) and value not in (".", "..") for value in (owner, repo)):
        raise ValueError("GitHub の所有者名とリポジトリ名を確認してください")
    path = subdir.split("/") if subdir else []
    if path and path[-1] == "SKILL.md":
        path.pop()
    if any(part in ("", ".", "..") or "\\" in part or ":" in part for part in path):
        raise ValueError("リポジトリ内のフォルダを確認してください")
    return {"kind": "git", "url": f"https://github.com/{owner}/{repo}", "ref": ref, "path": "/".join(path)}


def _fetch(info: dict) -> tuple[Path, str]:
    """(根のフォルダ, コミット)。git は一時フォルダに浅く取り、しばらく使い回す。"""
    if info["kind"] == "local":
        root = Path(info["url"])
        if not root.is_absolute() or linked(root) or not root.is_dir() or root.resolve() != root:
            raise ValueError("スキルの出どころに実フォルダを指定してください")
        return root, ""
    return _fetch_git(info)


def _fetch_git(info: dict) -> tuple[Path, str]:
    key, now = (info["url"], info["ref"]), time.time()
    for k, (t, d, _) in list(_CACHE.items()):
        if now - t > CACHE_SEC or not d.exists():
            shutil.rmtree(d.parent, ignore_errors=True); _CACHE.pop(k, None)
    if key in _CACHE:
        return _CACHE[key][1], _CACHE[key][2]
    dst = Path(tempfile.mkdtemp(prefix="dayshirube-skill-")) / "repo"
    cmd = ["git", "clone", "-q", "--depth", "1"] + (["--branch", info["ref"]] if info["ref"] else []) + [info["url"], str(dst)]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=180, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    if r.returncode:
        shutil.rmtree(dst.parent, ignore_errors=True)
        raise RuntimeError(f"取ってこられませんでした: {info['url']}（{r.stderr.strip().splitlines()[-1] if r.stderr.strip() else '不明'}）")
    commit = subprocess.run(["git", "-C", str(dst), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    _CACHE[key] = (now, dst, commit)
    return dst, commit


def find_skills(root: Path) -> list[Path]:
    out = []
    for f in sorted(root.rglob("SKILL.md")):
        rel = f.relative_to(root).parts
        if any(x.startswith(".") or x in ("node_modules", "template", "templates", "tests") for x in rel[:-1]):
            continue
        child(root, f.relative_to(root))
        out.append(f.parent)
    return out


def _front(md: Path) -> dict:
    if linked(md) or not md.is_file():
        raise ValueError("SKILL.md に実ファイルを指定してください")
    t = md.read_text(encoding="utf-8", errors="replace")
    m = re.match(r"---\s*\n(.*?)\n---", t, re.S)
    fm = {}
    for line in (m.group(1).splitlines() if m else []):
        k, _, v = line.partition(":")
        if v and not line.startswith((" ", "\t")):
            fm[k.strip()] = v.strip().strip('"\'')
    return fm


def _scripts(d: Path) -> list[str]:
    return sorted(str(f.relative_to(d)) for f in d.rglob("*")
                  if f.suffix.lower() in SCRIPT_EXT and not set(f.relative_to(d).parts).intersection(COPY_SKIP)
                  and f.is_file())


LICENSES = ("LICENSE", "LICENSE.txt", "LICENSE.md")


def _license(root: Path, skill: Path) -> str:
    for d in (skill, root):
        for n in LICENSES:
            file = child(d, n)
            if file.is_file():
                return file.read_text(encoding="utf-8", errors="replace").strip().partition("\n")[0][:80]
    return ""


def _skill_name(d: Path, name: str = "") -> str:
    n = name or _front(d / "SKILL.md").get("name") or d.name
    name = re.sub(r"[^\w.-]", "-", n).strip("-") or d.name
    if name in ("", ".", "..") or Path(name).anchor or name != Path(name).name:
        raise ValueError("スキルの名前が不正です")
    return name


# ---------- 置き場所 ----------
def screen_destination(ws: Path, folders, requested: str) -> str:
    """Select a registered destination without probing a path supplied by a page."""
    if requested in ("user", "workspace"):
        return requested
    if requested == str(ws):
        return "workspace"
    for folder in folders:
        if requested == str(folder):
            return str(folder)
    raise ValueError("登録した作業フォルダを指定してください")


def _scope_dir(ws: Path, to: str) -> tuple[str, Path]:
    """(置き場所の名前, スキルを置くフォルダ)。"""
    if to in ("", "user"):
        return "user", child(ws, "skills-user")
    if to == "workspace":
        return "workspace", child(ws, "skills")
    f = Path(to).expanduser().resolve()
    if not f.is_dir():
        raise ValueError(f"フォルダがありません: {to}")
    if f == ws.resolve():
        return "workspace", child(ws, "skills")
    d = child(f, ".claude/skills")
    if CORE in d.resolve().parents or d.resolve() == CORE:
        raise ValueError(f"{f} の .claude/skills は別の場所へのリンクです（DayShirube 本体など）。置き場所を「ユーザー共通」にしてください")
    return str(f), d


def _relink(ws: Path, scope: str) -> None:
    if scope == "user":
        link_user_skills(ws)
    elif scope == "workspace":
        import setup
        setup.link_skills(ws)
    else:   # 作業フォルダ: Codex などは .agents/skills/ を読む
        f = Path(scope)
        a = child(f, ".agents/skills")
        a.mkdir(parents=True, exist_ok=True)
        for e in list(a.iterdir()):
            if e.is_symlink() and not e.exists():
                e.unlink()
        for s in (f / ".claude" / "skills").glob("*/SKILL.md"):
            dst = a / s.parent.name
            if not dst.exists() and not dst.is_symlink():
                dst.symlink_to(Path("..") / ".." / ".claude" / "skills" / s.parent.name, target_is_directory=True)


def link_user_skills(ws: Path) -> list[str]:
    """ワークスペースの skills-user/ を ~/.claude/skills/ と ~/.agents/skills/ にリンクする（setup.py --link からも呼ぶ）。
    同じ名前でリンクでないもの（手で置いたスキル）は触らない。消えたスキルを指すリンクは外す。"""
    src = ws / "skills-user"
    made = []
    for g in USER_LINKS:
        g.mkdir(parents=True, exist_ok=True)
        for e in list(g.iterdir()):
            if e.is_symlink() and src in Path(os.readlink(e)).parents and not e.exists():
                e.unlink()
        for s in sorted(src.glob("*/SKILL.md")) if src.is_dir() else []:
            dst = g / s.parent.name
            if dst.is_symlink():
                if dst.resolve() == s.parent.resolve():
                    continue
                dst.unlink()
            elif dst.exists():
                made.append(f"{dst} は既にあるので、そのままにします"); continue
            dst.symlink_to(s.parent, target_is_directory=True)
            made.append(f"{dst} → {s.parent}")
    return made


def _scopes(ws: Path, folders: list[str]) -> list[tuple[str, Path]]:
    fs = dict.fromkeys(str(Path(f).expanduser().resolve()) for f in folders if Path(f).expanduser().resolve() != ws.resolve())
    return [("user", ws / "skills-user"), ("workspace", ws / "skills")] + [(f, Path(f) / ".claude" / "skills") for f in fs]


def installed(ws: Path, folders: list[str] = ()) -> list[dict]:
    out = []
    for scope, d in _scopes(ws, list(folders)):
        if linked(d) or (scope not in ("user", "workspace") and linked(d.parent)):
            continue
        for f in sorted(d.glob(f"*/{SOURCE}")):
            if linked(f.parent) or any(linked(f.parent / name) for name in (SOURCE, "SKILL.md", UPSTREAM)):
                continue
            try:
                meta = json.loads(f.read_text(encoding="utf-8"))
                if not isinstance(meta, dict):
                    meta = {}
            except Exception:
                meta = {}
            fm = _front(f.parent / "SKILL.md") if (f.parent / "SKILL.md").exists() else {}
            out.append({**meta, "name": f.parent.name, "scope": scope, "dir": str(f.parent), "description": fm.get("description", "")})
    return out


def _find(ws: Path, name: str, folders: list[str]) -> dict:
    hits = [x for x in installed(ws, folders) if x["name"] == name]
    if not hits:
        raise ValueError(f"取り込んだスキル {name} はありません（自分で作ったスキルは直接消してください）")
    return hits[0]


# ---------- 操作 ----------
def _checked_skill(root: Path, skill: Path) -> Path:
    skill = child(root, skill.relative_to(root))
    check_tree(skill, skip=COPY_SKIP)
    if not child(skill, "SKILL.md").is_file():
        raise ValueError("選んだスキルが見つかりません")
    return skill


def scan(src: str, ws: Path | None = None, folders: list[str] = ()) -> dict:
    """出どころの中のスキルの一覧（画面の「探す」）。スクリプトは先頭を添える。"""
    info = parse_source(src)
    return _scan((info, *_fetch(info)), ws, folders)


def screen_scan(ws: Path, folders, src: str) -> dict:
    return _scan(_screen_source(ws, folders, src), ws, folders)


def _candidates(root: Path, path: str) -> tuple[Path, list[Path]]:
    base = existing_child(root, path)
    if not base.is_dir():
        raise ValueError(f"{path} がリポジトリにありません")
    return base, [base] if child(base, "SKILL.md").is_file() else find_skills(base)


def _scan(source: tuple[dict, Path, str], ws: Path | None, folders) -> dict:
    info, root, commit = source
    base, found = _candidates(root, info["path"])
    have = {x["name"]: x["scope"] for x in installed(ws, folders)} if ws else {}
    core = {p.parent.name for p in (CORE / "skills").glob("*/SKILL.md")}
    skills = []
    for d in found:
        _checked_skill(root, d)
        fm = _front(d / "SKILL.md")
        n = _skill_name(d)
        scripts = []
        for s in _scripts(d)[:8]:
            t = child(d, s).read_text(encoding="utf-8", errors="replace")
            scripts.append({"file": s, "lines": t.count("\n") + 1, "head": t[:3000]})
        skills.append({"path": "" if d == root else str(d.relative_to(root)), "name": n, "description": fm.get("description", ""),
                       "files": sum(1 for f in d.rglob("*") if f.is_file()), "scripts": scripts,
                       "installed": have.get(n, ""), "core": n in core})
    return {"url": info["url"], "kind": info["kind"], "commit": commit, "license": _license(root, base), "skills": skills}


def _copy(root: Path, skill: Path, dst: Path, info: dict, commit: str, added: str = "") -> dict:
    _check_destination(skill, dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dst.parent) as tmp:
        stage = Path(tmp) / "updated"
        meta = _stage_copy(root, skill, stage, info, commit, added)
        _replace_skill(stage, dst)
        return meta


def _check_destination(skill: Path, dst: Path) -> None:
    source, target = skill.resolve(), dst.resolve()
    if linked(dst) or source.is_relative_to(target) or target.is_relative_to(source):
        raise ValueError("スキルの出どころと保存先を確認してください")


def _replace_skill(stage: Path, dst: Path) -> None:
    previous = stage.parent / "previous"
    if dst.exists():
        dst.rename(previous)
    try:
        stage.rename(dst)
    except OSError:
        if previous.exists():
            previous.rename(dst)
        raise


def _stage_copy(root: Path, skill: Path, dst: Path, info: dict, commit: str, added: str) -> dict:
    skill = _checked_skill(root, skill)
    lic = _license(root, skill)
    shutil.copytree(skill, dst, symlinks=True, ignore=shutil.ignore_patterns(*COPY_SKIP))
    check_tree(dst)
    if lic and not any((dst / n).exists() for n in LICENSES):
        for n in LICENSES:   # リポジトリのライセンスを一緒に置く（MIT などは写しに表示が要る）
            license_file = child(root, n)
            if license_file.is_file():
                shutil.copy2(license_file, dst / n)
                break
    rel = "" if skill == root else str(skill.relative_to(root))
    meta = {"url": info["url"], "kind": info["kind"], "ref": info["ref"], "path": rel, "commit": commit,
            "license": lic, "added": added or dt.date.today().isoformat()}
    if commit or added:
        meta["updated"] = dt.date.today().isoformat()
    (dst / SOURCE).write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return meta


def add(ws: Path, src: str, to: str = "user", name: str = "", all_: bool = False, force: bool = False,
        paths: list[str] | None = None, folders: list[str] = ()) -> list[str]:
    """取り込む。paths（リポジトリの中のスキルのパス。画面で選んだもの）を渡すと、その分だけ。"""
    info = parse_source(src)
    return _add(ws, (info, *_fetch(info)), src, to, name=name, all_=all_, force=force, paths=paths, folders=folders)


def screen_add(ws: Path, folders, src: str, to: str, paths: list[str]) -> list[str]:
    destination = screen_destination(ws, folders, to)
    return _add(ws, _screen_source(ws, folders, src), src, destination, paths=paths, folders=folders)


def _add(ws: Path, source: tuple[dict, Path, str], src: str, to: str, *, name="", all_=False,
         force=False, paths=None, folders=()) -> list[str]:
    scope, sdir = _scope_dir(ws, to)
    core = {p.parent.name for p in (CORE / "skills").glob("*/SKILL.md")}
    have = {x["name"]: x for x in installed(ws, folders)}
    info, root, commit = source
    base, found = _candidates(root, info["path"])
    if paths is not None:
        # Only accept the same entries a fresh scan of this subtree could offer.
        choices = {"" if d == root else str(d.relative_to(root)): d for d in found}
        if any(p not in choices for p in paths):
            raise ValueError("選んだスキルが見つかりません")
        found = [choices[p] for p in dict.fromkeys(paths)]
    for selected in found:
        _checked_skill(root, selected)
    if not found:
        raise ValueError("SKILL.md が見つかりません")
    lines = []
    if len(found) > 1 and not all_ and paths is None:
        lines.append(f"スキルが {len(found)} 個あります。1つ選んで出どころの後ろに付けるか、--all で全部入れてください:")
        for d in found:
            lines.append(f"  {src.rstrip('/')}/{d.relative_to(base)}  — {_front(d / 'SKILL.md').get('description', '')[:70]}")
        return lines
    if name and len(found) > 1:
        raise ValueError("--name は1つだけ入れるときに使えます")
    for d in found:
        n = _skill_name(d, name)
        dst = child(sdir, n)
        if n in core and not force:
            lines.append(f"× {n}: 本体のスキルと同じ名前です（--name で別の名前に）"); continue
        if n in have and have[n]["scope"] != scope and not force:
            lines.append(f"× {n}: もう {_label(have[n]['scope'])} に入っています（skill move で移せます）"); continue
        if dst.exists() and not (dst / SOURCE).exists() and not force:
            lines.append(f"× {n}: 自分で作ったスキルと同じ名前です（--name で別の名前に）"); continue
        if (dst / UPSTREAM).is_file() and not force:
            lines.append(f"× {n}: 採用した改善があります。元のスキルを取得するには「取り直す」を使ってください"); continue
        meta = _copy(root, d, dst, info, commit)
        lines.append(f"✓ {n} を {_label(scope)} に入れました（{info['url']}{'/' + meta['path'] if meta['path'] else ''}"
                     f"{' @' + commit[:7] if commit else ''}{'・' + meta['license'] if meta['license'] else ''}）")
        sc = _scripts(dst)
        if sc:
            lines.append(f"  ⚠ スクリプトが入っています。使う前に中身を見てください: {', '.join(sc[:6])}{' ほか' if len(sc) > 6 else ''}")
    _relink(ws, scope)
    if any(x.startswith("✓") for x in lines):
        lines.append("Claude Code・Codex で /<名前> として使えます（開いている会話は、開き直すと読み込まれます）")
    return lines


def _label(scope: str) -> str:
    return {"user": "ユーザー共通", "workspace": "ワークスペース"}.get(scope, scope)


def _update_with_improvements(root: Path, source: Path, dst: Path, info: dict, commit: str, added: str) -> None:
    """前の元版・採用後・新しい元版を重ねる。競合時はスキル一式を残す。"""
    _check_destination(source, dst)
    current, base, upstream = dst / "SKILL.md", dst / UPSTREAM, source / "SKILL.md"
    result = subprocess.run(["git", "merge-file", "--stdout", str(current), str(base), str(upstream)],
                            capture_output=True, timeout=30)
    if result.returncode:
        if result.stderr:
            raise ValueError(result.stderr.decode(errors="replace").strip())
        raise ValueError("元の更新と自分の改善が同じ箇所にあります。手順書を確認してください")
    with tempfile.TemporaryDirectory(dir=dst.parent) as tmp:
        stage = Path(tmp) / "updated"
        _stage_copy(root, source, stage, info, commit, added)
        (stage / "SKILL.md").write_bytes(result.stdout)
        shutil.copy2(upstream, stage / UPSTREAM)
        _replace_skill(stage, dst)


def update(ws: Path, name: str = "", folders: list[str] = ()) -> list[str]:
    items = [x for x in installed(ws, folders) if not name or x["name"] == name]
    if not items:
        return [f"取り込んだスキル {name} はありません" if name else "取り込んだスキルはありません"]
    lines, scopes = [], set()
    for x in items:
        info = {"kind": x.get("kind", "git"), "url": x.get("url", ""), "ref": x.get("ref", ""), "path": x.get("path", "")}
        try:
            root, commit = _fetch(info)
        except Exception as ex:
            lines.append(f"× {x['name']}: {ex}"); continue
        try:
            d = _checked_skill(root, child(root, info["path"]))
        except (OSError, ValueError) as ex:
            lines.append(f"× {x['name']}: {ex}"); continue
        if commit and commit == x.get("commit"):
            lines.append(f"= {x['name']}: 変わりなし"); continue
        dst = Path(x["dir"])
        try:
            if (dst / UPSTREAM).is_file():
                _update_with_improvements(root, d, dst, info, commit, x.get("added", ""))
            else:
                _copy(root, d, dst, info, commit, x.get("added", ""))
        except (OSError, ValueError, subprocess.SubprocessError) as ex:
            lines.append(f"× {x['name']}: {ex}"); continue
        scopes.add(x["scope"])
        lines.append(f"✓ {x['name']}: {(x.get('commit') or '')[:7]} → {commit[:7]}")
    for s in scopes:
        _relink(ws, s)
    return lines


def move(ws: Path, name: str, to: str, folders: list[str] = ()) -> list[str]:
    x = _find(ws, name, folders)
    scope, sdir = _scope_dir(ws, to)
    if scope == x["scope"]:
        return [f"{name} はもう {_label(scope)} にあります"]
    check_tree(Path(x["dir"]))
    dst = child(sdir, name)
    if dst.exists():
        raise ValueError(f"{dst} が既にあります")
    sdir.mkdir(parents=True, exist_ok=True)
    shutil.move(x["dir"], dst)
    _relink(ws, x["scope"])
    _relink(ws, scope)
    return [f"{name} を {_label(x['scope'])} から {_label(scope)} へ移しました"]


def remove(ws: Path, name: str, folders: list[str] = ()) -> list[str]:
    x = _find(ws, name, folders)
    shutil.rmtree(x["dir"])
    _relink(ws, x["scope"])
    return [f"{name} を外しました（{_label(x['scope'])}）"]


def text(ws: Path, folders: list[str] = ()) -> str:
    items = installed(ws, folders)
    if not items:
        return "取り込んだスキルはありません。例: tasks.py skill add obra/superpowers/skills/systematic-debugging"
    return "\n".join(f"- {x['name']}  [{_label(x['scope'])}]  {x.get('url', '')}{'/' + x['path'] if x.get('path') else ''}"
                     f" @{(x.get('commit') or '')[:7]}（{x.get('added', '')}）\n    {x['description'][:100]}" for x in items)


def main(argv: list[str], ws: Path, folders: list[str] = ()) -> int:
    sub, rest = (argv[0] if argv else ""), argv[1:]
    opt = lambda k, d="": rest[rest.index(k) + 1] if k in rest and rest.index(k) + 1 < len(rest) else d
    pos = [a for i, a in enumerate(rest) if not a.startswith("--") and (i == 0 or rest[i - 1] not in ("--name", "--to"))]
    try:
        if sub in ("", "list"):
            print(text(ws, folders))
        elif sub == "add" and pos:
            print("\n".join(add(ws, pos[0], opt("--to", "user"), opt("--name"), "--all" in rest, "--force" in rest, folders=folders)))
        elif sub == "update":
            print("\n".join(update(ws, pos[0] if pos else "", folders)))
        elif sub == "move" and pos and "--to" in rest:
            print("\n".join(move(ws, pos[0], opt("--to"), folders)))
        elif sub == "remove" and pos:
            print("\n".join(remove(ws, pos[0], folders)))
        else:
            print(__doc__); return 1
    except (ValueError, RuntimeError, subprocess.TimeoutExpired) as ex:
        print(f"できませんでした: {ex}"); return 1
    return 0
