"""Run a command and hide secrets in what it prints before the AI sees it (started by output_shell.sh).

Output is passed on line by line, the exit status and signals stay the command's own, and a program the command
left running in the background keeps its output without holding this one back. If the check itself cannot start,
the command does not run.
"""
import os
import select
import signal
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # -I leaves this folder out
from secret_patterns import Output  # noqa: E402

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
    try:
        for target, end in pipes:
            os.dup2(end, target)
        for name in ("SIGPIPE", "SIGXFSZ"):   # Python ignores these; the command must not
            signal.signal(getattr(signal, name), signal.SIG_DFL)
        os.execvp(argv[0], argv)
    except OSError as ex:
        os.write(2, f"{argv[0]}: {ex.strerror}\n".encode())
    os._exit(127)


def main(argv):
    targets = [[1, 2]] if same(1, 2) else [[1], [2]]   # one pipe keeps the order of a shared file
    sources, ends = {}, []
    for fds in targets:
        r, w = os.pipe()
        sources[r] = (fds[0], Output())
        ends += [(fd, w) for fd in fds]
    pid = start(argv, ends)
    for w in {w for _, w in ends}:
        os.close(w)
    wake, notify = os.pipe()
    os.set_blocking(notify, False)
    signal.set_wakeup_fd(notify, warn_on_full_buffer=False)
    signal.signal(signal.SIGCHLD, lambda *_: None)
    for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(number, lambda n, _: os.kill(pid, n))
    status, waiting = None, False
    while sources:
        # After the command ended, take only what is already in the pipes.
        ready = select.select([*sources, wake], [], [], 0 if status is not None else IDLE if waiting else None)[0]
        if status is not None and not set(ready) & set(sources):
            if os.fork():   # a background program still holds a pipe: a copy of this process stays for it
                break
            status = None
            signal.signal(signal.SIGCHLD, signal.SIG_DFL)
            pid = 0
            for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
                signal.signal(number, signal.SIG_DFL)
            continue
        if wake in ready:
            os.read(wake, 512)
        try:
            for r in [r for r in ready if r in sources]:
                fd, output = sources[r]
                data = os.read(r, 65536)
                write(fd, output.feed(data) if data else output.close())
                if not data:
                    os.close(r)
                    del sources[r]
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
        return 0
    if status is None:
        while True:
            try:
                status = os.waitpid(pid, 0)[1]
                break
            except InterruptedError:
                pass
    if os.WIFSIGNALED(status):   # end the same way
        number = os.WTERMSIG(status)
        if number not in (signal.SIGKILL, signal.SIGSTOP):
            signal.signal(number, signal.SIG_DFL)
        os.kill(os.getpid(), number)
        return 128 + number
    return os.WEXITSTATUS(status)


if __name__ == "__main__":
    os._exit(main(sys.argv[1:]))
