"""Keep documentation indexes and local Markdown links navigable."""
from collections import Counter
from pathlib import Path
import re
import unittest
from urllib.parse import unquote
import warnings

ROOT = Path(__file__).resolve().parents[1]
INDEXES = {
    "docs/README.md": "docs",
    "docs/screens.md": "docs/screens",
    "docs/code-structure.md": "docs/development",
    "rules/screens-reference.md": "rules/screens",
    "rules/BRIDGE.md": "rules/topics",
    **{f"docs/{name}.md": f"docs/{name}" for name in ("data", "commands", "agents", "packs")},
}


def markdown(path):
    """Ignore fenced examples, retaining inline code in heading labels."""
    fence = None
    for line in path.read_text(encoding="utf-8").splitlines():
        if fence:
            if line.strip().startswith(fence):
                fence = None
        elif match := re.match(r"^\s*(`{3,}|~{3,})", line):
            fence = match[1]
        else:
            yield line


def anchors(path):
    seen = Counter()
    for line in markdown(path):
        if not re.match(r"^#{1,6} ", line):
            continue
        title = re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", line.lstrip("# ").strip())
        key = re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")
        yield f"{key}-{seen[key]}" if seen[key] else key
        seen[key] += 1


class Documentation(unittest.TestCase):
    def test_indexes_and_links(self):
        files = {ROOT / name for name in INDEXES}
        for index, directory in INDEXES.items():
            children = ROOT / directory
            files.update(children.glob("*.md") if directory == "docs" else children.rglob("*.md"))
        targets = {}
        links = {}
        for source in sorted(files | {ROOT / name for name in ("README.md", "README.ja.md", "CLAUDE.md")}):
            linked = set()
            for line in markdown(source):
                line = re.sub(r"`[^`]*`", "", line)
                for url in re.findall(r"\]\(([^ )]+)\)", line):
                    if re.match(r"^(?:[a-z]+:|/)", url):
                        continue
                    name, _, fragment = unquote(url).partition("#")
                    dest = (source.parent / name).resolve() if name else source
                    if name and not name.endswith(".md"):
                        continue
                    linked.add(dest)
                    with self.subTest(source=source.name, url=url):
                        self.assertTrue(dest.is_file(), dest)
                        if fragment:
                            if dest not in targets:
                                targets[dest] = set(anchors(dest))
                            self.assertTrue(fragment in targets[dest], f"Missing heading {url}")
            links[source] = linked
            if source.name != "history.md" and source in files:
                text = source.read_text(encoding="utf-8")
                self.assertFalse(re.search(r"(?m)^>\s*(変更履歴|最終更新)(?:[:：]| +[0-9])", text), source)
                if len(text) > 20000:
                    warnings.warn(f"Consider splitting {source.name} ({len(text)} characters)")
        for index, directory in INDEXES.items():
            source = ROOT / index
            linked = links[source].copy()
            if index == "docs/screens.md":
                for group in ("planning-packs", "records", "personal"):
                    linked.update(links[ROOT / directory / (group + ".md")])
            missing = [str(p.relative_to(ROOT)) for p in files if p != source and p not in linked and
                       (p.parent == ROOT / directory if directory == "docs" else (ROOT / directory) in p.parents)]
            self.assertFalse(missing, f"{source}: {missing}")
