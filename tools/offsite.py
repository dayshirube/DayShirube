#!/usr/bin/env python3
"""外へのバックアップ（PC の外への写し）。

ワークスペースと作業フォルダの Git はリモートが無く、PC が壊れると戻せない。
そこで、各リポジトリを `git bundle`（コミットの履歴をまるごと入れた1ファイル）にして、
OneDrive など PC の外に同期されるフォルダへ写す。同じ名前で上書きするので、古い版は同期先の版の履歴で戻す。

設定（ワークスペースの data/profile.yaml）:
  backup:
    offsite_dir: /mnt/c/Users/you/OneDrive - Company/bridge-backup   # 写し先
    every_days: 7                                                   # 何日おきに自動で写すか

対象: ワークスペース ＋ data/folders.yaml の作業フォルダのうち Git のもの（リモートがあるものは除く。リモートが外の写し）。
コミットしていない変更は入らない（作業フォルダは自分でコミットする。ワークスペースは自動でコミットされる）。

使い方（tasks.py から呼ぶ）:
  tasks.py offsite            状態（最後に写した日・対象・未コミットの数）
  tasks.py offsite run        今すぐ写す
  tasks.py offsite maybe      期限が来ていれば裏で写す（SessionStart のフックが呼ぶ。すぐ戻る）
戻し方:
  git clone <写し先>/<名前>.bundle <戻す場所>
"""
from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import sys
from pathlib import Path

import git_runtime


def _git(repo: Path, *a, timeout: int = 300):
    return subprocess.run([git_runtime.require(), "-C", str(repo), "-c", "core.quotepath=false", *a],
                          capture_output=True, text=True, timeout=timeout)


def settings(profile: dict) -> dict:
    b = (profile or {}).get("backup") or {}
    d = str(b.get("offsite_dir") or "").strip()
    return {"dir": Path(os.path.expanduser(d)) if d else None, "every_days": int(b.get("every_days") or 7)}


def _bundle_name(path: Path) -> str:
    """ホームからの相対パスを、1つのファイル名にする（例: projects/personal/ops → projects__personal__ops）。"""
    p = path.resolve()
    try:
        rel = p.relative_to(Path.home())
    except ValueError:
        rel = Path(*p.parts[1:])
    return "__".join(rel.parts) or "root"


def targets(root: Path, folders: list[dict]) -> list[dict]:
    """写す対象。Git のリポジトリの直下（.git がある所）だけ。リモートがあるものは除く。"""
    seen, out = set(), []
    for p in [root, *[Path(f["path"]) for f in folders if f.get("path")]]:
        p = p.expanduser().resolve()
        if p in seen or not (p / ".git").exists():
            continue
        seen.add(p)
        if _git(p, "remote").stdout.strip():
            continue
        out.append({"path": p, "name": _bundle_name(p)})
    return out


def _state_file(gen: Path) -> Path:
    return gen / "offsite.json"


def load_state(gen: Path) -> dict:
    try:
        return json.loads(_state_file(gen).read_text(encoding="utf-8"))
    except Exception:
        return {}


def run(root: Path, gen: Path, profile: dict, folders: list[dict]) -> dict:
    s = settings(profile)
    if not s["dir"]:
        return {"ok": False, "error": "写し先が未設定です（data/profile.yaml の backup.offsite_dir）"}
    dest = s["dir"]
    try:
        dest.mkdir(parents=True, exist_ok=True)
    except Exception as ex:
        return {"ok": False, "error": f"写し先を作れません: {dest}（{ex}）"}
    results = []
    for t in targets(root, folders):
        p, name = t["path"], t["name"]
        r = {"name": name, "path": str(p)}
        try:
            head = _git(p, "rev-parse", "--short", "HEAD")
            if head.returncode != 0:
                r["error"] = "コミットがありません"
                results.append(r)
                continue
            r["head"] = head.stdout.strip()
            r["uncommitted"] = len([l for l in _git(p, "status", "--porcelain").stdout.splitlines() if l.strip()])
            tmp = gen / f"offsite-{name}.bundle"
            gen.mkdir(parents=True, exist_ok=True)
            c = _git(p, "bundle", "create", str(tmp), "--all")
            if c.returncode != 0 or not tmp.exists():
                r["error"] = (c.stderr or "bundle を作れません").strip()[:200]
                results.append(r)
                continue
            v = _git(p, "bundle", "verify", str(tmp))
            if v.returncode != 0:
                r["error"] = "bundle の確認に失敗: " + v.stderr.strip()[:200]
                tmp.unlink(missing_ok=True)
                results.append(r)
                continue
            out = dest / f"{name}.bundle"
            data = tmp.read_bytes()
            out.write_bytes(data)           # 同期フォルダ（/mnt/c など）へは書き込みで写す（rename は FS をまたげない）
            tmp.unlink(missing_ok=True)
            r["bytes"] = len(data)
        except Exception as ex:
            r["error"] = str(ex)[:200]
        results.append(r)
    now = dt.datetime.now().isoformat(timespec="seconds")
    lines = [f"Bridge の外へのバックアップ（{now}）", "",
             "各 .bundle は、Git のリポジトリの履歴をまるごと入れた1ファイルです。戻すときは:",
             "  git clone <この場所>/<名前>.bundle <戻す場所>", "",
             "コミットしていない変更は入っていません。古い版は、この同期先（OneDrive など）の版の履歴から戻せます。", ""]
    for r in results:
        lines.append(f"- {r['name']}.bundle  ← {r['path']}  "
                     + (f"エラー: {r['error']}" if r.get("error") else f"HEAD {r.get('head')}・未コミット {r.get('uncommitted', 0)}件"))
    try:
        (dest / "README.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    except Exception:
        pass
    state = {"last_run": now, "dest": str(dest), "results": results,
             "ok": all(not r.get("error") for r in results)}
    gen.mkdir(parents=True, exist_ok=True)
    _state_file(gen).write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    return state


def due(gen: Path, profile: dict, today: dt.date | None = None) -> bool:
    s = settings(profile)
    if not s["dir"]:
        return False
    last = load_state(gen).get("last_run")
    if not last:
        return True
    try:
        return (today or dt.date.today()) - dt.date.fromisoformat(last[:10]) >= dt.timedelta(days=s["every_days"])
    except ValueError:
        return True


def maybe(tasks_py: Path, root: Path, gen: Path, profile: dict) -> str:
    """期限が来ていれば、裏で `tasks.py offsite run` を動かしてすぐ戻る。"""
    if not due(gen, profile):
        return ""
    subprocess.Popen([sys.executable, str(tasks_py), "offsite", "run"], cwd=str(root),
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)
    return "外へのバックアップを裏で始めました"


def status_text(root: Path, gen: Path, profile: dict, folders: list[dict]) -> str:
    s = settings(profile)
    st = load_state(gen)
    out = [f"写し先: {s['dir'] or '未設定（data/profile.yaml の backup.offsite_dir）'}（{s['every_days']}日おき）",
           f"最後に写した日時: {st.get('last_run') or 'まだ'}" + ("" if st.get("ok", True) else "（エラーあり）")]
    done = {r["name"]: r for r in st.get("results") or []}
    out.append("対象:")
    for t in targets(root, folders):
        r = done.get(t["name"]) or {}
        unc = len([l for l in _git(t["path"], "status", "--porcelain").stdout.splitlines() if l.strip()])
        note = f"エラー: {r['error']}" if r.get("error") else (f"写した HEAD {r['head']}" if r.get("head") else "未")
        out.append(f"- {t['path']} → {t['name']}.bundle（{note}・今の未コミット {unc}件）")
    return "\n".join(out)


def brief(gen: Path, profile: dict) -> str:
    """SessionStart に添える1行（未設定なら何も言わない。問題があるときだけ）。"""
    s = settings(profile)
    if not s["dir"]:
        return ""
    st = load_state(gen)
    if st and not st.get("ok", True):
        bad = [r["name"] for r in st.get("results") or [] if r.get("error")]
        return f"⚠️ 外へのバックアップ（{st.get('last_run', '')[:10]}）でエラー: {'、'.join(bad)}（`tasks.py offsite` で確認）"
    unc = [r["name"] for r in st.get("results") or [] if r.get("uncommitted")]
    if unc:
        return f"外へのバックアップ: 最後は {st.get('last_run', '')[:10]}。未コミットの変更が残っていて写っていないフォルダ: {'、'.join(unc)}"
    return ""
