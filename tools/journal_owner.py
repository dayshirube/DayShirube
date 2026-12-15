"""Optional macOS owner mode for bookkeeping. Never execute code from the pack."""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import threading

import journal_store

CHANNEL = "DAYSHIRUBE_JOURNAL_CHANNEL"
LIMIT = 32 * 1024 * 1024
NAME = re.compile(r"group-journal/(\d{4}-(?:0[1-9]|1[0-2]))\.json|group-preopening/items\.json")


def root(ws):
    return ws.resolve() / "data/pack-store/bookkeeping"


def marker(ws):
    return ws.resolve()/".bridge"/"journal-owner-mode"


def enabled(ws):
    return os.path.lexists(marker(ws))


def check_tree(ws):
    base = root(ws)
    for p in (base.parent.parent, base.parent, base, base/"group-journal",
              base/"group-preopening", marker(ws).parent, marker(ws), base/".journal-undo"):
        journal_store.require(not p.is_symlink())


def authenticate(reason):
    if sys.platform != "darwin":
        raise PermissionError("Owner authentication requires macOS")
    # Pass the operation as data. No reusable approval token or password reaches the pack.
    script = """
import Foundation
import Dispatch
import LocalAuthentication
let auth = LAContext()
auth.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: CommandLine.arguments.last!) { ok, _ in
    exit(ok ? 0 : 1)
}
dispatchMain()
"""
    try:
        result = subprocess.run(["/usr/bin/swift", "-e", script, reason],
                                env={"PATH":"/usr/bin:/bin", "HOME":str(Path.home())},
                                cwd="/", stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=90)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise PermissionError("Owner authentication unavailable") from exc
    if result.returncode:
        raise PermissionError("Owner authentication cancelled or unavailable")


def mode(ws, write, value):
    if write:
        journal_store.require(value == {"enable": True} and not enabled(ws))
        check_tree(ws)
        authenticate("DayShirube 会計帳簿の本人確認を有効にします")
        with journal_store.access(ws):
            base = root(ws)
            base.mkdir(parents=True, exist_ok=True)
            check_tree(ws)
            marker(ws).parent.mkdir(parents=True,exist_ok=True)
            with marker(ws).open("x") as f:
                f.write("1\n")
    return {"supported":sys.platform == "darwin", "enabled":enabled(ws)}


def authorize(ws, key, before, after, reviewed):
    if not enabled(ws):
        return
    check_tree(ws)
    old = journal_store.rows(before) if before else {}
    changed = [e for k,e in journal_store.rows(after).items()
               if json.dumps(e,sort_keys=True)!=json.dumps(old.get(k),sort_keys=True)]
    for e in changed:
        prior = old.get(e["id"])
        if prior and prior["status"]=="ok":
            for k in set(prior)-{"history","moved_to","reversed_by","receipt_skip"}:
                journal_store.require(json.dumps(e.get(k),sort_keys=True)==json.dumps(prior[k],sort_keys=True))
    if (before or {}).get("period_history", []) != after.get("period_history", []):
        journal_store.require(reviewed)
        event = after["period_history"][-1]
        label = "月締め" if event["action"] == "close" else "締めの解除"
        authenticate(f"DayShirube {key} {label}")
    elif not any(e["status"] != "pending" for e in changed):
        validate_pending(key,before,after)
    else:
        journal_store.require(reviewed)
        actions = {state:sum(e["status"] == state for e in changed) for state in ("ok","void")}
        total = sum(e["amount"] for e in changed if e["status"] == "ok"
                    and old.get(e["id"],{}).get("status") in (None,"pending"))
        authenticate(f"DayShirube {key} 仕訳の変更 {len(changed)}行（確定・訂正 {actions['ok']}行、"
                     f"取消 {actions['void']}行、新規計上額 {total:,}円）")


def put(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        try:
            stream.write(body.encode())
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def current(path):
    journal_store.require(not path.is_symlink())
    return path.read_bytes().decode() if path.exists() else None


def recover(base):
    undo = base/".journal-undo"
    if not undo.exists():
        return
    for name, (before, after) in json.loads(undo.read_bytes()).items():
        journal_store.require(NAME.fullmatch(name))
        path = base/name
        text = current(path)
        if text != before:
            journal_store.require(text == after)
            if before is None:
                path.unlink()
            else:
                put(path,before)
    undo.unlink()


def validate_pending(key, old, new):
    # A proposal cannot remove, reverse, confirm or annotate a posted entry.
    before = journal_store.rows(old) if old else {}
    after = journal_store.rows(new)
    journal_store.require(before.keys() <= after.keys())
    for k, row in after.items():
        prior = before.get(k)
        if prior is not None and json.dumps(prior,sort_keys=True)==json.dumps(row,sort_keys=True):
            continue
        journal_store.require(row.get("status")=="pending" and (not prior or prior["status"]=="pending"))
        journal_store.require(not any(field in row for field in ("reverses","reversed_by","moved_to","corrects")))
    journal_store._check(key, old, new, False)
    if old:
        for field in ("tax_default","account_profile"):
            if old.get(field):
                journal_store.require(old[field]==new.get(field) or
                                      field=="account_profile" and all(a in new.get(field,[]) for a in old[field]))


def accept(ws, changes):
    import fcntl
    journal_store.require(enabled(ws) and isinstance(changes,dict))
    fd = os.open(ws,os.O_RDONLY)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        check_tree(ws)
        base = root(ws)
        recover(base)
        if not changes:
            return
        for name, (before, after) in changes.items():
            match = NAME.fullmatch(name)
            journal_store.require(match and isinstance(after,str) and len(after.encode())<=256*1024)
            journal_store.require(current(base/name)==before)
            old = json.loads(before) if before else None
            new = json.loads(after)
            if match[1]:
                validate_pending(match[1],old,new)
                journal_store.validate_accounts(ws, match[1], old, new)
            else:
                prior = (old or {}).get("items",[])
                journal_store.require(new["items"][:len(prior)] == prior)
        undo = base/".journal-undo"
        put(undo,json.dumps(changes,ensure_ascii=False))
        try:
            for name, (_, after) in changes.items():
                put(base/name,after)
            for name, (_, after) in changes.items():
                journal_store.require(current(base/name)==after)
            undo.unlink()
        except BaseException:
            recover(base)
            raise
    finally:
        os.close(fd)


def serve(ws, listener, proc, folder):
    with folder, listener:
        listener.settimeout(0.5)
        while proc.poll() is None:
            try:
                conn,_ = listener.accept()
            except socket.timeout:
                continue
            with conn:
                conn.settimeout(10)
                try:
                    with conn.makefile("rb") as source:
                        data = source.read(LIMIT+1)
                    journal_store.require(len(data)<=LIMIT)
                    accept(ws,json.loads(data))
                    reply = b"OK"
                except Exception:
                    reply = b"REJECT"
                try:
                    conn.sendall(reply)
                except OSError:
                    pass


def command(ws, argv):
    check_tree(ws)
    journal_store.require(sys.platform=="darwin")
    base = root(ws)
    protected = [base/"group-journal",base/".journal-undo",marker(ws)]
    rules = ["(version 1)", "(allow default)"]
    params = []
    for i,p in enumerate(protected + [base,base.parent,base.parent.parent,ws.resolve(),marker(ws).parent]):
        params.extend(["-D",f"P{i}={p}"])
        if i<len(protected):
            rules.append(f'(deny file-write* (subpath (param "P{i}")))')
        else:
            rules.append(f'(deny file-write-unlink (literal (param "P{i}")))')
    return ["/usr/bin/sandbox-exec",*params,"-p","\n".join(rules),*argv]


def launch(ws, argv, **kwargs):
    if not enabled(ws):
        return subprocess.Popen(argv,**kwargs)
    folder = tempfile.TemporaryDirectory(prefix="ds-book-",dir="/private/tmp")
    listener = socket.socket(socket.AF_UNIX)
    try:
        address = folder.name+"/pending"
        listener.bind(address)
        listener.listen(4)
        kwargs["env"] = dict(kwargs["env"], **{CHANNEL:address})
        proc = subprocess.Popen(command(ws,argv),**kwargs)
    except BaseException:
        listener.close()
        folder.cleanup()
        raise
    threading.Thread(target=serve,args=(ws,listener,proc,folder),daemon=True).start()
    return proc


if __name__ == "__main__":
    if sys.argv[1:] not in (["status"], ["enable"]) or not os.environ.get("BRIDGE_HOME"):
        raise SystemExit("Set BRIDGE_HOME and specify status or enable")
    workspace = Path(os.environ["BRIDGE_HOME"]).resolve(strict=True)
    print(json.dumps(mode(workspace, sys.argv[1]=="enable", {"enable":True})))
