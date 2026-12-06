# チケット管理パックのサーバーの処理（data/jira.yaml）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- チケット（data/jira.yaml） ----------
JIRA_FILE = DATA / "jira.yaml"
JIRA_STATES = {"draft": "下書き", "open": "発行済み", "resolved": "完了済み"}
TICKET_KEY_RE = re.compile(r"[A-Za-z\d][A-Za-z\d_.-]*")
JIRA_TAG = "[チケット]"
JIRA_HEADER = """# チケット管理。タスク1つ = チケット1つ（task にタスクIDを書く）。
# state: draft（下書き・未発行） / open（発行済み。key あり） / resolved（完了済み）
"""
JIRA_DEFAULT_SETTINGS = {
    "browse_url": "",  # 末尾にキーを付けてリンクにする
    "projects": [],
    "description_format": "markdown",
    "headings": {"background": "Background", "details": "Details", "deliverables": "Deliverables"},
}


def load_jira() -> dict:
    doc = (yaml.safe_load(JIRA_FILE.read_text(encoding="utf-8")) or {}) if JIRA_FILE.exists() else {}
    settings = doc.get("settings") or {}
    tickets = doc.get("tickets") or []
    st = {**JIRA_DEFAULT_SETTINGS, **settings}
    if "description_format" not in settings and (tickets or settings.get("projects") or settings.get("browse_url")):
        st["description_format"] = "jira_wiki"
    st["headings"] = {**JIRA_DEFAULT_SETTINGS["headings"], **(st.get("headings") or {})}
    return {"settings": st, "tickets": tickets}


class _JiraDumper(yaml.SafeDumper):
    pass


def _jira_str(d, s):
    return d.represent_scalar("tag:yaml.org,2002:str", s, style="|" if "\n" in s else None)


_JiraDumper.add_representer(str, _jira_str)
_JIRA_ORDER = ["task", "key", "state", "summary", "background", "details", "deliverables",
               "issued", "comments", "resolve_comment", "resolved"]


def _clean_text(v) -> str:
    """改行コード・行末の空白をそろえる（ブロック表記で保存できるように）。"""
    s = "\n".join(l.rstrip() for l in str(v or "").replace("\r\n", "\n").split("\n")).strip("\n")
    return s + "\n" if "\n" in s else s


def save_jira(doc: dict) -> None:
    tickets = []
    for t in doc["tickets"]:
        o = {k: t.get(k) for k in _JIRA_ORDER if k in t}
        o.update({k: v for k, v in t.items() if k not in o})
        for k in ("background", "details", "deliverables", "resolve_comment"):
            if isinstance(o.get(k), str):
                o[k] = _clean_text(o[k])
        tickets.append(o)
    body = yaml.dump({"settings": doc["settings"], "tickets": tickets}, Dumper=_JiraDumper,
                     allow_unicode=True, sort_keys=False, default_flow_style=False, width=4096)
    yaml.safe_load(body)  # 読み戻せることを確認
    JIRA_FILE.write_text(JIRA_HEADER + body, encoding="utf-8")


def jira_of(task_id) -> dict | None:
    return next((x for x in load_jira()["tickets"] if x.get("task") == task_id), None)


def jira_description(tk: dict, settings: dict | None = None) -> str:
    """説明欄に貼る本文を選択された書式で組み立てる。"""
    st = settings or load_jira()["settings"]
    h = st["headings"]
    heading = "h3." if st.get("description_format") == "jira_wiki" else "###"
    parts = []
    for k in ("background", "details", "deliverables"):
        parts.append(f"{heading} {h[k]}\n{str(tk.get(k) or '').strip() or '-'}")
    return "\n\n".join(parts)


def _ticket_key(value, settings: dict) -> str:
    key = "" if value is None else str(value).strip()
    if re.fullmatch(r"#[0-9]+", key):
        key = key[1:]
    return key.upper() if settings["description_format"] == "jira_wiki" else key


def _task_and_project(task_id: str):
    for p in load_projects():
        for t in p["tasks"]:
            if t.get("id") == task_id:
                return p, t
    raise KeyError(f"タスクが見つからない: {task_id}")


def _task_log(task_id: str, note: str, touch: bool = True) -> None:
    """タスクの log に1行足す（書式は保つ）。"""
    p, _ = _task_and_project(task_id)
    path = PROJECTS / p["_file"]
    lines = path.read_text(encoding="utf-8").split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    today = dt.date.today().isoformat()
    if touch:
        e += _set_field(lines, s, e, ind, "last_touched", today)
    _log_append(lines, s, e, ind, today, f"{JIRA_TAG} {note}")
    after = "\n".join(lines)
    yaml.safe_load(after)
    path.write_text(after, encoding="utf-8")


def jira_draft_from_task(t: dict) -> dict:
    """タスクから下書きの叩き台を作る（あとで画面か Claude が手直しする）。"""
    reqs = [str(r) for r in t.get("requirements") or []]
    bg = [r for r in reqs if r.startswith("背景")] or reqs
    return {
        "task": t["id"], "key": None, "state": "draft", "summary": t.get("title", ""),
        "background": "\n".join(f"* {r}" for r in bg) + ("\n" if len(bg) > 1 else ""),
        "details": f"* {t['next_action']}" if t.get("next_action") else "",
        "deliverables": "", "comments": [],
    }


def jira_action(req: dict) -> dict:
    """画面・コマンドからのチケット操作。req = {action, task, ...}。"""
    act, tid = req.get("action"), req.get("task")
    doc = load_jira()
    tk = next((x for x in doc["tickets"] if x.get("task") == tid), None)
    today = dt.date.today().isoformat()
    note = None
    if act == "create":
        if tk:
            raise ValueError(f"{tid} のチケットは既にある")
        _, t = _task_and_project(tid)
        tk = jira_draft_from_task(t)
        for k in ("summary", "background", "details", "deliverables"):
            if req.get(k) is not None:
                tk[k] = req[k]
        doc["tickets"].append(tk)
        note = "チケットの下書きを作成"
    else:
        if not tk:
            raise KeyError(f"{tid} のチケットが無い")
        if act == "save":
            for k in ("summary", "background", "details", "deliverables"):
                if req.get(k) is not None:
                    tk[k] = req[k]
        elif act == "set_key":
            key = _ticket_key(req.get("key"), doc["settings"])
            if not key:  # 番号を消す → 下書きに戻す
                tk["key"], tk["state"] = None, "draft"
                note = "チケット番号の登録を取り消し"
            else:
                if not TICKET_KEY_RE.fullmatch(key):
                    raise ValueError(f"チケット番号の形式が不正: {key}（例: PROJ-123、42）")
                dup = next((x for x in doc["tickets"] if x is not tk and str(x.get("key")) == key), None)
                if dup:
                    raise ValueError(f"{key} は {dup['task']} に登録済み")
                old = tk.get("key")
                tk["key"] = key
                if tk.get("state") == "draft":
                    tk["state"] = "open"
                tk["issued"] = tk.get("issued") or today
                note = f"{old} → {key} に番号を修正" if old and old != key else f"チケット発行 {key}"
        elif act == "add_comment":
            text = _clean_text(req.get("text")).strip()
            if not text:
                raise ValueError("コメントが空")
            tk.setdefault("comments", [])
            tk["comments"] = (tk["comments"] or []) + [{"date": today, "text": text, "posted": False}]
        elif act in ("edit_comment", "comment_posted", "delete_comment"):
            cs = tk.get("comments") or []
            i = int(req.get("index", -1))
            if not 0 <= i < len(cs):
                raise ValueError("コメントの番号が不正")
            if act == "edit_comment":
                cs[i]["text"] = _clean_text(req.get("text")).strip()
            elif act == "delete_comment":
                if cs[i].get("posted"):
                    raise ValueError("投稿済みのコメントは消せない")
                cs.pop(i)
            else:
                cs[i]["posted"] = bool(req.get("posted", True))
                if cs[i]["posted"]:
                    cs[i]["posted_on"] = today
                    note = f"{tk.get('key') or ''} に進捗コメントを投稿: {' '.join(cs[i]['text'].split())[:60]}"
                else:
                    cs[i].pop("posted_on", None)
        elif act == "resolve_comment":
            tk["resolve_comment"] = req.get("text") or ""
        elif act == "resolved":
            if not tk.get("key"):
                raise ValueError("チケット番号が未登録（先に番号を登録）")
            if req.get("undo"):
                tk["state"], tk["resolved"] = "open", None
                note = f"{tk['key']} の完了を取り消し"
            else:
                if req.get("text") is not None:
                    tk["resolve_comment"] = req["text"]
                tk["state"], tk["resolved"] = "resolved", today
                note = f"{tk['key']} を完了済みにした"
        else:
            raise ValueError(f"不明な操作: {act}")
    before = JIRA_FILE.read_text(encoding="utf-8") if JIRA_FILE.exists() else None
    save_jira(doc)
    import contextlib
    import io
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        ok = check() == 0
    if not ok:
        if before is None:
            JIRA_FILE.unlink()
        else:
            JIRA_FILE.write_text(before, encoding="utf-8")
        raise RuntimeError("check NG のため取り消した:\n" + buf.getvalue())
    if note:
        _task_log(tid, note)
    return {"task": tid, "action": act, "key": tk.get("key"), "state": tk.get("state")}


def jira_text(task_id: str | None = None) -> str:
    """コピー用の文面（1件）か、一覧を返す。"""
    doc = load_jira()
    st = doc["settings"]
    if task_id:
        key = _ticket_key(task_id, st)
        tk = next((x for x in doc["tickets"] if x.get("task") == task_id), None)
        if not tk:
            tk = next((x for x in doc["tickets"] if x.get("key") is not None and str(x["key"]) == key), None)
        if not tk:
            return f"{task_id} のチケットはまだ無い（ticket new {task_id} で下書きを作る）"
        par = (jira_of((task_index(load_projects()).get(tk["task"]) or {}).get("parent")) or {}).get("key")
        out = [f"# {tk['task']} {tk.get('key') or '（未発行）'} [{JIRA_STATES.get(tk.get('state'), tk.get('state'))}]"
               + (f" 親チケット: {par}" if par else ""),
               "", "## 要約（Summary）", tk.get("summary") or "", "", "## 説明（Description）", jira_description(tk, st)]
        for i, c in enumerate(tk.get("comments") or []):
            out += ["", f"## コメント {i + 1}（{c.get('date')}・{'投稿済み' if c.get('posted') else '未投稿'}）", str(c.get("text") or "")]
        if tk.get("resolve_comment"):
            out += ["", "## 完了コメント", str(tk["resolve_comment"]).strip()]
        return "\n".join(out)
    idx = task_index(load_projects())
    out = ["| タスク | チケット | 状態 | 要約 | 未投稿コメント | タスクの状態 |", "|---|---|---|---|---|---|"]
    for tk in doc["tickets"]:
        t = idx.get(tk.get("task")) or {}
        un = sum(1 for c in tk.get("comments") or [] if not c.get("posted"))
        out.append(f"| {tk.get('task')} | {tk.get('key') or '-'} | {JIRA_STATES.get(tk.get('state'), tk.get('state'))} | "
                   f"{tk.get('summary') or ''} | {un or '-'} | {STATUS_JA.get(t.get('status'), '-')} |")
    if not doc["tickets"]:
        out.append("| - | - | - | チケットなし | - | - |")
    return "\n".join(out)


def jira_alerts() -> list[str]:
    """summary・棚卸で出すチケットの要対応。"""
    doc = load_jira()
    idx = task_index(load_projects())
    out = []
    for tk in doc["tickets"]:
        t = idx.get(tk.get("task")) or {}
        name = f"`{tk.get('task')}` {tk.get('key') or ''} {tk.get('summary') or ''}".replace("  ", " ")
        if tk.get("state") == "draft":
            out.append(f"- 未発行の下書き: {name} → 起票先でチケットを作り、番号を登録")
        un = sum(1 for c in tk.get("comments") or [] if not c.get("posted"))
        if un:
            out.append(f"- 未投稿のコメント {un}件: {name}")
        if tk.get("state") == "open" and t.get("status") == "done":
            out.append(f"- タスクは完了・チケットは未完了: {name} → 完了コメントを用意し、起票先でチケットを閉じる")
    return out


# ---------- 本体へのつなぎ（tasks.py の pack_register。docs/packs.md） ----------
def _jira_check(errors: list, warnings: list) -> None:
    """tasks.py check: jira.yaml の点検"""
    if not JIRA_FILE.exists():
        return
    jd = load_jira()
    pids = {p["id"] for p in load_projects()}
    tproj = {t.get("id"): p["id"] for p in load_projects() for t in p["tasks"]}
    for x in jd["settings"].get("projects") or []:
        if x not in pids:
            errors.append(f"jira.yaml: settings.projects に不明な大枠 {x}")
    seen_t, seen_k = set(), set()
    for tk in jd["tickets"]:
        tid, key = tk.get("task"), tk.get("key")
        where = f"jira.yaml:{tid or '?'}"
        if tid not in tproj:
            errors.append(f"{where} task が存在しないタスクID"); continue
        if tid in seen_t:
            errors.append(f"{where} 同じタスクにチケットが2つある（分けるなら子タスクを作る）")
        seen_t.add(tid)
        if tk.get("state") not in JIRA_STATES:
            errors.append(f"{where} state 不正 {tk.get('state')}（draft / open / resolved）")
        if key is not None and str(key):
            key = str(key)
            if not TICKET_KEY_RE.fullmatch(key):
                errors.append(f"{where} key の形式が不正 {key}（例: PROJ-123、42）")
            if key in seen_k:
                errors.append(f"{where} key 重複 {key}")
            seen_k.add(key)
        elif tk.get("state") in ("open", "resolved"):
            errors.append(f"{where} state={tk.get('state')} なのに key がない")
        if not str(tk.get("summary") or "").strip():
            errors.append(f"{where} summary（要約）が空")
        for c in tk.get("comments") or []:
            if not isinstance(c, dict) or not str(c.get("text") or "").strip():
                errors.append(f"{where} comments の要素は {{date, text, posted}} にする: {c}")
        for k in ("issued", "resolved"):
            try:
                to_date(tk.get(k))
            except Exception:
                errors.append(f"{where} {k} の日付形式が不正 {tk.get(k)}")
        if jd["settings"].get("projects") and tproj[tid] not in jd["settings"]["projects"]:
            warnings.append(f"{where} 大枠 {tproj[tid]} は jira.yaml の settings.projects に無い")


def _jira_cli(argv) -> int:
    """ticket [ID] | ticket new <ID> | ticket key <ID> <KEY> | ticket resolved <ID>"""
    sub = argv[2:] or []
    acts = {"new": "create", "key": "set_key", "resolved": "resolved"}
    if sub and sub[0] in acts:
        if len(sub) < 2 or (sub[0] == "key" and len(sub) < 3):
            print("使い方: ticket [ID] | ticket new <ID> | ticket key <ID> <KEY> | ticket resolved <ID>")
            return 1
        req = {"action": acts[sub[0]], "task": sub[1]}
        if sub[0] == "key":
            req["key"] = sub[2]
        r = jira_action(req)
        refresh_outputs()
        backup(f"チケット {r['task']} {req['action']}")
        print(f"{r['task']}: {r['key'] or '（未発行）'} [{JIRA_STATES.get(r['state'])}]")
    else:
        print(jira_text(sub[0] if sub else None))
    return 0


def _jira_post(req: dict) -> dict:
    """POST /api/jira（画面のチケット操作。取り消しは本体の undo）"""
    if req.get("undo") and not isinstance(req.get("undo"), bool):
        res, msg = undo(req["undo"], req.get("fallback")), "画面: 直前の変更を元に戻す"
    else:
        res, msg = jira_action(req), f"画面: チケット {req.get('task')} {req.get('action')}"
    refresh_outputs()
    backup(msg)
    return {"result": res, "data": app_payload()}


def _jira_summary(day) -> list[str]:
    ja = jira_alerts()
    return [f"\n## 🎫 チケットの要対応（{len(ja)}件）", *ja] if ja else []


def _jira_task_label(t: dict) -> str:
    tk = jira_of(t.get("id"))
    return (f"チケット:{tk.get('key') or '下書き'}" + ("（完了済み）" if tk.get("state") == "resolved" else "")) if tk else ""


def _jira_title_prefix(t: dict) -> str:
    tk = jira_of(t.get("id")) or {}
    return f"[{tk['key']}] " if tk.get("key") else ""


pack_register(
    "engineer",
    payload={"jira": lambda: _jsonable(load_jira())},
    post={"/api/jira": _jira_post},
    cli={"ticket": _jira_cli, "jira": _jira_cli},
    summary=[_jira_summary],
    check=[_jira_check],
    task_label=[_jira_task_label],
    title_prefix=[_jira_title_prefix],
)
