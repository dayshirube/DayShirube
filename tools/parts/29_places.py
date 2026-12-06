# tasks.py の一部: 登録していない場所（大枠の作業フォルダでもワークスペースでもないフォルダ）での会話と記録。
#
# - 画面から、ホームの下ならどのフォルダでも新しい会話を始められる（広すぎる場所は除く。chat_place_dir）
# - タスクが判別できない作業は、場所ごとのメモ（メモ帳の「📍 <フォルダ> の作業メモ」）に残す（place_log）。あとで /memo でタスクにできる
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（docs/code-structure.md）。
from __future__ import annotations


def under_home(path) -> bool:
    """ホームの下（ホームそのものを含む）か。Mac・Linux・Windows のどれでも、パスの区切りに頼らず比べる"""
    try:
        p, home = Path(path).resolve(), Path.home().resolve()
    except (OSError, ValueError):
        return False
    return p == home or home in p.parents


def chat_place_dir(raw: str) -> Path:
    """画面で選んだ「登録していない場所」を、会話を動かすフォルダとして確かめる。今あるフォルダで、ホームの下、広すぎない場所だけ"""
    d = to_linux_path(raw)
    if not str(raw or "").strip() or not d.is_absolute():
        raise ValueError(f"フルパスで選んでください（例: {path_example('projects/demo')}）")
    d = d.resolve()
    if not d.is_dir():
        raise ValueError(f"フォルダが見つかりません: {d}")
    if not under_home(d):
        raise ValueError(f"ホームの下のフォルダを選んでください: {d}")
    if too_broad_dir(d):
        raise ValueError("広すぎる場所では会話を始められません（その仕事のフォルダを選んでください）")
    return d


def place_registered(path) -> bool:
    """ワークスペースの中か、登録したフォルダ（作業フォルダ・資料庫）の中か"""
    p = Path(path).resolve()
    roots = [ROOT.resolve(), *(Path(f["path"]).resolve() for f in load_folders() if f.get("path"))]
    return any(p == r or r in p.parents for r in roots)


def _place_memo(path: Path) -> str | None:
    """この場所の作業メモ（front matter の place が同じパス）の id"""
    for f in sorted(MEMO_DIR.glob("*.md")):
        try:
            if str(read_memo(f)["meta"].get("place") or "") == str(path):
                return f.stem
        except Exception:
            continue
    return None


def place_log(raw: str, note: str) -> dict:
    """登録していない場所での作業を、場所ごとのメモに1行足す（無ければ作る）。{id, title, created}"""
    note = re.sub(r"\s+", " ", str(note or "")).strip()[:500]
    if not note:
        raise ValueError("--log に記録する内容を書いてください")
    d = to_linux_path(raw).resolve()
    if not d.is_dir():
        raise ValueError(f"フォルダが見つかりません: {d}")
    line = f"- {dt.datetime.now().strftime('%Y-%m-%d %H:%M')} {note}"
    title = f"📍 {d.name} の作業メモ"
    with worklog_lock():
        mid = _place_memo(d)
        if mid:
            m = read_memo(_memo_path(mid))
            body = m["body"].rstrip() + "\n" + line
            res = memo_action({"action": "save", "id": mid, "text": body})
            return {"id": res["id"], "title": res["title"], "created": False}
        intro = (f"`{d}` での作業の記録（どの大枠にも登録していない場所。DayShirube が会話から書き足します）。\n"
                 "続けて使う場所なら、資料の画面で大枠の作業フォルダに登録し、残したい行は /memo でタスクにします。\n")
        res = memo_action({"action": "save", "text": intro + "\n" + line, "title": title})
        f = _memo_path(res["id"])
        m = read_memo(f)
        meta = {**m["meta"], "place": str(d)}
        head = yaml.safe_dump(_jsonable(meta), allow_unicode=True, sort_keys=False, default_flow_style=False).strip()
        f.write_text(f"---\n{head}\n---\n{m['body'].rstrip()}\n", encoding="utf-8")
        return {"id": res["id"], "title": res["title"], "created": True}


def place_log_cli(args: list[str]) -> int:
    """place-log <フォルダ> --log "要点": 登録していない場所での作業を、場所ごとのメモに残す"""
    if not args or args[0].startswith("-") or "--log" not in args or args.index("--log") + 1 >= len(args):
        print('使い方: tasks.py place-log <フォルダ> --log "要点"'); return 1
    try:
        res = place_log(args[0], args[args.index("--log") + 1])
    except ValueError as ex:
        print(f"記録できませんでした: {ex}"); return 1
    print(f"{'作りました' if res['created'] else '記録しました'}: メモ帳「{res['title']}」（{res['id']}）")
    try:
        build_app()
        print("画面用データ: 更新済み")
    except Exception as ex:
        print(f"画面用データ: 更新失敗（{ex}）")
    status, detail = git_backup_result(f"作業: {res['title']} に記録")
    print(f"Git バックアップ: {status}" + ("" if status == "unchanged" else f"（{detail}）"))
    return 0


def place_guidance(cwd) -> str:
    """会話のフォルダが登録していない場所なら、タスクが分からないときの記録先（場所ごとのメモ）を AI に伝える"""
    if not cwd or (load_profile().get("preferences") or {}).get("auto_worklog") is not True:
        return ""
    try:
        if place_registered(cwd):
            return ""
    except (OSError, ValueError):
        return ""
    from shlex import quote
    command = f"BRIDGE_HOME={quote(str(ROOT))} python3 {quote(str(APP / 'tools' / 'tasks.py'))} place-log {quote(str(cwd))}"
    return (f"この会話のフォルダ（{cwd}）は、どの大枠にも登録していない場所です。対応するタスクが判別できない作業・決定は、"
            f"見送らずに `{command} --log \"要点\"` で場所ごとのメモ（メモ帳の「📍 … の作業メモ」）に残してください。"
            "あとで本人が /memo でタスクにします。")
