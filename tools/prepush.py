#!/usr/bin/env python3
"""push の前の仕上げと二重チェック（`python3 tools/release.py prepush`）。

1. changelog.d/ の変更履歴を CHANGELOG.md の今の版にまとめ、「Collect changelog entries」の1コミットにする
   （コミット済みで書式が正しいものだけ。書きかけの変更・CHANGELOG.md に未コミットの変更があるときは、まとめずに知らせる）
2. 二重チェック: push に含まれるすべてのコミット（origin/<ブランチ>..HEAD。途中で消した行も）に個人の情報や公開しないパスが混ざっていないか／構文／単体テスト／Node の試験（tests/*.test.cjs）／未コミットの変更
3. 通れば「push してよい」、1つでも引っかかれば理由を出して終わる（push はしない）

個人の値（ユーザー名・メール）は、コードに書かず、この PC の Git の設定とホームのフォルダ名から実行時に取る（本体に個人の情報を入れない決まり）。
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP / "tools"))
import release  # noqa: E402

# 例・置き場の名前として本体に書いてよいユーザー名
PLACEHOLDER_USERS = {"user", "username", "you", "name", "me", "shared", "guest", "someone", "example", "<user>", "your-name"}
# Reserved example hosts and their subdomains, and the reserved .example top-level domain (RFC 2606). The loopback form is a URL such as https://example.org@127.0.0.1/, not an address.
SAFE_EMAIL = re.compile(r"^noreply@|@(([\w-]+\.)*example\.(com|org|net)|([\w-]+\.)+example|users\.noreply\.github\.com)$|^example\.(com|org|net)@127\.0\.0\.1$", re.I)
PUBLIC_EMAIL_PATHS = {"security@dayshirube.com": {"SECURITY.md", "tools/prepush.py"}}
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
HOME_PATH = re.compile(r"(?:/Users|/home)/([A-Za-z0-9._-]+)")


def git(*args: str, ok=(0,)) -> str:
    r = subprocess.run(["git", "-C", str(APP), *args], capture_output=True, text=True)
    if r.returncode not in ok:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.strip() or r.stdout.strip()}")
    return r.stdout


def upstream() -> str:
    """push 先（なければ origin/main）。"""
    r = subprocess.run(["git", "-C", str(APP), "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 and r.stdout.strip() else "origin/main"


def _status() -> dict[str, str]:
    out = git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all")
    return {row[3:]: row[:2] for row in out.split("\0") if row}


# ---------- 1. 変更履歴をまとめる ----------
def fragment_problems(files: list[Path]) -> list[str]:
    """書式（「- 」で始まる行）と、重複（ほかのファイル・CHANGELOG.md の今の版にある同じ行）。"""
    bad: list[str] = []
    seen: dict[str, str] = {}
    top = ""
    t = release.CHANGELOG.read_text(encoding="utf-8")
    m = re.search(rf"^## {re.escape(release.notes_heading())}(?![\w.]).*\n", t, re.M)
    if m:
        nxt = re.search(r"^## ", t[m.end():], re.M)
        top = t[m.end():m.end() + nxt.start()] if nxt else t[m.end():]
    for f in files:
        for n, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip():
                continue
            if not line.lstrip().startswith("- "):
                bad.append(f"{f.name}:{n} 「- 」で始まっていません")
                continue
            key = line.strip()
            if key in seen:
                bad.append(f"{f.name}:{n} {seen[key]} と同じ行です")
            elif key in top:
                bad.append(f"{f.name}:{n} CHANGELOG.md の今の版にすでにある行です")
            seen.setdefault(key, f.name)
    return bad


def fold() -> tuple[list[str], list[str]]:
    """(結果の行, 引っかかった理由)。まとめられるのは、コミット済みで変更のない changelog.d/ のファイルだけ。"""
    notes: list[str] = []
    problems: list[str] = []
    files = release.pending()
    if not files:
        return ["changelog.d/ に取り込む変更はありません"], problems
    status = _status()
    rel = lambda f: f.relative_to(APP).as_posix()  # noqa: E731
    tracked = set(git("ls-files", "-z", "--", "changelog.d").split("\0"))
    ready = [f for f in files if rel(f) in tracked and rel(f) not in status]
    waiting = [f for f in files if f not in ready]
    if waiting:
        notes.append("まとめずに残したもの（未コミット＝別の会話が書いている途中）: " + "、".join(f.name for f in waiting))
    if not ready:
        return notes, problems
    if "CHANGELOG.md" in status:
        return notes, [f"CHANGELOG.md に未コミットの変更があるため、まとめられません（先にコミットしてください）"]
    bad = fragment_problems(ready)
    if bad:
        return notes, ["changelog.d/ の書式・重複: " + "、".join(bad)]
    n = release.notes(files=ready)
    paths = ["CHANGELOG.md"] + [rel(f) for f in ready]
    git("add", "-A", "--", *paths)
    git("-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "Collect changelog entries", "--", *paths)
    notes.append(f"changelog.d/ の {len(ready)} ファイル（{n} 行）を CHANGELOG.md にまとめて、コミットしました")
    return notes, problems


# ---------- 2. 二重チェック ----------
def _my_identity() -> tuple[set[str], set[str]]:
    """この PC の人の値（実行時に取る。ファイルには書かない）: (名前の候補, メール)。"""
    names = {Path.home().name}
    emails: set[str] = set()
    for key in ("user.name", "user.email"):
        r = subprocess.run(["git", "config", "--get", key], capture_output=True, text=True, cwd=APP)
        v = r.stdout.strip()
        if not v:
            continue
        (emails if key.endswith("email") else names).add(v)
    names = {n for n in names if len(n) >= 3 and n.lower() not in PLACEHOLDER_USERS}
    return names, emails


def added_lines(base: str) -> list[tuple[str, int, str, str]]:
    """Added lines a push would publish: [(file, line, text, commit)].

    Every commit is read, not just the final diff: a line removed by a later commit still reaches the remote.
    The final diff is read too, because `git log -p` shows no diff for merge commits (its rows have no commit).
    """
    flags = ("--unified=0", "--no-color", "--no-renames", "--no-ext-diff")
    out = git("log", "-p", "--reverse", "--format=%x00%h", *flags, f"{base}..HEAD") + "\0\n" + git("diff", *flags, f"{base}..HEAD")
    rows, seen, commit, name, n = [], set(), "", "", 0
    for line in out.split("\n"):
        if line.startswith("\0"):
            commit, name = line[1:], ""
        elif line.startswith("diff --git "):
            name = ""
        elif line.startswith("+++ ") and not name:
            name = line[6:] if line.startswith("+++ b/") else ""
        elif line.startswith("@@"):
            m = re.search(r"\+(\d+)", line)
            n = int(m.group(1)) if m else 0
        elif line.startswith("+") and name:
            if (name, line) not in seen:
                seen.add((name, line))
                rows.append((name, n, line[1:], commit))
            n += 1
    return rows


def private_paths(base: str) -> list[str]:
    """Commits that touch a path kept off the public repository, even if a later commit removes it.

    The paths live in this clone's Git config, so their names never enter the public code:
    `git config --add dayshirube.privatePath packs/<id>`
    """
    paths = [x for x in git("config", "--get-all", "dayshirube.privatePath", ok=(0, 1)).splitlines() if x.strip()]
    if not paths:
        return []
    specs = [f":(top,literal){x.strip()}" for x in paths]
    rows = git("log", "--full-history", "-m", "--format=%h %s", "--no-patch", f"{base}..HEAD", "--", *specs).splitlines()
    return [f"コミット {x}" for x in dict.fromkeys(rows)]


def personal_info(base: str) -> list[str]:
    names, emails = _my_identity()
    hits: list[str] = []
    for f, n, text, commit in added_lines(base):
        if f.startswith(("dist/", "app/vendor/", "third_party/")) or f.endswith((".png", ".jpg", ".ico", ".svg", ".lock")):
            continue
        low = text.lower()
        why = []
        for m in HOME_PATH.finditer(text):
            u = m.group(1)
            if u.lower() not in PLACEHOLDER_USERS and not u.startswith(("<", "$", "{", "%")):
                why.append(f"個人のパス（{m.group(0)}）")
        why += [f"この PC の人の値（{v}）" for v in sorted(names | emails) if v.lower() in low]
        for m in EMAIL.finditer(text):
            address = m.group(0)
            if not SAFE_EMAIL.search(address) and address not in emails and f not in PUBLIC_EMAIL_PATHS.get(address.lower(), ()):
                why.append(f"メールアドレス（{address}）")
        if why:
            hits.append(f"{f}:{n} {'・'.join(dict.fromkeys(why))}" + (f"（コミット {commit}）" if commit else ""))
    return hits


def find_node() -> str | None:
    """JS の構文確認に使う node。PATH に無ければ、nvm・Homebrew・Windows の標準の場所から探す（新しい版を優先）。"""
    found = shutil.which("node")
    if found:
        return found
    home = Path.home()
    exe = "node.exe" if sys.platform == "win32" else "node"

    def version(p: Path) -> tuple:
        name = p.parent.name if p.parent.name.startswith("v") else p.parent.parent.name
        return tuple(int(x) for x in re.findall(r"\d+", name)[:3])
    nvm = sorted((home / ".nvm" / "versions" / "node").glob(f"*/bin/{exe}"), key=version, reverse=True)
    nvm_win = sorted(Path(os.environ.get("NVM_HOME") or home / "AppData" / "Roaming" / "nvm").glob(f"v*/{exe}"), key=version, reverse=True)
    fixed = [Path("/opt/homebrew/bin/node"), Path("/usr/local/bin/node"),
             Path(os.environ.get("ProgramFiles") or "C:/Program Files") / "nodejs" / "node.exe"]
    for p in [*nvm, *nvm_win, *fixed]:
        if p.is_file() and os.access(p, os.X_OK):
            return str(p)
    return None


def syntax() -> list[str]:
    bad: list[str] = []
    r = subprocess.run([sys.executable, "-m", "py_compile", *map(str, sorted((APP / "tools").rglob("*.py")))], capture_output=True, text=True)
    if r.returncode:
        bad.append("Python の構文: " + (r.stderr.strip().splitlines() or ["?"])[-1])
    node = find_node()
    if not node:   # node の無い PC は JS の確認だけ飛ばす（理由を出す）
        print("（node が見つからないので JS の構文の確認は飛ばします。node を入れると確かめます）")
    for f in sorted((APP / "app/js").rglob("*.js")) if node else []:
        if "vendor" in f.parts:
            continue
        r = subprocess.run([node, "--check", str(f)], capture_output=True, text=True)
        if r.returncode and "No such file" not in r.stderr and "not found" not in r.stderr:
            bad.append(f"JS の構文: {f.relative_to(APP)}")
    return bad


def can_listen() -> bool:
    """False inside a command sandbox (Claude Code on macOS), where tests/sandbox_skip.py skips what needs ports."""
    import socket
    try:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            probe.listen(1)
        return True
    except OSError:
        return False


def unit_tests() -> list[str]:
    sandboxed = not can_listen()
    with tempfile.TemporaryDirectory() as tmp:   # a new workspace, as tests/verify.py uses: never the user's own data
        home = Path(tmp) / "workspace"
        shutil.copytree(APP / "template/workspace", home)
        r = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"],
                           capture_output=True, text=True, cwd=APP, env={**os.environ, "BRIDGE_HOME": str(home)})
    if r.returncode == 0:
        # The skipped tests (local ports, nested sandbox) must still run before a push
        return ["サンドボックスの中なので、ポートなどを使うテストを飛ばしました。サンドボックスの外で流してください"
                "（`python3 tools/release.py prepush --push` なら確認と push が1回の承認で済みます）"] if sandboxed else []
    names = re.findall(r"^(?:FAIL|ERROR): (\S+) \(([^)]+)\)", r.stdout + r.stderr, re.M)
    tail = (r.stderr.strip().splitlines() or ["?"])[-1]
    out = [f"単体テストが通りません（{tail}）: " + "、".join(f"{m}" for _, m in names[:8]) + (" ほか" if len(names) > 8 else "")]
    first = re.search(r"^(?:FAIL|ERROR): .*?(?=^(?:FAIL|ERROR): |^-{20,}\nRan )", r.stdout + r.stderr, re.M | re.S)
    if first:   # 最初の失敗の終わり6行（原因を探しやすいように）
        out += ["  " + x for x in first.group(0).rstrip().splitlines()[-6:]]
    return out


def node_tests() -> list[str]:
    """tests/*.test.cjs: they need neither a browser nor a port, so they run inside a command sandbox too."""
    files, node = sorted((APP / "tests").glob("*.test.cjs")), find_node()
    if files and not node:   # as in syntax(): a PC without node only skips them
        print("（node が見つからないので Node の試験は飛ばします。node を入れると確かめます）")
        return []
    out = []
    for f in files:
        try:
            r = subprocess.run([node, "--test-reporter=spec", str(f)], capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=APP, timeout=120)
        except subprocess.TimeoutExpired:
            out.append(f"{f.name}: 120秒で終わりません")
            continue
        if r.returncode:
            reason = re.search(r"^.*\b\w*Error\b.*:.*$", r.stdout + r.stderr, re.M)
            out.append(f"{f.name}: {reason.group(0).strip()[:200] if reason else f'終了コード {r.returncode}'}")
    if out:
        out.append("詳しく見る: python3 tests/verify.py '*.test.cjs'")
    return out


def run(*, tests: bool = True, push: bool = False) -> int:
    base = upstream()
    ok = True
    print(f"push 先: {base}")
    git("fetch", "-q", base.split("/")[0], ok=(0, 128))
    behind = git("rev-list", "--count", f"HEAD..{base}").strip()
    if behind != "0":
        print(f"✗ push 先に自分にない変更が {behind} 件あります（先に取り込んでください）")
        ok = False
    notes, problems = fold()
    for n in notes:
        print("・" + n)
    for p in problems:
        print("✗ " + p)
        ok = False
    head = git("rev-parse", "HEAD").strip()   # push exactly this commit: another chat may commit while the tests run
    ahead = git("rev-list", "--count", f"{base}..{head}").strip()
    print(f"・push するコミット: {ahead} 件")
    for row in git("log", "--format=%h %s", f"{base}..{head}").splitlines()[:20]:   # 題名の一覧（ほかの会話のコミットが混ざっていないかを見るため）
        print("    " + row)
    for label, hits in (("個人の情報の混入", personal_info(base)), ("公開しないパスの混入", private_paths(base)), ("構文", syntax()), *((("単体テスト", unit_tests()), ("Node の試験", node_tests())) if tests else ())):
        if hits:
            ok = False
            print(f"✗ {label}")
            for h in hits:
                print("    " + h)
        else:
            print(f"✓ {label}")
    dirty = {k: v for k, v in _status().items() if not k.startswith("changelog.d/")}
    if dirty:
        print(f"・未コミットの変更が {len(dirty)} 件あります（push には含まれません）: " + "、".join(list(dirty)[:6]) + (" ほか" if len(dirty) > 6 else ""))
    print("→ push してよい" if ok else "→ push しないでください（✗ を直してからもう一度）")
    if ok and push:   # one command for the check and the push, so it takes one approval
        later = git("rev-list", "--count", f"{head}..HEAD").strip()
        if later != "0":
            print(f"・確認の途中で増えたコミット {later} 件は送りません（次の push で確認します）")
        remote, branch = base.split("/", 1)
        r = subprocess.run(["git", "-C", str(APP), "push", remote, f"{head}:refs/heads/{branch}"], text=True)
        print("→ push しました" if r.returncode == 0 else "✗ push できませんでした（上の git の出力を見てください）")
        return r.returncode
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(run(tests="--no-tests" not in sys.argv, push="--push" in sys.argv))
