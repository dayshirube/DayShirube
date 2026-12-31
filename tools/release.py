#!/usr/bin/env python3
"""DayShirube 本体の版の管理と、ZIP での配布・更新。

  python3 tools/release.py version             今の版を表示
  python3 tools/release.py bump <x.y.z>        VERSION を書き換え、CHANGELOG.md の先頭に版の見出しを作り、changelog.d/ の変更を取り込む
  python3 tools/release.py notes               changelog.d/ の変更を、今の版の見出しの下に取り込む（bump のあとに足した分。今の版を公開済みなら「## 次の版（未公開）」の下）
  python3 tools/release.py article [<版>]        リリースノートの記事（app/releases/）を点検し、GitHub のリリース文（英語・日本語）にして表示
  python3 tools/release.py prepush [--no-tests] [--push] push の前の仕上げ（--push は通ったらそのまま push）: changelog.d/ をまとめてコミットし、個人の情報・構文・テストを二重チェック（tools/prepush.py）
  python3 tools/release.py check-packs --previous <bridge> [--built <bridge>]  同梱パックをまとめて比較する（公開しない）
  python3 tools/release.py pack-card <report.json>        同梱パックの公開判断カードを作る
  python3 tools/release.py pack-review <report.json> [--auto] [--from <answers.json>]  AI の確認項目を抽出し、回答を保存する
  python3 tools/release.py build               dist/DayShirube-<版>.zip を作る（Git で管理しているファイルだけ。個人のデータは入らない）
  python3 tools/release.py update <zip> [--yes] [--force]
                                               ZIP で本体を入れ替える。ワークスペース（データ・拡張・会話）には触らない。
                                               前の版は本体の隣の .bridge-backups/ に残す（rollback で戻せる）
  python3 tools/release.py rollback [--yes]    1つ前の版に戻す

考え方（docs/release.md）:
  - 本体（このフォルダ）＝みんなで同じもの。ZIP で丸ごと入れ替えてよい。
  - ワークスペース＝自分だけのもの（data/・minutes/・extensions/・.bridge/・CLAUDE.md）。更新で触らない。
  - 本体の中に自分で足したファイル（MANIFEST.txt に無いもの）は、新しい版へ写す（消さない）。
  - 開発中の変更は CHANGELOG.md に直接書かず、変更ごとに changelog.d/ に1ファイル（並行作業でぶつからないように）。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import core_edits

APP = Path(__file__).resolve().parent.parent
VERSION_FILE = APP / "VERSION"
CHANGELOG = APP / "CHANGELOG.md"
FRAGMENTS = APP / "changelog.d"   # 変更ごとの1ファイル（YYYY-MM-DD-<短い英字>.md。中身は「- 」で始まる行）
DIST = APP / "dist"
PREFIX = "bridge/"
KEEP_BACKUPS = 3
SEMVER = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")
# 本体の中にあっても新しい版へ写さないもの（生成物・キャッシュ）
NO_CARRY = re.compile(r"(^|/)(__pycache__|\.git|dist)(/|$)|\.pyc$|^app/data\.js$|^app/icons/")


def version() -> str:
    try:
        return VERSION_FILE.read_text(encoding="utf-8").strip() or "0.0.0"
    except FileNotFoundError:
        return "0.0.0"


def vtuple(v: str) -> tuple[int, int, int]:
    m = SEMVER.match(v.strip())
    if not m:
        raise ValueError(f"版は x.y.z の形にしてください（{v}）")
    return tuple(int(x) for x in m.groups())


def info() -> dict:
    """画面・API 用。"""
    build = {}
    try:
        build = json.loads((APP / "BUILD.json").read_text(encoding="utf-8"))
    except Exception:
        pass
    return {"version": version(), "path": str(APP), "git": (APP / ".git").exists(), "build": build}


def pending() -> list[Path]:
    """changelog.d/ のまだ取り込んでいない変更（新しい順）。README.md は説明なので除く。"""
    if not FRAGMENTS.is_dir():
        return []
    return sorted((f for f in FRAGMENTS.glob("*.md") if f.name != "README.md"), key=lambda f: f.name, reverse=True)


# After the current version has been released (its v<x.y.z> tag exists), new entries go under this heading instead of
# the released one; bump renames it to the new version's heading.
UNRELEASED = "次の版（未公開）"


def released(v: str) -> bool:
    """True when the tag v<v> exists in this clone (the version has been published)."""
    r = subprocess.run(["git", "-C", str(APP), "rev-parse", "-q", "--verify", f"refs/tags/v{v}"], capture_output=True, text=True)
    return r.returncode == 0


def notes_heading(v: str | None = None) -> str:
    """The heading (after "## ") that changelog.d/ is folded under: the given version, or the current one until it has
    been released, then UNRELEASED."""
    if v:
        return v
    if f"\n## {UNRELEASED}\n" in "\n" + CHANGELOG.read_text(encoding="utf-8") or released(version()):
        return UNRELEASED
    return version()


def notes(v: str | None = None, files: list[Path] | None = None) -> int:
    """changelog.d/ の行を CHANGELOG.md の「## v」の見出しのすぐ下へ移し、取り込んだファイルを消す。取り込んだ行の数を返す。
    v を書かないときは今の版。今の版を公開したあと（v<版> の印がある）は「## 次の版（未公開）」の下（無ければ先頭に作る）。"""
    v = notes_heading(v)
    files = pending() if files is None else sorted(files, key=lambda f: f.name, reverse=True)
    if not files:
        return 0
    lines = []
    for f in files:
        for line in f.read_text(encoding="utf-8").splitlines():
            line = line.rstrip()
            if line.strip():
                lines.append(line if line.lstrip().startswith("- ") else "- " + line.strip())
    t = CHANGELOG.read_text(encoding="utf-8")
    if v == UNRELEASED and not re.search(rf"^## {re.escape(UNRELEASED)}\n", t, re.M):
        top = re.search(r"^## ", t, re.M)
        t = t[:top.start()] + f"## {UNRELEASED}\n\n" + t[top.start():] if top else t.rstrip() + f"\n\n## {UNRELEASED}\n"
    m = re.search(rf"^## {re.escape(v)}(?![\w.]).*\n", t, re.M)
    if not m:
        raise ValueError(f"CHANGELOG.md に「## {v}」の見出しがありません（release.py bump {v} で作れます）")
    if lines:
        rest = t[m.end():]
        rest = rest[1:] if rest.startswith("\n") and not rest.startswith("\n## ") else rest   # 見出しのすぐ下に並べる（次の版の見出しの前の空行は残す）
        CHANGELOG.write_text(t[:m.end()] + "\n".join(lines) + "\n" + rest, encoding="utf-8")
    for f in files:
        f.unlink()
    return len(lines)


def bump(new: str) -> str:
    vtuple(new)
    if vtuple(new) <= vtuple(version()):
        raise ValueError(f"今の版（{version()}）より大きい版にしてください")
    VERSION_FILE.write_text(new + "\n", encoding="utf-8")
    t = CHANGELOG.read_text(encoding="utf-8")
    head = f"## {new}（{dt.date.today().isoformat()}）"
    if re.search(rf"^## {re.escape(UNRELEASED)}\n", t, re.M) and f"## {new}" not in t:   # the entries since the last release become this version's
        t = re.sub(rf"^## {re.escape(UNRELEASED)}\n", head + "\n", t, count=1, flags=re.M)
        CHANGELOG.write_text(t, encoding="utf-8")
    if f"## {new}" not in t:
        m = re.search(r"^## ", t, re.M)
        t = t[:m.start()] + head + "\n\n" + t[m.start():] if m else t.rstrip() + "\n\n" + head + "\n"
        CHANGELOG.write_text(t, encoding="utf-8")
    n = notes(new)
    return head + (f"\nchangelog.d/ から {n} 行を取り込みました" if n else "")


def _tracked() -> list[str]:
    # 登録済み＋まだ登録していない新しいファイル（.gitignore で外したものは入れない）
    r = subprocess.run(["git", "-C", str(APP), "ls-files", "-z", "--cached", "--others", "--exclude-standard"], capture_output=True, text=True, encoding="utf-8")
    if r.returncode:
        raise RuntimeError("Git の作業コピーで実行してください（配るファイルを git ls-files で決めます）")
    return sorted({f for f in r.stdout.split("\0") if f and (APP / f).is_file()})


def build(*, windows_bundle: Path | None = None, preview: bool = False) -> Path:
    v = version()
    if f"## {v}" not in CHANGELOG.read_text(encoding="utf-8"):
        raise ValueError(f"CHANGELOG.md に「## {v}」の見出しがありません（release.py bump {v} で作れます）")
    fragments = pending()
    if fragments and not preview:
        raise ValueError(f"changelog.d/ に取り込んでいない変更が {len(fragments)} 件あります（release.py notes で今の版に入れてから build）")
    files = {f: APP / f for f in _tracked() if not f.startswith(("dist/", "third_party/"))}   # sources of bundled files are in the repository only
    if windows_bundle is not None:
        files.update({p.relative_to(windows_bundle).as_posix(): p
                      for p in sorted(windows_bundle.rglob("*")) if p.is_file()})
    commit = subprocess.run(["git", "-C", str(APP), "rev-parse", "--short", "HEAD"], capture_output=True, text=True, encoding="utf-8").stdout.strip()
    dirty = bool(subprocess.run(["git", "-C", str(APP), "status", "--porcelain"], capture_output=True, text=True, encoding="utf-8").stdout.strip())
    meta = {"version": v, "built_at": dt.datetime.now().isoformat(timespec="seconds"), "commit": commit + ("+変更あり" if dirty else ""),
            "api_version": _api_version()}
    DIST.mkdir(exist_ok=True)
    suffix = "-windows-x64" if windows_bundle is not None else ""
    if preview:
        suffix += "-preview"
    out = DIST / f"DayShirube-{v}{suffix}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, path in files.items():
            z.write(path, PREFIX + name)
        z.writestr(PREFIX + "BUILD.json", json.dumps(meta, ensure_ascii=False, indent=1) + "\n")
        z.writestr(PREFIX + core_edits.HASHES, core_edits.hashes(files))   # lets the app tell which files were edited on a PC
        z.writestr(PREFIX + "MANIFEST.txt", "\n".join([*files, "BUILD.json", core_edits.HASHES, "MANIFEST.txt"]) + "\n")
    return out


def _api_version() -> int:
    sys.path.insert(0, str(APP / "tools"))
    try:
        import extensions
        return extensions.API_VERSION
    finally:
        sys.path.pop(0)


def _manifest(root: Path) -> set[str] | None:
    f = root / "MANIFEST.txt"
    return set(f.read_text(encoding="utf-8").split()) if f.exists() else None


def _check_tree(root: Path) -> None:
    for need in ("VERSION", "tools/tasks.py", "app/index.html", "tools/setup.py"):
        if not (root / need).is_file():
            raise ValueError(f"ZIP に {need} がありません（DayShirube の ZIP ではないようです）")
    for f in (root / "tools").rglob("*.py"):
        compile(f.read_text(encoding="utf-8"), str(f), "exec")   # 構文だけ確かめる（.pyc は作らない）


def _confirm(msg: str, yes: bool) -> bool:
    if yes:
        return True
    try:
        return input(msg + " [y/N] ").strip().lower() in ("y", "yes")
    except EOFError:
        return False


def _workspace() -> str:
    home = Path.home() / ".config" / "bridge" / "home"
    return home.read_text(encoding="utf-8").strip() if home.exists() else ""


def _after_swap() -> list[str]:
    """入れ替えた後: ワークスペースのリンクを張り直し、編集モードのサーバーを再起動する。"""
    done = []
    ws = _workspace()
    if ws:
        r = subprocess.run([sys.executable, str(APP / "tools" / "setup.py"), ws, "--link"], capture_output=True, text=True)
        done.append(f"ワークスペース {ws} のリンクを張り直し" + ("" if r.returncode == 0 else f"（失敗: {r.stderr.strip()[:200]}）"))
    unit = Path.home() / ".config" / "systemd" / "user" / "bridge-serve.service"
    m = re.search(r"^ExecStart=\S+\s+(\S+tasks\.py)", unit.read_text(encoding="utf-8"), re.M) if unit.exists() else None
    runs_this = bool(m) and Path(m.group(1)).resolve() == (APP / "tools" / "tasks.py").resolve()
    if runs_this and subprocess.run(["systemctl", "--user", "is-active", "--quiet", "bridge-serve"]).returncode == 0:
        subprocess.run(["systemctl", "--user", "restart", "bridge-serve"])
        done.append("編集モード（bridge-serve）を再起動")
    return done


def _prune(backups: Path) -> None:
    olds = sorted((p for p in backups.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True)
    for p in olds[KEEP_BACKUPS:]:
        shutil.rmtree(p, ignore_errors=True)


def update(zip_path: Path, yes: bool = False, force: bool = False) -> int:
    if (APP / ".git").exists() and not force:
        print(f"本体（{APP}）は Git の作業コピーです。git pull で更新してください（ZIP で上書きすると履歴と合わなくなります）。"
              "\nどうしても ZIP で入れ替えるときは --force を付けてください。")
        return 1
    with zipfile.ZipFile(zip_path) as z:
        names = z.namelist()
        bad = [n for n in names if not n.startswith(PREFIX) or ".." in Path(n).parts or n.startswith("/")]
        if bad:
            raise ValueError(f"ZIP の中身の形が違います（{bad[0]}）")
        new_v = z.read(PREFIX + "VERSION").decode("utf-8").strip()
        cur_v = version()
        if vtuple(new_v) <= vtuple(cur_v) and not force:
            print(f"ZIP の版 {new_v} は、今の版 {cur_v} より新しくありません（戻すときは rollback、入れ直すときは --force）")
            return 1
        tmp = APP.parent / f".bridge-update-{new_v}"
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir()
        z.extractall(tmp)
    staged = tmp / PREFIX.rstrip("/")
    try:
        _check_tree(staged)
    except Exception as ex:
        shutil.rmtree(tmp, ignore_errors=True)
        print(f"ZIP の確認で止めました: {ex}")
        return 1
    # 本体の中に自分で足したファイル（前の版の MANIFEST に無いもの）を写す
    old_m, new_m = _manifest(APP), _manifest(staged) or set()
    carried = []
    for f in APP.rglob("*"):
        rel = f.relative_to(APP).as_posix()
        if not f.is_file() or NO_CARRY.search(rel) or rel in new_m or (old_m is not None and rel in old_m):
            continue
        if old_m is None and (staged / rel).exists():
            continue
        dst = staged / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, dst)
        carried.append(rel)
    print(f"DayShirube {cur_v} → {new_v}")
    if carried:
        print("本体の中に自分で足したファイルを引き継ぎます: " + "、".join(carried[:10]) + (f" ほか{len(carried) - 10}件" if len(carried) > 10 else ""))
    if not _confirm("入れ替えますか？", yes):
        shutil.rmtree(tmp, ignore_errors=True)
        print("やめました")
        return 1
    if ws := _workspace():   # files edited inside the core: keep a copy the app can point to after the update
        core_edits.save(APP, Path(ws))
    backups = APP.parent / ".bridge-backups"
    backups.mkdir(exist_ok=True)
    bak = backups / f"{cur_v}-{dt.datetime.now():%Y%m%d-%H%M%S}"
    os.rename(APP, bak)
    try:
        os.rename(staged, APP)
    except Exception:
        os.rename(bak, APP)   # 入れ替えに失敗したら元に戻す
        raise
    shutil.rmtree(tmp, ignore_errors=True)
    _prune(backups)
    print(f"更新しました。前の版は {bak}（python3 tools/release.py rollback で戻せます）")
    for d in _after_swap():
        print("  " + d)
    return 0


def rollback(yes: bool = False) -> int:
    backups = APP.parent / ".bridge-backups"
    olds = sorted((p for p in backups.glob("*") if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True) if backups.exists() else []
    if not olds:
        print("戻せる前の版がありません")
        return 1
    prev = olds[0]
    if not _confirm(f"今の版 {version()} を、{prev.name} に戻しますか？", yes):
        print("やめました")
        return 1
    cur = backups / f"{version()}-rolledback-{dt.datetime.now():%Y%m%d-%H%M%S}"
    os.rename(APP, cur)
    os.rename(prev, APP)
    print(f"戻しました（今の版は {cur.name} に退避）")
    for d in _after_swap():
        print("  " + d)
    return 0


def main(argv: list[str]) -> int:
    cmd = argv[0] if argv else "version"
    if cmd == "version":
        i = info()
        print(f"DayShirube {i['version']}（{i['path']}{'・Git' if i['git'] else ''}）")
        return 0
    if cmd == "bump" and len(argv) > 1:
        print(bump(argv[1]))
        print("次に: リリースノートの記事を app/releases/ に書く（index.json と ja・en の本文）。点検は release.py article")
        return 0
    if cmd == "notes":
        print(f"changelog.d/ から {notes()} 行を取り込みました")
        return 0
    if cmd == "article":
        import release_articles
        v = argv[1] if len(argv) > 1 else version()
        if found := release_articles.problems(version()):
            print("\n".join("✗ " + p for p in found), file=sys.stderr)
            return 1
        print(release_articles.github_text(v), end="")
        return 0
    if cmd == "pack-review":
        import pack_ai_review
        return pack_ai_review.cli(APP, argv[1:])
    if cmd == "pack-card":
        import pack_release_card
        return pack_release_card.cli(APP, argv[1:])
    if cmd == "check-packs":
        import pack_release_check
        return pack_release_check.cli(["--all", "--release", *argv[1:]])
    if cmd == "prepush":
        import prepush
        return prepush.run(tests="--no-tests" not in argv, push="--push" in argv)
    if cmd == "build":
        print(build())
        return 0
    if cmd == "update" and len(argv) > 1:
        return update(Path(argv[1]).expanduser(), yes="--yes" in argv, force="--force" in argv)
    if cmd == "rollback":
        return rollback(yes="--yes" in argv)
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
