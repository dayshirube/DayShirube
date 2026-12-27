"""「写真で仕上げる」: jobs and results of the wardrobe pack's AI try-on (setup: wardrobe_finish_setup.py, drawing: _worker.py).

Both run as separate processes and report through a file, so closing the screen or restarting serve does not stop them.
Results live in data/wardrobe/finish/. A result disappears with the photos it was made from.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import secrets
import shutil
import signal
import subprocess
import sys
import time

import wardrobe_finish_setup as setup
import wardrobe_store as store

KEEP = 30
CATEGORIES = {"top": "tops", "outer": "tops", "bottom": "bottoms", "dress": "one-pieces"}
# The samples that can be worn here (packs/wardrobe/samples.js)
SAMPLES = {"work-jacket": "outer", "oxford": "top", "pleats": "bottom", "cable-knit": "top", "indigo": "bottom",
           "dress": "dress", "breton": "top", "trench": "outer"}
PEOPLE = {"woman": "model-woman-front.webp", "man": "model-front.webp"}
_CHILDREN: list[subprocess.Popen] = []


def unsupported() -> str:
    if sys.platform != "darwin" or platform.machine() != "arm64":
        return "今は Apple シリコンの Mac だけで使えます"
    if int((platform.mac_ver()[0] or "0").split(".")[0]) < 14:
        return "macOS 14 以降で使えます"
    if os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") < 15 * 1024 ** 3:
        return "メモリが 16GB 以上の Mac で使えます"
    return ""


def _json(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def _alive(lock: Path) -> bool:
    """Whether the process started with this lock file still runs. It holds the lock, and the system lets go of it at the end."""
    import fcntl
    _CHILDREN[:] = [child for child in _CHILDREN if child.poll() is None]
    try:
        with lock.open("rb") as f:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except FileNotFoundError:
        return False
    except BlockingIOError:
        return True
    return False


def _spawn(command: list[str], lock: Path, log: Path) -> None:
    import fcntl
    with lock.open("a") as held, log.open("wb") as out:
        for left in range(100, -1, -1):   # the one before may still be giving back the memory of the GPU
            try:
                fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if not left:
                    raise ValueError("前の処理が終わるのを待っています。少し置いてからお試しください") from None
                time.sleep(.05)
        held.truncate(0)
        child = subprocess.Popen(["/usr/bin/caffeinate", "-i", *command], stdin=subprocess.DEVNULL, stdout=out, stderr=out,
                                 pass_fds=(held.fileno(),), start_new_session=True)   # caffeinate: the Mac stays awake
        held.write(str(child.pid))
    _CHILDREN.append(child)


def _stop(lock: Path) -> None:
    if not _alive(lock):
        return
    try:
        os.killpg(int(lock.read_text(encoding="utf-8")), signal.SIGTERM)   # its own session: nobody else is in the group
    except (ValueError, ProcessLookupError):
        return
    for _ in range(40):
        if not _alive(lock):
            return
        time.sleep(.05)


def _setup_state() -> dict:
    seen = _json(setup.HOME / "setup.json")
    running = _alive(setup.HOME / "setup.lock")
    error = seen.get("error", "")
    if not running and not error and seen.get("step") not in (None, "done"):
        error = "準備の途中で止まりました。もう一度準備すると、続きから取り寄せます"
    return {"running": running, "step": seen.get("step", ""), "done": seen.get("done", 0),
            "total": seen.get("total") or setup.SIZE, "error": "" if running else error}


def _folder(ws: Path) -> Path:
    folder = ws / "data" / "wardrobe" / "finish"
    if folder.is_symlink():
        raise ValueError("クローゼットの保存先を確認してください。ワークスペース内の実フォルダを使用します")
    return folder


def _index(ws: Path) -> list[dict]:
    rows = _json(_folder(ws) / "finish.private.json").get("results")
    return rows if isinstance(rows, list) else []


def _picture(ws: Path, key: str) -> Path:
    return _folder(ws) / f"{key}.private.jpg"


def _keep(ws: Path, rows: list[dict], state: dict) -> list[dict]:
    """Drop results whose photos were removed or replaced, then the oldest ones, and the files nobody lists."""
    alive = store.references(state)
    kept = [row for row in rows if set(row["photos"]) <= alive and _picture(ws, row["id"]).is_file()][-KEEP:]
    if kept != _index(ws):
        setup.write_json(_folder(ws) / "finish.private.json", {"results": kept})
    names = {row["id"] for row in kept}
    for path in _folder(ws).glob("*.private.jpg"):
        if path.name.removesuffix(".private.jpg") not in names:
            path.unlink(missing_ok=True)
    return kept


def prune(ws: Path) -> None:
    if _folder(ws).is_dir():
        with store.locked(ws):
            _keep(ws, _index(ws), store.load(ws))


def _collect(ws: Path) -> dict | None:
    """The running job for the screen. A finished one becomes a result here."""
    folder = _folder(ws)
    if not (folder / "job.json").is_file():
        return None
    with store.locked(ws):
        job, seen = _json(folder / "job.json"), _json(folder / "progress.json")
        if not job:
            return None
        shown = {k: job["row"][k] for k in ("itemIds", "person", "angle")} | {
            "running": True, "step": seen.get("step", "load"), "done": seen.get("done", 0), "total": seen.get("total", 0), "error": ""}
        if seen.get("step") == "done" and (folder / "out.jpg").is_file():
            row = job["row"]
            (folder / "out.jpg").replace(_picture(ws, row["id"]))
            same = [r for r in _index(ws) if (set(r["itemIds"]), r["person"], r["angle"]) != (set(row["itemIds"]), row["person"], row["angle"])]
            _keep(ws, [*same, row], store.load(ws))
            _clear(folder)
            return None
        if _alive(folder / "job.lock"):
            return shown
        return shown | {"running": False, "error": "途中で止まりました。ほかの重いアプリを閉じて、もう一度お試しください"}


def _clear(folder: Path) -> None:
    for name in ("job.json", "progress.json", "input.json", "out.jpg"):
        (folder / name).unlink(missing_ok=True)


def status(ws: Path) -> dict:
    reason = unsupported()
    if reason:
        return {"supported": False, "reason": reason, "ready": False, "results": []}
    job = _collect(ws)
    return {"supported": True, "reason": "", "ready": setup.ready(), "size": setup.SIZE, "setup": _setup_state(), "job": job,
            "results": [{k: row[k] for k in ("id", "itemIds", "person", "angle", "createdAt")} for row in reversed(_index(ws))]}


def image(ws: Path, key: str) -> bytes:
    if key not in {row["id"] for row in _index(ws)}:
        raise FileNotFoundError("写真が見つかりません")
    path = _picture(ws, key)
    if path.is_symlink():
        raise FileNotFoundError("写真が見つかりません")
    return path.read_bytes()


def _inputs(ws: Path, state: dict, person: str, angle: str, ids: list[str], assets: Path) -> tuple[dict, list[str]]:
    """The files for the worker, and the keys of the person's own photos among them."""
    used = []

    def own(key, missing):
        if not key:
            raise ValueError(missing)
        used.append(key)
        return str(store.image_path(ws, key))
    if person == "own":
        body = own(state["photos"].get(angle), "全身写真を登録してください")
    elif person in PEOPLE and angle == "front":
        body = str(assets / PEOPLE[person])
    else:
        raise ValueError("見本モデルは正面で仕上げてください")
    worn = {}
    for key in ids:
        if key in SAMPLES:
            category, picture = SAMPLES[key], str(assets / f"{key}.webp")
            if angle != "front":
                raise ValueError("見本の服は正面で仕上げてください")
        else:
            item = next((row for row in state["items"] if row["id"] == key), None)
            if not item:
                raise ValueError("服の記録が見つかりません。画面を開き直してください")
            category = item["category"]
            picture = own(item.get("photo") if angle == "front" else item.get("backPhoto"), f"「{item['name']}」の写真を登録してください")
        if category not in CATEGORIES or CATEGORIES[category] in worn:
            raise ValueError("ワンピース1着か、トップス1点とボトムスを選んでください")
        worn[CATEGORIES[category]] = picture
    if not worn or ("one-pieces" in worn and len(worn) > 1):
        raise ValueError("ワンピース1着か、トップス1点とボトムスを選んでください")
    # Trousers first: the hem of the top then falls over them.
    garments = [{"category": c, "image": worn[c]} for c in ("one-pieces", "bottoms", "tops") if c in worn]
    return {"person": body, "garments": garments}, used


def start(ws: Path, request: dict, assets: Path) -> None:
    if not setup.ready():
        raise ValueError("先に AI の一式を準備してください")
    person, angle, ids = request.get("person"), request.get("angle"), request.get("itemIds")
    if not isinstance(ids, list) or not all(isinstance(x, str) for x in ids) or angle not in ("front", "back"):
        raise ValueError("服と向きを選んでください")
    current = _collect(ws)
    if current and current["running"]:
        raise ValueError("ほかの1枚を仕上げています。終わってからお試しください")
    with store.locked(ws):
        state = store.load(ws)
        inputs, used = _inputs(ws, state, person, angle, ids, assets)
        folder = _folder(ws)
        folder.mkdir(mode=0o700, exist_ok=True)
        _clear(folder)
        row = {"id": secrets.token_hex(32), "itemIds": ids, "person": person, "angle": angle, "photos": used,
               "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        setup.write_json(folder / "input.json", inputs | {"seed": secrets.randbelow(2 ** 31)})
        _spawn([str(setup.python()), "-I", str(setup.WORKER), str(setup.HOME), str(folder / "input.json"),
                str(folder / "progress.json"), str(folder / "out.jpg")], folder / "job.lock", folder / "worker.log")
        setup.write_json(folder / "job.json", {"row": row})


def prepare() -> None:
    if reason := unsupported():
        raise ValueError(reason)
    if setup.ready() or _setup_state()["running"]:
        return
    setup.HOME.mkdir(parents=True, exist_ok=True)
    (setup.HOME / "setup.json").unlink(missing_ok=True)
    _spawn([sys.executable, str(Path(setup.__file__).resolve())], setup.HOME / "setup.lock", setup.HOME / "setup.log")


def act(ws: Path, request: dict, assets: Path) -> dict:
    action = request.get("action") if isinstance(request, dict) else None
    folder = _folder(ws)
    if action == "prepare":
        prepare()
    elif action == "prepare.stop":
        _stop(setup.HOME / "setup.lock")
        (setup.HOME / "setup.json").unlink(missing_ok=True)
    elif action == "uninstall":
        job = _collect(ws)
        if _setup_state()["running"] or (job and job["running"]):
            raise ValueError("終わってから消してください")
        shutil.rmtree(setup.HOME, ignore_errors=True)
    elif action == "start":
        start(ws, request, assets)
    elif action == "stop":   # also puts away the message of a failed one
        _stop(folder / "job.lock")
        _clear(folder)
    elif action == "remove":
        with store.locked(ws):
            _keep(ws, [row for row in _index(ws) if row["id"] != request.get("id")], store.load(ws))
    else:
        raise ValueError("仕上げの操作を指定してください")
    return status(ws)
