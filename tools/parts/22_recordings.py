# tasks.py の一部: 会議の録音・録画（メモ帳の「⏺ 録音」「⏺ 録画」）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む。
# 画面（app/js/features/recorder.js）が MediaRecorder の WebM を10秒ごとに送り、ここで1本のファイルに足していく。
# 置き場は data/recordings/（<id>.webm と <id>.json）。大きいので Git には入れない（フォルダの中に .gitignore を置く）。
# Recordings are kept until deleted by hand. Set preferences.recordings_keep_days in the profile to delete them after that many days.
from __future__ import annotations

import threading as _rec_threading

REC_DIR = DATA / "recordings"
REC_KEEP_DAYS = 0   # 0 = never delete automatically
REC_CHUNK_MAX = 64 * 1024 * 1024   # 1回に受け取る大きさの上限（10秒分なら数 MB）
REC_STALE_SEC = 180                # これだけ届かなければ「中断」（ブラウザが落ちた など）
_REC_LOCK = _rec_threading.Lock()
_REC_ID = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}_(audio|video)(-\d+)?$")


def _rec_dir() -> Path:
    REC_DIR.mkdir(parents=True, exist_ok=True)
    gi = REC_DIR / ".gitignore"
    if not gi.exists():   # 自動バックアップ（git add -A）に入れない。ワークスペースの .gitignore に頼らない
        gi.write_text("# 録音・録画は大きいので Git に入れない（tools/parts/22_recordings.py）\n*\n", encoding="utf-8")
    return REC_DIR


def _rec_paths(rid: str) -> tuple[Path, Path]:
    if not _REC_ID.match(rid or ""):
        raise ValueError("録音の id が不正です")
    d = _rec_dir()
    return d / f"{rid}.webm", d / f"{rid}.json"


def _rec_meta(rid: str) -> dict:
    import json
    _, mf = _rec_paths(rid)
    return json.loads(mf.read_text(encoding="utf-8"))


def _rec_save_meta(m: dict) -> None:
    import json
    _, mf = _rec_paths(m["id"])
    tmp = mf.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(mf)


def rec_start(req: dict) -> dict:
    kind = "video" if req.get("kind") == "video" else "audio"
    now = dt.datetime.now()
    base = f"{now:%Y-%m-%d_%H%M%S}_{kind}"
    with _REC_LOCK:
        rid, n = base, 1
        while _rec_paths(rid)[1].exists():
            n += 1
            rid = f"{base}-{n}"
        f, _ = _rec_paths(rid)
        f.write_bytes(b"")
        ctx = req.get("context") if isinstance(req.get("context"), dict) else None
        m = {"id": rid, "kind": kind, "mime": str(req.get("mime") or "")[:80], "status": "recording",
             "started": now.isoformat(timespec="seconds"), "ended": None, "duration_ms": None, "size": 0, "next": 0,
             "context": {k: ctx.get(k) for k in ("date", "time", "title", "kind", "task") if ctx.get(k) is not None} if ctx else None,
             "memo": str(req.get("memo") or "") or None, "sys_audio": bool(req.get("sys_audio")), "mic": bool(req.get("mic"))}
        _rec_save_meta(m)
    return m


def rec_chunk(rid: str, seq: int, body: bytes) -> dict:
    with _REC_LOCK:
        m = _rec_meta(rid)
        if m["status"] != "recording":
            raise ValueError("この録音はもう終わっています")
        if seq != m["next"]:   # 順番が崩れたら足さない（画面は1つずつ順に送る）
            raise ValueError(f"順番が違います（{seq}。次は {m['next']}）")
        f, _ = _rec_paths(rid)
        with f.open("ab") as fh:
            fh.write(body)
        m["next"] = seq + 1
        m["size"] = f.stat().st_size
        _rec_save_meta(m)
    return {"id": rid, "next": m["next"], "size": m["size"]}


def rec_stop(rid: str, duration_ms: int | None) -> dict:
    with _REC_LOCK:
        m = _rec_meta(rid)
        f, _ = _rec_paths(rid)
        if m["status"] == "recording" and duration_ms and duration_ms > 0:
            try:
                webm_set_duration(f, float(duration_ms))
            except Exception as ex:   # 直せなくても再生はできる（シークバーが出ないだけ）
                sys.stderr.write(f"録音の長さを書けませんでした（{rid}）: {ex}\n")
        m.update(status="done", ended=dt.datetime.now().isoformat(timespec="seconds"),
                 duration_ms=int(duration_ms) if duration_ms else None, size=f.stat().st_size if f.exists() else 0)
        _rec_save_meta(m)
    return m


def rec_delete(rid: str) -> dict:
    with _REC_LOCK:
        for p in _rec_paths(rid):
            p.unlink(missing_ok=True)
    return {"deleted": rid}


def rec_link(rid: str, memo: str | None, context: dict | None) -> dict:
    """録音を、後から保存したメモ・選び直した時間帯に結びつける。"""
    with _REC_LOCK:
        m = _rec_meta(rid)
        if memo is not None:
            m["memo"] = memo or None
        if isinstance(context, dict):
            m["context"] = {k: context.get(k) for k in ("date", "time", "title", "kind", "task") if context.get(k) is not None}
        _rec_save_meta(m)
    return m


def rec_cleanup() -> list[str]:
    """保存期間を過ぎた録音を消す。録音中のものは消さない。"""
    days = (load_profile().get("preferences") or {}).get("recordings_keep_days", REC_KEEP_DAYS)
    try:
        days = int(days)
    except (TypeError, ValueError):
        days = REC_KEEP_DAYS
    if days <= 0 or not REC_DIR.exists():
        return []
    limit = dt.datetime.now() - dt.timedelta(days=days)
    gone = []
    for mf in REC_DIR.glob("*.json"):
        try:
            m = _rec_meta(mf.stem)
            if m.get("status") != "recording" and dt.datetime.fromisoformat(m["started"]) < limit:
                rec_delete(m["id"])
                gone.append(m["id"])
        except Exception:
            continue
    return gone


def rec_list() -> dict:
    import time
    out = []
    if REC_DIR.exists():
        for mf in sorted(REC_DIR.glob("*.json"), reverse=True):
            try:
                m = _rec_meta(mf.stem)
            except Exception:
                continue
            f = REC_DIR / f"{m['id']}.webm"
            if m["status"] == "recording" and (not f.exists() or time.time() - f.stat().st_mtime > REC_STALE_SEC):
                m["status"] = "interrupted"   # 書き換えはしない（画面が戻ってきたら続けられるように）
            m.pop("next", None)
            out.append(m)
    days = (load_profile().get("preferences") or {}).get("recordings_keep_days", REC_KEEP_DAYS)
    return {"recordings": out, "keep_days": days, "dir": str(REC_DIR)}


# ---------- WebM（Matroska）に長さを書く ----------
# MediaRecorder の WebM には長さ（Duration）が入らないので、ブラウザで再生するとシークバーが使えない。
# 止めたときに、Segment > Info の中へ Duration を足す（ffmpeg が無くても直せるように、ここで書く）。

def _ebml_vint(b: bytes, i: int, keep_marker: bool) -> tuple[int, int]:
    first = b[i]
    n = 1
    while n <= 8 and not (first & (0x80 >> (n - 1))):
        n += 1
    if n > 8:
        raise ValueError("EBML の長さが読めません")
    v = first if keep_marker else first & (0xFF >> n)
    for k in range(1, n):
        v = (v << 8) | b[i + k]
    if not keep_marker and v == (1 << (7 * n)) - 1:
        v = -1   # 長さ不明（ライブの Segment・Cluster）
    return v, n


def webm_set_duration(path: Path, duration_ms: float) -> bool:
    """WebM の Info に Duration（ミリ秒。TimecodeScale が既定の 1ms のとき）を足す。足したら True。"""
    import shutil
    import struct
    with path.open("rb") as fh:
        head = fh.read(64 * 1024)   # EBML ヘッダ・Segment の先頭・Info はファイルの頭にある
    i = 0
    eid, n = _ebml_vint(head, i, True); i += n
    if eid != 0x1A45DFA3:
        raise ValueError("WebM ではありません")
    size, n = _ebml_vint(head, i, False); i += n + size
    eid, n = _ebml_vint(head, i, True); i += n
    if eid != 0x18538067:
        raise ValueError("Segment が見つかりません")
    _, n = _ebml_vint(head, i, False); i += n
    while i < len(head) - 12:
        at = i
        eid, n = _ebml_vint(head, i, True); i += n
        size, n2 = _ebml_vint(head, i, False); i += n2
        if eid == 0x1549A766:   # Info
            body_at, body_end = i, i + size
            j, scale = body_at, 1_000_000
            while j < body_end:
                cid, cn = _ebml_vint(head, j, True); j += cn
                csz, cn2 = _ebml_vint(head, j, False); j += cn2
                if cid == 0x4489:
                    return False   # もう入っている
                if cid == 0x2AD7B1:
                    scale = int.from_bytes(head[j:j + csz], "big")
                j += csz
            dur = struct.pack(">d", duration_ms * 1_000_000 / scale)
            new_info = b"\x15\x49\xA7\x66" + b"\x01" + (size + 11).to_bytes(7, "big") + head[body_at:body_end] + b"\x44\x89\x88" + dur
            tmp = path.with_suffix(".webm.tmp")
            with path.open("rb") as src, tmp.open("wb") as dst:
                dst.write(head[:at])
                dst.write(new_info)
                src.seek(body_end)
                shutil.copyfileobj(src, dst, 4 * 1024 * 1024)
            tmp.replace(path)
            return True
        if size < 0:
            break
        i += size
    raise ValueError("Info が見つかりません")
