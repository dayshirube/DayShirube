"""Edit one project file a field at a time, leaving every other line as the person wrote it."""
import copy
import datetime as dt
import functools
import re

import yaml

Loader = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
ABSENT = {"$absent": True}


class Unreadable(Exception):
    """The file is missing, broken, or uses a number twice. Nothing may be concluded from it."""


def encode(value):
    """JSON that remembers dates, so a due date does not come back as a string."""
    if isinstance(value, dt.datetime):
        return {"$datetime": value.isoformat()}
    if isinstance(value, dt.date):
        return {"$date": value.isoformat()}
    if isinstance(value, dict):
        return {str(k): encode(v) for k, v in value.items()}
    return [encode(v) for v in value] if isinstance(value, list) else value


def decode(value):
    if isinstance(value, dict):
        if "$datetime" in value:
            return dt.datetime.fromisoformat(value["$datetime"])
        if "$date" in value:
            return dt.date.fromisoformat(value["$date"])
        return {k: decode(v) for k, v in value.items()}
    return [decode(v) for v in value] if isinstance(value, list) else value


def dump(value, indent):
    text = yaml.safe_dump(value, allow_unicode=True, sort_keys=False, width=10 ** 6, default_flow_style=False)
    return "".join(" " * indent + line if line.strip() else line for line in text.splitlines(True))


@functools.lru_cache(maxsize=4096)
def _load(block):
    return yaml.load(block, Loader)[0]


def _has_comment(lines):
    return any(re.search(r"(^|\s)#", line) for line in lines)


def _keys(node):
    return [(k.value, k.start_mark.line, k.start_mark.column) for k, _ in node.value]


def _replace(lines, node, name, value, last):
    """Set or drop one key of a block mapping. `last` is the line after the mapping."""
    keys = _keys(node)
    column = keys[0][2]
    new = [] if value == ABSENT else dump({name: decode(value)}, column).splitlines(True)
    for i, (key, start, _) in enumerate(keys):
        if key == name:
            end = keys[i + 1][1] if i + 1 < len(keys) else last
            literal = getattr(node.value[i][1], "style", None) in ("|", ">")     # there, "# x" and blank lines are the value itself
            while not literal and end > start + 1 and re.match(r"\s*(#.*)?$", lines[end - 1]):
                end -= 1
            if i == 0 and new:     # shares its line with the dash
                new[0] = lines[start][:column] + new[0][column:]
            return lines[:start] + new + lines[end:]
    at = next((s for k, s, _ in keys if k in ("log", "tasks")), last)
    while at > keys[-1][1] + 1 and at == last and not lines[at - 1].strip():
        at -= 1
    return lines[:at] + new + lines[at:]


def TaskFile(text):
    """A fresh copy each time; the parsing of an unchanged file is not repeated."""
    return copy.deepcopy(_parse(text))


@functools.lru_cache(maxsize=4)
def _parse(text):
    return _TaskFile(text)


class _TaskFile:
    def __init__(self, text):
        self.original = text
        self.crlf = "\r\n" in text
        text = text.replace("\r\n", "\n")
        if text and not text.endswith("\n"):
            text += "\n"
        try:
            root = yaml.compose(text, Loader)
            names = [k.value for k, _ in root.value]
            tasks = root.value[names.index("tasks")][1]
            lines = text.splitlines(True)
            self.empty = not tasks.value
            if not tasks.value:
                at = tasks.start_mark.line
                lines[at] = "tasks:\n"
                starts, end = [at + 1], at + 1
            else:
                # "- {id: A-1, ...}" is read as it is and opened up only when it changes. A comment between its lines would be lost then.
                if tasks.flow_style or any(n.flow_style and _has_comment(lines[n.start_mark.line:n.end_mark.line]) for n in tasks.value):
                    raise Unreadable("flow")
                starts = [n.start_mark.line for n in tasks.value]
                after = [k.start_mark.line for k, _ in root.value if k.start_mark.line > starts[-1]]
                end = min(after, default=len(lines))
            self.head, self.tail = "".join(lines[:starts[0]]), "".join(lines[end:])
            self.first = self.head
            edges = starts + [end]
            self.blocks = ["".join(lines[a:b]) for a, b in zip(edges, edges[1:])] if tasks.value else []
            self.ids = [str(_load(b)["id"]) for b in self.blocks]
        except (yaml.YAMLError, AttributeError, ValueError, KeyError, TypeError, IndexError) as exc:
            raise Unreadable(type(exc).__name__) from None
        if len(set(self.ids)) != len(self.ids):
            raise Unreadable("duplicate")

    def text(self):
        if self.empty and not self.blocks and self.head == self.first:      # "tasks: []" stays as it was
            return self.original
        text = self.head + "".join(self.blocks) + self.tail
        return text.replace("\n", "\r\n") if self.crlf else text

    def project(self):
        return {k: v for k, v in (yaml.load(self.head, Loader) or {}).items() if k != "tasks"}

    def task(self, task):
        return _load(self.blocks[self.ids.index(task)])

    def set_project(self, name, value):
        lines = self.head.splitlines(True)
        self.head = "".join(_replace(lines, yaml.compose(self.head, Loader), name, value, len(lines)))

    def _open(self, at):
        """Write a task given as "- {...}" one field to a line, so that single fields can be edited."""
        block = self.blocks[at]
        node = yaml.compose(block, Loader).value[0]
        if not node.flow_style:
            return
        lines, end = block.splitlines(True), node.end_mark
        new = dump([_load(block)], len(block) - len(block.lstrip(" "))).splitlines(True)
        new[0] = new[0].rstrip("\n") + lines[end.line][end.column:].rstrip("\n") + "\n"      # a comment after the brace
        self.blocks[at] = "".join(new + lines[end.line + 1:])
        if encode(_load(self.blocks[at])) != encode(_load(block)):
            raise AssertionError(f"{self.ids[at]} did not survive being opened up")

    def set(self, task, name, value):
        at = self.ids.index(task)
        self._open(at)
        block = self.blocks[at]
        want = {k: v for k, v in encode(_load(block)).items() if k != name}
        lines = block.splitlines(True)
        self.blocks[at] = "".join(_replace(lines, yaml.compose(block, Loader).value[0], name, value, len(lines)))
        if name == "id":
            self.ids[at] = decode(value)
        got = _load(self.blocks[at])
        if encode(got) != (want if value == ABSENT else {**want, name: value}):
            raise AssertionError(f"{task}.{name} did not survive the edit")

    def add_logs(self, task, entries):
        """Put entries after the last one that is not newer. The existing lines are not rewritten."""
        for value in entries:
            at = self.ids.index(task)
            self._open(at)
            node = yaml.compose(self.blocks[at], Loader).value[0]
            log = next((v for k, v in node.value if k.value == "log"), None)
            if log is None or not log.value or log.flow_style:
                self.set(task, "log", encode(self.task(task).get("log") or []) + [value])
                continue
            have, day = self.task(task)["log"], _day(decode(value))
            spot = next((i for i, e in enumerate(have) if day and _day(e) and _day(e) > day), len(have))
            lines = self.blocks[at].splitlines(True)
            if spot < len(have):
                line = log.value[spot].start_mark.line
            else:
                keys = [s for _, s, _ in _keys(node) if s > log.value[-1].start_mark.line]
                line = min(keys, default=len(lines))
                while line > log.value[-1].start_mark.line + 1 and not lines[line - 1].strip():
                    line -= 1
            new = dump([decode(value)], log.start_mark.column).splitlines(True)
            self.blocks[at] = "".join(lines[:line] + new + lines[line:])

    def add(self, task, fields, logs):
        value = {"id": task, **{k: decode(v) for k, v in fields.items() if v != ABSENT and k != "id"}}
        value["log"] = [decode(v) for v in logs]
        indent = len(self.blocks[0]) - len(self.blocks[0].lstrip(" ")) if self.blocks else 2
        if self.blocks and not self.blocks[-1].endswith("\n"):
            self.blocks[-1] += "\n"
        self.blocks.append(dump([value], indent))
        self.ids.append(task)

    def remove(self, task):
        at = self.ids.index(task)
        del self.blocks[at], self.ids[at]
        if not self.blocks:
            self.head = re.sub(r"(?m)^tasks:.*$", "tasks:", self.head)


def _day(entry):
    day = entry.get("date") if isinstance(entry, dict) else None
    return str(day)[:10] if day else None
