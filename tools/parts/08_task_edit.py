# tasks.py の一部: タスクの編集・追加・催促。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- タスクの編集・追加・催促（Webアプリから） ----------
SCREEN_TAG = "[画面]"
FIELD_JA = {"assignee": "担当", "title": "タイトル", "due": "期限", "priority": "優先度", "estimate_h": "見積",
            "next_action": "次の一手", "waiting_for": "待ち", "due_type": "期限の種類", "next_up": "次にやる"}
INBOX_NEXT = "期限と次の一手を決める（棚卸で整理）"


def _num(v):
    if v in (None, ""):
        return None
    f = float(v)
    if not 0 <= f <= 999:
        raise ValueError(f"見積が不正: {v}")
    return int(f) if f == int(f) else round(f, 2)


def _one_line(v) -> str:
    return " ".join(str(v or "").split())


def _save_checked(path: Path, before: str, after: str, token_id: str) -> str:
    """YAML として読めることを確かめて保存 → check。NG なら元に戻す。元に戻す用のトークンを返す。"""
    yaml.safe_load(after)
    _replace_task_file(path, after)
    import contextlib
    import io
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        ok = check() == 0
    if not ok:
        _replace_task_file(path, before)
        raise RuntimeError("check NG のため取り消した:\n" + buf.getvalue())
    token = f"{token_id}:{dt.datetime.now().timestamp()}"
    _UNDO[token] = (path, before, after)
    return token


def update_task(task_id: str, fields: dict, req_marker: str | None = None) -> dict:
    """タイトル・期限・優先度・見積・次の一手・待ちの内容を書き換える。変えた点は log に `[画面] …` で残す。"""
    p, old = _task_and_project(task_id)
    path = PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    changes, expect = [], {}
    for key in FIELD_JA:
        if key not in fields:
            continue
        v = fields[key]
        if key == "assignee":
            if not isinstance(v, str) or len(v) > 100:
                raise ValueError("担当は100文字以内で指定してください")
            v, o = _one_line(v), _one_line(old.get(key))
            if v == o:
                continue
            out = _yaml_str(v)
            changes.append(f"担当 {o or '未設定'} → {v or '未設定'}")
        elif key in ("title", "next_action", "waiting_for"):
            v, o = _one_line(v), _one_line(old.get(key))
            if key != "waiting_for" and not v:
                raise ValueError(f"{FIELD_JA[key]}が空")
            if v == o:
                continue
            out = _yaml_str(v)
            changes.append(f"{FIELD_JA[key]}を変更" + (f"（旧: {o[:40]}{'…' if len(o) > 40 else ''}）" if o else ""))
        elif key == "due":
            v, o = to_date(v), to_date(old.get("due"))
            if v == o:
                continue
            out = v.isoformat() if v else "null"
            changes.append(f"期限 {o or 'なし'} → {v or 'なし'}")
        elif key == "due_type":   # "target" = a self-set aim; absent = a promise (tools/overdue.py)
            v = "target" if v in ("target", True) else None
            o = "target" if old.get("due_type") == "target" else None
            if v == o:
                continue
            e += _set_field(lines, s, e, ind, key, v) if v else _del_field(lines, s, e, ind, key)
            changes.append("期限を目安に" if v else "期限を約束に")
            expect[key] = v
            continue
        elif key == "next_up":   # picked for the "next" column of the board; absent = backlog
            v = True if v is True else None
            if v == (True if old.get("next_up") is True else None):
                continue
            e += _set_field(lines, s, e, ind, key, "true") if v else _del_field(lines, s, e, ind, key)
            changes.append("「次にやる」に入れた" if v else "バックログに戻した")
            expect[key] = v
            continue
        elif key == "priority":
            o = old.get("priority")
            if v not in PRIORITIES:
                raise ValueError(f"priority 不正: {v}")
            if v == (o or "mid"):      # no priority is shown as mid, and the edit dialog always sends the one it shows
                continue
            out = v
            changes.append(f"優先度 {o or 'なし'} → {v}")
        else:
            v, o = _num(v), _num(old.get("estimate_h"))
            if v == o:
                continue
            out = str(v) if v is not None else "null"
            if old.get("estimate_orig_h") is None and (o is not None or v is not None):
                e += _set_field(lines, s, e, ind, "estimate_orig_h", str(o if o is not None else v))  # 見積と実績の比較用
            changes.append(f"見積 {f'{o}h' if o is not None else 'なし'} → {f'{v}h' if v is not None else 'なし'}")
        e += _set_field(lines, s, e, ind, key, out)
        expect[key] = v
    if not changes:
        return {"id": task_id, "changed": []}
    if old.get("inbox") and expect.get("next_action"):
        e += _del_field(lines, s, e, ind, "inbox")
        changes.append("未整理を解除")
    _log_append(lines, s, e, ind, dt.date.today().isoformat(), f"{SCREEN_TAG} " + "、".join(changes), req_marker)
    after = "\n".join(lines)
    got = next(t for t in yaml.safe_load(after)["tasks"] if t.get("id") == task_id)
    for key, v in expect.items():
        g = to_date(got.get(key)) if key == "due" else got.get(key) if key in ("due_type", "next_up") else _num(got.get(key)) if key == "estimate_h" else \
            got.get(key) if key == "priority" else _one_line(got.get(key))
        if g != v:
            raise RuntimeError(f"書き換えの検証に失敗（{key} が一致しない）")
    return {"id": task_id, "changed": changes, "undo": _save_checked(path, before, after, task_id)}


def _task_slot(lines: list[str]) -> tuple[int, str]:
    """Where a new task goes: the line after the last task, and the indent of `- id:`. Adds `tasks:` when it is missing."""
    ti = next((i for i, l in enumerate(lines) if re.match(r"^tasks:\s*(\[\s*\])?\s*(#.*)?$", l)), None)
    if ti is None:
        lines += ["tasks:"] if not lines[-1].strip() else ["", "tasks:"]
        ti = len(lines) - 1
    lines[ti] = re.sub(r"^tasks:\s*\[\s*\]", "tasks:", lines[ti])
    j = ti + 1  # the end of the tasks section, before the next top-level key
    while j < len(lines) and not (lines[j].strip() and not lines[j].lstrip().startswith("#")
                                  and not lines[j].startswith((" ", "-"))):
        j += 1
    while j > ti + 1 and not lines[j - 1].strip():
        j -= 1
    m = next((x for x in (re.match(r"^(\s*)- id:", l) for l in lines[ti + 1:j]) if x), None)
    a = " " * (len(m.group(1)) if m else 2)
    return j, a


def _meeting_note(meeting):
    if not isinstance(meeting, dict) or not all(isinstance(meeting.get(k), str) and _one_line(meeting[k])
                                                for k in ("date", "name", "note")):
        raise ValueError("会議日・会議名・記録が必要です")
    day = dt.date.fromisoformat(meeting["date"])
    name, note = _one_line(meeting["name"]), _one_line(meeting["note"])
    if day.isoformat() != meeting["date"] or len(name) > 120 or len(note) > 1000 or "｜" in name:
        raise ValueError("会議日・会議名・記録を確認してください")
    return f"[会議] {day} {name}｜{note}"


def _record_meeting(req, req_marker):
    tid = req["id"]
    project, task = _task_and_project(tid)
    if task["title"] != req.get("title"):
        raise ValueError("タスク名が変更されています。会議の記録先を確認してください")
    note = _meeting_note(req.get("meeting"))
    if any(row.get("note") == note for row in task.get("log") or []):
        return {"id": tid, "duplicate": True}
    path = PROJECTS / project["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    start, end, ind = _find_task_block(lines, tid)
    _log_append(lines, start, end, ind, dt.date.today().isoformat(), note, req_marker)
    after = "\n".join(lines)
    saved = next(t for t in yaml.safe_load(after)["tasks"] if t["id"] == tid)
    if saved["log"][-1]["note"] != note:
        raise RuntimeError("Meeting log verification failed")
    return {"id": tid, "undo": _save_checked(path, before, after, tid)}


def add_task(req: dict, req_marker: str | None = None) -> dict:
    """大枠の tasks の末尾にタスクを足す。次の一手が空なら「未整理（inbox）」として入れ、棚卸で整理する。"""
    pid = req.get("project")
    p = next((x for x in load_projects() if x.get("id") == pid), None)
    if not p:
        raise KeyError(f"大枠が見つからない: {pid}")
    title = _one_line(req.get("title"))
    if not title:
        raise ValueError("タイトルが空")
    pri = req.get("priority") or "mid"
    if pri not in PRIORITIES:
        raise ValueError(f"priority 不正: {pri}")
    due, est, na = to_date(req.get("due")), _num(req.get("estimate_h")), _one_line(req.get("next_action"))
    inbox = not na
    tid, today = next_id(pid), dt.date.today().isoformat()
    path = PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    j, a = _task_slot(lines)
    b = a + "  "
    block = [f"{a}- id: {tid}", f"{b}title: {_yaml_str(title)}", f"{b}status: todo", f"{b}priority: {pri}"]
    import json
    if "assignee" in req:
        if not isinstance(req["assignee"], str) or len(req["assignee"]) > 100:
            raise ValueError("担当は100文字以内で指定してください")
        if _one_line(req["assignee"]):
            block.append(f"{b}assignee: {_yaml_str(_one_line(req['assignee']))}")
    kind = req.get("kind") or ("deadline" if due else None)
    if kind:
        if kind not in KINDS:
            raise ValueError(f"kind 不正: {kind}")
        block.append(f"{b}kind: {kind}")
    if req.get("parent"):
        if not any(t.get("id") == req["parent"] for t in p["tasks"]):
            raise ValueError(f"親タスクが同じ大枠にない: {req['parent']}")
        block.append(f"{b}parent: {req['parent']}")
    block += [f"{b}due: {due.isoformat() if due else 'null'}", f"{b}estimate_h: {est if est is not None else 'null'}"]
    if due and req.get("due_type") == "target":
        block.append(f"{b}due_type: target")
    if est is not None:
        block.append(f"{b}estimate_orig_h: {est}")
    block += [f"{b}requirements: []", f"{b}people: {json.dumps(list(req.get('people') or []), ensure_ascii=False)}",
              f"{b}links: {json.dumps(list(req.get('links') or []), ensure_ascii=False)}",
              f"{b}next_action: {_yaml_str(na or INBOX_NEXT)}", f'{b}waiting_for: ""', f"{b}last_touched: {today}"]
    if inbox:
        block.append(f"{b}inbox: true")
    note = req.get("note") or f"{SCREEN_TAG} タスクを追加" + ("（未整理。棚卸で期限・次の一手を決める）" if inbox else "")
    block += [f"{b}log:", f"{b}  - {{date: {today}, note: {_yaml_str(note)}" + (f', req: "{req_marker}"' if req_marker else "") + "}"]
    if "meeting" in req:
        block.append(f"{b}  - {{date: {today}, note: {_yaml_str(_meeting_note(req['meeting']))}}}")
    lines[j:j] = ([""] if lines[j - 1].strip() and not lines[j - 1].startswith("tasks:") else []) + block
    after = "\n".join(lines)
    if not after.endswith("\n"):
        after += "\n"
    got = next((t for t in yaml.safe_load(after)["tasks"] if t.get("id") == tid), None)
    if not got or got.get("title") != title:
        raise RuntimeError("書き換えの検証に失敗（追加したタスクが読めない）")
    return {"id": tid, "project": pid, "inbox": inbox, "undo": _save_checked(path, before, after, tid)}


def waiting_info(t: dict, day: dt.date, hol: set, profile: dict | None = None) -> dict | None:
    """待ちタスクの「待ち日数」「最後の催促」「催促候補か」。基準は waiting_since（無ければ last_touched）。"""
    if t.get("status") != "waiting":
        return None
    since = to_date(t.get("waiting_since")) or to_date(t.get("last_touched"))
    nud = to_date(t.get("last_nudged"))
    if nud and since and nud < since:
        nud = None
    base = nud or since
    limit = int((profile if profile is not None else load_profile()).get("nudge_days", 3))
    quiet = business_days_between(base, day, hol) if base else None
    return {"since": since, "days": business_days_between(since, day, hol) if since else None,
            "nudged": nud, "nudge": quiet is not None and quiet >= limit}


def nudge_task(task_id: str, req_marker: str | None = None) -> dict:
    """催促したことを記録する（last_nudged と log）。"""
    p, old = _task_and_project(task_id)
    if old.get("status") != "waiting":
        raise ValueError(f"{task_id} は待ちではない")
    path = PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    today = dt.date.today().isoformat()
    e += _set_field(lines, s, e, ind, "last_nudged", today)
    who = "、".join(old.get("people") or [])
    _log_append(lines, s, e, ind, today, f"{SCREEN_TAG} 催促した" + (f"（{who}）" if who else ""), req_marker)
    return {"id": task_id, "undo": _save_checked(path, before, "\n".join(lines), task_id)}


WORK_TAG = "[作業]"


def _set_block(lines, start, end, ind, key, text) -> int:
    """'key: |' のブロック表記で複数行の文字列を書く（resume_note 用）。増えた行数を返す。"""
    body = [l.rstrip() for l in str(text).strip("\n").split("\n")]
    n = _set_field(lines, start, end, ind, key, "|")
    k = next(i for i in range(start + 1, end + n) if lines[i].startswith(" " * ind + key + ":"))
    lines[k + 1:k + 1] = [(" " * (ind + 2) + l) if l else "" for l in body]
    return n + len(body)


def work_start(task_id: str) -> dict:
    """画面の「作業開始」: 未着手なら進行中にし、最終更新を今日にする（log は残さない。記録は作業の終わりに）。"""
    p, old = _task_and_project(task_id)
    path = PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    today = dt.date.today().isoformat()
    if old.get("status") == "todo":
        e += _set_field(lines, s, e, ind, "status", "doing")
        _log_append(lines, s, e, ind, today, f"{WORK_TAG} 作業開始（未着手 → 進行中）")
        s, e, ind = _find_task_block(lines, task_id)
    e += _set_field(lines, s, e, ind, "last_touched", today)
    after = "\n".join(lines)
    if after == before:
        return {"id": task_id}
    return {"id": task_id, "undo": _save_checked(path, before, after, task_id)}


def worklog_guidance() -> str:
    if (load_profile().get("preferences") or {}).get("auto_worklog") is not True:
        return ""
    from shlex import quote
    command = f"BRIDGE_HOME={quote(str(ROOT))} python3 {quote(str(APP / 'tools' / 'tasks.py'))} worklog"
    achieve = command.removesuffix("worklog") + "achieve"
    return ("DayShirube の作業ログ自動記録はオンです。本人が継続的に許可しています。今の依頼で残すべき作業、決定、改善案や再開の手がかりがあれば、"
            "区切りや返信の前に、本人の確認やボタン操作を待たず、新しく進んだ内容だけを短く記録してください。"
            f"対象のタスクが明らかなら `{command} <ID> --log \"要点\"` を実行し、"
            "次の一手や再開メモが変わったときだけ `--next` や `--resume` を付けてください。"
            "あとの作業でも守る方針・仕様を本人が決めたときは、同じコマンドに `--decision \"決めたことを1文で\" --why \"理由\"` を付けてください"
            "（1回に1つ。AI の提案、未決定のこと、一度きりの段取りは付けない）。似た前の決定が表示されたら、無効になるものを案内のコマンドで置き換えてください。"
            "タスクに登録していなかった仕事が「〇〇ができた」と言えるところまで終わったら、"
            f"`{achieve} <関係するタスクの ID か大枠> \"できたこと\" --log \"何がどう変わったか\"` で実績を1枚積んでください（ボードの「実績」に「登録なし」と出ます）。"
            "1つの会話で原則1枚です。タスクの次の一手を進めただけのもの、途中のもの、質問・調査・小さな直しだけのものは積まず、続きは同じ実績の ID に worklog で足してください。"
            "対象のタスクが判別できなければ記録を見送ってください。メモ帳への保存やログのためだけのタスク作成は不要です。"
            "同じ内容は繰り返さないでください。本人が記録しないよう指定した内容や秘密の値は含めず、"
            "記録案のプレビューを明示的に求められた場合はその操作に従ってください。")


def worklog_lock():
    from file_lock import exclusive
    return exclusive(GEN / "worklog.lock")


def work_log(task_id: str, req: dict) -> dict:
    import ai_history
    ctx = ai_history.context_for(ROOT)
    if ctx is None:
        raise ValueError("記録しない指定があるため、作業ログを保存しません")
    with ai_history.operation(ROOT, "worklog", task_id, ctx):
        return _save_work_log(task_id, req)


def _save_work_log(task_id: str, req: dict) -> dict:
    """作業の終わりの記録（チャットの作業メモから）: log に `[作業] …`、次の一手・再開メモ・最終更新を書き換える。"""
    p, old = _task_and_project(task_id)
    note = _one_line(req.get("log"))
    if not note:
        raise ValueError("作業の記録（log）が空")
    path = PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    today = dt.date.today().isoformat()
    na = _one_line(req.get("next_action"))
    if na and na != _one_line(old.get("next_action")):
        e += _set_field(lines, s, e, ind, "next_action", _yaml_str(na))
    rn = str(req.get("resume_note") or "").strip()
    if rn:
        e += _set_block(lines, s, e, ind, "resume_note", rn)
    e += _set_field(lines, s, e, ind, "last_touched", today)
    _log_append(lines, s, e, ind, today, f"{WORK_TAG} {note}")
    after = "\n".join(lines)
    got = next(t for t in yaml.safe_load(after)["tasks"] if t.get("id") == task_id)
    if na and _one_line(got.get("next_action")) != na:
        raise RuntimeError("書き換えの検証に失敗（next_action）")
    if rn and str(got.get("resume_note") or "").strip() != rn:
        raise RuntimeError("書き換えの検証に失敗（resume_note）")
    return {"id": task_id, "undo": _save_checked(path, before, after, task_id)}


def worklog_cli(args: list[str]) -> int:
    if not args or args[0].startswith("-"):
        print('使い方: tasks.py worklog <ID> --log "やったこと" [--next "次の一手"] [--resume "再開メモ"] [--decision "決めたこと" [--why "理由"] [--replaces D-012]]')
        return 1
    task_id = args[0]
    options = {k: args[args.index(f"--{k}") + 1] for k in ("log", "next", "resume")
               if f"--{k}" in args and args.index(f"--{k}") + 1 < len(args)}
    note = _one_line(options.get("log"))
    if not note:
        print("作業の記録（log）が空です")
        return 1
    next_action = _one_line(options.get("next"))
    resume = (options.get("resume") or "").replace("\\n", "\n").strip()
    with worklog_lock():
        try:
            project, _ = _task_and_project(task_id)
            work_log(task_id, {"log": note, "next_action": next_action, "resume_note": resume})
        except Exception as ex:
            print(f"ログ保存: 失敗（{ex}）", file=sys.stderr)
            return 1
        fields = ["log に [作業] …", *(["次の一手"] if next_action else []),
                  *(["再開メモ"] if resume else []), "最終更新"]
        print(f"ログ保存: {task_id} に記録しました（{'・'.join(fields)}）")
        if "--decision" in args:
            try:
                print(decision_add(task_id, args, _option(args, "--decision")))
            except Exception as ex:
                print(f"決定: 台帳に残せませんでした（{ex}）。ログは保存済みなので、`{decision_command()} add {task_id} \"決めたこと\"` だけをやり直す")
        try:
            linked = link_now_block(task_id)
            if linked:
                print(f"時間割: {linked}")
        except Exception as ex:
            print(f"時間割: 枠に付けられませんでした（{ex}）")
        try:
            build_app()
            print("画面用データ: 更新済み")
        except Exception as ex:
            print(f"画面用データ: 更新失敗（{ex}）")
        try:
            results = sync_folders(dt.date.today(), project=project["id"])
            labels = {"updated": "更新", "skipped": "対象外", "deferred": "保留", "failed": "失敗"}
            counts = [f"{count}件{label}" for status, label in labels.items()
                      if (count := sum(r.status == status for r in results))]
            print(f"フォルダ同期: {'・'.join(counts) or '対象なし'}")
            for result in results:
                if result.status != "updated":
                    print(f"  {labels[result.status]}: {result.target}（{result.detail}）")
        except Exception as ex:
            print(f"フォルダ同期: 失敗（{ex}）")
        status, detail = git_backup_result(f"作業: {task_id} の作業を記録")
        labels = {"committed": "コミット済み", "unchanged": "変更なし", "skipped": "対象外",
                  "deferred": "保留", "failed": "失敗"}
        print(f"Git バックアップ: {labels[status]}" + ("" if status == "unchanged" else f"（{detail}）"))
    return 0


def task_action(req: dict) -> dict:
    act = req.get("action")
    req_marker = None
    if act in ("add", "update", "triage", "meeting", "assignee", "status") and req.get("request_id") is not None:   # resend-safe (tools/request_ids.py); caller holds worklog_lock
        import request_ids
        if not request_ids.valid(req["request_id"]):
            raise ValueError("request_id が不正です")
        if act == "triage":   # finish only the tasks a lost or crashed earlier send did not reach
            skip = request_ids.marked(load_projects(), req)
            return overdue_apply(req.get("items"), request_ids.marker(req), skip)
        done = request_ids.replay(req, load_projects())
        if done:
            return done
        req_marker = request_ids.marker(req)
    if act in ("assignee", "status"):
        _, task = _task_and_project(req["id"])
        current = task.get(act) or ""
        target = req.get("to")
        if task["title"] != req.get("title") or current != req.get("from") or current == target:
            raise ValueError("タスクの内容が変わりました。変更前の値を確認してください")
        if act == "assignee":
            if not isinstance(target, str) or not _one_line(target):
                raise ValueError("担当を指定してください")
            return update_task(req["id"], {"assignee": target}, req_marker)
        allowed = ("doing",) if current in ("done", "dropped") else ("done", "dropped", "doing")
        if target not in allowed:
            raise ValueError("状態の変更先を確認してください")
        return set_status(req["id"], target, req_marker=req_marker)
    if act == "meeting":
        return _record_meeting(req, req_marker)
    if act == "work_start":
        return work_start(req["id"])
    if act == "work_log":
        return work_log(req["id"], req)
    if act == "update":
        if "expected_due" in req:
            _, task = _task_and_project(req["id"])
            if str(task.get("due") or "") != str(req["expected_due"] or ""):
                raise ValueError("期限が変わりました。タスクを確認してください")
        return update_task(req["id"], req.get("fields") or {}, req_marker)
    if act == "add":
        if req.get("check_duplicate"):
            project = next((p for p in load_projects() if p.get("id") == req.get("project")), {})
            title = _one_line(req.get("title"))
            if any(_one_line(t.get("title")) == title for t in project.get("tasks") or []):
                raise ValueError("同じ名前のタスクがあります。ボードで確認してください")
        return add_task(req, req_marker)
    if act == "nudge":
        return nudge_task(req["id"])
    if act == "triage":   # parts/32_overdue.py
        return overdue_apply(req.get("items"))
    if act == "backlog":   # parts/45_backlog.py
        return backlog_apply(req.get("items"))
    raise ValueError(f"不明な操作: {act}")
