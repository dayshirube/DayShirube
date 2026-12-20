"""YAML の読み込みを使い回す（同じ中身の文字列は2回目から解析しない）。

画面のデータ（/api/data）は、画面に戻るたび・返事が終わるたびにデータの YAML を何十個も読み直す。
同梱の PyYAML は C の高速版が無く遅いので、中身が同じなら前の結果の複製を返す。
呼び出し側が結果を書き換えても控えは変わらない（複製して返す）。
"""
from __future__ import annotations

import copy
import threading

import yaml

_IMMUTABLE = (str, int, float, bool, type(None), bytes)


def _copy(v):
    """YAML の結果の複製。dict・list だけ作り直す（文字列・数・日付は変わらないのでそのまま）。"""
    if isinstance(v, dict):
        return {k: _copy(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_copy(x) for x in v]
    if isinstance(v, _IMMUTABLE) or type(v).__module__ == "datetime":
        return v
    return copy.deepcopy(v)


_MAX_CHARS = 8_000_000   # 控えの合計の上限（文字数）。超えたら古いものから捨てる
_cache: dict[str, object] = {}
_chars = 0
_lock = threading.Lock()
_miss = object()


def install() -> None:
    """yaml.safe_load を、使い回す版に差し替える（何度呼んでもよい）。"""
    if getattr(yaml.safe_load, "_bridge_cached", False):
        return
    orig = yaml.safe_load

    def safe_load(stream):
        global _chars
        if not isinstance(stream, str):
            return orig(stream)
        with _lock:
            value = _cache.pop(stream, _miss)
            if value is not _miss:
                _cache[stream] = value
        if value is _miss:
            value = orig(stream)
            with _lock:
                if len(stream) <= _MAX_CHARS // 4 and stream not in _cache:
                    _cache[stream] = value
                    _chars += len(stream)
                    while _chars > _MAX_CHARS and _cache:
                        oldest = next(iter(_cache))
                        del _cache[oldest]
                        _chars -= len(oldest)
        return _copy(value)

    safe_load._bridge_cached = True
    yaml.safe_load = safe_load
