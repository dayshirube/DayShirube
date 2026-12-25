# tasks.py の一部: 状態の変更・時間割の編集。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- 状態の変更（Webアプリ・コマンドから） ----------
BOARD_TAG = "[ボード]"
STATUS_JA = {"todo": "未着手", "doing": "進行中", "waiting": "待ち", "done": "完了", "dropped": "中止"}


def _yaml_str(v: str) -> str:
    return '"' + str(v).replace("\\", "\\\\").replace('"', '\\"') + '"'


def _find_task_block(lines: list[str], task_id: str) -> tuple[int, int, int]:
    """タスクの '- id: X' 行・ブロック末尾（排他）・項目のインデントを返す。"""
    pat = re.compile(r"^(\s*)- id:\s*[\"']?" + re.escape(task_id) + r"[\"']?\s*(#.*)?$")
    for i, l in enumerate(lines):
        m = pat.match(l)
        if not m:
            continue
        ind = len(m.group(1))
        j = i + 1
        while j < len(lines):
            l2 = lines[j]
            if l2.strip() and not l2.lstrip().startswith("#") and len(l2) - len(l2.lstrip()) <= ind:
                break
            j += 1
        while j > i + 1 and not lines[j - 1].strip():  # 末尾の空行はブロック外
            j -= 1
        return i, j, ind + 2
    raise KeyError(task_id)


def _set_field(lines, start, end, ind, key, value) -> int:
    """ブロック内の 'key: ...' を置き換える。無ければ status の次に挿入。挿入した行数を返す。"""
    pat = re.compile(r"^" + " " * ind + re.escape(key) + r":(\s.*)?$")
    for k in range(start + 1, end):
        if pat.match(lines[k]):
            lines[k] = f"{' ' * ind}{key}: {value}"
            # 値が複数行だったときは、続きの行を消す。同じ深さの「- 」も YAML リストの項目になる。
            j = k + 1
            while j < end:
                next_line = lines[j] if lines[j].strip() else next((x for x in lines[j + 1:end] if x.strip()), None)
                if next_line is None:
                    break
                content = next_line.lstrip()
                depth = len(next_line) - len(content)
                if depth < ind or (depth == ind and not re.match(r"^-(?:\s|$)", content)):
                    break
                j += 1
            del lines[k + 1:j]
            return k + 1 - j
    at = next((k + 1 for k in range(start + 1, end) if lines[k].startswith(" " * ind + "status:")), end)
    lines.insert(at, f"{' ' * ind}{key}: {value}")
    return 1


def _del_field(lines, start, end, ind, key) -> int:
    """ブロック内の 'key: ...' の行を消す。消した行数を負の数で返す。"""
    pat = re.compile(r"^" + " " * ind + re.escape(key) + r":(\s.*)?$")
    for k in range(start + 1, end):
        if pat.match(lines[k]):
            del lines[k]
            return -1
    return 0


def _log_range(lines, start, end, ind):
    """log: 行の位置・リスト要素のインデント・要素の終わり（排他）を返す。無ければ None。"""
    pat = re.compile(r"^" + " " * ind + r"log:\s*(\[\])?\s*$")
    for k in range(start + 1, end):
        if pat.match(lines[k]):
            j, item_ind = k + 1, None
            while j < end:
                l = lines[j]
                cur = len(l) - len(l.lstrip())
                if l.strip() and not (cur > ind or (cur == ind and l.lstrip().startswith("- "))):
                    break
                if item_ind is None and l.lstrip().startswith("- "):
                    item_ind = cur
                j += 1
            while j > k + 1 and not lines[j - 1].strip():
                j -= 1
            return k, (item_ind if item_ind is not None else ind + 2), j
    return None


def _log_append(lines, start, end, ind, date, note, req=None):
    item = f"- {{date: {date}, note: {_yaml_str(note)}" + (f', req: "{req}"' if req else "") + "}"   # req: tools/request_ids.py
    r = _log_range(lines, start, end, ind)
    if r is None:
        lines[end:end] = [f"{' ' * ind}log:", f"{' ' * (ind + 2)}{item}"]
        return
    k, item_ind, j = r
    lines[k] = f"{' ' * ind}log:"
    lines.insert(j, " " * item_ind + item)


def _log_pop_board(lines, start, end, ind) -> bool:
    """直近のログがボード操作なら1件消す（元に戻す用）。"""
    r = _log_range(lines, start, end, ind)
    if r and r[2] - 1 > r[0] and BOARD_TAG in lines[r[2] - 1] and lines[r[2] - 1].lstrip().startswith("- {date:"):
        del lines[r[2] - 1]
        return True
    return False


_UNDO: dict[str, tuple[Path, str | None, str] | list[tuple[Path, str | None, str]]] = {}


def _replace_task_file(path: Path, content: str) -> None:
    """チェックが読んでいるファイルに、完成した内容を一度に反映する。"""
    import stat
    from tempfile import NamedTemporaryFile

    path = path.resolve()
    mode = stat.S_IMODE(path.stat().st_mode) if path.exists() else None
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, prefix=".task-edit-", delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(content)
            stream.close()
            if mode is not None:
                temp.chmod(mode)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def _write_file_updates(updates: list[tuple[Path, str | None, str | None]]) -> None:
    """Write related files, restoring earlier writes if an operation fails."""
    written = []
    try:
        for path, before, after in updates:
            if after is None:
                path.unlink()
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                _replace_task_file(path, after)
            written.append((path, before))
    except OSError:
        for path, before in reversed(written):
            if before is None:
                path.unlink()
            else:
                _replace_task_file(path, before)
        raise


def undo(token: str, fallback: dict | None = None) -> dict:
    """直前の set_status を取り消す。その後にファイルが変わっていなければ、書き換え前の内容に完全に戻す。"""
    hit = _UNDO.pop(token, None)
    if isinstance(hit, list):
        if all(path.exists() and path.read_text(encoding="utf-8") == after for path, _, after in hit):
            try:
                _write_file_updates([(path, after, before) for path, before, after in hit])
            except OSError:
                _UNDO[token] = hit
                raise
            return {"id": token.split(":")[0], "restored": "exact"}
        raise RuntimeError("元に戻せませんでした（その後にファイルが変更されています）")
    if hit and hit[0].exists() and hit[0].read_text(encoding="utf-8") == hit[2]:
        if hit[1] is None:
            hit[0].unlink()
        else:
            _replace_task_file(hit[0], hit[1])
        return {"id": token.split(":")[0], "restored": "exact"}
    if fallback:  # サーバー再起動後や、間に別の編集があった場合は項目単位で戻す
        set_status(fallback["id"], fallback["status"], revert=fallback)
        return {"id": fallback["id"], "restored": "fields"}
    raise RuntimeError("元に戻せませんでした（その後にファイルが変更されています）")


def set_status(task_id: str, status: str, note: str = "", waiting_for: str | None = None,
               revert: dict | None = None, req_marker: str | None = None, next_up: bool = False) -> dict:
    """タスクの status を書き換える。コメントや書式は保ったまま、該当行だけ直す。
    revert={last_touched, waiting_for} のときは「元に戻す」: 直前のボード操作ログを消して値を戻す。"""
    if status not in STATUSES:
        raise ValueError(f"status 不正: {status}")
    target = next((p for p in load_projects() if any(t.get("id") == task_id for t in p["tasks"])), None)
    if not target:
        raise KeyError(f"タスクが見つからない: {task_id}")
    path = PROJECTS / target["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    old = next(t for t in target["tasks"] if t.get("id") == task_id)
    today = dt.date.today().isoformat()
    e += _set_field(lines, s, e, ind, "status", status)
    # The pick for the board's "next" column only means something while the task is todo
    if status == "todo" and next_up:
        e += _set_field(lines, s, e, ind, "next_up", "true")
    elif old.get("next_up") is not None and status != old.get("status"):
        e += _del_field(lines, s, e, ind, "next_up")
    if revert is not None:
        if revert.get("last_touched"):
            e += _set_field(lines, s, e, ind, "last_touched", revert["last_touched"])
        if revert.get("waiting_for") is not None:
            e += _set_field(lines, s, e, ind, "waiting_for", _yaml_str(revert["waiting_for"]))
        _log_pop_board(lines, s, e, ind)
    else:
        e += _set_field(lines, s, e, ind, "last_touched", today)
        if waiting_for is not None:
            e += _set_field(lines, s, e, ind, "waiting_for", _yaml_str(waiting_for))
        if status == "waiting" and old.get("status") != "waiting":
            e += _set_field(lines, s, e, ind, "waiting_since", today)  # 待ち日数・催促の基準日
        msg = f"{BOARD_TAG} {STATUS_JA.get(old.get('status'), old.get('status'))} → {STATUS_JA[status]}"
        if note:
            msg += f"（{note}）"
        _log_append(lines, s, e, ind, today, msg, req_marker)
    after = "\n".join(lines)
    # 書いた結果が正しく読めるか・意図どおりかを確かめてから保存する
    doc = yaml.safe_load(after)
    got = next(t for t in doc["tasks"] if t.get("id") == task_id)
    if got.get("status") != status:
        raise RuntimeError("書き換えの検証に失敗（status が一致しない）")
    _replace_task_file(path, after)
    token = f"{task_id}:{dt.datetime.now().timestamp()}"
    _UNDO[token] = (path, before, after)
    import contextlib
    import io
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        ok = check() == 0
    if not ok:
        _replace_task_file(path, before)
        raise RuntimeError("check NG のため取り消した:\n" + buf.getvalue())
    return {"id": task_id, "from": old.get("status"), "to": status, "undo": token,
            "prev": {"last_touched": str(old.get("last_touched") or ""), "waiting_for": old.get("waiting_for") or ""}}


# ---------- 時間割の編集（Webアプリのタイムラインから） ----------
DAILY_TEMPLATE = """# {title}

> 計画: 画面で作成 / 朝の確認: 未

## 今日のゴール

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|

## ⚠ 注意

## 変更履歴

## メモ

## 棚卸
（終業時 /review で記入）
"""


def _cell(v) -> str:
    v = str(v or "").replace("|", "／").replace("\n", " ").strip()
    return v or "-"


def _daily_edit_text(d: dt.date, before: str | None, blocks: list[dict], change: str, via: str = "画面で") -> str:
    """Render an edited timetable and preserve the rest of the daily entry."""
    if before is None:
        before_text = DAILY_TEMPLATE.format(title=f"{d.isoformat()}({WEEKDAYS_JA[d.weekday()]})")
    else:
        before_text = before
    rows = []
    for b in sorted(blocks, key=lambda b: (hm(b["start"]), hm(b["end"]))):
        s_, e_ = hm(b["start"]), hm(b["end"])
        if not (0 <= s_ < e_ <= 24 * 60):
            raise ValueError(f"時間が不正: {b['start']}-{b['end']}")
        if not str(b.get("title") or "").strip():
            raise ValueError("内容が空のブロックがある")
        rows.append(f"| {fmt(s_)}-{fmt(e_)} | {_cell(b['title'])} | {_cell(b.get('task'))} | {_cell(b.get('action'))} |")
    lines = before_text.split("\n")

    def section(name):
        st = next((i for i, l in enumerate(lines) if l.strip() == f"## {name}"), None)
        if st is None:
            return None, None
        en = next((i for i in range(st + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
        return st, en

    st, en = section("時間割")
    if st is None:  # 節が無ければゴールの後ろ（無ければ末尾）に作る
        at = section("⚠ 注意")[0] or len(lines)
        lines[at:at] = ["## 時間割", "| 時間 | 内容 | タスク | 一手 |", "|---|---|---|---|", ""]
        st, en = section("時間割")
    tbl = [i for i in range(st + 1, en) if lines[i].lstrip().startswith("|")]
    header = ["| 時間 | 内容 | タスク | 一手 |", "|---|---|---|---|"]
    if len(tbl) >= 2 and re.fullmatch(r"\s*\|[ |:\-]+", lines[tbl[1]]):
        lines[tbl[0] + 2: tbl[-1] + 1] = rows
    elif tbl:
        lines[tbl[0]: tbl[-1] + 1] = [*header, *rows]
    else:
        lines[st + 1: st + 1] = [*header, *rows]
    if change:
        now = dt.datetime.now().strftime("%H:%M")
        cs, ce = section("変更履歴")
        if cs is None:
            at = section("メモ")[0] or section("棚卸")[0] or len(lines)
            lines[at:at] = ["## 変更履歴", "", ""]
            cs, ce = section("変更履歴")
        items = [i for i in range(cs + 1, ce) if lines[i].startswith("- ")]
        for i in items:  # 「- （…）」の書きかけ見本は消す
            if lines[i].startswith("- （"):
                lines[i] = None
        lines = [l for l in lines if l is not None]
        cs, ce = section("変更履歴")
        items = [i for i in range(cs + 1, ce) if lines[i].startswith("- ")]
        lines.insert((items[-1] + 1) if items else cs + 1, f"- {now} {via}{change}")
    after = "\n".join(lines)
    if len(parse_daily_text(after)["blocks"]) != len(rows):
        raise RuntimeError("書き換えの検証に失敗（時間割の行数が一致しない）")
    return after


def save_daily(date: str, blocks: list[dict], change: str = "", via: str = "画面で") -> dict:
    """Save the revised timetable and return its undo token."""
    d = to_date(date)
    path = DATA / "daily" / f"{d.isoformat()}.md"
    before = _daily_text(d)
    after = _daily_edit_text(d, before, blocks, change, via)
    path.parent.mkdir(parents=True, exist_ok=True)
    _replace_task_file(path, after)
    token = f"daily-{d}:{dt.datetime.now().timestamp()}"
    _UNDO[token] = (path, before, after)
    return {"date": d.isoformat(), "undo": token, "blocks": len(blocks)}


_SKIP_BLOCK_RE = re.compile(r"🗓|📝|不参加|昼休み|空き")


def _block_fits(task_id: str, title: str, have: list[str]) -> bool:
    """その枠が、記録したタスクの予定の枠か（tools/plan_actual.py の block_projects と同じ規則）。
    同じ大枠のタスクの枠・題に大枠の名前がある枠・大枠の決まっていない 🎯・💬 の作業の枠なら付ける。私用・別の大枠の枠には付けない。"""
    import plan_actual
    projects = load_projects()
    proj_of = {t["id"]: p["id"] for p in projects for t in p["tasks"] if t.get("id")}
    if task_id not in proj_of:
        return False
    ps = plan_actual.block_projects(title, ", ".join(have), proj_of, projects)
    return proj_of[task_id] in ps or plan_actual.ANY in ps


def link_now_block(task_id: str, now: dt.datetime | None = None) -> str | None:
    """作業の記録（tasks.py worklog）から: 今の時刻の時間割の枠に、そのタスクを実績として付ける。
    予定どおりの作業をしていたときだけ付ける（_block_fits）。私用・別の大枠の枠は予定のまま残す（実績は今日タブの右側とふりかえりに出る）。
    会議・棚卸・昼休み・空きの枠は除く。記号の無い枠は 🎯 にする。別のタスクが付いていれば並べる（実績は等分）。
    付けたら変更履歴の文を返す。付けなかったら None。"""
    now = now or dt.datetime.now()
    path = DATA / "daily" / f"{now.date().isoformat()}.md"
    if not path.exists():
        return None
    blocks = parse_daily(path)["blocks"]
    m = now.hour * 60 + now.minute
    bi = next((i for i, b in enumerate(blocks) if hm(b["start"]) <= m < hm(b["end"])
               and not _SKIP_BLOCK_RE.search(b["title"] or "")), None)
    if bi is None:
        return None
    b = blocks[bi]
    have = re.findall(r"[A-Z][A-Z0-9]*-\d+", b.get("task") or "")
    if task_id in have or not _block_fits(task_id, b["title"] or "", have):
        return None
    title = b["title"] if re.match(r"^(🎯|💬)", b["title"]) else f"🎯 {b['title']}"
    if not have:
        _, t = _task_and_project(task_id)
        blocks[bi] = {**b, "title": title, "task": task_id, "action": b.get("action") or t.get("next_action")}
    else:
        blocks[bi] = {**b, "title": title, "task": ", ".join([*have, task_id])}
    body = re.sub(r"^(🎯|💬)\s*", "", b["title"])
    label = f"{b['start']}–{b['end']}「{body}」"
    change = f"{label}に {task_id} を付けた（作業の記録から）"
    save_daily(now.date().isoformat(), blocks, change, via="")
    return change
