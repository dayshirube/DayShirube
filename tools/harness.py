"""DayShirube のハーネス: AI に守らせる約束を1つの元から各 AI へ配る（docs/harness.md）。

  元      : 本体の rules/harness.yaml（全員共通の既定）＋ ワークスペースの data/harness.yaml（人ごとの追加・取りやめ）
  配る先  : ワークスペースの .claude/settings.json（deny・フック）と、AGENTS.md・CLAUDE.md の区画（ルールの文）
  チャット: Codex・Antigravity など設定で止められない AI は、DayShirube のチャットが代わりに守る（ChatGuard）

  python3 tools/tasks.py harness            約束と、配った先とのずれを見る
  python3 tools/tasks.py harness build      元から配り直す
  python3 tools/tasks.py harness check      ずれがあれば一覧（終了コード 1）
"""
from __future__ import annotations

import fnmatch
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import yaml
from pack_protection import PackPaths, scoped

APP = Path(__file__).resolve().parent.parent
DEFAULT = APP / "rules" / "harness.yaml"
KINDS = ("protect", "after_edit", "on_start", "on_done", "never")
BEGIN = "<!-- dayshirube:harness:begin（tasks.py harness build が書く。足す・やめるは data/harness.yaml） -->"
END = "<!-- dayshirube:harness:end -->"
SECTION = "## 必ず守ること"

# Claude Code のフック（どの約束をどのフックで守るか）。コマンドのパスで「DayShirube が足したもの」と見分ける
HOOK_FILES = ("guard_private.py", "check_after_edit.py", "session_brief.py", "notify_done.py")


def _cmd(name: str) -> str:
    import python_shim   # DayShirube.app で Python を入れていない Mac では、同梱の Python への中継ファイル（絶対パス）
    return f'{python_shim.command()} "$CLAUDE_PROJECT_DIR/tools/hooks/{name}"'


def _hooks_for(h: dict) -> list[tuple[str, dict]]:
    out = []
    if h["after_edit"]:
        out.append(("PostToolUse", {"matcher": "Edit|Write", "hooks": [{"type": "command", "command": _cmd("check_after_edit.py"),
                                                                        "timeout": 60, "statusMessage": "データのチェック（tasks.py check）"}]}))
    if h["protect"]:
        out.append(("PreToolUse", {"matcher": "Bash|Grep|Glob", "hooks": [{"type": "command", "command": _cmd("guard_private.py"), "timeout": 10}]}))
    if "notify" in h["on_done"]:
        out.append(("Stop", {"hooks": [{"type": "command", "command": _cmd("notify_done.py") + " 2>/dev/null || true", "timeout": 20}]}))
    if "brief" in h["on_start"]:
        out.append(("SessionStart", {"hooks": [{"type": "command", "command": _cmd("session_brief.py"), "timeout": 60,
                                                "statusMessage": "今日の予定と期限を読み込み中"}]}))
    return out


# ---------- 元を読む ----------

def _read(f: Path) -> dict:
    if not f.exists():
        return {}
    try:
        # Read guard rules independently of the shared document text cache.
        with f.open(encoding="utf-8") as stream:
            d = yaml.safe_load(stream) or {}
        return d if isinstance(d, dict) else {"_error": f"{f.name} の形が違います（項目の並びにしてください）"}
    except Exception as ex:
        return {"_error": f"{f.name} を読めません（{str(ex)[:120]}）"}


def _key(x) -> str:
    return json.dumps(x, ensure_ascii=False, sort_keys=True) if isinstance(x, dict) else str(x)


def load(ws: Path) -> dict:
    """既定とワークスペースを合わせた約束。data/harness.yaml の disable: には、やめる種類（after_edit など）か、
    やめる項目（protect のパス・never の文・on_start の名前など）を書く。"""
    base, own = _read(DEFAULT), _read(ws / "data" / "harness.yaml")
    packs_h = _pack_harness(ws)   # 入っているパックの約束（packs/<id>/harness.yaml。docs/packs.md）
    off = {str(x) for x in (own.get("disable") or own.get(False) or [])}   # off: と書くと YAML では「偽」になるので、それも読む
    out: dict = {}
    for k in KINDS:
        items, seen = [], set()
        for x in list(base.get(k) or []) + [y for ph in packs_h for y in (ph.get(k) or [])] + list(own.get(k) or []):
            if _key(x) in seen or k in off:
                continue
            if (x.get("when") if isinstance(x, dict) else str(x)) in off:
                continue
            seen.add(_key(x))
            items.append(x)
        out[k] = items
    out["after_edit"] = [x for x in out["after_edit"] if isinstance(x, dict) and x.get("when") and x.get("run")]
    out["error"] = own.get("_error") or base.get("_error") or next((ph["_error"] for ph in packs_h if ph.get("_error")), None)
    out["own"] = (ws / "data" / "harness.yaml").exists()
    out["packs"] = [ph["_pack"] for ph in packs_h]
    return out


def _pack_harness(ws: Path) -> list[dict]:
    """入っているパックの harness.yaml（本体の既定の後・人ごとの data/harness.yaml の前に足す。disable: で人ごとにやめられる）"""
    try:
        import packs
        import pack_lint
        out = []
        for p in packs.enabled_packs(ws):
            f = Path(p["dir"]) / "harness.yaml"
            if f.exists():
                h = _read(f)
                # Filter only pack defaults. Explicit workspace protections still apply.
                h["protect"], _ = pack_lint.pack_protection_paths(h)
                if not p["official"]:   # 本体の外のパックは、文の約束と守るファイルだけ（after_edit の run などコマンドを走らせるものは使えない）
                    h = {k: v for k, v in h.items() if k in ("never", "protect", "_error")}
                h["_pack"] = p["id"]
                out.append(h)
        return out
    except Exception:
        return []


# ---------- 自分用・秘密のファイルに触れるか（Claude のフックと、チャットで守るときの両方で使う） ----------

READ_WORDS = (r"cat|less|more|head|tail|grep|egrep|rg|sed|awk|cut|sort|uniq|wc|diff|cp|mv|scp|rsync|tar|zip|xxd|od|strings|base64|"
              r"python3?|node|perl|ruby|vi|vim|nano|code|open|xdg-open|explorer\.exe|tee|dd|yq|jq|git\s+(?:show|diff|log|add)")


def _any(names: list[str]) -> str:
    alts = [re.escape(re.sub(r"\.ya?ml$", "", n)) for n in names]   # 拡張子違い（.yml）も同じに扱う
    if any(n.endswith(".private.yaml") for n in names):
        alts.append(r"[\w-]+\.private\.ya?ml")   # 同じ決まりの名前は、一覧に無くても守る
    return r"(?:" + "|".join(alts) + r")"


def protect_names(h: dict) -> list[str]:
    return [Path(str(p)).name for p in h["protect"]]


def command_hits(cmd: str, names: list[str]) -> bool:
    """コマンドが守るファイルを読む・コピーする・開くか。文書の中で名前に触れるだけ（echo の説明など）は止めない。"""
    if not names:
        return False
    a = _any(names)
    read = re.compile(r"(?:^|[\s;&|(`$])(?:" + READ_WORDS + r")\b[^\n;&|]*" + a)
    redirect = re.compile(r"<\s*\S*" + a)
    hit = bool(re.search(a, cmd) and (read.search(cmd) or redirect.search(cmd)))
    if any(n.startswith("secrets.") for n in names):   # 値を返す画面の API も呼ばない
        hit = hit or bool(re.search(r"(?:curl|wget|http|python3?|node|fetch|Invoke-WebRequest|iwr)\b[^\n]*api/secrets", cmd))
    # grep -r で data/ ごと探すと中身まで出る（--exclude を付けたら通す）
    wide = re.compile(r"(?:^|[\s;&|(])e?grep\b[^\n;&|]*\s-[a-zA-Z]*[rR][^\n;&|]*(?:^|[\s/'\"])data/?(?=[\s'\"]|$)")
    return hit or bool(wide.search(cmd) and "--exclude" not in cmd)


def path_hits(text: str, names: list[str]) -> bool:
    return bool(names) and bool(re.search(_any(names), text or ""))


class Protection:
    """Use the same rule scope in the chat, the Claude hook and local file tools."""
    def __init__(self, ws: Path, rules):
        self.names = [Path(p).name for p in rules if not scoped(Path(p))]
        self.packs = PackPaths(ws, rules)

    def guidance(self):
        paths = [p.as_posix() for p in self.packs.paths if re.fullmatch(r"[\w./-]+", p.as_posix())]
        if not paths:
            return ""
        return ("次のパスはワークスペース内の保護対象です。読み書き・検索から除外し、"
                "他の作業は続けてください。別の場所の同名ファイルは区別してください。\n"
                + json.dumps(paths, ensure_ascii=False))

    def blocked(self, name, text, cwd):
        return self.decision(name, text, cwd)[1]

    def decision(self, name, text, cwd):
        if name == "Bash":
            if command_hits(text, self.names):
                return "private", "自分用・秘密のファイルを保護しました。"
            if reason := self.packs.command_reason(text, cwd):
                if reason == "pack_unresolved":
                    return reason, "パックの保護対象と同名のファイルがあり、場所を特定できません。操作先を絶対パスで指定してください。"
                return "pack_path", "パックが保護しているファイルへの操作を検出しました。"
        elif name in ("Read", "Edit", "Write", "Delete", "Grep", "Glob"):
            if path_hits(text, self.names):
                return "private", "自分用・秘密のファイルを保護しました。"
            if self.packs.matches(text, cwd):
                return "pack_path", "パックが保護しているファイルへの操作を検出しました。"
        return "", None


# ---------- 配る ----------

def _settings_path(ws: Path) -> Path:
    return ws / ".claude" / "settings.json"


def _state_path(ws: Path) -> Path:
    return ws / ".bridge" / "harness.json"


def _deny_for(h: dict) -> list[str]:
    return [f"{v}(./{p})" for p in h["protect"] for v in ("Read", "Edit")]


def claude_settings(ws: Path, h: dict, cur: dict) -> dict:
    """今の settings.json に、約束から作る deny とフックを入れる。本人が足した許可・フックは残す。"""
    conf = json.loads(json.dumps(cur or {}))
    try:
        prev = json.loads(_state_path(ws).read_text(encoding="utf-8")).get("deny") or []
    except Exception:
        prev = []
    base = _read(DEFAULT)
    managed = set(prev) | set(_deny_for(h)) | set(_deny_for({"protect": base.get("protect") or []}))
    want = _deny_for(h)
    perms = conf.setdefault("permissions", {})
    deny = [r for r in perms.get("deny") or [] if r not in managed]
    deny = want + deny   # DayShirube の分を先に（今の並びと同じ）
    if deny:
        perms["deny"] = deny
    else:
        perms.pop("deny", None)
    if not perms:
        conf.pop("permissions", None)
    hooks = conf.get("hooks") or {}
    kept: dict = {}
    for ev, groups in hooks.items():
        gs = []
        for g in groups or []:
            inner = [x for x in g.get("hooks") or [] if not any(f in str(x.get("command") or "") for f in HOOK_FILES)]
            if inner:
                gs.append({**g, "hooks": inner})
        if gs:
            kept[ev] = gs
    out: dict = {}
    for ev, g in _hooks_for(h):
        out.setdefault(ev, []).append(g)
    for ev, gs in kept.items():
        out.setdefault(ev, []).extend(gs)
    if out:
        conf["hooks"] = out
    else:
        conf.pop("hooks", None)
    if "permissions" in conf:   # キーの並びを今のファイルと同じに（permissions → hooks → ほか）
        conf = {"permissions": conf["permissions"], **{k: v for k, v in conf.items() if k != "permissions"}}
    return conf


def rules_block(h: dict) -> str:
    lines = [f"{SECTION}（DayShirube のハーネスが作る。足す・やめるは data/harness.yaml）"]
    if h["protect"]:
        files = "、".join(f"`{p}`" for p in h["protect"])
        lines.append(f"- {files} は読まない・検索しない・編集しない（`data/` を `grep -r` で探すときは `--exclude='*.private.yaml'` を付ける）。")
    for a in h["after_edit"]:
        lines.append(f"- `{a['when']}` を書き換えたら、その場で `{a['run']}` を実行し、エラーが出たら直す。")
        if a.get("note"):
            lines.append(f"- {a['note']}")
    lines += [f"- {n}" for n in h["never"]]
    return f"{BEGIN}\n" + "\n".join(lines) + f"\n{END}"


def put_block(text: str, block: str) -> str:
    """区画を入れ替える。区画が無く、手で書いた「## 必ず守ること」があれば、それを区画に置き換える（初回の移行）。無ければ末尾に足す。"""
    if BEGIN.split("（")[0] in text and END in text:
        return re.sub(re.escape(BEGIN.split("（")[0]) + r".*?" + re.escape(END), lambda _: block, text, count=1, flags=re.S)
    m = re.search(r"^" + re.escape(SECTION) + r".*?(?=^## |\Z)", text, flags=re.S | re.M)
    if m:
        return text[:m.start()] + block + "\n" + ("\n" if text[m.end():] else "") + text[m.end():]
    return text.rstrip("\n") + "\n\n" + block + "\n"


def plan(ws: Path) -> list[dict]:
    """配った先ごとの、今の中身と、元から作った中身。"""
    h = load(ws)
    out = []
    sp = _settings_path(ws)
    if sp.parent.exists():
        try:
            cur = json.loads(sp.read_text(encoding="utf-8")) if sp.exists() else {}
        except Exception:
            cur = None
        if cur is not None:
            new = claude_settings(ws, h, cur)
            out.append({"file": sp, "label": ".claude/settings.json（Claude の deny・フック）", "same": new == cur,
                        "text": json.dumps(new, ensure_ascii=False, indent=2) + "\n"})
    block = rules_block(h)
    for name, label in (("AGENTS.md", "AGENTS.md（Codex・DayShirube AI・Antigravity のルールの文）"), ("CLAUDE.md", "CLAUDE.md（Claude のルールの文）")):
        f = ws / name
        if not f.exists():
            continue
        cur = f.read_text(encoding="utf-8")
        new = put_block(cur, block)
        out.append({"file": f, "label": label, "same": new == cur, "text": new})
    return out


def check(ws: Path) -> list[str]:
    h = load(ws)
    out = [f"元を読めない: {h['error']}"] if h["error"] else []
    return out + [f"{p['label']} が元と違う" for p in plan(ws) if not p["same"]]


def build(ws: Path) -> list[str]:
    h = load(ws)
    if h["error"]:
        raise ValueError(h["error"])
    done = []
    for p in plan(ws):
        if p["same"]:
            continue
        f: Path = p["file"]
        if f.exists():
            shutil.copy2(f, f.with_name(f.name + ".bak"))
        f.write_text(p["text"], encoding="utf-8")
        done.append(p["label"])
    st = _state_path(ws)
    if st.parent.exists():
        st.write_text(json.dumps({"deny": _deny_for(h)}, ensure_ascii=False), encoding="utf-8")
    return done


# ---------- 画面（AIの道具箱 › ルール・設定）に出す形 ----------

def status(ws: Path) -> dict:
    """約束ごとに、AI ごとの守りの強さ（set=設定で止める・chat=チャットで守る・text=文で頼む・none=なし）。"""
    h = load(ws)
    try:
        conf = json.loads(_settings_path(ws).read_text(encoding="utf-8"))
    except Exception:
        conf = {}
    cmds = " ".join(str(x.get("command") or "") for gs in (conf.get("hooks") or {}).values() for g in gs or [] for x in g.get("hooks") or [])
    deny = set((conf.get("permissions") or {}).get("deny") or [])
    texts = {n: (ws / n).read_text(encoding="utf-8") if (ws / n).exists() else "" for n in ("AGENTS.md", "CLAUDE.md")}
    has_block = {n: BEGIN.split("（")[0] in t for n, t in texts.items()}

    def lv(claude_set: bool, chat: bool) -> dict:
        claude = "set" if claude_set else "text" if has_block["CLAUDE.md"] else "none"
        other = "chat" if chat else "text" if has_block["AGENTS.md"] else "none"
        return {"claude": claude, "other": other}

    items = []
    if h["protect"]:
        items.append({"id": "protect", "label": "自分用・秘密のファイルを守る", "detail": [Path(str(p)).name for p in h["protect"]],
                      **lv(set(_deny_for(h)) <= deny and "guard_private.py" in cmds, True)})
    for a in h["after_edit"]:
        items.append({"id": "after_edit", "label": "書き換えたらチェック", "detail": [f"{a['when']} → {a['run']}"],
                      **lv("check_after_edit.py" in cmds, True)})
    if "brief" in h["on_start"]:
        items.append({"id": "on_start", "label": "始めに今日の状況を渡す", "detail": ["時間割・期限・待ちの要点"],
                      "claude": "set" if "session_brief.py" in cmds else "none", "other": "chat"})
    if "notify" in h["on_done"]:
        items.append({"id": "on_done", "label": "長い作業が終わったら通知", "detail": ["3分以上かかったとき"],
                      "claude": "set" if "notify_done.py" in cmds else "none", "other": "none"})
    if h["never"]:
        items.append({"id": "never", "label": "文で頼む約束", "detail": [str(n) for n in h["never"]],
                      "claude": "text" if has_block["CLAUDE.md"] else "none", "other": "text" if has_block["AGENTS.md"] else "none"})
    return {"items": items, "drift": check(ws), "own": h["own"], "source": [str(DEFAULT), str(ws / "data" / "harness.yaml")]}


# ---------- チャットで守る（Codex・Antigravity など。tools/parts/16_chat.py が使う） ----------

INCOMPLETE = "[ハーネス] 検査未完了。編集後のチェックを完了できませんでした。設定と実行環境を確認し、再検査してください。"


def check_edits(ws, rules, changed, *, timeout, incomplete=False):
    """Return the aggregate status and actionable notes. No matching edits means no result."""
    state = "incomplete" if incomplete else None
    notes = [INCOMPLETE + "（検査設定の読み込み）"] if incomplete else []
    for rule in rules:
        if not any(fnmatch.fnmatch(path, rule["when"]) for path in changed):
            continue
        command = rule["run"]
        builtin = command in ("python3 tools/tasks.py check", "python3 tools/tasks.py trends check")
        if builtin:
            command = [sys.executable, str(APP / "tools/tasks.py"), *command.split()[2:]]
        try:
            # An undecodable diagnostic must not discard the process exit status.
            r = subprocess.run(command, shell=not builtin, capture_output=True, text=True, cwd=ws,
                               encoding="utf-8", errors="replace",
                               env={**os.environ, "BRIDGE_HOME": str(ws)}, timeout=timeout)
        except Exception as exc:
            if state != "incomplete":
                reason = f"{timeout}秒で時間切れ" if isinstance(exc, subprocess.TimeoutExpired) else type(exc).__name__
                notes.append(f"{INCOMPLETE}（検査の実行・{reason}）")
            state = "incomplete"
            continue
        if r.returncode != 0:
            if state != "incomplete":
                state = "failed"
            notes.append(f"[ハーネス] {rule['when']} の書き換えのあと `{rule['run']}` が失敗しました。直してください:\n{(r.stdout + r.stderr)[-1500:]}")
        elif state is None:
            state = "success"
    return state, notes


class ChatGuard:
    def __init__(self, ws: Path, *, summary_fn=None):
        self.summary_fn = summary_fn
        self.ws = ws
        self.h = load(ws)
        self.protection = Protection(ws, self.h["protect"])
        self.on_block = None
        self.message = ""   # the user's own message of this turn, which may let a key file through
        self.key_asked = None   # codex_key_files.Asker.saw: the person was asked on the card, so the reply goes on
        self.check_state = None
        self.before = self._snap(self.h["after_edit"])

    def _snap(self, rules: list[dict]) -> dict[str, int]:
        out = {}
        for a in rules:
            # Before Python 3.13 a trailing ** matches directories only.
            pattern = a["when"]
            if pattern.endswith("/**") or pattern == "**":
                pattern += "/*"
            for f in self.ws.glob(pattern):
                if f.is_file() and ".private." not in f.name:
                    try:
                        out[str(f)] = f.stat().st_mtime_ns
                    except FileNotFoundError:
                        continue
        return out

    def brief(self, *, chat_job: str | None = None) -> str:
        """会話の始めに渡す今日の状況（Claude の SessionStart フックと同じ中身）。"""
        if "brief" not in self.h["on_start"]:
            return ""
        if chat_job and self.summary_fn is not None:
            # Reuse the loaded workspace reader. Remote workspaces still
            # need the isolated hook to pull changes before building context.
            import datetime as dt
            import pcsync
            if not pcsync.has_remote(self.ws):
                from hooks import session_brief
                return session_brief.build(self.ws, dt.date.today(), chat_job, self.summary_fn)
        env = {**os.environ, "BRIDGE_HOME": str(self.ws)}
        if chat_job:
            env["DAYSHIRUBE_CHAT_JOB"] = chat_job
        try:
            r = subprocess.run([sys.executable, str(APP / "tools" / "hooks" / "session_brief.py")], capture_output=True, text=True,
                               cwd=self.ws, env=env, timeout=60)
            return (json.loads(r.stdout).get("hookSpecificOutput") or {}).get("additionalContext") or ""
        except Exception:
            return ""

    def blocked(self, ev: dict) -> str | None:
        """チャットのイベント（tool）が守るファイルに触れるなら、止める理由。"""
        if ev.get("k") != "tool":
            return None
        name = ev.get("name")
        text = (ev.get("command") if name == "Bash" else ev.get("path")) or ev.get("text") or ""
        category, reason = self.protection.decision(name, str(text), Path(ev.get("cwd") or self.ws))
        if not reason:
            return self.key_file(ev)
        if self.on_block:
            self.on_block(category, name)
        if category == "pack_unresolved":
            return f"[ハーネス] {reason}"
        return f"[ハーネス] {reason}対象を除いて作業してください。"

    def key_file(self, ev: dict) -> str | None:
        """Why this call stops: it reads a key file and the user's message did not let it through."""
        import key_files
        if ev.get("k") != "tool":
            return None
        name, text = ev.get("name"), str(ev.get("command") or ev.get("path") or ev.get("text") or "")
        files = key_files.touched(name, {"command": text, "path": text}, ev.get("cwd") or self.ws)
        allowed = key_files.allowed_in(self.message)
        files = [f for f in files if f.name not in allowed]
        names = list(dict.fromkeys(f.name for f in files))
        if not names or self.key_asked and self.key_asked(files, text):
            return None
        if self.on_block:
            self.on_block("key_file", name)
        lines = "」「".join(f"{n} を読んでよい" for n in names)
        return (f"[ハーネス] 鍵や接続情報が入っている可能性があるファイル（{'、'.join(names)}）を読もうとしました。"
                f"読ませてよければ「{lines}」とだけ書いた行を入れて、もう一度依頼してください。")

    def after(self) -> list[str]:
        """Check edits against the latest rules, preserving the old snapshot on error."""
        current = load(self.ws)
        rules = current["after_edit"]
        now = self._snap(rules)
        changed = [str(Path(f).relative_to(self.ws)) for f in self.before.keys() | now.keys()
                   if self.before.get(f) != now.get(f)]
        self.check_state, notes = check_edits(self.ws, rules, changed, timeout=120,
                                              incomplete=bool(current.get("error") or self.h.get("error")))
        if self.check_state != "incomplete":
            self.before = now
        return notes


def main(argv: list[str], ws: Path) -> int:
    sub = argv[0] if argv else ""
    if sub == "build":
        try:
            done = build(ws)
        except ValueError as ex:
            print(f"配れません: {ex}")
            return 1
        print("配り直しました: " + "、".join(done) if done else "元と同じです（変更なし）")
        return 0
    if sub == "check":
        d = check(ws)
        print("\n".join(d) or "元と同じです")
        return 1 if d else 0
    s = status(ws)
    names = {"set": "設定で止める", "chat": "チャットで守る", "text": "文で頼む", "none": "なし"}
    for it in s["items"]:
        print(f"- {it['label']}: Claude={names[it['claude']]} ／ ほかの AI={names[it['other']]}  （{'・'.join(it['detail'])[:80]}）")
    print("\n".join(s["drift"]) or "配った先は元と同じです")
    return 0
