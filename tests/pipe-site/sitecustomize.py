"""Python started by tests/pipe-fixture.cjs (PYTHONPATH points here): its HTTP server takes requests through a pipe.

Python runs only the first sitecustomize on the path, so the one that this shadows (Homebrew's, say) runs after.
"""
import importlib.util
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if os.environ.get("DAYSHIRUBE_TEST_PIPE") == "1":
    sys.path.insert(0, os.path.dirname(_HERE))
    try:
        import pipe_server
        pipe_server.install()
    finally:
        sys.path.remove(os.path.dirname(_HERE))

for _dir in sys.path:
    _file = os.path.join(_dir, "sitecustomize.py")
    if _dir and os.path.abspath(_dir) != _HERE and os.path.isfile(_file):
        _spec = importlib.util.spec_from_file_location("_sitecustomize_shadowed", _file)
        _spec.loader.exec_module(importlib.util.module_from_spec(_spec))
        break
