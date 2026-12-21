"""Cut the sound out of a WebM recording, a few minutes at a time.

The screen decodes each part and sends it to the local Whisper. A long screen
recording is hundreds of MB, so only block headers are read here and video is skipped.
MediaRecorder writes clusters of unknown size, so the file is read as a flat list.
"""
from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path
from typing import BinaryIO

PART_MS = 300_000
CLUSTER_MS = 20_000   # block times are 16-bit offsets from their cluster

EBML, SEGMENT, INFO, TRACKS, TRACK = 0x1A45DFA3, 0x18538067, 0x1549A966, 0x1654AE6B, 0xAE
CLUSTER, TIMECODE, SIMPLE_BLOCK, BLOCK_GROUP, BLOCK = 0x1F43B675, 0xE7, 0xA3, 0xA0, 0xA1
TRACK_NUMBER, TRACK_TYPE, AUDIO = 0xD7, 0x83, 2
UNKNOWN = b"\x01\xff\xff\xff\xff\xff\xff\xff"


def _vint(fh: BinaryIO, keep_marker: bool) -> tuple[int, int] | None:
    first = fh.read(1)
    if not first or not first[0]:
        return None
    n = 9 - first[0].bit_length()
    rest = fh.read(n - 1)
    if len(rest) != n - 1:
        return None
    value = int.from_bytes(first + rest, "big")
    if keep_marker:
        return value, n
    value &= (1 << (7 * n)) - 1
    return (-1 if value == (1 << (7 * n)) - 1 else value), n


def _elements(fh: BinaryIO, end: int) -> Iterator[tuple[int, int, int]]:
    """Yield (id, body start, size), stepping into containers that hold blocks."""
    while fh.tell() < end:
        eid = _vint(fh, True)
        size = _vint(fh, False) if eid else None
        if not eid or not size:
            return
        start = fh.tell()
        if eid[0] in (SEGMENT, CLUSTER, BLOCK_GROUP):
            continue
        if size[0] < 0 or start + size[0] > end:   # cut off when the browser stopped
            return
        yield eid[0], start, size[0]
        fh.seek(start + size[0])


def _element(eid: int, body: bytes) -> bytes:
    raw = eid.to_bytes((eid.bit_length() + 7) // 8, "big")
    return raw + b"\x01" + len(body).to_bytes(7, "big") + body


def _audio_track(fh: BinaryIO, start: int, size: int) -> tuple[int, bytes] | None:
    fh.seek(start)
    for eid, at, n in _elements(fh, start + size):
        if eid != TRACK:
            continue
        fh.seek(at)
        fields = {}
        for field, pos, length in _elements(fh, at + n):
            if field in (TRACK_NUMBER, TRACK_TYPE):
                fh.seek(pos)
                fields[field] = int.from_bytes(fh.read(length), "big")
        if fields.get(TRACK_TYPE) == AUDIO:
            fh.seek(at)
            return fields[TRACK_NUMBER], _element(TRACK, fh.read(n))
        fh.seek(at + n)
    return None


def audio_part(path: Path, part: int) -> tuple[bytes, bool]:
    """Return (audio-only WebM of this part, whether it is the last one). Empty when there is no sound in it."""
    if part < 0:
        raise ValueError("part must not be negative")
    lo, hi = part * PART_MS, (part + 1) * PART_MS
    head, info, track, cluster, opened = b"", b"", None, 0, None
    out: list[bytes] = []
    last = True
    with path.open("rb") as fh:
        for eid, start, size in _elements(fh, os.fstat(fh.fileno()).st_size):
            if eid in (EBML, INFO, TIMECODE):
                fh.seek(start)
                body = fh.read(size)
                if eid == EBML:
                    head = _element(EBML, body)
                elif eid == INFO:
                    info = _element(INFO, body)
                else:
                    cluster = int.from_bytes(body, "big")
            elif eid == TRACKS:
                track = _audio_track(fh, start, size)
                if not track:
                    raise ValueError("音が入っていません")
            elif eid in (SIMPLE_BLOCK, BLOCK) and track:
                fh.seek(start)
                number = _vint(fh, False)
                if not number or number[0] != track[0]:
                    continue
                at = cluster + int.from_bytes(fh.read(2), "big", signed=True)
                if at < lo:
                    continue
                if at >= hi:
                    last = False
                    break
                flags = fh.read(1)[0] | 0x80   # every audio frame is a key frame
                data = fh.read(start + size - fh.tell())
                if opened is None or not 0 <= at - opened < CLUSTER_MS:
                    opened = at
                    out.append(CLUSTER.to_bytes(4, "big") + UNKNOWN + _element(TIMECODE, (at - lo).to_bytes(4, "big")))
                out.append(_element(SIMPLE_BLOCK, bytes([0x80 | track[0]]) + (at - opened).to_bytes(2, "big") + bytes([flags]) + data))
    if not out or not track:
        return b"", last
    return b"".join([head, SEGMENT.to_bytes(4, "big"), UNKNOWN, info, _element(TRACKS, track[1]), *out]), last
