#!/usr/bin/env python3
"""Validate the source and thread before appending one answer."""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit
import uuid

WS = Path(os.environ["BRIDGE_HOME"]).resolve()
sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "tools"))
import packs

PACK = "trend-watch"
ANGLES = ("基礎から知る", "仕組みを知る", "背景を知る", "未来を考える", "自分との接点を探す")


def context(article, parent):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}/[a-z0-9-]+", article):
        raise ValueError("記事IDは YYYY-MM-DD/id の形にしてください")
    group = "deep-" + article.split("/")[0]
    checker = Path(__file__).with_name("check.cjs")
    result = subprocess.run(["node", str(checker), "--article", article],
                            capture_output=True, text=True, timeout=15)
    if result.returncode:
        raise ValueError("号と記事IDを確認してください。記事を読み込めません")
    chain, seen = [], set()
    key = parent
    while key:
        if not re.fullmatch(r"[a-f0-9]{32}", key) or key in seen:
            raise ValueError("親回答IDが不正です")
        seen.add(key)
        item = packs.store(WS, PACK, group=group, key=key)
        if not item or item.get("index", {}).get("article") != article:
            raise ValueError("この記事の親回答が見つかりません")
        chain.append(item)
        key = item["index"]["parent"]
    return group, {"story": json.loads(result.stdout), "parents": chain[::-1]}


def field(obj, name, limit):
    value = obj.get(name) if isinstance(obj, dict) else None
    if not isinstance(value, str) or not 0 < len(value.strip()) <= limit:
        raise ValueError(f"{name} は1〜{limit}字で指定してください")
    return value.strip()


def save(group, article, parent, data):
    angle = field(data, "angle", 30)
    if angle not in ANGLES:
        raise ValueError("切り口を確認してください")
    sources = data.get("sources")
    if not isinstance(sources, list) or not 1 <= len(sources) <= 10:
        raise ValueError("確認した出典を1〜10件指定してください")
    refs = []
    for s in sources:
        url = field(s, "url", 2048)
        u = urlsplit(url)
        if u.scheme != "https" or not u.hostname or u.username is not None or re.search(r"[\s\\\x00-\x1f]", url):
            raise ValueError("出典には https のページを指定してください")
        refs.append({"title": field(s, "title", 200), "url": url})
    index = {"article": article, "parent": parent, "angle": angle,
             "question": field(data, "question", 500), "at": datetime.now().astimezone().isoformat()}
    value = {"v": 1, "index": index, "answer": field(data, "answer", 5000), "sources": refs}
    key = uuid.uuid4().hex
    with packs.state_lock(WS):
        if packs.store(WS, PACK, group=group, key=key) is not None:
            raise ValueError("記録IDが重複しました")
        packs.store(WS, PACK, value, write=True, group=group, key=key)
        if packs.store(WS, PACK, group=group, key=key) != value:
            raise ValueError("保存結果を照合できません")
    print(f"深掘りを保存しました {article} / {key}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["context", "save"])
    parser.add_argument("article")
    parser.add_argument("parent", nargs="?", default="-")
    args = parser.parse_args()
    parent = "" if args.parent == "-" else args.parent
    group, info = context(args.article, parent)
    if args.action == "context":
        print(json.dumps(info, ensure_ascii=False, indent=2))
    else:
        save(group, args.article, parent, json.load(sys.stdin))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        sys.exit(str(exc))
