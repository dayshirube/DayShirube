"""Run a test server without a port, for browser tests inside a command sandbox.

A sandbox that may not listen on local ports (Claude Code's on macOS) cannot start the test server, so the test
used to run outside it and needed an approval. With DAYSHIRUBE_TEST_PIPE=1, the server keeps its handler and threads
but takes requests from the test process instead: one JSON line per request on fd 3, one per response on fd 4
(tests/pipe-fixture.cjs is the other end). Each request goes through a socketpair, so the handler sees a normal
connection and nothing is bound.
"""
from __future__ import annotations

import base64
import http.server
import json
import os
import socket
import threading

ENV = "DAYSHIRUBE_TEST_PIPE"
PORT_ENV = "DAYSHIRUBE_TEST_PIPE_PORT"


class PipeHTTPServer(http.server.ThreadingHTTPServer):
    """Same as ThreadingHTTPServer, but serve_forever() answers requests from the pipe."""

    def server_bind(self):   # nothing to bind
        self.server_name, self.server_port = "127.0.0.1", self.server_address[1]

    def server_activate(self):
        pass

    taken = False

    def serve_forever(self, poll_interval=0.5):
        # Only the app's server answers the pipe (DAYSHIRUBE_TEST_PIPE_PORT); others, such as the phone entrance, wait
        want = os.environ.get(PORT_ENV)
        if PipeHTTPServer.taken or (want and str(self.server_address[1]) != want):
            threading.Event().wait()
        PipeHTTPServer.taken = True
        _trust_the_test()
        out_lock = threading.Lock()
        with os.fdopen(3, "rb", buffering=0) as inbox, os.fdopen(4, "wb", buffering=0) as outbox:
            def reply(rid, raw):
                line = json.dumps({"id": rid, "raw": base64.b64encode(raw).decode()}).encode() + b"\n"
                with out_lock:
                    outbox.write(line)

            def one(rid, raw):
                ours, theirs = socket.socketpair()
                try:
                    self.process_request(theirs, ("127.0.0.1", 0))   # a thread per request, as when listening
                    ours.sendall(raw)
                    chunks = []
                    while chunk := ours.recv(65536):
                        chunks.append(chunk)
                    reply(rid, b"".join(chunks))
                except OSError:
                    reply(rid, b"")
                finally:
                    ours.close()

            for line in iter(inbox.readline, b""):
                msg = json.loads(line)
                threading.Thread(target=one, args=(msg["id"], base64.b64decode(msg["raw"])), daemon=True).start()

    def shutdown(self):
        pass


def _trust_the_test():
    """Requests on the pipe come from the test that started the server, which also runs its browser: the same as
    the starter that tools/screen_caller.py accepts on a port. A piped request has no connection to look up."""
    try:
        import screen_caller
    except ImportError:
        return
    real = screen_caller.allowed
    screen_caller.allowed = lambda client_port, server_port: client_port == 0 or real(client_port, server_port)


def install() -> bool:
    """With DAYSHIRUBE_TEST_PIPE=1, servers created after this take requests from the pipe."""
    if os.environ.get(ENV) != "1":
        return False
    http.server.ThreadingHTTPServer = PipeHTTPServer
    return True
