"""Run a command and hide secrets in what it prints before the AI sees it (started by output_shell.sh, or by codex_shell/).

Output is passed on line by line, the exit status and signals stay the command's own, and a program the command
left running in the background keeps its output without holding this one back. If the check itself cannot start,
the command does not run. A command that was given a terminal gets one of its own.
"""
import os
import select
import signal
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I leaves this folder out
import env_values  # noqa: E402
from secret_patterns import Output  # noqa: E402

BUSY_NICE = 5
IDLE = 1.0   # seconds before an unfinished line (a prompt, a progress mark) is passed on


def same(a, b):
    a, b = os.fstat(a), os.fstat(b)
    return (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)


def write(fd, data):
    while data:
        data = data[os.write(fd, data):]


def start(argv, pipes):
    """Start the command with its output in the pipes."""
    pid = os.fork()
    if pid:
        return pid
    for target, end in pipes:
        os.dup2(end, target)
    start_here(argv)


def yield_on_busy_mac():
    """Give interactive work preference when the one-minute load reaches CPU capacity."""
    if sys.platform != "darwin":
        return
    try:
        cores = os.cpu_count()
        if cores and os.getloadavg()[0] >= cores and os.getpriority(os.PRIO_PROCESS, 0) < BUSY_NICE:
            os.setpriority(os.PRIO_PROCESS, 0, BUSY_NICE)
    except OSError:
        # A restricted command can still run with its inherited priority.
        pass


def start_here(argv):
    """Become the command."""
    yield_on_busy_mac()
    try:
        for name in ("SIGPIPE", "SIGXFSZ"):   # Python ignores these; the command must not
            signal.signal(getattr(signal, name), signal.SIG_DFL)
        os.execvp(argv[0], argv)
    except OSError as ex:
        os.write(2, f"{argv[0]}: {ex.strerror}\n".encode())
    os._exit(127)


def terminal(argv):
    """Start the command in a terminal like ours, which then only passes keys and output on.
    Returns (process, its terminal, a function that gives ours back)."""
    import fcntl
    import termios
    import tty
    before = termios.tcgetattr(0)
    master, inner = os.openpty()
    termios.tcsetattr(inner, termios.TCSANOW, before)
    pid = os.fork()
    if not pid:
        os.setsid()
        fcntl.ioctl(inner, termios.TIOCSCTTY, 0)
        for fd in (0, 1, 2):
            os.dup2(inner, fd)
        start_here(argv)
    os.close(inner)

    def resize(*_):
        try:
            fcntl.ioctl(master, termios.TIOCSWINSZ, fcntl.ioctl(1, termios.TIOCGWINSZ, bytes(8)))
        except OSError:
            pass

    def restore():
        try:
            termios.tcsetattr(0, termios.TCSADRAIN, before)
        except (OSError, termios.error):
            pass

    resize()
    signal.signal(signal.SIGWINCH, resize)
    tty.setraw(0, termios.TCSANOW)
    return pid, master, restore


def main(argv):
    from build_queue import slot
    command = argv[argv.index("-c") + 1] if "-c" in argv else argv[-1]
    with slot(command):
        return run_command(argv, command)


def run_command(argv, command):
    keys, restore, idle = None, lambda: None, IDLE
    env = env_values.for_command(command, os.getcwd())
    try:
        pid, keys, restore = terminal(argv) if os.isatty(0) and os.isatty(1) else (0, None, restore)
    except OSError:   # a sandbox may refuse new terminals: the output is still checked, through a pipe
        pid = 0
    if pid:
        sources, idle = {keys: (1, Output(env=env))}, 0.1   # someone is waiting for the prompt
    else:
        targets = [[1, 2]] if same(1, 2) else [[1], [2]]   # one pipe keeps the order of a shared file
        sources, ends = {}, []
        for fds in targets:
            r, w = os.pipe()
            sources[r] = (fds[0], Output(env=env))
            ends += [(fd, w) for fd in fds]
        pid = start(argv, ends)
        for w in {w for _, w in ends}:
            os.close(w)
    try:
        status = relay(pid, sources, keys, idle)
    finally:
        restore()
    if os.WIFSIGNALED(status):   # end the same way
        number = os.WTERMSIG(status)
        if number not in (signal.SIGKILL, signal.SIGSTOP):
            signal.signal(number, signal.SIG_DFL)
        os.kill(os.getpid(), number)
        return 128 + number
    return os.WEXITSTATUS(status)


def relay(pid, sources, keys, idle):
    """Pass output (and, with a terminal, keys) on until the command ends. Returns its wait status."""
    wake, notify = os.pipe()
    os.set_blocking(notify, False)
    signal.set_wakeup_fd(notify, warn_on_full_buffer=False)
    signal.signal(signal.SIGCHLD, lambda *_: None)
    for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(number, lambda n, _: os.kill(pid, n))
    status, waiting = None, False
    while sources:
        # After the command ended, take only what is already in the pipes.
        ready = select.select([*sources, wake, *([0] if keys else [])], [], [], 0 if status is not None else idle if waiting else None)[0]
        if status is not None and not set(ready) & set(sources):
            if os.fork():   # a background program still holds a pipe: a copy of this process stays for it
                break
            status = keys = None
            signal.signal(signal.SIGCHLD, signal.SIG_DFL)
            pid = 0
            for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
                signal.signal(number, signal.SIG_DFL)
            continue
        if wake in ready:
            os.read(wake, 512)
        if keys and 0 in ready:
            try:
                typed = os.read(0, 4096)
                write(keys, typed)
            except OSError:
                typed = b""
            if not typed:   # our terminal is gone
                keys = None
        try:
            for r in [r for r in ready if r in sources]:
                fd, output = sources[r]
                try:
                    data = os.read(r, 65536)
                except OSError:   # how a terminal ends on Linux
                    data = b""
                write(fd, output.feed(data) if data else output.close())
                if not data:
                    os.close(r)
                    del sources[r]
                    keys = None
            if not ready and waiting:
                for fd, output in sources.values():
                    write(fd, output.idle())
            waiting = bool(ready) and any(output.rest for _, output in sources.values())
        except OSError:   # nobody reads the output any more
            for r in sources:
                os.close(r)
            sources = {}
        if pid and status is None:
            done, code = os.waitpid(pid, os.WNOHANG)
            status = code if done else None
    if not pid:
        os._exit(0)   # the copy that stayed for a background program
    return os.waitpid(pid, 0)[1] if status is None else status


if __name__ == "__main__":
    os._exit(main(sys.argv[1:]))
