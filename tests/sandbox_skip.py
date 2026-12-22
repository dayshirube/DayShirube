"""Tests that a command sandbox cannot run skip there and say why, so an AI can run the unit tests inside it.

Claude Code's sandbox on macOS does not let a command listen on local ports, nest another sandbox (bookkeeping
protection), write to /tmp or let sips write its own temp files. Such tests are marked with @outside_sandbox. They
still run where the sandbox is off: tools/prepush.py refuses to pass when it cannot listen, so a push is never
checked without them.
"""
from __future__ import annotations

import socket
import unittest

REASON = "the command sandbox blocks this (local ports, /tmp, nested sandbox); tools/prepush.py runs it outside"


def can_listen() -> bool:
    try:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            probe.listen(1)
        return True
    except OSError:
        return False


SANDBOXED = not can_listen()
outside_sandbox = unittest.skipIf(SANDBOXED, REASON)
