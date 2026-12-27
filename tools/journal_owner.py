"""Optional macOS owner mode for bookkeeping. Never execute code from the pack."""
import json
import os
from pathlib import Path
import re
import shlex
import socket
import subprocess
import sys
import tempfile
import threading

import claude_sandbox
from contained_paths import child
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
              base/"group-preopening", base/"group-seal", marker(ws).parent, marker(ws), base/".journal-undo"):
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


def confirm(ws, reason):
    if enabled(ws):
        check_tree(ws)
        authenticate(reason)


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


def _validate_closed_migration(ws, key, old, new):
    """Independently constrain the protected writer. Never import pack code here."""
    require = journal_store.require
    require(isinstance(new, dict) and old.get("month", key) == key)
    require(type(old.get("schema_version", 1)) is int and old.get("schema_version", 1) == 1)
    require(type(new.get("schema_version")) is int and new["schema_version"] == 2)
    require(old.get("v", 1) in (1, 2) and "migration_backup" not in old)
    generation = new.get("migration_backup")
    require(isinstance(generation, str) and re.fullmatch(
        r"[0-9]{13}-[0-9a-f-]{36}(-k[a-f0-9]{64})?\.bin", generation))
    saved = child(ws, f"data/receipt-backups/generations/{generation}")
    require(saved.is_file() and saved.stat().st_size > 0)
    expected = dict(old, schema_version=2, migration_backup=generation)
    if "account_profile" in new:
        expected["account_profile"] = new["account_profile"]
    # Python equality alone would admit changes such as true -> 1.
    require(json.dumps(expected, sort_keys=True) == json.dumps(new, sort_keys=True))
    journal_store._check(key, old, old, False)
    journal_store.validate_accounts(ws, key, old, new, migrating=True)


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
                history = (old or {}).get("period_history", [])
                if history and history[-1]["action"] == "close":
                    _validate_closed_migration(ws, match[1], old, new)
                else:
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


def parents(ws):
    """Folders that must stay in place, or the books could be moved away and edited."""
    base = root(ws)
    return [base,base.parent,base.parent.parent,ws.resolve(),marker(ws).parent]


def profile(ws, extra=()):
    """Return (protected paths, sandbox-exec arguments) that make the books read-only for a process."""
    check_tree(ws)
    journal_store.require(sys.platform=="darwin")
    base = root(ws)
    protected = [base/"group-journal",base/"group-seal",base/".journal-undo",marker(ws),*extra]
    rules = ["(version 1)", "(allow default)"]
    params = []
    for i,p in enumerate(protected + parents(ws) + [p.parent for p in extra]):
        params.extend(["-D",f"P{i}={p}"])
        if i<len(protected):
            rules.append(f'(deny file-write* (subpath (param "P{i}")))')
        else:
            rules.append(f'(deny file-write-unlink (literal (param "P{i}")))')
    return protected, ["/usr/bin/sandbox-exec",*params,"-p","\n".join(rules)]


def command(ws, argv):
    return [*profile(ws)[1],*argv]


def launch_settings(argv):
    return json.loads(argv[argv.index("--settings")+1]) if "--settings" in argv else {}


def claude_sandboxed(cwd, env, argv=()):
    """True when Claude Code starts its own sandbox for shell commands.

    macOS cannot nest sandboxes, so Claude Code's would fail inside ours. Any doubt
    returns False, which keeps the whole process inside ours.
    """
    chosen = claude_sandbox.read(cwd, env)
    if chosen is None:
        return False
    return {**chosen, **(launch_settings(argv).get("sandbox") or {})}.get("enabled") is True


def without_sandbox_default(argv):
    """Drop the sandbox DayShirube turned on at launch; it cannot start inside the outer one."""
    settings = launch_settings(argv)
    if "sandbox" not in settings:
        return argv
    del settings["sandbox"]
    i = argv.index("--settings")
    return [*argv[:i], *(["--settings", json.dumps(settings, ensure_ascii=False)] if settings else []), *argv[i+2:]]


# Claude Code passes every shell command it starts to this wrapper as $1. A command in its
# sandbox gets the write protection from there; any other command gets ours here.
WRAPPER = """#!/bin/bash -p
run=/bin/bash
case "$1" in *"/shell-snapshots/snapshot-zsh-"*) run=/bin/zsh;; esac
if /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null; then
  exec {sandbox} {inner}
fi
for path in {protected}; do
  if [ -w "$path" ]; then
    echo "DayShirube: the bookkeeping files are not protected, so this command did not run." >&2
    exit 126
  fi
done
exec {inner}
"""


def claude_command(ws, argv, env, folder):
    """Let Claude Code's own sandbox protect the books, instead of wrapping the whole process."""
    folder = folder.resolve()
    wrapper = folder/"shell"
    protected, sandbox = profile(ws, [wrapper])
    # The wrapper that hides secrets in the output (output_guard.py), when this chat has it, runs inside ours.
    inner = env.get(claude_sandbox.SHELL_PREFIX)
    inner = f'{shlex.quote(inner)} "$1"' if inner else '"$run" -c "$1"'
    wrapper.write_text(WRAPPER.format(sandbox=shlex.join(sandbox), protected=shlex.join(map(str,protected)), inner=inner),
                       encoding="utf-8")
    wrapper.chmod(0o500)
    argv = list(argv)
    settings = {}
    if "--settings" in argv:
        i = argv.index("--settings")
        settings = json.loads(argv[i+1])
        del argv[i:i+2]
    journal_store.require("--settings" not in argv)
    # Permission rules are glob patterns, so a path they could misread keeps the outer sandbox.
    journal_store.require(not any(re.search(r"[*?\[\]{}()!\\\n]", str(p)) for p in protected))
    deny = settings.setdefault("permissions",{}).setdefault("deny",[])
    for p in protected:
        deny.extend([f"Edit(/{p})", f"Edit(/{p}/**)"])
    box = settings.setdefault("sandbox",{})
    box["enabled"] = True
    box.setdefault("filesystem",{}).setdefault("denyWrite",[]).extend(map(str,protected))
    # Imports send pending entries to the app through this socket.
    box.setdefault("network",{}).setdefault("allowUnixSockets",[]).append(env[CHANNEL])
    return [*argv,"--settings",json.dumps(settings,ensure_ascii=False)], dict(env,CLAUDE_CODE_SHELL_PREFIX=str(wrapper))


def launch(ws, argv, claude=False, codex=None, **kwargs):
    """codex: {"roots": writable folders, "network": bool} for a Codex app server that sandboxes commands itself.

    The returned process has a `guard` when Codex runs unwrapped; its approvals must then go through it.
    """
    if os.name == "nt" and (claude or codex is not None or (kwargs.get("env") or {}).get("DAYSHIRUBE_OUTSIDE_TOKEN")):
        import windows_build
        windows_build.configure(kwargs)
    if not enabled(ws):
        proc = subprocess.Popen(argv,**kwargs)
        proc.guard = None
        return proc
    folder = tempfile.TemporaryDirectory(prefix="ds-book-",dir="/private/tmp")
    listener = socket.socket(socket.AF_UNIX)
    try:
        address = folder.name+"/pending"
        listener.bind(address)
        listener.listen(4)
        env = dict(kwargs["env"], **{CHANNEL:address})
        guarded = None
        if claude and claude_sandboxed(kwargs.get("cwd") or os.getcwd(), env, argv):
            try:
                guarded = claude_command(ws,argv,env,Path(folder.name))
            except (OSError, ValueError, AttributeError, TypeError):
                guarded = None
        elif codex is not None:
            import journal_codex
            try:
                guarded = journal_codex.prepare(ws,argv,env,kwargs.get("cwd") or os.getcwd(),Path(folder.name),
                                                codex["roots"],codex["network"],profile)
            except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as exc:
                print(f"[owner mode] Codex check failed: {type(exc).__name__}", file=sys.stderr)
            if guarded is None:
                print("[owner mode] Codex stays inside the outer sandbox, so its own sandbox cannot start", file=sys.stderr)
        if claude and guarded is None:
            argv = without_sandbox_default(argv)
        kwargs["env"] = guarded[1] if guarded else env
        proc = subprocess.Popen(guarded[0] if guarded else command(ws,argv),**kwargs)
        proc.guard = guarded[2] if guarded and len(guarded) > 2 else None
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
