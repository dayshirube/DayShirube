# tasks.py の一部: 作業フォルダ・資料庫との連携（scan・sync・new-folder）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

import json
from typing import NamedTuple

# ---------- フォルダ連携 ----------
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "archive"}
GEN_MARK = "<!-- 自動生成: personal/tools/tasks.py sync。手で編集しない（正は personal/data） -->"

def _brief_text(value: str, limit: int = 100) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= limit else text[:limit] + "…"


def _folder_task_brief(tasks: list[dict], here: Path) -> None:
    from shlex import quote

    limit = 5
    today = dt.date.today()
    daily_name = f"{today.isoformat()}.md"
    try:
        blocks = parse_daily(DATA / "daily" / daily_name)["blocks"]
    except FileNotFoundError:
        blocks = []
    task_ids = {t["id"] for t in tasks}
    scheduled = [(block, task_ids.intersection(re.findall(r"\b[A-Z]+-\d+\b", block.get("task") or ""))) for block in blocks]
    relevant = [(block, ids) for block, ids in scheduled if ids]
    planned_ids = {tid for _, ids in relevant for tid in ids}
    ranked = sorted(tasks, key=lambda t: (
        t["id"] not in planned_ids, t.get("status") != "doing",
        to_date(t.get("due")) or dt.date.max, PRIORITIES.get(t.get("priority"), 1),
    ))
    for t in ranked[:limit]:
        due = f" / 期限 {t['due']}" if t.get("due") else ""
        print(f"- {t['id']} [{STATUS_JA.get(t.get('status'), t.get('status'))}] {_brief_text(t.get('title'))}{due}")
        if t.get("next_action"):
            print(f"  次の一手: {_brief_text(t['next_action'])}")
    if len(ranked) > limit:
        print(f"ほか {len(ranked) - limit} 件。")
    if relevant:
        print("## 今日の時間割（このフォルダ）")
        for block, _ in relevant[:limit]:
            action = f" / {_brief_text(block['action'])}" if block.get("action") else ""
            print(f"- {block['start']}-{block['end']} {block['task']} {_brief_text(block['title'])}{action}")
        if len(relevant) > limit:
            print(f"ほか {len(relevant) - limit} 枠。全枠は `data/daily/{daily_name}` の時間割。")
    if ranked:
        command = f"python3 {quote(str(APP / 'tools' / 'tasks.py'))} folder-tasks {quote(str(here))}"
        print(f"全件・次の一手の全文・再開メモが必要なら `{command}` を確認する。")


def folder_tasks(path: str, *, brief: bool = False) -> int:
    here = Path(path).resolve()
    hits = [f for f in work_folders() if here == Path(f["path"]).resolve() or Path(f["path"]).resolve() in here.parents]
    if not hits:
        print(f"{here} は登録された作業フォルダではありません（data/folders.yaml）")
        return 1
    pid = max(hits, key=lambda f: len(str(Path(f["path"]).resolve()))).get("project")
    project = next((p for p in load_projects() if p.get("id") == pid), None)
    if not project:
        print(f"大枠 {pid} が見つかりません")
        return 1
    tasks = [t for t in project.get("tasks") or [] if t.get("status") not in ("done", "dropped")]
    print(f"# {project.get('name')}（{pid}）の終わっていないタスク" + (f"（{len(tasks)}件）" if brief else ""))
    if guidance := worklog_guidance():
        print(guidance)
    import decision_ledger
    if decisions := decision_ledger.brief(DATA, str(pid), decision_command()):
        print(decisions)
    if brief:
        _folder_task_brief(tasks, here)
        return 0
    for t in tasks:
        due = f" 期限 {t['due']}" if t.get("due") else ""
        print(f"- {t['id']} [{STATUS_JA.get(t.get('status'), t.get('status'))}] {t.get('title')}{due}")
        if t.get("next_action"):
            print(f"    次の一手: {t['next_action']}")
        if t.get("status") == "waiting" and t.get("waiting_for"):
            print(f"    待ち: {t['waiting_for']}")
        if t.get("resume_note") and t.get("status") in ("doing", "waiting"):
            note = [x for x in str(t["resume_note"]).strip().splitlines() if x.strip()][:4]
            print("    再開メモ: " + "\n      ".join(note))
    return 0


def load_folders() -> list[dict]:
    f = DATA / "folders.yaml"
    if not f.exists():
        return []
    out = []
    for x in (yaml.safe_load(f.read_text(encoding="utf-8")) or {}).get("folders") or []:
        # パスは、この PC のものに読み替える（PC 間の同期。別の PC で登録したフォルダも同じ行で使える。parts/26_pcsync.py）
        out.append({**x, "path": local_path(x["path"])} if isinstance(x, dict) and x.get("path") else x)
    return out


def append_folder(entry: dict) -> Path:
    """登録を1行で足す。ひな形の空配列を開き、既存の設定とコメントを残す。"""
    f = DATA / "folders.yaml"
    text = f.read_text(encoding="utf-8") if f.exists() else "folders: []\n"
    text = re.sub(r"^(folders:[ \t]*)\[[ \t]*\](?=[ \t]*(?:#|$))", r"\1", text, count=1, flags=re.M)
    fields = ", ".join(f"{key}: {json.dumps(value, ensure_ascii=False)}" for key, value in entry.items())
    new = text.rstrip("\n") + f"\n  - {{{fields}}}\n"
    yaml.safe_load(new)
    f.write_text(new, encoding="utf-8")
    return f


DOC_ROLES = {"資料", "docs"}


def is_doc_folder(f: dict) -> bool:
    """role: 資料 のフォルダ（資料庫）。資料の画面で読むだけで、作業フォルダとしては扱わない（TASKS.md を作らない・タスクと結ばない）。"""
    return str(f.get("role") or "") in DOC_ROLES


def work_folders() -> list[dict]:
    """作業フォルダ（role: 資料 以外）。タスクの同期・吸い上げ・チャットの作業場所・作業フォルダのフックが使う。"""
    return [f for f in load_folders() if not is_doc_folder(f)]


def project_links(project: dict, folders: list[dict]) -> list[dict]:
    """Keep saved link indices stable and append missing work folders in registration order."""
    pending = {}
    for folder in folders:
        if folder.get("project") == project["id"] and not is_doc_folder(folder):
            path = Path(folder["path"])
            pending[path] = folder.get("name") or path.name
    links = []
    for saved in project.get("links") or []:
        link = dict(saved)
        link.pop("work_folder", None)
        links.append(link)
        url = str(link.get("url") or "")
        if pending and url.startswith("file:") and "#" not in url and "?" not in url:
            try:
                path = Path(local_path(to_linux_path(url)))
            except (ValueError, OSError, RuntimeError):
                continue  # A malformed saved link must not prevent loading other projects.
            if path in pending:
                pending.pop(path)
                link.update(url=_file_url(path), work_folder=str(path))
    for path, name in pending.items():
        links.append({"title": name, "url": _file_url(path), "work_folder": str(path)})
    return links


# STATUS.yaml に必ず置く項目（共通スキーマ。progress は数えられる進捗があるときだけ）。new-folder のひな形と同じ
STATUS_KEYS = ["schema", "updated", "summary", "artifacts", "blockers", "next", "sources", "extra"]
FOLDER_CORE = [("README.md", "README"), ("CHANGELOG.md", "CHANGELOG"), ("CLAUDE.md", "CLAUDE"), ("AGENTS.md", "AGENTS"), ("STATUS.yaml", "STATUS")]
# 1階層目の型（docs/folder-standard.md）: 入口と共通フォルダ。話題ごとのフォルダは用途で分けてその下へ
ENTRY_FILES = {"README.md", "CHANGELOG.md", "CLAUDE.md", "STATUS.yaml", "TASKS.md", "AGENTS.md"}
# 入口ではないが、最上位に置く決まりのファイル（OSS のライセンス。GitHub はここを見て表示する）
TOP_FILES = {"LICENSE", "LICENSE.md", "LICENSE.txt", "THIRD_PARTY_NOTICES.md", "DayShirube.command", "DayShirube.cmd", "Bridge.command"}
COMMON_DIRS = ["docs", "minutes", "refs", "src", "tests", "tools", "archive"]
IGNORE_TOP = {"__pycache__", "node_modules"}
# 以前の標準で1階層目に作っていた役割のフォルダ。今は docs/（scripts は tools/）の中に入れる
LEGACY_DIRS = {"research": "docs/research", "plans": "docs/plans", "issues": "docs/issues", "reports": "docs/reports",
               "results": "docs/results", "requests": "docs/requests", "images": "docs/images", "scripts": "tools"}


def folder_layout(p: Path, allow: list | None = None, *, within: str = "") -> dict:
    """最上位の置き場を確認する。within は共通フォルダ内の分類、allow は固定パス。"""
    if within or not p.is_dir():
        return {"loose": [], "own": []}
    ok = set(allow or [])
    try:
        items = [x for x in p.iterdir() if not x.name.startswith(".") and x.name not in IGNORE_TOP and x.name not in ok]
    except OSError:
        return {"loose": [], "own": []}
    loose = sorted(x.name for x in items if x.is_file() and x.name not in ENTRY_FILES and x.name not in TOP_FILES)
    own = sorted(x.name for x in items if x.is_dir() and x.name not in COMMON_DIRS)
    return {"loose": loose, "own": own}


def doc_folder_section(p: Path, configured: str | None) -> str:
    """資料庫の登録先がすでに含まれる共通フォルダ。リポジトリのルートが境界。"""
    if configured in COMMON_DIRS:
        return configured
    p = p.resolve()
    for directory in (p, *p.parents):
        if (directory / ".git").exists():
            break
        if directory.name in COMMON_DIRS:
            return directory.name
    return ""


def folder_health() -> list[dict]:
    """全登録先の入口と配置の状態。資料庫は README の入口と登録範囲を見る。"""
    out = []
    for f in load_folders():
        p = Path(f["path"])
        library = is_doc_folder(f)
        within = doc_folder_section(p, f.get("within")) if library else ""
        entries = FOLDER_CORE[:1] if library else FOLDER_CORE
        out.append({"project": f.get("project"), "path": str(p), "name": f.get("name") or p.name,
                    "role": "資料" if library else "作業", "within": within,
                    **{label.lower(): (p / name).is_file() for name, label in entries},
                    **folder_layout(p, f.get("allow"), within=within)})
    return out


def load_repo_status() -> list[dict]:
    """各作業フォルダの STATUS.yaml（共通スキーマ。リポジトリ側が正）を読む。読むだけで書かない。"""
    out = []
    for f in load_folders():
        p = Path(f["path"]) / "STATUS.yaml"
        if not p.exists():
            continue
        try:
            d = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
        except Exception as ex:
            out.append({"project": f.get("project"), "path": str(p), "error": str(ex)})
            continue
        d["project"] = f.get("project")
        d["path"] = str(p)
        u = to_date(d.get("updated"))
        d["stale_days"] = (dt.date.today() - u).days if u else None
        # sources: 原本の場所（OneDrive / Confluence / Excel 等）。local_path があれば更新日を見て、
        # 写し（synced）より原本が新しければ drift=newer（ローカルを更新すべき）。無ければ synced の古さだけ見る
        for s in d.get("sources") or []:
            sy = to_date(s.get("synced"))
            s["synced_days"] = (dt.date.today() - sy).days if sy else None
            lp = s.get("local_path")
            if lp and Path(lp).exists():
                m = dt.date.fromtimestamp(Path(lp).stat().st_mtime)
                s["origin_updated"] = m.isoformat()
                s["drift"] = "newer" if sy and m > sy else "ok"
            elif lp:
                s["drift"] = "missing"
            else:
                s["drift"] = "unknown"
        out.append(d)
    return out


def recent_files(root: Path, since: dt.datetime, limit: int = 8) -> list[tuple[dt.datetime, Path]]:
    out = []
    for dp, dn, fn in os.walk(root):
        dn[:] = [d for d in dn if d not in SKIP_DIRS]
        for n in fn:
            if n == "TASKS.md" or n.startswith("~$") or n.endswith(":Zone.Identifier"):
                continue
            fp = Path(dp) / n
            try:
                m = dt.datetime.fromtimestamp(fp.stat().st_mtime)
            except OSError:
                continue
            if m >= since:
                out.append((m, fp))
    return sorted(out, reverse=True)[:limit]


def scan(days: int = 7) -> str:
    """フォルダ→タスクの吸い上げ候補を出す（読むだけ。データは変更しない）。"""
    projects = {p["id"]: p for p in load_projects()}
    since = dt.datetime.now() - dt.timedelta(days=days)
    lines = [f"# フォルダ更新スキャン（直近{days}日）"]
    for f in work_folders():
        root, p = Path(f["path"]), projects.get(f["project"])
        name = p["short"] if p else f["project"]
        if not root.is_dir():
            lines.append(f"\n## {name}: ⚠ フォルダが無い {root}"); continue
        files = recent_files(root, since)
        touched = [to_date(t.get("last_touched")) for t in (p or {}).get("tasks", []) if t.get("last_touched")]
        last = max(touched) if touched else None
        lines.append(f"\n## {name}（{root}）最終タスク更新: {last or '-'}")
        if not files:
            lines.append("- 更新なし"); continue
        for m, fp in files:
            flag = " ←タスク側より新しい" if last and m.date() > last else ""
            lines.append(f"- {m:%m-%d %H:%M} {fp.relative_to(root)}{flag}")
        for todo in root.rglob("TODO.md"):
            if any(x in SKIP_DIRS for x in todo.parts):
                continue
            n = sum(1 for l in todo.read_text(encoding="utf-8").splitlines() if re.match(r"\s*- \[ \]", l))
            lines.append(f"- TODO.md 未完 {n}件（{todo.relative_to(root)}）… personal 側へ取り込み済みか要確認")
    return "\n".join(lines)


def render_tasks_md(p: dict, today: dt.date) -> str:
    hol = holidays(load_profile())
    rows = [f"# {p['name']} — タスク", "", GEN_MARK, "",
            f"> 更新: {today} / 状態 {p.get('status')} / 期限 {p.get('due') or '-'} / 報告先 {p.get('report_to') or '-'}",
            "", f"目的: {p.get('goal', '')}".strip(), "",
            "| ID | 状態 | 優先 | 期限 | タイトル | 次の一手 | 待ち |", "|---|---|---|---|---|---|---|"]
    idx = task_index(load_projects())
    ts = [t for _, t in iter_tasks([p])]
    ts.sort(key=lambda t: (str(t.get("due") or "9999"), PRIORITIES.get(t.get("priority"), 9)))
    for t in ts:
        rows.append("| {id} | {status} | {priority} | {due} | {title} | {na} | {w} |".format(
            id=t["id"], status=t["status"], priority=t.get("priority", ""), due=t.get("due") or "-",
            title="".join(fn(t) for fn in pack_hooks("title_prefix")) + t["title"] + family_label(t, idx), na=t.get("next_action", ""), w=t.get("waiting_for") or ""))
    if not ts:
        rows.append("| - | - | - | - | 進行中のタスクなし | - | - |")
    notes = [t for t in ts if t.get("resume_note") and t.get("status") not in ("done", "dropped")]
    if notes:
        rows += ["", "## 再開メモ"]
        for t in notes:
            rows += ["", f"### {t['id']} {t['title']}", "", str(t["resume_note"]).strip()]
            for m in sorted(t.get("milestones") or [], key=lambda m: str(m.get("date"))):
                rows.append(f"- [{'x' if m.get('done') else ' '}] {m.get('date')} {m.get('title')}")
    rows += ["", "このフォルダでの作業が進んだら、personal 側で `/task` か `/review` を使って反映する。"]
    return "\n".join(rows) + "\n"


class FolderSyncResult(NamedTuple):
    status: str
    target: Path
    detail: str = ""


def sync_folders(today: dt.date, *, project: str | None = None) -> list[FolderSyncResult]:
    """各フォルダに TASKS.md を書き、対象ごとに結果を返す。"""
    projects = {p["id"]: p for p in load_projects()}
    results = []
    for f in work_folders():
        if f.get("sync_tasks") is False or (project is not None and f.get("project") != project):
            continue
        root, p = Path(f["path"]), projects.get(f.get("project"))
        target = root / "TASKS.md"
        try:
            if not p or not root.is_dir():
                results.append(FolderSyncResult("skipped", target, "対応する大枠か作業フォルダがありません"))
                continue
            if target.is_symlink() or target.exists() and GEN_MARK not in target.read_text(encoding="utf-8"):
                results.append(FolderSyncResult("skipped", target, "手書きの TASKS.md があるため上書きしない"))
                continue
            target.write_text(render_tasks_md(p, today), encoding="utf-8")
        except PermissionError as ex:   # AI のサンドボックス外なら、次回は serve が書き出せることがある
            results.append(FolderSyncResult("deferred", target, ex.strerror or str(ex)))
        except (OSError, UnicodeError) as ex:
            detail = (ex.strerror if isinstance(ex, OSError) else None) or str(ex)
            results.append(FolderSyncResult("failed", target, detail))
        else:
            results.append(FolderSyncResult("updated", target))
    return results


def sync(today: dt.date, *, project: str | None = None) -> list[str]:
    labels = {"updated": "wrote", "skipped": "skip", "deferred": "skip", "failed": "error"}
    return [f"{labels[r.status]} {r.target}" + (f"（{r.detail}）" if r.detail else "")
            for r in sync_folders(today, project=project)]


def new_folder(path: str, pid: str, name: str, git: bool = False, *, created=None) -> list[str]:
    """新しい作業フォルダに、入口の資料（README / CHANGELOG / CLAUDE / AGENTS / STATUS）を作り、folders.yaml に登録する。
    Git は任意。git=True（--git）のときだけ、Git のリポジトリでないときに git init して最初のコミットをする（手元だけ。リモートには上げない）"""
    today = dt.date.today().isoformat()
    if pid not in {p["id"] for p in load_projects()}:
        raise SystemExit(f"大枠 {pid} がありません（data/projects/{pid}.yaml を先に作る）")
    d = Path(path).expanduser().resolve()
    registered = next((f for f in load_folders()
                       if isinstance(f, dict) and f.get("path") and Path(f["path"]).resolve() == d), None)
    if registered and (is_doc_folder(registered) or registered.get("project") != pid):
        raise SystemExit("別の大枠の作業フォルダか資料庫として登録済みです。data/folders.yaml の登録を確認してください")
    d.mkdir(parents=True, exist_ok=True)
    made = []

    def put(fn: str, text: str):
        f = d / fn
        if f.exists() or f.is_symlink():
            return
        with f.open("x", encoding="utf-8") as out:
            if created is not None:
                created.append(f)
            out.write(text)
        made.append(str(f))

    put("README.md", f"""# {name}

> 最終更新: {today}
> 変更履歴: [CHANGELOG.md](CHANGELOG.md)

## 要約

| 項目 | 内容 |
|---|---|
| 目的 | （このフォルダで何をするか） |
| 結論 | （いま分かっていること・方針を1〜2行） |
| 今の状況 | `STATUS.yaml` |

## フォルダ構成

| 場所 | 内容 | 最初に読むもの |
|---|---|---|
| `README.md`（本書） | 目的、結論、構成 | 最初に |
| `CHANGELOG.md` | 変更履歴 | - |
| `CLAUDE.md` | 作業ルール | - |
| `STATUS.yaml` | 今の状況（画面用） | - |

（必要な共通フォルダを作ったら、ここに表で足す。資料や話題の置き場は `docs/`。標準: {APP}/docs/folder-standard.md）
""")
    put("CHANGELOG.md", f"# {name} 変更履歴\n\n[README.md](README.md) の変更履歴を分けたもの。資料・構成・ルールを変えたら、先頭に1行ずつ追記する。\n\n新しいものが上。\n\n- **{today}** フォルダを作成（README・CHANGELOG・CLAUDE・AGENTS・STATUS）\n")
    put("CLAUDE.md", f"""# {name} 作業ルール

> 最終更新: {today}

このフォルダで作業するときのルール。目的・構成は `README.md` が正（最初に読む）。標準の型: `{APP}/docs/folder-standard.md`

## 共通
- 最初に `README.md` を読む。全部は読まず、必要な分だけ読む。
- 作業したら `STATUS.yaml` の `summary` / `next` / `blockers` / `updated` を更新する。
- 変更履歴は `CHANGELOG.md` に1行ずつ追記する（README には書かない）。
- `TASKS.md` は personal から自動生成される。**手で編集しない**。タスクの正は `personal/data/projects/{pid}.yaml`。
- 資料を足す・移動・改名したら、`README.md` の構成と、他の資料からの参照も直す。
- 最上位には入口と共通フォルダを置く。作った資料は `docs/`、議事録は `minutes/`、受け取った資料は `refs/`、コードは `src/`、テストは `tests/`、スクリプトは `tools/`、古いものは `archive/`。
- 話題ごとのフォルダは用途に合う共通フォルダの下に作る。話題の資料は `docs/<話題>/` に置き、必要に応じてその入口の `README.md` をこの README から案内する。資料名は `NN_種類_内容.md`（英小文字・ハイフン）。
- Claude から読めない場所（OneDrive・Confluence・Teams）の進捗は、ユーザーが会話で伝える。聞いたことは資料と `STATUS.yaml` に残す。

## このフォルダ固有
（固有のルールがあれば書く）
""")
    put("AGENTS.md", f"""# {name} — AI エージェント向けの作業ルール

> 最終更新: {today}

Codex など、Claude Code 以外の AI エージェントが読む入口。作業ルールの正は `CLAUDE.md`（このフォルダの共通・固有のルール）。最初に `README.md`、次に `CLAUDE.md` を読み、それに従う。

- 作業したら `STATUS.yaml` を更新し、変更履歴は `CHANGELOG.md` に1行ずつ追記する。
- `TASKS.md` は Bridge が自動生成する。**手で編集しない**。
- ルールを足すときは `CLAUDE.md` に書き、ここには重ねて書かない。
""")
    put("STATUS.yaml", f"""schema: 1
updated: '{today}'
summary: （いまの状況を1〜2行で）
artifacts: []
blockers: []
next: （次にやる具体的な一手）
sources: []
extra: {{}}
""")
    if not registered:
        f = append_folder({"path": str(d), "project": pid, "role": "作業"})
        made.append(f"{f}（登録）")
    if git:
        made += _git_init(d, name)
    return made


def _git_init(d: Path, name: str) -> list[str]:
    """フォルダを手元の Git リポジトリにする（すでに Git の中なら何もしない）。TASKS.md は生成物なので Git に入れない"""
    import subprocess
    run = lambda *a: subprocess.run(["git", "-C", str(d), *a], capture_output=True, text=True)
    if run("rev-parse", "--is-inside-work-tree").returncode == 0:
        return []
    if run("init", "-q").returncode != 0:
        return ["（git init できませんでした。Git が入っているか確認）"]
    gi = d / ".gitignore"
    if not gi.exists():
        gi.write_text("# Bridge が自動で作るもの（タスクの正は personal/data/projects/）\nTASKS.md\n# Windows から写したときの付属ファイル\n*:Zone.Identifier\n~$*\n", encoding="utf-8")
    run("add", "-A")
    r = run("commit", "-q", "-m", f"{name}: フォルダを作成（README・CHANGELOG・CLAUDE・AGENTS・STATUS）")
    return [f"{d}/.git（Git を初期化{'・最初のコミット' if r.returncode == 0 else '。コミットは失敗: ' + (r.stderr.strip()[:80] or '?')}）"]


def too_broad_dir(d: Path) -> bool:
    """登録するには広すぎる場所: ルート・ホーム・ドライブ（WSL の /mnt/c、Mac の /Volumes/<名前>）・ユーザーのフォルダの1つ上（C:\\Users・/Users）とその直下"""
    home = Path.home().resolve()
    if sys.platform == "win32":
        return d.parent == d or d in {home.parent, home.parent.parent} or d.parent == home.parent
    broad = {Path("/"), home, Path("/mnt"), *Path("/mnt").glob("?"), Path("/Users"), Path("/Volumes"), *Path("/Volumes").glob("*")}
    return d in broad or d.parent in (Path("/mnt/c/Users"), Path("/Users"))


def path_example(sub: str) -> str:
    """エラーに添えるパスの例（この PC の形で）"""
    windows_example = f"C:\\Users\\you\\Documents\\{sub.split('/')[-1]}"
    if sys.platform == "win32":
        return windows_example
    if sys.platform == "darwin":
        return f"/Users/you/{sub}"
    return f"/home/you/{sub}、{windows_example}"


def work_folder_path(raw: str) -> Path:
    d = to_linux_path(raw)
    if not d.is_absolute():
        raise ValueError(f"フルパスで入れてください（例: {path_example('projects/demo')}）")
    d = d.resolve()
    if not d.is_dir():
        raise ValueError(f"フォルダが見つかりません: {d}")
    if too_broad_dir(d):
        raise ValueError("広すぎる場所は登録できません（その仕事のフォルダを選んでください）")
    if d == ROOT.resolve():
        raise ValueError("ワークスペースそのものは登録できません")
    return d


def work_folder_add(raw: str, pid: str, name: str = "", scaffold: bool = True) -> dict:
    """画面から作業フォルダを登録する。今あるフォルダだけ（打ち間違いで新しく作らない）。
    scaffold=True なら、無い入口のファイル（README・CHANGELOG・CLAUDE・AGENTS・STATUS）を作る（new_folder と同じ。あるものは触らない）"""
    d = work_folder_path(raw)
    projects = {p["id"]: p for p in load_projects()}
    if pid not in projects:
        raise ValueError("大枠を選んでください")
    for f in load_folders():
        if Path(f["path"]).resolve() == d:
            raise ValueError(f"もう登録されています（{'資料庫' if is_doc_folder(f) else '作業フォルダ'}）")
    nm = re.sub(r"[\x00-\x1f\x7f]", " ", str(name or "")).strip()[:40]
    append_folder({"path": str(d), "project": pid, "role": "作業", **({"name": nm} if nm else {})})
    made = []
    if scaffold:   # 登録済み（同じ大枠）なので、new_folder は入口のファイルを作るだけ
        try:   # new_folder は CLI 向けに SystemExit で止まるので、画面へはエラーとして返す
            made = new_folder(str(d), pid, nm or d.name)
        except SystemExit as ex:
            raise ValueError(str(ex)) from None
    return {"path": str(d), "name": nm or d.name, "project": pid, "made": [Path(m).name for m in made]}


def new_project(pid: str, prefix: str, name: str, goal: str = "", folder: str | None = None, git: bool = False) -> list[str]:
    """新しい大枠（data/projects/<id>.yaml）を作り、folder があれば作業フォルダも作る（new_folder）。大枠がもうあれば、フォルダだけ足す"""
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", pid):
        raise SystemExit("大枠 id は英小文字・数字・ハイフン（例: misc, threat-modeling）")
    if not re.fullmatch(r"[A-Z][A-Z0-9]*", prefix):
        raise SystemExit("ID の頭（prefix）は英大文字（例: MISC, TM）")
    projects = load_projects()
    made = []
    f = PROJECTS / f"{pid}.yaml"
    if not f.exists():
        if prefix in {p.get("prefix") for p in projects}:
            raise SystemExit(f"prefix {prefix} はもう使われています")
        used = [p.get("color") for p in projects if p.get("status") != "done"]
        color = min(range(1, 9), key=lambda c: (used.count(c), c))
        today = dt.date.today().isoformat()
        f.write_text(f"""id: {pid}
prefix: {prefix}
name: {json.dumps(name, ensure_ascii=False)}
short: {json.dumps(name[:8], ensure_ascii=False)}         # UI の短縮名
status: active          # active / paused / done
color: {color}               # UI の色スロット（1-8）。大枠ごとに重ならないように
goal: {json.dumps(goal or "（この大枠で何をするか）", ensure_ascii=False)}
due: null
members: []
report_to: []                # 報告先
links: []
notes: "{today} に作成"

tasks: []
""", encoding="utf-8")
        made.append(str(f))
    if folder:
        made += new_folder(folder, pid, name, git=git)
    return made


def new_topic(pid: str, slug: str, title: str) -> list[str]:
    """docs/ の下に話題を作り、作業フォルダの README から案内する。"""
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", slug):
        raise SystemExit("フォルダ名は英小文字・数字・ハイフン（例: pc-procurement）")
    roots = [Path(x["path"]) for x in work_folders() if x.get("project") == pid]
    if not roots:
        raise SystemExit(f"大枠 {pid} に作業フォルダがありません（new-project {pid} ... --folder <パス> で作る）")
    root, today, made = roots[0], dt.date.today().isoformat(), []
    d = root / "docs" / slug
    legacy = root / slug
    # 以前に作った話題は、既存のタスクや資料から引き続き参照できる場所に置く。
    if not d.exists() and slug not in COMMON_DIRS and (legacy / "README.md").is_file():
        d = legacy
    rel = d.relative_to(root).as_posix()
    d.mkdir(parents=True, exist_ok=True)
    rd = d / "README.md"
    if not rd.exists():
        rd.write_text(f"# {title}\n\n> 最終更新: {today}\n\n## 要約\n\n| 項目 | 内容 |\n|---|---|\n| 目的 | （この話題で何をするか） |\n| 今の状況 | （1〜2行） |\n| タスク | （personal のタスク ID） |\n\n## 資料\n\n| 資料 | 内容 |\n|---|---|\n\n## 経緯\n\n- **{today}** フォルダを作成\n", encoding="utf-8")
        made.append(str(rd))
    top = root / "README.md"
    if top.exists():
        t = top.read_text(encoding="utf-8")
        if f"`{rel}/`" not in t:
            label = title.replace("|", "\\|").replace("\n", " ")
            row = f"| `{rel}/` | {label} | `{rel}/README.md` |"
            table = re.search(r"^\| 場所 \| 内容 \| 最初に読むもの \|\n\|[-| ]+\|(?:\n\|[^\n]+\|)*", t, flags=re.M)
            if table:
                t = t[:table.end()] + "\n" + row + t[table.end():]
            else:
                t = t.rstrip() + "\n\n## 話題\n\n| 場所 | 内容 | 最初に読むもの |\n|---|---|---|\n" + row + "\n"
            top.write_text(t, encoding="utf-8")
            made.append(f"{top}（構成に {rel}/ を追加）")
        ch = root / "CHANGELOG.md"
        if made and ch.exists():
            c = ch.read_text(encoding="utf-8")
            c = re.sub(r"新しいものが上。\n\n", lambda m: f"{m[0]}- **{today}** `{rel}/` を追加（{title}）\n", c, count=1)
            ch.write_text(c, encoding="utf-8")
    return made
