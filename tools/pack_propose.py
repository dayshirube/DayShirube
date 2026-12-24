"""Propose a workspace pack to the official catalog (github.com/dayshirube/packs) as a pull request.

Flow (docs/packs.md "みんなに公開を申請する"):
  1. check()   builds a candidate (pack_publish.preview) and runs the checks the catalog's CI runs, plus the GitHub login
  2. propose() records the author's approval for the official catalog, pushes the verified files to the author's fork
               (branch dayshirube/publish/<candidate>) and opens a pull request
The catalog owner reviews the pull request. After the merge, CI rebuilds catalog.json and the owner signs it locally.
"""
from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

import yaml

import developer_profile
import pack_lineage
import pack_publish
import pack_publish_approval
import pack_publish_github as github
import pack_remix
import pack_sources
import packs

OFFICIAL = "dayshirube/packs"
PROPOSAL = "proposal.json"
# Same limits as the catalog's validation (dayshirube/packs tools/catalog.py)
ALLOWED_EXT = {".html", ".js", ".css", ".json", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".woff2", ".md", ".yaml"}
MAX_FILE = 512 * 1024
MAX_PREVIEW = 6 * 1024 * 1024   # total image bytes returned to the dialog
PREVIEW_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
                 ".webp": "image/webp", ".svg": "image/svg+xml"}
DATA_KINDS = {"skin", "customization"}


def _gh(args: list[str], message: str, *, data: bytes | None = None) -> bytes:
    env = dict(os.environ, GH_PROMPT_DISABLED="1", GH_HOST="github.com")
    return github._run(["gh", *args], message, data=data, env=env)


def status() -> dict:
    """GitHub CLI and its login. login is empty when not signed in."""
    if not shutil.which("gh"):
        return {"gh": False, "login": ""}
    try:
        login, _ = github._identity()
    except ValueError:
        return {"gh": True, "login": ""}
    return {"gh": True, "login": login}


def problems(candidate: Path, manifest: dict, pack_id: str = "") -> list[str]:
    """What the catalog would refuse, found before anything is sent. With pack_id, lines its maintainers have reviewed are let through."""
    out = []
    kind = manifest.get("kind")
    if manifest.get("listed") is False:
        out.append("pack.yaml の listed: false を消してください（一覧に載りません）")
    for key in ("scripts", "styles", "routes", "skills"):
        if manifest.get(key):
            out.append(f"pack.yaml の {key} は置き場では使えません（画面は screens、スキルは skills/ のフォルダ）")
    if not manifest.get("screens") and kind not in DATA_KINDS:
        out.append("画面（screens）が1つもありません")
    # The app hides any other size, and the catalog check does not look at it.
    if manifest.get("author_icon") and not developer_profile.avatar(manifest.get("author_icon")):
        out.append("pack.yaml の author_icon は 64px の正方形の PNG にしてください（開発者プロフィールの画像を選び直して保存すると作れます）")
    history = pack_lineage.history(candidate)
    version = str(manifest.get("version") or "")
    if version not in {h["version"] for h in history}:
        out.append(f"CHANGELOG.md に今の版（{version}）の項目を足してください（「## {version} — 日付」と変わったこと）")
    for f in sorted(candidate.rglob("*")):
        if not f.is_file():
            continue
        rel = f.relative_to(candidate).as_posix()
        if f.suffix.lower() == ".py":
            # The AI runs the tools of a skill with the usual approvals, like the .js ones. Anything else would be app code.
            if not rel.startswith("skills/"):
                out.append(f"Python のファイルは skills/ の中にだけ置けます: {rel}")
        elif f.suffix.lower() not in ALLOWED_EXT:
            out.append(f"置けない種類のファイルです: {rel}")
        if f.stat().st_size > MAX_FILE:
            out.append(f"512KB を超えるファイルです: {rel}")
    import pack_lint
    out += pack_sources.problems(candidate, manifest)
    out += pack_lint.frame_escape_problems(candidate)
    out += pack_lint.ai_problems(candidate, manifest.get("network") or [], (lambda: reviewed_lines(pack_id)) if pack_id else None)
    return out


def identity_problems(ws: Path, manifest: dict) -> list[str]:
    """Only the author proposes: the pack's author_id must be the developer ID in this workspace's profile.
    (A pack received as a file looks like a local one, so this is what tells them apart.)"""
    mine = developer_profile.read(ws).get("id") or ""
    theirs = str(manifest.get("author_id") or "")
    if developer_profile.is_official(manifest):   # the official name: who may use it is checked on GitHub (official_problems)
        if theirs != developer_profile.OFFICIAL_ID or manifest.get("author") != developer_profile.OFFICIAL_NAME:
            return [f"公式の名義で出すときは pack.yaml に author: {developer_profile.OFFICIAL_NAME} と "
                    f"author_id: {developer_profile.OFFICIAL_ID} の両方を書いてください"]
        return []
    if developer_profile.reserved_name(manifest.get("author")):
        return [f"「{developer_profile.OFFICIAL_NAME}」は公式の名義です。author を自分の開発者名にしてください"]
    if not mine:
        return ["設定 → アカウント → 開発者プロフィールで、開発者 ID を決めてください（開発者ページにも使います）"]
    if not theirs:
        return [f"pack.yaml に author_id: {mine} を書いてください"]
    if theirs != mine:
        return [f"このパックの作者（{theirs}）が、あなたの開発者 ID（{mine}）と違います。人から受け取ったパックは申請できません"]
    return []


def official_problems(manifest: dict, login: str) -> list[str]:
    """The official name is for maintainers of the catalog's organization (the catalog's CI checks it again)."""
    if not developer_profile.is_official(manifest):
        return []
    org = OFFICIAL.split("/")[0]
    try:   # 204 when login is a member (also a private member, since the caller is that login)
        _gh(["api", f"orgs/{org}/members/{login}", "--silent"], "membership check failed")
        return []
    except ValueError:
        return [f"公式の名義（{developer_profile.OFFICIAL_NAME}）で出せるのは、置き場の管理者（{org} のメンバー）だけです。"
                f"pack.yaml の author・author_id を自分の開発者プロフィールにしてください"]


def _upstream_file(path: str) -> bytes | None:
    """A file on the official catalog's default branch, or None when it is not there."""
    env = dict(os.environ, GH_PROMPT_DISABLED="1", GH_HOST="github.com")
    try:
        result = subprocess.run(["gh", "api", f"repos/{OFFICIAL}/contents/{path}"], capture_output=True, timeout=60, env=env)
    except subprocess.TimeoutExpired:
        raise ValueError("公式の置き場を確認できません（時間切れ）") from None
    if result.returncode:
        if b"404" in result.stdout + result.stderr:
            return None
        raise ValueError("公式の置き場を確認できません。gh のログインを確認してください")
    try:
        return base64.b64decode(json.loads(result.stdout)["content"])
    except (ValueError, KeyError, TypeError):
        raise ValueError("公式の置き場の応答を読めません") from None


def reviewed_lines(pack_id: str) -> set[tuple[str, str, str]]:
    """Lines of this pack's AI instructions the catalog lets through (its tools/ai-allow.yaml). Nothing when the list cannot be read."""
    try:
        items = yaml.safe_load((_upstream_file("tools/ai-allow.yaml") or b"").decode("utf-8"))
    except (ValueError, OSError, yaml.YAMLError):
        return set()
    return {(str(x.get("file")), str(x.get("what")), str(x.get("line")).strip()) for x in (items if isinstance(items, list) else [])
            if isinstance(x, dict) and x.get("target") == pack_id and x.get("reason")}


def conflicts(pack_id: str, manifest: dict, login: str) -> list[str]:
    """Same id already published by someone else, the same version again, or a feature the catalog does not have."""
    missing = [f"features の {f} は公式の置き場にありません。先に公開してください"
               for f in packs._names(manifest.get("features")) if _upstream_file(f"packs/{f}/pack.yaml") is None]
    raw = _upstream_file(f"packs/{pack_id}/pack.yaml")
    if raw is None:
        return missing
    try:
        there = yaml.safe_load(raw) or {}
    except yaml.YAMLError:
        return missing
    out = missing
    def who(m):   # older catalog entries name the official author without author_id
        return developer_profile.OFFICIAL_ID if developer_profile.is_official(m) else m.get("author_id") or m.get("author")
    mine = (who(manifest), who(there))
    if mine[0] != mine[1]:
        out.append(f"同じ id（{pack_id}）のパックが別の作者で公開されています。pack.yaml の id を変えてください")
    elif str(there.get("version") or "") == str(manifest.get("version") or ""):
        out.append(f"版 {manifest.get('version')} は公開済みです。pack.yaml の version を上げ、CHANGELOG.md に足してください")
    return out


def _developer_file(ws: Path, manifest: dict) -> dict[str, bytes]:
    """developers/<author_id>.json from the developer profile, when the catalog does not have it yet."""
    author_id = str(manifest.get("author_id") or "")
    if not author_id or author_id == developer_profile.OFFICIAL_ID or _upstream_file(f"developers/{author_id}.json") is not None:
        return {}
    profile = developer_profile.read(ws)
    if profile.get("id") != author_id:
        raise ValueError(f"置き場に開発者ページ（developers/{author_id}.json）がありません。"
                         "設定の開発者プロフィールの ID と pack.yaml の author_id をそろえてください")
    entry = {"id": author_id, "name": profile.get("author") or author_id, "icon": profile.get("public_icon") or "",
             "bio": profile.get("bio") or "", "links": profile.get("links") or []}
    return {f"developers/{author_id}.json": (json.dumps(entry, ensure_ascii=False, indent=2) + "\n").encode("utf-8")}


def _fork(login: str) -> str:
    """The author's fork of the official catalog (created on first use)."""
    raw = _gh(["api", "-X", "POST", f"repos/{OFFICIAL}/forks"], "公式の置き場を fork できません。gh のログインを確認してください")
    try:
        fork = json.loads(raw)
        name, owner = str(fork["full_name"]), str(fork["owner"]["login"])
    except (ValueError, KeyError, TypeError):
        raise ValueError("fork の情報を読めません") from None
    if owner.lower() != login.lower() or not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+", name):
        raise ValueError("fork の持ち主がログイン中の GitHub 利用者と一致しません")
    for _ in range(20):   # a new fork takes a few seconds before it accepts pushes
        try:
            github._run(["git", "ls-remote", "--heads", _fork_url(name)], "fork を確認できません")
            return name
        except ValueError:
            time.sleep(3)
    raise ValueError("fork の準備ができませんでした。少し待ってからやり直してください")


def _fork_url(fork: str) -> str:
    return f"https://github.com/{fork}.git"


def _body(record: dict, approval: dict, review: dict, files: int, extra: dict, sources: list[str] = ()) -> str:
    perms = "・".join(record.get("permissions") or []) or "なし"
    ai = "・".join(f"`{x}`" for x in review.get("ai_files") or []) or "なし"
    kind = {"skin": "着せ替え", "customization": "値の派生"}.get(record.get("kind"), "画面")
    rows = [("パック", f"{record['name']}（`{record['id']}`）v{record['version']}"),
            ("作者", f"{record.get('author') or '（記載なし）'}" + (f"（`{record['author_id']}`）" if record.get("author_id") else "")),
            ("種類", kind), ("権限", perms), ("通信先", "・".join(record.get("network") or []) or "なし"),
            ("AI への指示", ai), ("ファイル", f"{files} 件" + ("（開発者ページを含む）" if extra else "")),
            ("SHA-256", f"`{approval['sha256']}`")]
    lines = ["## パックの公開申請", "", "| 項目 | 内容 |", "|---|---|", *[f"| {k} | {v} |" for k, v in rows], ""]
    if record.get("description"):
        lines += [str(record["description"]), ""]
    findings = review.get("findings") or []
    unchecked = review.get("unchecked") or []
    if findings or unchecked:
        lines += ["### 手元の点検で要確認", ""]
        lines += [f"- `{path}{':' + str(line) if line else ''}` {why}" for path, line, why in findings]
        lines += [f"- 自動で点検できなかったファイル: `{path}`" for path in unchecked]
        lines.append("")
    lines += sources
    lines.append("DayShirube の「みんなに公開を申請」から送りました。審査の観点は CONTRIBUTING.md の「審査で見ること」です。")
    return "\n".join(lines) + "\n"


def _pull_request(upstream: github.Repository, login: str, branch: str, title: str, body: str) -> dict:
    raw = _gh(["pr", "list", "--repo", OFFICIAL, "--state", "open", "--head", branch, "--json", "url,number,headRepositoryOwner"],
              "公式の置き場の申請を確認できません")
    try:
        found = [x for x in json.loads(raw) if str(x["headRepositoryOwner"]["login"]).lower() == login.lower()]
    except (ValueError, KeyError, TypeError):
        raise ValueError("公式の置き場の申請を読めません") from None
    if found:
        return {"url": found[0]["url"], "number": found[0]["number"], "reused": True}
    out = _gh(["pr", "create", "--repo", OFFICIAL, "--base", upstream.default_branch, "--head", f"{login}:{branch}",
               "--title", title, "--body-file", "-"], "申請（プルリクエスト）を作れません", data=body.encode("utf-8"))
    url = out.decode("utf-8", "replace").strip().splitlines()[-1] if out.strip() else ""
    m = re.fullmatch(r"https://github\.com/" + re.escape(OFFICIAL) + r"/pull/(\d+)", url)
    if not m:
        raise ValueError("申請の URL を確認できません。GitHub で fork の作業ブランチを確認してください")
    return {"url": url, "number": int(m.group(1)), "reused": False}


def last_proposal(ws: Path, pack_id: str) -> dict | None:
    root = pack_publish.publish_root(ws)
    pattern = pack_publish._candidate_pattern(pack_id)
    found = []
    for f in root.glob(f"{pack_id}-*/{PROPOSAL}") if root.is_dir() else []:
        if pattern.fullmatch(f.parent.name):
            try:
                found.append(json.loads(f.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                continue
    return max(found, key=lambda x: str(x.get("at") or ""), default=None)


def previews(candidate: Path, files: list[str]) -> dict[str, str]:
    """Images of the candidate as data URLs, so the author sees exactly what will be sent."""
    out, total = {}, 0
    for rel in files:
        kind = PREVIEW_TYPES.get(Path(rel).suffix.lower())
        path = candidate / rel
        if not kind or not path.is_file():
            continue
        size = path.stat().st_size
        if size > MAX_FILE or total + size > MAX_PREVIEW:
            continue
        total += size
        out[rel] = f"data:{kind};base64," + base64.b64encode(path.read_bytes()).decode()
    return out


def _sharing(manifest: dict) -> str:
    """What the author chose about remixes, or empty while it is undecided (the dialog asks before sending)."""
    value = manifest.get("sharing")
    return value if value in pack_lineage.SHARING else ""


def check(ws: Path, pack_id: str) -> dict:
    """Build a candidate and say what would block the proposal. Nothing is sent."""
    gh = status()
    try:
        pack_remix.sign(ws, pack_id)
        candidate = pack_publish.preview(ws, pack_id)
    except ValueError as ex:   # the pack itself needs a fix first (icon, version, …): show it as something to fix
        source = packs.local_root(ws) / pack_id / "pack.yaml"
        manifest = (yaml.safe_load(source.read_text(encoding="utf-8")) or {}) if source.is_file() else {}
        return {"id": "", "sha256": "", "files": [], "sizes": {}, "excluded": [], "previews": {}, "name": str(manifest.get("name") or pack_id),
                "version": str(manifest.get("version") or ""), "kind": manifest.get("kind") or "pack",
                "permissions": [], "network": [], "author": "", "ai_files": [], "findings": [], "unchecked": [],
                "problems": identity_problems(ws, manifest) + [str(ex)], "github": gh,
                "sharing": _sharing(manifest), "last": last_proposal(ws, pack_id), "repository": OFFICIAL}
    record = candidate["pack"]
    manifest = yaml.safe_load((candidate["path"] / "pack.yaml").read_text(encoding="utf-8")) or {}
    blocks = identity_problems(ws, manifest) + problems(candidate["path"], manifest, pack_id if gh["login"] else "")
    if gh["login"]:
        blocks += official_problems(manifest, gh["login"]) + conflicts(pack_id, manifest, gh["login"])
    review = candidate["review"]
    sizes = {f: (candidate["path"] / f).stat().st_size for f in candidate["files"] if (candidate["path"] / f).is_file()}
    return {"id": candidate["id"], "sha256": candidate["sha256"], "files": candidate["files"], "sizes": sizes,
            "excluded": candidate["excluded"], "previews": previews(candidate["path"], candidate["files"]),
            "name": record["name"], "version": record["version"], "kind": record.get("kind") or "pack",
            "permissions": record.get("permissions") or [], "network": record.get("network") or [],
            "author": record.get("author") or "", "ai_files": review.get("ai_files") or [],
            "findings": [{"path": p, "line": n, "why": w} for p, n, w in review.get("findings") or []],
            "unchecked": review.get("unchecked") or [], "problems": blocks, "github": gh, "sharing": _sharing(manifest),
            "based_on": manifest.get("based_on") if isinstance(manifest.get("based_on"), dict) else None,
            "last": last_proposal(ws, pack_id), "repository": OFFICIAL}


def propose(ws: Path, pack_id: str, candidate_id: str) -> dict:
    """The author approved the candidate in the app: send it to the fork and open the pull request."""
    candidate = pack_publish.candidate_path(pack_publish.publish_root(ws), pack_id, candidate_id)
    manifest = yaml.safe_load((candidate / "pack.yaml").read_text(encoding="utf-8")) or {}
    if blocks := identity_problems(ws, manifest) + problems(candidate, manifest, pack_id):
        raise ValueError(blocks[0])
    if not _sharing(manifest) and manifest.get("kind") not in DATA_KINDS:
        raise ValueError("ほかの人が改造して公開してよいかを選んでください")
    login, _ = github._identity()
    if blocks := official_problems(manifest, login) + conflicts(pack_id, manifest, login):
        raise ValueError(blocks[0])
    pack_publish_approval.approve(ws, pack_id, candidate_id, OFFICIAL, "public")
    report = json.loads((candidate.parent / pack_publish.REPORT).read_text(encoding="utf-8"))
    with pack_publish_approval.verified_files(ws, pack_id, candidate_id, OFFICIAL, "public") as (snapshot, approval):
        upstream = github._repository(OFFICIAL, "public", write=False)
        record = packs.list_packs_in(snapshot, ws)
        extra = _developer_file(ws, manifest)
        fork = _fork(login)

        def unchanged():
            if github._repository(OFFICIAL, "public", write=False) != upstream:
                raise ValueError("手続き中に公式の置き場の既定ブランチが変わりました。やり直してください")
        with tempfile.TemporaryDirectory(prefix="dayshirube-pack-propose-") as temp:
            sent = github.send(github.Git(Path(temp)), snapshot, pack_id, candidate_id, approval["sha256"],
                               base_url=github._remote_url(upstream), base_branch=upstream.default_branch,
                               push_url=_fork_url(fork), extra_files=extra, before_push=unchanged)
        files = sum(1 for f in snapshot.rglob("*") if f.is_file())
    title = f"Publish pack {pack_id} v{record['version']}"
    pr = _pull_request(upstream, login, sent["branch"], title, _body(record, approval, report.get("review") or {}, files, extra,
                                                                  pack_sources.table(manifest)))
    result = {"pack": pack_id, "candidate": candidate_id, "version": record["version"], "url": pr["url"], "number": pr["number"],
              "fork": fork, "branch": sent["branch"], "commit": sent["commit"], "sha256": approval["sha256"],
              "at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "reused": pr["reused"]}
    (candidate.parent / PROPOSAL).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return result
