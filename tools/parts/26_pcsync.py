# tasks.py の一部: PC 間の同期（tools/pcsync.py）を、自動コミット・serve・コマンドにつなぐ。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations


def local_path(p) -> str:
    """同期したデータに書かれたパスを、この PC のパスにする（data/local.yaml の paths・ホームの読み替え）。"""
    import pcsync
    return pcsync.local_path(p, ROOT)


def local_off(name: str) -> bool:
    """この PC では止める自動の処理か（data/local.yaml の skip。gcal_memo・gcal_push・recurring）。"""
    import pcsync
    return pcsync.local_off(ROOT, name)


def pcsync_on() -> bool:
    """このワークスペースを、ほかの PC と同期しているか（リモートがあるか）。"""
    import pcsync
    return pcsync.has_remote(ROOT)


def _pcsync_check() -> None:
    """取り込んだあと、データが壊れていないか（同じ ID のタスクなど）を見て、問題があれば会話の開始時に伝わるように残す。"""
    import contextlib
    import io
    import pcsync
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            rc = check()
    except Exception as ex:
        rc, buf = 1, io.StringIO(str(ex))
    pcsync._save_state(GEN, check=(buf.getvalue().strip()[:800] or "check が失敗") if rc else None)


def pcsync_push() -> dict:
    """送り出す。リモートが先に進んでいて取り込んだときは、画面のデータも作り直す。"""
    import pcsync
    r = pcsync.push(ROOT, GEN)
    if (r.get("pulled") or {}).get("changed"):
        try:
            refresh_outputs()
            _pcsync_check()
        except Exception as ex:
            sys.stderr.write(f"同期のあとの作り直し 失敗: {ex}\n")
    return r


def pcsync_after_commit() -> None:
    """自動コミットのあと、裏で送り出す。リモートが無い・自動を切っているときは何もしない。"""
    try:
        import pcsync
        if pcsync.has_remote(ROOT) and pcsync.auto_on(ROOT, load_profile()):
            pcsync.push_bg(APP / "tools" / "tasks.py", ROOT)
    except Exception as ex:
        sys.stderr.write(f"同期（送り出し）失敗: {ex}\n")


def pcsync_pull(refresh: bool = True) -> dict:
    """先に自動コミットしてから、ほかの PC の変更を取り込む。取り込んだら画面のデータを作り直す。"""
    import pcsync
    if not pcsync.has_remote(ROOT):
        return {"ok": False, "skip": "リモートがありません（tasks.py pcsync init <URL>）"}
    had = bool(pcsync.load_state(GEN).get("conflict"))
    backup("自動バックアップ: 同期の前")
    r = pcsync.pull(ROOT, GEN)
    if r.get("changed") and refresh:
        try:
            refresh_outputs()
            _pcsync_check()
        except Exception as ex:
            sys.stderr.write(f"同期のあとの作り直し 失敗: {ex}\n")
    if r.get("conflict") and not had:   # 競合は、最初の1回だけ OS の通知で知らせる
        try:
            _kind, mod = _notifier()
            if mod:
                import server_text
                say = functools.partial(server_text.say, load_ui()["language"])
                mod.show(say("Bridge: ほかの PC の変更と競合"), say("取り込めていません。Claude に「同期の競合を直して」と頼んでください"), url=NOTIFY_URL, tag="bridge-pcsync")
        except Exception:
            pass
    return r


def pcsync_problem() -> str:
    """同期が止まっているときの1行（画面の今日・check）。問題がなければ空。"""
    import pcsync
    try:
        return pcsync.problem(ROOT, GEN)
    except Exception:
        return ""


def pcsync_now() -> dict:
    """今すぐ取り込んで、送り出す。"""
    import pcsync
    p = pcsync_pull()
    if p.get("conflict") or p.get("error"):
        return {"pull": p}
    return {"pull": p, "push": pcsync_push()}


def pcsync_loop() -> None:
    """serve の裏で動かす。数分おきに取り込み、送り残しがあれば送る。失敗（圏外など）は同じ文面を続けて出さない"""
    import time
    import pcsync
    last, shown = "", None
    while True:
        wait = 300
        try:
            prof = load_profile()
            wait = pcsync.settings(prof)["every_min"] * 60
            if pcsync.auto_on(ROOT, prof):
                r = pcsync_now()
                p = r.get("pull") or {}
                err = p.get("error") or ("競合: " + "、".join(p["conflict"]) if p.get("conflict") else "") or (r.get("push") or {}).get("error") or ""
                if p.get("changed"):
                    sys.stderr.write(f"同期: ほかの PC の変更を取り込みました（{len(p.get('files') or [])}ファイル）\n")
                if err and err != last:
                    sys.stderr.write(f"同期: {err}\n")
                last = err
            pr = pcsync_problem()
            if shown is not None and pr != shown and not p.get("changed"):   # 止まった・直ったら、今日の画面の知らせを作り直す
                refresh_outputs()
            shown = pr
        except Exception as ex:
            sys.stderr.write(f"同期 失敗: {ex}\n")
        time.sleep(wait)


def pcsync_cmd(args: list[str]) -> int:
    import pcsync
    sub = args[0] if args else ""
    quiet = "--quiet" in args
    if sub == "init":
        if len(args) < 2:
            print("使い方: tasks.py pcsync init <リモートの URL>"); return 1
        backup("自動バックアップ: 同期の前")
        try:
            r = pcsync.init(ROOT, GEN, args[1])
        except ValueError as ex:
            print(f"✗ {ex}"); return 1
        print(f"✓ つなぎました: {r['url']}（{r['branch']}）。これからは自動で取り込み・送り出しをします")
        print("  2台目: git clone <URL> <ワークスペース> → python3 <本体>/tools/setup.py <ワークスペース> --link")
        return 0
    if sub in ("pull", "push", "now"):
        r = {"pull": pcsync_pull()} if sub == "pull" else {"push": pcsync_push()} if sub == "push" else pcsync_now()
        bad = False
        for k, v in r.items():
            name = {"pull": "取り込み", "push": "送り出し"}[k]
            if v.get("conflict"):
                bad = True
                msg = f"✗ {name}: 競合（元に戻しました）: " + "、".join(v["conflict"])
            elif v.get("error"):
                bad = True
                msg = f"✗ {name}: {v['error']}"
            elif v.get("skip"):
                msg = f"- {name}: {v['skip']}"
            elif k == "pull":
                msg = f"✓ 取り込み: {len(v.get('files') or [])}ファイル" + ("（両方の変更を混ぜました。tasks.py check で確認）" if v.get("merged") else "") if v.get("changed") else "✓ 取り込み: 変更なし"
            else:
                msg = "✓ 送り出し: 送りました" if v.get("pushed") else "✓ 送り出し: 送るものなし"
            if not quiet:
                print(msg)
        return 1 if bad else 0
    print(pcsync.status_text(ROOT, GEN, load_profile()))
    return 0
