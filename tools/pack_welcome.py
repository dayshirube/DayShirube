"""パックの準備状況と、その導入で始めたワークスペースの会話を照合する。"""
from collections import defaultdict
import json
from pathlib import Path


def attach(ws: Path, items: list[dict], saved: dict) -> None:
    try:
        rows = json.loads((ws / "data" / "chat_sessions.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        rows = []

    if not isinstance(rows, list):
        rows = []
    saved = saved if isinstance(saved, dict) else {}
    legacy_titles = defaultdict(list)
    enabled = {p["id"]: p for p in items if p["enabled"] and not p.get("error")}
    for pid, pack in enabled.items():
        record = saved.get(pid)
        record = record if isinstance(record, dict) else {}
        installation = record.get("installation", "")
        if pack.get("kind") in ("skin", "customization") or (pack.get("kind") == "feature" and not pack.get("direct")):
            # 見た目や設定だけの変更と、パック（セット）から入った機能は、それぞれの案内が要らない（パックの案内で足りる）
            pack["welcome"] = {"installation": installation, "state": "ready"}
            continue
        state = "pending" if installation else "unknown"
        pack["welcome"] = {"installation": installation, "state": "ready" if record.get("ready") else state}
        if not installation:
            for prefix in ("パックの使い始め: ", "Getting started: "):
                legacy_titles[(prefix + pack["name"])[:60]].append(pid)

    root = ws.resolve()
    # 履歴の新しい案内を優先。手動の表示名は custom_title にあり、当初の title は残る。
    for row in reversed(rows):
        if not isinstance(row, dict) or not row.get("id") or row.get("thread"):
            continue
        if not isinstance(row.get("cwd"), str) or Path(row["cwd"]) != root:
            continue
        marker = row.get("pack_welcome")
        if isinstance(marker, dict):
            pid = marker.get("id")
            if pid not in enabled or marker.get("installation") != enabled[pid]["welcome"]["installation"]:
                continue
        else:
            matches = legacy_titles.get(row.get("title"), [])
            if len(matches) != 1:
                continue
            pid = matches[0]
        info = enabled[pid]["welcome"]
        if not info.get("session"):
            info["session"] = row["id"]
            if info["state"] != "ready":
                info["state"] = "started"
