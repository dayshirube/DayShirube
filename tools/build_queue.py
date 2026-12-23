"""Coordinate expensive foreground commands across DayShirube projects on a Mac."""
import os
import stat
import sys
from contextlib import contextmanager


def _build(words):
    while words and (words[0] in ("env", "command", "exec", "time") or
                     ("=" in words[0] and words[0].partition("=")[0].isidentifier())):
        words = words[1:]
    if not words:
        return False
    tool, args = os.path.basename(words[0]), words[1:]
    if tool == "xcrun" and args[:1] == ["xcodebuild"]:
        tool, args = args[0], args[1:]
    if tool == "xcodebuild":
        return not any(a in ("-version", "-help", "-list", "-showsdks", "-showBuildSettings",
                             "-showdestinations", "-showTestPlans") for a in args)
    if tool not in ("npm", "pnpm", "yarn"):
        return False
    while args and args[0].startswith("-"):
        args = args[2:] if args[0] in ("--prefix", "-w", "--workspace") else args[1:]
    if args and args[0] in ("run", "run-script"):
        args = args[1:]
    # Development servers and watch tasks must not hold the slot indefinitely.
    if any(a in ("--watch", "--watchAll", "--watch=true", "--watchAll=true", "-w") for a in args):
        return False
    return bool(args and args[0] in ("test", "t", "test:coverage", "build", "export", "typecheck"))


def heavy(command):
    """Recognize common shell command heads. Never rewrite or evaluate the command."""
    if "npm" not in command and "xcodebuild" not in command and "yarn" not in command:
        return False
    if "<<" in command:
        return False  # do not mistake a here-document's data for a command
    import shlex
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()\n")
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    words = []
    try:
        for token in lexer:
            if token and all(c in ";&|()\n" for c in token):
                if _build(words):
                    return True
                words = []
            else:
                words.append(token)
    except ValueError:
        return False
    return _build(words)


def slot_path():
    # A sandbox or a build can supply its own TMPDIR. Use the same inode across projects.
    return f"/tmp/dayshirube-build-{os.getuid()}.lock"


@contextmanager
def slot(command):
    if sys.platform != "darwin" or os.environ.get("DAYSHIRUBE_BUILD_SLOT") or not heavy(command):
        yield
        return
    import fcntl
    japanese = os.environ.get("DAYSHIRUBE_REPLY_LANGUAGE", "ja").startswith("ja")

    # POSIX record locks belong to the relay process, not the forked command or log drainers.
    # Keep the empty file in place so all waiters always lock the same inode.
    fd = None
    try:
        try:
            fd = os.open(slot_path(), os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
            info = os.fstat(fd)
            if info.st_uid != os.getuid() or not stat.S_ISREG(info.st_mode):
                raise PermissionError()
            try:
                fcntl.lockf(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                print("DayShirube：ほかのビルド・検査の終了を待っています。" if japanese else
                      "DayShirube: waiting for another build or test to finish.", file=sys.stderr, flush=True)
                fcntl.lockf(fd, fcntl.LOCK_EX)
        except OSError:
            print("DayShirube：順番待ちが使えないため、そのまま実行します。" if japanese else
                  "DayShirube: build queue unavailable, proceeding without a slot.", file=sys.stderr)
            yield
            return
        os.environ["DAYSHIRUBE_BUILD_SLOT"] = str(os.getpid())
        try:
            yield
        finally:
            os.environ.pop("DAYSHIRUBE_BUILD_SLOT", None)
    finally:
        if fd is not None:
            os.close(fd)
