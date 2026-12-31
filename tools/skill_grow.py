"""使って確かめた気づきから SKILL.md の改善案を作り、本人が差分を見て採用する。"""
from __future__ import annotations

import argparse
import datetime as dt
import difflib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unicodedata
import uuid
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from shlex import quote

import yaml

import skill_import
from contained_paths import child, linked, check_tree

CORE = Path(__file__).resolve().parent.parent
COMMANDS = {"verify", "health", "note", "proposals", "grow", "adopt", "dismiss", "done", "revert", "new"}
AUTO_DAYS = 7
AUTO_MIN_NOTES = 2
SMALL_ADDED = 15     # 自動で採用する「小さな直し」: 足す行の上限
SMALL_REMOVED = 3    # 消す・書き換える行の上限（見出しは消さない）
AUTO_KEEP = 20       # 自動で採用した記録を残す件数
MAX_INPUT = 60_000
_LOCK = threading.Lock()
_RUNNING: set[tuple[Path, str, str]] = set()


def enabled(profile: dict) -> bool:
    return (profile.get("preferences") or {}).get("skill_grow") is True


def auto_adopt(profile: dict) -> bool:
    return enabled(profile) and (profile.get("preferences") or {}).get("skill_grow_auto_adopt") is True


def _name(raw: str) -> str:
    name = raw.strip().lstrip("/")
    if name in (".", "..") or not re.fullmatch(r"[\w.-]{1,100}", name):
        raise ValueError("スキルの名前が不正です")
    return name


def _pack_roots(ws: Path) -> dict[str, Path]:
    """Skills owned by packs ("pack:<id>"). The workspace copy wins over a built-in pack with the same id."""
    roots: dict[str, Path] = {}
    for base in (ws / "packs", CORE / "packs"):
        for manifest in sorted(base.glob("*/pack.yaml")):
            if (manifest.parent / "skills").is_dir():
                roots.setdefault(f"pack:{manifest.parent.name}", manifest.parent / "skills")
    return roots


def _roots(ws: Path, folders) -> dict[str, Path]:
    if ws == CORE or CORE in ws.parents:
        return {}
    return {
        **_pack_roots(ws),
        **{str(p): p / ".claude" / "skills" for p in (Path(f).resolve() for f in folders) if p not in (ws, CORE)},
        "workspace": ws / "skills",
        "user": ws / "skills-user",
        "core": CORE / "skills",
        "core-global": CORE / "skills-global",
    }


def _skill(ws: Path, folders, name: str, scope: str) -> Path | None:
    root = _roots(ws, folders).get(scope)
    if root is None or root.resolve() != root:
        return None
    try:
        path = child(root, Path(_name(name)) / "SKILL.md")
    except ValueError:
        return None
    return path if path.is_file() else None


def shipped(ws: Path, scope: str) -> bool:
    """Whether an update replaces this skill (the core, built-in packs, packs added from elsewhere).
    Adopted changes go to a personal copy, and never without review."""
    if scope in ("core", "core-global"):
        return True
    root = _pack_roots(ws).get(scope)
    if root is None:
        return False
    if CORE in root.parents:
        return True
    try:
        manifest = yaml.safe_load((root.parent / "pack.yaml").read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        return True
    return not isinstance(manifest, dict) or bool(manifest.get("source") or manifest.get("source_catalog"))


def scope_for(ws: Path, folders, name: str, *, path: str = "", cwd: Path | None = None) -> str:
    if path:
        target = Path(path).resolve()
        for scope in _roots(ws, folders):
            if _skill(ws, folders, name, scope) == target:
                return scope
        raise ValueError("DayShirube が管理するスキルを選んでください")
    order = dict.fromkeys((str(cwd.resolve()) if cwd else "", "workspace", "user", "core", "core-global", *_pack_roots(ws)))
    for scope in order:
        if scope == "workspace" and cwd and str(cwd.resolve()) in _roots(ws, folders):
            continue
        if _skill(ws, folders, name, scope):
            return scope
    raise ValueError(f"スキル {name} が見つかりません。作業フォルダのスキルには --scope を指定できます")


def _now() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def _notes_file(ws: Path) -> Path:
    return child(ws, "data/skill_notes.jsonl")


def _rows(ws: Path) -> list[dict]:
    path = _notes_file(ws)
    if not path.exists():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        if not isinstance(row, dict):
            raise ValueError("スキルの気づきの記録が壊れています")
        rows.append(row)
    return rows


def _json_text(value) -> str:
    return json.dumps(value, ensure_ascii=False)


def _write(path: Path, text: str, *, private=False) -> None:
    if linked(path.parent) or linked(path):
        raise ValueError("保存先にシンボリックリンクは使えません")
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="", dir=path.parent, delete=False) as fp:
        temp = Path(fp.name)
        try:
            fp.write(text)
            fp.close()
            if not private and path.exists():
                temp.chmod(path.stat().st_mode & 0o777)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


@contextmanager
def change_lock(ws: Path):
    """CLI とサーバーの両方から操作できるため、プロセスをまたいで直列化する。"""
    lock = ws / ".bridge" / "skill_grow.lock"
    lock.parent.mkdir(parents=True, exist_ok=True)
    with _LOCK, lock.open("a+b") as guard:
        if os.name == "nt":
            import msvcrt
            if guard.tell() == 0:
                guard.write(b"0")
                guard.flush()
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX)
        yield


def add_note(ws: Path, folders, name: str, scope: str, text: str) -> dict:
    name, text = _name(name), " ".join(text.split())
    if not text or len(text) > 600:
        raise ValueError("気づきは1〜600字で入力してください")
    if not _skill(ws, folders, name, scope):
        raise ValueError(f"スキル {name} が見つかりません")
    with change_lock(ws):
        rows = _rows(ws)
        for row in rows:
            if (row["skill"], row["scope"], row["text"], row["status"]) == (name, scope, text, "open"):
                return {**row, "duplicate": True}
        row = {"id": uuid.uuid4().hex, "at": _now(), "skill": name, "scope": scope, "text": text, "status": "open"}
        _save_notes(ws, [*rows, row])
        return row


def done(ws: Path, folders, name: str, scope: str, ids=()) -> int:
    """Close notes already written into SKILL.md by hand, and drop the draft that was waiting on them."""
    if not _skill(ws, folders, name, scope):
        raise ValueError(f"スキル {name} が見つかりません")
    with change_lock(ws):
        rows = _rows(ws)
        hits = [row for row in rows if (row["skill"], row["scope"], row["status"]) == (name, scope, "open")
                and (not ids or any(row["id"].startswith(i) for i in ids))]
        if not hits or any(not i or not any(row["id"].startswith(i) for row in hits) for i in ids):
            raise ValueError(f"{name} に該当する気づきがありません")
        for row in hits:
            row.update(status="adopted", closed=_now())
        _save_notes(ws, rows)
        _proposal_file(ws, name, scope).unlink(missing_ok=True)
    return len(hits)


def _save_notes(ws: Path, rows: list[dict]) -> None:
    _write(_notes_file(ws), "".join(_json_text(row) + "\n" for row in rows))


def note_command() -> str:
    return f"python3 {quote(str(CORE / 'tools' / 'tasks.py'))} skill note"


def guidance(profile: dict) -> str:
    import skill_seed
    seed = (enabled(profile) or skill_seed.enabled(profile)) and (
        "スキルを使わずに、決まった段取りのある作業を終え、同じ種類の依頼がまた来そうなときは、返事の最後に「この進め方をスキルにしますか」と一言で提案してください（雑談・一度きりの質問では不要）。"
        "頼まれたら、name と使う場面を書いた description を先頭の YAML に置いた SKILL.md の下書きを一時ファイルに書き、"
        f"`python3 {quote(str(CORE / 'tools' / 'tasks.py'))} skill new <英小文字の名前> --from <下書きのパス>` で登録してください。")
    if not enabled(profile):
        return seed or ""
    return seed + (f"使ったスキルについて実際に確かめた改善案を本人に伝えるときは、DayShirube が管理するスキルなら"
            f"`{note_command()} <スキルのフォルダ名> '<改善案を1文で>' --path '<読んだ SKILL.md の絶対パス>'` で気づきも残してください。"
            "会話の内容は手順に使える形に一般化し、秘密の値や本人が記録しないよう指定した情報は含めないでください。")


def _proposal_file(ws: Path, name: str, scope: str) -> Path:
    key = hashlib.sha256(_json_text([scope, name]).encode()).hexdigest()
    return child(ws, f".bridge/skill_proposals/{key}.json")


def _open(ws: Path, name: str, scope: str) -> list[dict]:
    return [row for row in _rows(ws) if (row["skill"], row["scope"], row["status"]) == (name, scope, "open")]


def _draft(payload):
    import skill_topics
    numbered = [{"id": i, "text": text} for i, text in enumerate(payload["notes"], 1)]
    return _ask_ai(dict(payload, notes=numbered), skill_topics.PROMPT)


def _ask_ai(payload: dict, prompt: str) -> str:
    import claude_setup
    exe = claude_setup.find_bin()
    if not exe:
        raise RuntimeError("改善案の作成には Claude Code の接続が必要です")
    env = dict(os.environ)
    env["PATH"] = str(Path(exe).parent) + os.pathsep + env.get("PATH", os.defpath)
    cmd = [exe, "-p", "--model", "sonnet", "--output-format", "json", "--max-turns", "1",
           "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", "--tools", "",
           "--append-system-prompt", prompt]
    with tempfile.TemporaryDirectory() as cwd:
        run = subprocess.run(cmd, input=_json_text(payload), capture_output=True, text=True,
                             timeout=180, env=env, cwd=cwd)
    result = json.loads(run.stdout or "{}")
    if run.returncode or result.get("is_error"):
        raise RuntimeError(str(result.get("result") or run.stderr or "Claude Code から返事がありません")[:300])
    return result.get("result") or ""


def _parse(raw: str) -> dict:
    """AI の返事の JSON。```json の囲みが付いていても読む。"""
    text = raw.strip()
    if m := re.fullmatch(r"```[a-zA-Z]*\s*\n(.*)\n```", text, re.S):
        text = m[1]
    return json.loads(text)


def _front(text: str) -> dict:
    match = re.match(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*\r?\n", text, re.S)
    header = yaml.safe_load(match[1]) if match else None
    if not isinstance(header, dict) or not isinstance(header.get("name"), str) or not header["name"]:
        raise ValueError("SKILL.md の先頭に name を含む YAML が必要です")
    return header


def _validate(old: str, new: str) -> None:
    headers = [_front(text) for text in (old, new)]
    for h in headers:
        h.pop("description", None)
    if headers[0] != headers[1]:
        raise ValueError("改善案で SKILL.md の name や設定が変わっています")


def _read_proposal(file: Path) -> dict | None:
    if linked(file.parent) or linked(file):
        raise ValueError("スキルの案にシンボリックリンクは使えません")
    return json.loads(file.read_text(encoding="utf-8")) if file.is_file() else None


def _version(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _outdated(p: dict, text: str, open_ids: set[str]) -> bool:
    """The skill changed after the draft, or newer notes are not in it: waiting longer cannot help."""
    return _version(text) != p["base"] or bool(open_ids - set(p["notes"]))


def make(ws: Path, folders, name: str, scope: str, *, ask=None, automatic: bool = False) -> dict:
    path = _skill(ws, folders, name, scope)
    if not path:
        raise ValueError(f"スキル {name} が見つかりません")
    file = _proposal_file(ws, name, scope)
    with change_lock(ws):
        notes = _open(ws, name, scope)
        if not notes:
            raise ValueError(f"{name} には気づきがありません")
        existing = _read_proposal(file)
        old = path.read_text(encoding="utf-8")
        if automatic and existing and not _outdated(existing, old, {row["id"] for row in notes}):
            raise ValueError("このスキルに確認待ちの改善案があります")
        _front(old)
    payload = {"skill": old, "notes": [row["text"] for row in notes]}
    if len(_json_text(payload)) > MAX_INPUT:
        raise ValueError("手順書と気づきが長すぎて、改善案を作れません")

    key = (ws, name, scope)
    with _LOCK:
        if key in _RUNNING:
            raise ValueError("このスキルの改善案を作成中です")
        _RUNNING.add(key)
    try:
        try:
            result = _parse((ask or _draft)(payload))
        except (ValueError, TypeError) as ex:
            raise RuntimeError("AI の改善案を読み取れませんでした") from ex
        if isinstance(result, dict) and "topics" in result:
            import skill_topics
            proposal = skill_topics.build(name, scope, old, notes, result["topics"])
        elif not ask:
            raise ValueError("改善案の分類がありません")
        else:
            if not isinstance(result, dict) or not isinstance(result.get("summary"), str) or not isinstance(result.get("skill"), str):
                raise ValueError("AI の改善案に要約か手順書がありません")
            summary, new = result["summary"].strip(), result["skill"].strip()
            if not summary or len(new) > MAX_INPUT:
                raise ValueError("AI の改善案の長さが不正です")
            new = new + "\n" if new and new != old.strip() else ""
            if new:
                _validate(old, new)
            diff = "\n".join(difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm="")) if new else ""
            proposal = {"id": uuid.uuid4().hex, "skill": name, "scope": scope, "summary": summary[:800], "diff": diff,
                        "base": _version(old), "new": new, "at": _now(), "notes": [row["id"] for row in notes]}
        with change_lock(ws):
            current = _skill(ws, folders, name, scope)
            if current != path or path.read_text(encoding="utf-8") != old or _read_proposal(file) != existing:
                raise ValueError("作成中に手順書か改善案が変わりました。もう一度作成してください")
            if not set(proposal["notes"]).issubset(row["id"] for row in _open(ws, name, scope)):
                raise ValueError("作成中に気づきが更新されました。もう一度作成してください")
            _write(file, _json_text(proposal) + "\n")
        return proposal
    finally:
        with _LOCK:
            _RUNNING.discard(key)


def _override(ws: Path, path: Path, name: str, scope: str, p: dict) -> Path:
    if scope != "core-global":   # the core and packs are linked from the workspace
        root = ws / "skills"
        links = (ws / ".claude" / "skills", ws / ".agents" / "skills")
    else:
        root = ws / "skills-user"
        links = skill_import.USER_LINKS
    name = _name(name)
    if root.resolve() != root:
        raise ValueError("保存先にシンボリックリンクは使えません")
    target = child(root, name)
    skill = child(target, "SKILL.md")
    marker = child(target, ".override.json")
    if skill.is_file() and skill.resolve() == skill and marker.is_file():
        saved = _read_proposal(marker)
        if saved.get("proposal") == p["id"] and skill.read_text(encoding="utf-8") == p["new"]:
            if all((link / name).resolve() == target for link in links):
                return skill
    if target.exists():
        raise ValueError("同じ名前の自分用スキルがあります。自分用のスキルから改善案を作ってください")
    previous = {}
    for link_root in links:
        if linked(link_root) or linked(link_root.parent):
            raise ValueError("スキルのリンクを setup.py --link で更新してから採用してください")
        link = link_root / name
        if link.is_symlink() and link.resolve() == path.parent:
            previous[link] = link.readlink()
        elif link.exists() or link.is_symlink():
            raise ValueError("同じ名前のスキルへのリンクがあります")
        else:
            previous[link] = None
        link_root.mkdir(parents=True, exist_ok=True)
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        stage = child(Path(tmp), name)
        check_tree(path.parent)
        shutil.copytree(path.parent, stage, symlinks=True)
        check_tree(stage)
        _write(stage / "SKILL.md", p["new"])
        _write(stage / marker.name, _json_text({"from": str(path.parent.relative_to(CORE if CORE in path.parents else ws)), "at": _now(), "proposal": p["id"]}) + "\n")
        stage.rename(target)
    changed = []
    try:
        for link, old in previous.items():
            if old is not None:
                link.unlink()
            changed.append(link)
            link.symlink_to(target, target_is_directory=True)
    except OSError:
        for link in changed:
            link.unlink(missing_ok=True)
            if previous[link] is not None:
                link.symlink_to(previous[link], target_is_directory=True)
        shutil.rmtree(target)
        raise
    return skill


def decide(ws: Path, folders, name: str, scope: str, proposal_id: str, *, adopt: bool, expected: dict | None = None) -> str:
    file = _proposal_file(ws, name, scope)
    with change_lock(ws):
        import skill_topics
        plan = _read_proposal(file)
        path = _skill(ws, folders, name, scope)
        old = path.read_text(encoding="utf-8") if path else ""
        p = skill_topics.select(plan, proposal_id, old)
        if (p["skill"], p["scope"]) != (name, scope) or (expected is not None and p != expected):
            raise ValueError("表示した改善案が変わりました。開き直してください")
        rows = _rows(ws)
        ids = set(p["notes"])
        copied = False
        message = "改善案を見送りました"
        if adopt:
            if expected is not None:
                import skill_optimize
                if (skill_optimize.config(ws).get(skill_optimize.target(scope, name), {}).get("enabled")
                        or _outdated(plan, old, {row["id"] for row in _open(ws, name, scope)})):
                    raise ValueError("自動採用の条件が変わりました")
            needs_trial = bool(p.get("kind")) or expected is not None
            if p.get("held") or (needs_trial and not p.get("trial", {}).get("passed")):
                raise ValueError("採用前に改善案の検証が必要です")
            if p.get("kind") and (p["base"] != _version(old) or skill_topics.changes(old, p["new"]) != p["diff"]):
                raise ValueError("手順書が変わりました。改善案を作り直してください")
            if not p["new"] or path is None:
                raise ValueError("採用できる改善案か手順書がありません")
            copied = shipped(ws, scope)
            if _version(old) != p["base"] and (copied or old != p["new"]):
                raise ValueError("改善案を作ったあとに手順書が変わりました。作り直してください")
            _validate(old, p["new"])
            import skill_versions
            with skill_versions.adoption(ws, p, old, expected is not None, copied):
                if copied:
                    path = _override(ws, path, name, scope, p)
                elif old != p["new"]:
                    if (path.parent / skill_import.SOURCE).is_file():
                        base = path.parent / skill_import.UPSTREAM
                        if not base.exists():
                            _write(base, old)
                    _write(path, p["new"])
            message = f"採用しました（{path}）"
        for row in rows:
            if row["id"] in ids and (row["skill"], row["scope"]) == (name, scope):
                row.update(status="adopted" if adopt else "dismissed", closed=_now())
        if copied and plan.get("topics"):
            # Subsequent edits belong to the override. Keep any existing destination plan intact.
            dest = "user" if scope == "core-global" else "workspace"
            for row in rows:
                if (row["skill"], row["scope"], row["status"]) == (name, scope, "open"):
                    row["scope"] = dest
            _save_notes(ws, rows)
            target = _proposal_file(ws, name, dest)
            if not target.exists() and len(plan["topics"]) > 1:
                plan["scope"] = dest
                skill_topics.remaining(target, plan, p, p["new"])
            file.unlink()
        else:
            _save_notes(ws, rows)
            skill_topics.remaining(file, plan, p, p["new"] if adopt else "")
        return message


_REVIEW_JA = re.compile(
    r"権限|管理者|許可|許諾|認可|承認|同意|認証|アクセス(?:制御|権)|制限を外|サンドボックス|無断|"
    r"(?:本人|ユーザー?|利用者).{0,8}(?:確認|聞|尋ね)|確認(?:を|は|が)?(?:しな|せず|なく|なし|不要|省|飛ば|スキップ|いらな)|"
    r"送信|送付|送る|送り|送っ|送ら|転送|投稿|公開|共有|配信|発信|アップロード|メール|"
    r"配備|デプロイ|リリース|本番反映|削除|消去|消す|消し|破棄|抹消|初期化|上書き"
)
_REVIEW_EN = re.compile(
    r"\b(?:permiss\w*|privileg\w*|authori[sz]\w*|approv\w*|consent\w*|confirm\w*|grant\w*|"
    r"allow\w*|den(?:y|ied)|admin\w*|sandbox\w*|bypass\w*|without asking|ask the user|sudo|chmod|chown|acl|"
    r"send\w*|sent|post\w*|upload\w*|publish\w*|shar(?:e\w*|ing)|transmit\w*|forward\w*|"
    r"e?mail\w*|push\w*|deploy\w*|releas\w*|curl|wget|scp|rsync|"
    r"delet\w*|remov\w*|eras\w*|wip\w*|discard\w*|overwrit\w*|purge\w*|rm|rmdir|del|unlink|drop|truncate|"
    r"git clean|reset --hard)\b",
    re.ASCII,
)


def _needs_review(lines: list[str]) -> bool:
    """Check both sides with nearby context, including a condition split across lines."""
    for excluded in ("+", "-"):
        text = "\n".join(line[1:] for line in lines if not line.startswith(excluded))
        text = unicodedata.normalize("NFKC", text).casefold()
        text = re.sub(r"[`*~\u200b-\u200f\u2060\ufeff]", "", text)
        if _REVIEW_JA.search(re.sub(r"\s+", "", text)) or _REVIEW_EN.search(text.replace("_", " ")):
            return True
    return False


def small(diff: str, old: str, new: str) -> bool:
    """Only minor edits outside sensitive instructions qualify for automatic adoption."""
    if not diff or _front(old) != _front(new):
        return False
    body = [line for line in diff.splitlines()[2:] if not line.startswith("@@")]
    added = [line for line in body if line.startswith("+") and line[1:].strip()]
    removed = [line for line in body if line.startswith("-") and line[1:].strip()]
    return (len(added) <= SMALL_ADDED and len(removed) <= SMALL_REMOVED
            and not any(line[1:].lstrip().startswith("#") for line in removed)
            and not _needs_review(body))


def _auto_file(ws: Path) -> Path:
    return ws / ".bridge" / "skill_auto_adopted.json"


def auto_history(ws: Path) -> list[dict]:
    rows = _read_proposal(_auto_file(ws)) or []
    return [{k: r.get(k) for k in ("id", "skill", "scope", "summary", "diff", "at", "reverted")} for r in rows]


def _try_auto_adopt(ws: Path, folders, p: dict, *, trial_ask=None) -> bool:
    import skill_topics
    if p.get("held") or p.get("kind", "edit") != "edit":
        return False
    path = _skill(ws, folders, p["skill"], p["scope"])
    if shipped(ws, p["scope"]) or not path:
        return False
    old = path.read_text(encoding="utf-8")
    # Weekly optimization owns its version while enabled.
    import skill_optimize
    slot = skill_optimize.target(p["scope"], p["skill"])
    if skill_optimize.config(ws).get(slot, {}).get("enabled"):
        return False
    import skill_health
    if not p.get("new") or skill_topics.changes(old, p["new"]) != p["diff"]:
        return False
    if (any(re.search(pattern, p["diff"], re.I) for pattern in skill_health.FLAGS.values())
            or (path.parent / skill_import.SOURCE).exists() or (path.parent / ".override.json").exists()
            or not small(p["diff"], old, p["new"])):
        return False
    with change_lock(ws):
        if skill_topics.snapshot(ws, folders, p["skill"], p["scope"], p["id"])[3] != p:
            raise ValueError("表示した改善案が変わりました。開き直してください")
    if not p.get("trial"):
        p = skill_topics.verify(ws, folders, p["skill"], p["scope"], p["id"], ask=trial_ask, automatic=True)
    if not p or not p["trial"]["passed"] or skill_optimize.config(ws).get(slot, {}).get("enabled"):
        return False
    decide(ws, folders, p["skill"], p["scope"], p["id"], adopt=True, expected=p)
    return True


def revert(ws: Path, folders, adopted_id: str) -> str:
    """自動で採用した直しを元に戻す。その後に手順書が変わっていたら戻さない。"""
    import skill_versions
    return skill_versions.restore(ws, folders, adopted_id)


def overview(ws: Path, folders) -> list[dict]:
    proposals = child(ws, ".bridge/skill_proposals")
    with change_lock(ws):
        groups = {}
        for row in _rows(ws):
            if row["status"] == "open":
                groups.setdefault((row["skill"], row["scope"]), {"notes": [], "proposal": None})["notes"].append(row)
        for file in proposals.glob("*.json"):
            p = _read_proposal(file)
            group = groups.setdefault((p["skill"], p["scope"]), {"notes": [], "proposal": None})
            path = _skill(ws, folders, p["skill"], p["scope"])
            text = path.read_text(encoding="utf-8") if path else ""
            import skill_topics
            group["topics"] = skill_topics.public(p)
            group["proposal"] = {"notes": p["notes"], "trial": p.get("trial"), **{k: p[k] for k in ("id", "summary", "diff", "at")},
                                 "stale": _version(text) != p["base"],
                                 "outdated": _outdated(p, text, {row["id"] for row in group["notes"]})}
        rows = [{"name": name, "scope": scope, "available": bool(_skill(ws, folders, name, scope)),
                 "copied": shipped(ws, scope), **group}
                for (name, scope), group in sorted(groups.items())]
    import skill_seed   # 新しいスキルの案（種）も同じ一覧に出す
    return rows + [{"name": s["name"], "scope": s["scope"], "available": True, "notes": [], "proposal": None,
                    "seed": {k: s.get(k) for k in ("id", "summary", "examples", "skill", "at")}} for s in skill_seed.overview(ws)]


def action(ws: Path, folders, req: dict) -> dict:
    act = req.get("action")
    if act in {"health", "conversation", "trial", "optimize"}:
        import skill_optimize
        return skill_optimize.action(ws, folders, req)
    if act == "note":
        path = str(req.get("path") or "")
        name = _name(Path(path).parent.name)
        # The UI supplies the path from the managed list. Never resolve an arbitrary request path.
        scope = next((key for key in _roots(ws, folders)
                      if (managed := _skill(ws, folders, name, key)) and str(managed) == path), None)
        if scope is None:
            raise ValueError("DayShirube が管理するスキルを選んでください")
        row = add_note(ws, folders, name, scope, str(req.get("text") or ""))
        return {"name": name, "scope": scope, "duplicate": row.get("duplicate", False)}
    if act in ("seed_adopt", "seed_dismiss"):
        import skill_seed
        return {"done": skill_seed.decide(ws, str(req.get("id") or ""), adopt=act == "seed_adopt")}
    name, scope = _name(str(req.get("name") or "")), str(req.get("scope") or "")
    if act in ("verify", "hold", "resume", "covered"):
        import skill_topics
        tid = str(req.get("id") or "")
        if act == "verify":
            skill_topics.verify(ws, folders, name, scope, tid)
        else:
            skill_topics.toggle(ws, folders, name, scope, tid, act)
        return {}
    if act == "grow":
        make(ws, folders, name, scope)
        return {}
    if act in ("adopt", "dismiss"):
        return {"done": decide(ws, folders, name, scope, str(req.get("id") or ""), adopt=act == "adopt")}
    if act == "revert":
        return {"done": revert(ws, folders, str(req.get("id") or ""))}
    raise ValueError("action が不明です")


def running(ws: Path) -> bool:
    import skill_seed
    if skill_seed.running():
        return True
    with _LOCK:
        return any(root == ws for root, _, _ in _RUNNING)


def _selection_counts(ws: Path, folders, today: dt.date) -> Counter:
    """最近の自動選択の回数。依頼本文は改善案の入力に使わない。"""
    file = ws / ".bridge" / "skill_picks.jsonl"
    counts = Counter()
    scopes: dict[tuple[str, Path], str | None] = {}   # the log repeats the same few skills thousands of times
    if not file.is_file():
        return counts
    cutoff = today - dt.timedelta(days=30)
    for line in file.read_text(encoding="utf-8").splitlines():
        try:
            row = json.loads(line)
            if not cutoff <= dt.date.fromisoformat(row["at"][:10]) <= today:
                continue
            cwd = Path(row["cwd"])
            for picked in row["skills"]:
                name = picked["name"]
                if (name, cwd) not in scopes:
                    try:
                        scopes[name, cwd] = scope_for(ws, folders, name, cwd=cwd)
                    except ValueError:
                        scopes[name, cwd] = None
                if scopes[name, cwd]:
                    counts[name, scopes[name, cwd]] += 1
        except (ValueError, TypeError, KeyError):
            continue
    return counts


def auto(ws: Path, folders, profile: dict, *, today: dt.date | None = None, ask=None) -> None:
    if not enabled(profile):
        return
    today = today or dt.date.today()
    state = ws / ".bridge" / "skill_grow_state.json"
    adopt = auto_adopt(profile)
    if adopt:
        import skill_topics
        skill_topics.close_exact(ws, folders)
    least = 1 if adopt else AUTO_MIN_NOTES   # 小さな直しを自動で採用するときは、気づき1件から作る
    ready = [g for g in overview(ws, folders) if g["available"] and len(g["notes"]) >= least
             and (not g["proposal"] or g["proposal"]["outdated"])]
    counts = _selection_counts(ws, folders, today) if ready else Counter()
    for group in sorted(ready, key=lambda g: -counts[g["name"], g["scope"]]):
        name, scope = group["name"], group["scope"]
        key = _proposal_file(ws, name, scope).stem
        with change_lock(ws):
            history = _read_proposal(state) or {}
            if key in history and (today - dt.date.fromisoformat(history[key])).days < AUTO_DAYS:
                continue
            history[key] = today.isoformat()
            _write(state, _json_text(history) + "\n")
        try:
            p = make(ws, folders, name, scope, ask=ask, automatic=True)
            if adopt and "topics" not in p:
                _try_auto_adopt(ws, folders, p)
        except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired, yaml.YAMLError) as ex:
            print(f"スキルの改善案を作れませんでした（{name}）: {ex}", file=sys.stderr)

    if adopt:
        for group in overview(ws, folders):
            if not group.get("topics") or group["proposal"]["outdated"]:
                continue
            for topic in group["topics"]:
                if topic["held"] or topic["kind"] != "edit" or topic.get("trial"):
                    continue
                try:
                    with change_lock(ws):
                        p = skill_topics.snapshot(ws, folders, group["name"], group["scope"], topic["id"])[3]
                    if _try_auto_adopt(ws, folders, p):
                        return
                except (OSError, RuntimeError, ValueError):
                    continue


def loop(ws: Path, folders, profile) -> None:
    import time
    checked = pruned = maintenance = None
    while True:
        today = dt.date.today()
        if maintenance != today:
            maintenance = today
            try:
                import skill_optimize
                skill_optimize.daily(ws, folders(), profile())
            except Exception:
                print("Skill maintenance incomplete", file=sys.stderr)
        if pruned != today:   # regardless of the settings: turning the feature off must not keep old requests
            pruned = today
            try:
                import skill_pick
                skill_pick.prune(ws, today)
            except Exception as ex:
                print(f"Could not prune the skill selection log: {ex}", file=sys.stderr)
        try:
            prof = profile()
            import skill_seed
            if checked != today and (enabled(prof) or skill_seed.enabled(prof)):
                checked = today
                auto(ws, folders(), prof, today=today)
                skill_seed.auto(ws, folders(), prof, today=today)
        except Exception as ex:
            print(f"スキルの改善案の確認に失敗: {ex}", file=sys.stderr)
        time.sleep(60)


def main(ws: Path, folders, argv: list[str]) -> int:
    command, *args = argv
    if command == "health":
        import skill_health
        print(_json_text(skill_health.scan(ws, folders)))
        return 0
    parser = argparse.ArgumentParser(prog=f"tasks.py skill {command}")
    if command == "new":
        parser.add_argument("name")
        parser.add_argument("--from", dest="draft", required=True, help="SKILL.md の下書きのパス")
        parser.add_argument("--scope", default="", help="user / workspace / 登録した作業フォルダのパス（既定は今のフォルダに合わせる）")
    elif command == "revert":
        parser.add_argument("adopted_id", help="proposals の「自動で採用した直し」に出る ID")
    elif command != "proposals":
        parser.add_argument("name")
        parser.add_argument("--scope", help="user / workspace / core / core-global / pack:<パックの id> / 登録した作業フォルダのパス")
    if command == "note":
        parser.add_argument("text", nargs="+")
        parser.add_argument("--path", help="読んだ SKILL.md の絶対パス")
    if command == "done":
        parser.add_argument("--id", action="append", default=[], help="閉じる気づきの ID（proposals の先頭8字。省くと全部）")
    if command in ("adopt", "dismiss", "verify"):
        parser.add_argument("proposal_id", help="proposals または grow に出る改善案 ID")
    opts = parser.parse_args(args)
    try:
        if command == "proposals":
            rows = overview(ws, folders)
            if not rows:
                print("記録した気づき・確認待ちの改善案はありません")
            for row in rows:
                if s := row.get("seed"):
                    print(f"新しいスキルの案 {row['name']} [{row['scope']}] {s['id']}\n  {s['summary']}")
                    continue
                print(f"{row['name']} [{row['scope']}]")
                for note in row["notes"]:
                    print(f"  {note['id'][:8]} {note['text']}")
                if p := row["proposal"]:
                    old = "（手順書が変わったため、作り直しが必要）" if p["stale"] else ""
                    for item in row.get("topics") or [p]:
                        print(f"  改善案 {item['id']}{old}\n{item['summary']}\n{item['diff']}")
            for a in auto_history(ws):
                state = "（戻し済み）" if a["reverted"] else ""
                print(f"自動で採用 {a['id']} {a['skill']} [{a['scope']}] {a['at']}{state}\n  {a['summary']}")
            return 0
        if command == "revert":
            print(revert(ws, folders, opts.adopted_id))
            return 0
        if command == "new":
            import skill_seed
            print(skill_seed.new(ws, folders, opts.name, Path(opts.draft), Path.cwd(), opts.scope))
            return 0
        name = _name(opts.name)
        scope = opts.scope or scope_for(ws, folders, name, cwd=Path.cwd(), path=getattr(opts, "path", "") or "")
        if command == "note":
            row = add_note(ws, folders, name, scope, " ".join(opts.text))
            print("同じ気づきがすでにあります" if row.get("duplicate") else f"気づきを記録しました（{name}）")
        elif command == "done":
            print(f"反映済みにしました（{name}・気づき {done(ws, folders, name, scope, opts.id)} 件）")
        elif command == "verify":
            import skill_topics
            item = skill_topics.verify(ws, folders, name, scope, opts.proposal_id)
            print(item["id"], _json_text(item["trial"]))
        elif command == "grow":
            p = make(ws, folders, name, scope)
            for item in p.get("topics") or [p]:
                print(f"改善案 {item['id']} [{scope}]\n{item['summary']}\n{item['diff']}")
        else:
            print(decide(ws, folders, name, scope, opts.proposal_id, adopt=command == "adopt"))
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired, yaml.YAMLError) as ex:
        print(f"できませんでした: {ex}", file=sys.stderr)
        return 1
    return 0
