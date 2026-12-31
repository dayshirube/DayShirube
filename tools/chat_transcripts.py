"""Read the record of a conversation on from where it was read last.

The records (Claude Code's transcripts, data/chat_logs/<session>.jsonl) only grow, and a long one takes seconds to read
and check for secrets. So the entries up to a safe point are kept in memory, already without secrets, together with the
place in the file. The next reader starts there. A file that was replaced or cut is read from the start.
"""
from __future__ import annotations

from collections import OrderedDict
import os
from pathlib import Path
import threading

KEEP = 8      # conversations in memory
MARK = 256    # bytes before the place that must still be the same


class Log:
    """What is known of one file. Use it through `reading`, which lets one thread at a time in."""

    def __init__(self):
        self.lock = threading.Lock()
        self.reset()

    def reset(self) -> None:
        self.place = self.count = 0   # bytes and lines read
        self.file = None              # device and inode
        self.mark = b""
        self.entries: list[dict] = []
        self.state = None             # what the reader needs to go on
        self.tail: tuple | None = None   # (size, time, entries after the place) of the last reading

    def lines(self, fp):
        """(number, place, line) from the known place on. A half-written last line is given too, as the reader skips it."""
        fp.seek(self.place)
        at, number = self.place, self.count
        for line in fp:
            yield number, at, line
            at += len(line)
            number += 1

    def keep(self, fp, place: int, count: int, entries: list[dict], state=None) -> None:
        """Everything before `place` is settled: `entries` are the ones since the last call."""
        here = fp.tell()
        start = max(0, place - MARK)
        fp.seek(start)
        self.mark = fp.read(place - start)
        fp.seek(here)
        self.place, self.count, self.state = place, count, state
        self.entries += entries


_LOGS: OrderedDict[tuple, Log] = OrderedDict()
_LOCK = threading.Lock()


def read(path: Path, kind: tuple, reader) -> list[dict]:
    """reader(log, fp) returns the entries after the last place it kept. The dicts returned here are the caller's own."""
    key = (str(path), *kind)
    with _LOCK:
        log = _LOGS.setdefault(key, Log())
        _LOGS.move_to_end(key)
        while len(_LOGS) > KEEP:
            _LOGS.popitem(last=False)
    with log.lock, path.open("rb") as fp:
        stat = os.fstat(fp.fileno())
        file, now = (stat.st_dev, stat.st_ino), (stat.st_size, stat.st_mtime_ns)
        if log.tail and log.file == file and log.tail[0] == now:
            return [dict(m) for m in (*log.entries, *log.tail[1])]
        if log.place:
            start = max(0, log.place - MARK)
            fp.seek(start)
            if log.file != file or stat.st_size < log.place or fp.read(log.place - start) != log.mark:
                log.reset()
        log.file, log.tail = file, None
        tail = reader(log, fp)
        log.tail = (now, tail)
        return [dict(m) for m in (*log.entries, *tail)]
