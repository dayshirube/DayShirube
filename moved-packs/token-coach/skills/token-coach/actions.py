"""What one step of an AI did. Only a kind and a fixed label come out: never a command line, a path or a value."""
from __future__ import annotations

import re

KINDS = ("think", "read", "web", "look", "skill", "edit", "script", "test", "git", "log", "wait", "agent")
RUN, GATHER = {"test", "git", "log", "wait"}, {"read", "web", "look", "skill"}
RANK = ("edit", "agent", "test", "look", "web", "git", "log", "skill", "wait", "read", "script", "think")   # one step can do several things
SKILL = re.compile(r"skills/([\w.-]{1,40})/SKILL\.md")
GIT = re.compile(r"\bgit\s+(?:-C\s+\S+\s+)?(status|diff|log|show|add|commit|push|fetch|pull|hash-object|rev-parse|merge|rebase|worktree|checkout|switch|branch|stash)\b")
PY = r"python3?(?:\.\d+)?\s+(?:-[A-Za-z]\s+)*"
# Only running counts: reading or searching a test file is reading.
TESTS = (("まとめて試験", PY + r"\S*tests/verify\.py\b"), ("画面の試験", r"\bnode\s+[^;|&\n]*\.browser\.cjs|\bplaywright\s+test\b"),
         ("単体の試験", PY + r"(?:-m\s+)?(?:unittest|pytest)\b|" + PY + r"[^\s;|&]*\btest_\w+\.py|(?:^|[\s;&|(])pytest\s|\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b|\bnode\s+--test\b|\b(?:vitest|jest)\s+(?:run\b|-)"),
         ("構文の確認", r"-m\s+(?:py_compile|compileall)\b|\bnode\s+(?:--check|-c)\s|(?:^|[\s;&|(])(?:npx\s+)?(?:tsc|eslint)\s"), ("push 前の確認", r"release\.py\s+prepush\b"),
         ("データの点検", r"tasks\.py\"?\s+(?:pack\s+)?check\b"))
TASKS = re.compile(PY + r"[\"']?[^\s;|&]*tasks\.py[\"']?\s+[a-z]")
EDIT = re.compile(r"\bapply_patch\b|\bcat\s*>|\btee\s|\bsed\s+-i|write_text\(|open\([^)]*['\"][wa]['\"]")
READ = (("検索", r"(?:^|[\s;&|(])(?:rg|grep|find)\s"), ("ファイルを読む", r"(?:^|[\s;&|(])(?:sed\s+-n|cat|head|tail|jq|less)\s"), ("一覧を見る", r"(?:^|[\s;&|(])(?:ls|wc|du|stat)\b"))
IMAGE = re.compile(r"\.(?:png|jpe?g|webp|gif)$", re.I)
KEYLIKE = re.compile(r"https?://\S+|(?=[\w+/=.-]*\d)(?=[\w+/=.-]*[A-Za-z])[\w+/=.-]{20,}|\S+@\S+", re.A)   # ASCII only: Japanese has no spaces to stop at
# Instructions that DayShirube puts in front of what the person wrote. They end with a line of "---".
LEAD = re.compile(r"\A\s*(?:あなたは DayShirube|前の返事のあと、DayShirube|同じ作業フォルダで、前の AI|DayShirube ).*?\n\n---\n\n", re.S)
AFTER_WORD = re.compile(r"(?i:password|passwd|token|secret|パスワード|暗証番号)\s*[:：=は]?\s*\S+")   # first: an address next to it must not swallow the word


def command(text: str):
    """(kind, label) of a shell command."""
    text = (text or "")[:3000]   # the start says what it does; long scripts would only cost time
    if re.search(PY + r"\S*scout/scout\.py\b", text):   # still gathering, so that handing it over is not mistaken for less of it
        return "read", "軽い AI に頼む"
    if EDIT.search(text):
        return "edit", "ファイルを書く"
    tests = [name for name, pattern in TESTS if re.search(pattern, text)]
    if tests:
        return "test", "＋".join(tests)
    if re.search(r"\bsips\b|screenshot|screencapture", text):
        return "look", "画像を扱う"
    if re.search(r"https?://(?!127\.|localhost|\[)|(?:^|[\s;&|(])gh\s", text):
        return "web", "外から取る"
    # A status check at the end of a reading command is still reading. What follows a pipe only trims output.
    reads = any(re.search(pattern, re.sub(r"\|(?!\|)[^|;&\n]*", "", text)) for _, pattern in READ)
    git = sorted(set(GIT.findall(text)))
    if git and not reads:
        return "git", "git " + "・".join(git[:4])
    if TASKS.search(text) and not reads:
        return "log", "作業の記録" if "worklog" in text else "タスクの操作"
    found = SKILL.search(text)
    if found:
        return "skill", found.group(1)
    if re.search(r"(?:^|[\s;&|(])(?:sleep|kill|pkill|wait)\s", text):
        return "wait", "待つ・止める"
    for name, pattern in READ:
        if re.search(pattern, text):
            return "read", name
    return "script", "スクリプトを動かす"


def tool(name: str, data: dict):
    """(kind, label) of a built-in or connected tool."""
    data = data if isinstance(data, dict) else {}
    low = name.lower()
    if name == "Bash":
        return command(data.get("command"))
    if name == "Read":
        path = str(data.get("file_path") or "")
        found = SKILL.search(path)
        return ("skill", found.group(1)) if found else ("look", "画像を見る") if IMAGE.search(path) else ("read", "ファイルを読む")
    if name in ("Edit", "Write", "MultiEdit", "NotebookEdit") or low == "apply_patch":
        return "edit", "ファイルを書く"
    if name in ("Grep", "Glob"):
        return "read", "検索"
    if name in ("WebSearch", "WebFetch") or low.startswith("web"):
        return "web", "Web で調べる"
    if name == "Skill":
        return "skill", re.sub(r"[^\w:.-]", "", str(data.get("skill") or "?"))[:40]
    if name in ("Agent", "Task", "Workflow") or low in ("spawn_agent", "send_input", "wait_agent"):
        return "agent", "ほかの AI に頼む"
    if name in ("TodoWrite", "ToolSearch", "update_plan") or name.startswith("Task"):
        return "log", "道具を探す" if name == "ToolSearch" else "ToDo の更新" if name in ("TodoWrite", "update_plan") else "裏の作業の確認"
    if name in ("Monitor", "BashOutput", "write_stdin", "ScheduleWakeup"):
        return "wait", "待つ・止める"
    if "image" in low or "screen" in low or "browser" in low:
        return "look", "画面を見る・動かす"
    return "script", "つないだ道具"


def merge(acts):
    """One step: the most telling kind, and the labels of that kind."""
    if not acts:
        return "think", "考える・答える"
    kind = min((a[0] for a in acts), key=RANK.index)
    labels = list(dict.fromkeys(a[1] for a in acts if a[0] == kind))
    return kind, "＋".join(labels[:3])


def own(text: str) -> str:
    """What the person wrote, without the instructions the app put in front."""
    text = text or ""
    for _ in range(3):
        rest = LEAD.sub("", text, count=1)
        if rest == text:
            break
        text = rest
    return text


def request(text: str) -> str:
    """The head of what the person asked, with anything that looks like a key, an address or a password taken out."""
    text = own(text).lstrip()
    if text.startswith("<heartbeat>"):
        return "（自動の見回り）"
    if text.startswith("<send_user_message"):
        return "（質問への回答）"
    return re.sub(r"\s+", " ", KEYLIKE.sub("…", AFTER_WORD.sub("…", text[:200]))).strip()[:44]
