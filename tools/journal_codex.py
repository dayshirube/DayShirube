"""Owner mode for Codex chats: protect the books per command, because macOS cannot nest sandboxes.

Codex's own sandbox gets the books as read-only paths. A command the owner approves runs outside that
sandbox, so a private .zshenv puts it inside ours before it starts. Local MCP servers start inside ours too.
The sandboxes are probed before every chat;
any doubt returns None and the caller keeps the whole Codex process inside our sandbox instead.
"""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import unicodedata

PROFILE = "dayshirube-books"
COMMAND_APPROVAL = "item/commandExecution/requestApproval"
ZSH = "/bin/zsh"

# zsh reads this before anything else, including for `zsh -c`.
ZSHENV = """\
if /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null; then
  {restore}
  () {{
    local -a run=({sandbox} /bin/zsh)
    [[ -o login ]] && run+=(-l)
    if (( ${{+ZSH_EXECUTION_STRING}} )); then
      exec "$run[@]" -c "$ZSH_EXECUTION_STRING" "$ZSH_ARGZERO" "$@"
    elif (( ${{+ZSH_SCRIPT}} )); then
      exec "$run[@]" "$ZSH_SCRIPT" "$@"
    fi
    exec "$run[@]" "$@"
  }} "$@"
  exit 126
fi
() {{
  local book
  for book in {protected}; do
    if [[ -w $book ]]; then
      print -ru2 -- "DayShirube: the bookkeeping files are not protected, so this command did not run."
      exit 126
    fi
  done
}}
{restore}
if [[ -r ${{ZDOTDIR:-$HOME}}/.zshenv ]]; then source "${{ZDOTDIR:-$HOME}}/.zshenv"; fi
"""

# Every attempt fails even without protection: nothing is written, and a rename onto a non-empty folder
# is always refused. Only "permission denied" counts as protected.
PROBE = """\
import errno, json, os, socket, sys
paths, channel, control, full = json.loads(sys.argv[1])
def result(action, *args):
    try:
        action(*args)
    except OSError as exc:
        return exc.errno
    return 0
def write(path):
    os.close(os.open(path, os.O_WRONLY | os.O_NOFOLLOW))
def blocked(path):
    if not os.path.lexists(path):
        return True
    action = (os.rename, path, full) if os.path.isdir(path) else (write, path)
    return result(*action) in (errno.EPERM, errno.EACCES)
ok = result(os.rename, control, full) == errno.ENOTEMPTY and all(blocked(p) for p in paths)
if ok and channel:
    ok = result(socket.socket(socket.AF_UNIX).connect, channel) == 0
print("protected" if ok else "open")
"""


def settings(protected, parents, roots, network, extra=None):
    """Codex options for a profile like workspace-write, with the books read-only."""
    # Codex stops its writable roots from being moved, so every folder above the books is one.
    access = {**(extra or {}), **{str(p): "write" for p in parents}, **{str(p): "read" for p in protected}}
    table = lambda items: "{" + ",".join(f"{json.dumps(k, ensure_ascii=False)}={v}" for k, v in items) + "}"
    profile = (f'{{extends=":workspace",workspace_roots={table((str(r), "true") for r in roots)},'
               f'filesystem={table((k, json.dumps(v)) for k, v in access.items())},'
               f'network={{enabled={json.dumps(network)}}}}}')
    return ["-c", f"permissions.{PROFILE}={profile}", "-c", f'default_permissions="{PROFILE}"']


def servers(exe, options, env, cwd):
    """The MCP servers Codex would start as programs, by name, with these options."""
    run = subprocess.run([exe, "mcp", "list", "--json", *options], cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=20, check=True)
    return {s["name"]: s["transport"] for s in json.loads(run.stdout)
            if s["enabled"] and s["transport"]["type"] != "streamable_http"}


def sandboxes_itself(server):
    """Codex's JavaScript runner applies the chat's profile to the code it runs, so ours would stop it from starting."""
    return os.path.realpath(server.get("command") or "").endswith("/cua_node/bin/node_repl")


def connectors(exe, sandbox, env, cwd):
    """Codex options that start every local MCP server inside our sandbox, or None when one would stay outside."""
    found = {n: s for n, s in servers(exe, [], env, cwd).items() if not sandboxes_itself(s)}
    if not found:
        return []
    if any(s["type"] != "stdio" or not re.fullmatch(r"[\w-]+", n, re.ASCII) for n, s in found.items()):
        return None
    wanted = {n: dict(s, command=sandbox[0], args=[*sandbox[1:], s["command"], *(s.get("args") or [])]) for n, s in found.items()}
    option = lambda name, field, value: ["-c", f"mcp_servers.{name}.{field}={json.dumps(value, ensure_ascii=False)}"]
    start = {n: option(n, "command", s["command"]) + option(n, "args", s["args"]) for n, s in wanted.items()}
    now = servers(exe, sum(start.values(), []), env, cwd)
    # An entry of ours replaces a plugin's whole definition (environment, approvals), so that server is turned off.
    off = [n for n in wanted if now.get(n) != wanted[n]]
    for name in off:
        start[name] += option(name, "enabled", False)
        print(f"[owner mode] Codex connector {name} comes from a plugin and is off in this chat", file=sys.stderr)
    options = sum(start.values(), [])
    if off:
        now = servers(exe, options, env, cwd)
    safe = all(sandboxes_itself(s) or s == wanted.get(n) for n, s in now.items())
    return options if safe else None


def configured(env):
    """True when the user's Codex settings could keep our .zshenv from reaching a command."""
    import tomllib
    path = Path(env.get("CODEX_HOME") or Path(env.get("HOME") or Path.home())/".codex")/"config.toml"
    return path.exists() and "shell_environment_policy" in tomllib.loads(path.read_text(encoding="utf-8"))


def login_shell():
    import pwd
    return pwd.getpwuid(os.getuid()).pw_shell


@contextmanager
def attempt(paths, place=None):
    """Give a function that builds the probe command for a socket (or None)."""
    with tempfile.TemporaryDirectory(prefix="ds-probe-", dir=place) as tmp:
        control, full = Path(tmp)/"control", Path(tmp)/"full"
        control.mkdir()
        full.mkdir()
        (full/"x").touch()
        yield lambda socket: [sys.executable, "-I", "-S", "-c", PROBE,
                              json.dumps([list(map(str, paths)), socket, str(control), str(full)])]


def targets(protected, parents):
    files = [p for d in protected if d.is_dir() for p in sorted(d.iterdir())[:1]]
    return [*protected, *files, *parents]


def probe(exe, options, env, cwd, paths, channel):
    """Check on this machine that both protections hold before relying on them."""
    with attempt(paths, "/private/tmp") as run:
        network = "network={enabled=true}" in options[1]
        attempts = [
            [exe, "sandbox", *options, "-P", PROFILE, "-C", str(cwd), "--", *run(network and channel)],
            [ZSH, "-c", shlex.join(run(channel))],
        ]
        running = [subprocess.Popen(a, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, text=True) for a in attempts]
        try:
            return all(p.communicate(timeout=20)[0].split()[-1:] == ["protected"] for p in running)
        finally:
            for p in running:
                if p.poll() is None:
                    p.kill()
                    p.communicate()


def prepare(ws, argv, env, cwd, folder, roots, network, profile):
    """Return (argv, env, guard) for an unwrapped Codex app server, or None to keep it wrapped."""
    import journal_owner
    if login_shell() != ZSH or configured(env):
        return None
    folder = folder.resolve()
    zsh = folder/"zsh"
    zsh.mkdir()
    protected, sandbox = profile(ws, [zsh])
    parents = [*journal_owner.parents(ws), folder]
    if any(c in str(p) for p in [*protected, *parents] for c in "*?[]{}\\\n"):   # Codex reads these as patterns
        return None
    old = env.get("ZDOTDIR")
    (zsh/".zshenv").write_text(ZSHENV.format(
        restore=f"export ZDOTDIR={shlex.quote(old)}" if old else "unset ZDOTDIR",
        sandbox=shlex.join(sandbox), protected=shlex.join(map(str, protected))), encoding="utf-8")
    env = dict(env, ZDOTDIR=str(zsh))
    import protected_files
    options = settings(protected, parents, roots, network, protected_files.codex_access(ws))
    if not probe(argv[0], options, env, cwd, targets(protected, parents), env[journal_owner.CHANNEL]):
        return None
    wrapped = connectors(argv[0], sandbox, env, cwd)
    if wrapped is None:
        return None
    return [*argv, *options, *wrapped], env, Guard(protected)


def key(path):
    """Compare paths as the usual case-insensitive macOS volume does."""
    return tuple(unicodedata.normalize("NFD", part).casefold() for part in Path(os.path.realpath(path)).parts)


class Guard:
    """Refuse approvals that neither protection would cover."""
    profile = PROFILE

    def __init__(self, protected):
        self.protected = [key(p) for p in protected]

    def refuses(self, method, params, item, cwd):
        if method == COMMAND_APPROVAL:
            try:
                argv = shlex.split(params.get("command") or item.get("command") or "")
            except ValueError:
                argv = []
            return not (len(argv) == 3 and argv[0] == ZSH and argv[1] in ("-c", "-lc"))
        paths = [p for c in item.get("changes") or [] for p in (c.get("path"), (c.get("kind") or {}).get("move_path")) if p]
        if params.get("grantRoot") or not paths:
            return True
        return any(key(Path(cwd)/p)[:len(b)] == b for p in paths for b in self.protected)


if __name__ == "__main__":   # Run from a chat: is this command kept away from the books, and can it reach the import socket?
    import journal_owner
    workspace = Path(os.environ["BRIDGE_HOME"]).resolve(strict=True)
    with attempt(targets(journal_owner.profile(workspace)[0], journal_owner.parents(workspace))) as run:
        for name, channel in (("books", None), ("books and import socket", os.environ.get(journal_owner.CHANNEL))):
            print(f"{name}: {subprocess.run(run(channel), text=True, capture_output=True).stdout.strip() or 'failed'}")
