# tasks.py の一部: ランチャー・アプリの版。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

from windows_host import CHROME, EXPLORER, POWERSHELL, windows_path

# ---------- ランチャー（画面のボタンで Web サイト・アプリを開く） ----------
LAUNCH_KINDS = {"url", "app", "open", "exe"}


def load_launcher() -> dict:
    f = DATA / "launcher.yaml"
    return (yaml.safe_load(f.read_text(encoding="utf-8")) or {}) if f.exists() else {}


LAUNCH_PRIVATE = DATA / "launcher.private.yaml"  # 画面の編集モードで作る「自分用」。Claude には読ませない・Git に入れない
UI_KINDS = {"url", "open", "app"}
UI_ICONS = {"globe", "chat", "mail", "ticket", "note", "code", "book", "folder", "file", "sheet", "link"}


def load_launcher_private() -> dict:
    return (yaml.safe_load(LAUNCH_PRIVATE.read_text(encoding="utf-8")) or {}) if LAUNCH_PRIVATE.exists() else {}


def launcher_merged() -> dict:
    """launcher.yaml（Claude と管理）に、自分用（launcher.private.yaml）を足したもの。自分用には private: true が付く"""
    pub = load_launcher()
    groups = [{**g, "items": [dict(i) for i in g.get("items") or []]} for g in pub.get("groups") or []]
    for g in load_launcher_private().get("groups") or []:
        tgt = next((x for x in groups if x.get("name") == g.get("name")), None)
        if not tgt:
            tgt = {"name": g.get("name"), "items": []}
            groups.append(tgt)
        tgt["items"] += [{**i, "private": True} for i in g.get("items") or []]
    return {**pub, "groups": groups}


def _save_launcher_private(groups: list[dict]) -> None:
    import json
    lines = ["# 自分用のランチャー。画面の編集モードで追加・編集する（手で編集しない）。",
             "# Claude には読ませない・Git に入れない（.gitignore と .claude/settings.json で除外）。", "groups:"]
    for g in groups:
        if not g.get("items"):
            continue
        lines += [f"  - name: {json.dumps(g['name'], ensure_ascii=False)}", "    items:"]
        for it in g["items"]:
            lines.append("      - " + yaml.safe_dump(it, default_flow_style=True, allow_unicode=True, width=10**6, sort_keys=False).strip())
    LAUNCH_PRIVATE.write_text("\n".join(lines) + "\n", encoding="utf-8")


def launcher_private_action(req: dict) -> dict:
    import secrets
    act = req.get("action")
    if str(act).startswith("action_"):
        import launcher_actions
        import packs
        if act == "action_event":
            return launcher_actions.execute(DATA, GEN, req, load_projects, set())
        enabled = {p["id"] for p in packs.list_packs(ROOT, check_updates=False) if p["enabled"] and not p["error"]}
        if "pc" not in enabled:
            raise ValueError("PC と連携を有効にしてください")
        return launcher_actions.execute(DATA, GEN, req, load_projects, enabled)
    if act in ("work_read", "work_save"):
        import launcher_work
        return launcher_work.read(GEN) if act == "work_read" else launcher_work.save(GEN, req.get("work"))
    if act in ("hide_auto", "show_auto"):   # 自動で並べたアプリを隠す・戻す（.bridge に残す）
        import launcher_home
        launcher_home.set_auto_hidden(GEN, str(req.get("id") or ""), act == "hide_auto")
        return launcher_merged()
    groups = [{"name": g.get("name"), "items": list(g.get("items") or [])} for g in load_launcher_private().get("groups") or []]
    if act == "delete":
        rid = str(req.get("id") or "")
        if not any(i.get("id") == rid for g in groups for i in g["items"]):
            raise ValueError("自分用の項目ではありません（launcher.yaml の項目は Claude に頼んで変更）")
        for g in groups:
            g["items"] = [i for i in g["items"] if i.get("id") != rid]
    elif act == "save":
        it = req.get("item") or {}
        title, kind, target = str(it.get("title") or "").strip(), it.get("kind"), str(it.get("target") or "").strip()
        grp = str(req.get("group") or "").strip() or "自分用"
        if not title or not target:
            raise ValueError("名前と、開く先は必須です")
        if kind not in UI_KINDS:
            raise ValueError("種類が不正")
        if kind == "url" and not re.match(r"^https?://", target):
            raise ValueError("Web サイトは http:// か https:// で始めてください")
        if kind == "app":
            import launcher_apps, launcher_home
            if launcher_home.IS_MAC:
                if not (target.endswith(".app") and Path(target).is_dir()):
                    raise ValueError("アプリ（.app）が見つかりません")
            elif not launcher_apps.APPID_RE.match(target):
                raise ValueError("AppID が不正です")
        if kind == "open" and not Path(target).exists():
            raise ValueError(f"パスが存在しません: {target}（WSL では Linux のパスで書く）")
        new = {"id": str(req.get("orig_id") or "p-" + secrets.token_hex(3)), "title": title, "kind": kind, "target": target}
        if it.get("icon") in UI_ICONS:
            new["icon"] = it["icon"]
        if str(it.get("hint") or "").strip():
            new["hint"] = str(it["hint"]).strip()
        if kind == "url" and str(it.get("profile") or "").strip():
            new["profile"] = str(it["profile"]).strip()
        pids = {p["id"] for p in load_projects()}
        prj = [x for x in (it.get("projects") or []) if x in pids]
        if prj:
            new["projects"] = prj
        if req.get("orig_id") and not any(i.get("id") == req["orig_id"] for g in groups for i in g["items"]):
            raise ValueError("自分用の項目ではありません")
        for g in groups:
            g["items"] = [i for i in g["items"] if i.get("id") != new["id"]]
        tgt = next((g for g in groups if g["name"] == grp), None)
        if not tgt:
            tgt = {"name": grp, "items": []}
            groups.append(tgt)
        tgt["items"].append(new)
    elif act == "try":   # 保存の前に、開けるか試す（データは書かない）
        import launcher_apps, launcher_home
        if launcher_home.IS_MAC:
            import subprocess
            subprocess.Popen(launcher_home.mac_argv(str(req.get("kind") or ""), str(req.get("target") or "").strip(), None, str(req.get("profile") or "")), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return {"tried": req.get("target")}
        chrome = (load_launcher().get("settings") or {}).get("chrome_path") or ""
        return {"tried": launcher_apps.try_launch(str(req.get("kind") or ""), str(req.get("target") or ""), str(req.get("profile") or ""), chrome)}
    else:
        raise ValueError("不明な操作")
    _save_launcher_private(groups)
    return launcher_merged()


def launcher_items(doc: dict | None = None) -> list[dict]:
    doc = doc if doc is not None else launcher_merged()
    return [i for g in doc.get("groups") or [] for i in g.get("items") or []]


def launcher_items_all(doc: dict | None = None) -> list[dict]:
    """登録した項目＋この PC から自動で並べたアプリ（tools/launcher_home.py。隠したものは除く）"""
    import launcher_home
    its = launcher_items(doc)
    return its + launcher_home.auto_items(its, GEN)


def launch(item_id: str) -> str:
    """launcher.yaml に登録された項目（と、この PC から自動で並べたアプリ）だけを起動する。リクエストからはコマンドを受け取らない（id のみ）"""
    import subprocess
    doc = launcher_merged()
    item = next((i for i in launcher_items_all(doc) if i.get("id") == item_id), None)
    if not item:
        raise ValueError(f"ランチャーに無い項目: {item_id}")
    kind, target = item.get("kind"), str(item.get("target") or "")
    if kind not in LAUNCH_KINDS or not target:
        raise ValueError(f"{item_id}: kind / target が不正")
    import launcher_home
    if launcher_home.IS_MAC:   # Mac は open で開く（アプリは .app を名前で探す）
        argv = launcher_home.mac_argv(kind, target, item, str(item.get("profile") or ""))
    elif kind == "url":
        if not re.match(r"^https?://", target):
            raise ValueError("url は http(s) のみ")
        chrome = (doc.get("settings") or {}).get("chrome_path") or CHROME
        if not Path(chrome).exists():
            raise ValueError(f"Chrome が見つかりません: {chrome}")
        argv = [chrome] + ([f"--profile-directory={item['profile']}"] if item.get("profile") else []) + [target]
    elif kind == "app":
        import launcher_apps
        if not launcher_apps.APPID_RE.match(target):
            raise ValueError("AppID が不正")
        argv = [EXPLORER, "shell:AppsFolder\\" + target]
    elif kind == "open":
        if not Path(target).exists():
            raise ValueError(f"パスが存在しません: {target}")
        argv = [EXPLORER, windows_path(target)]
    else:  # exe
        if not Path(target).exists():
            raise ValueError(f"exe が存在しません: {target}")
        argv = [target] + [str(a) for a in item.get("args") or []]
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return item.get("title") or item_id


# ---------- アプリのバージョン（ランチャーに登録したアプリ。自分用は対象外） ----------
VERSIONS_FILE = DATA / "versions.json"  # 生成物（.gitignore）。取得日時つきのキャッシュ
VERSION_TTL_H = 24


def version_spec(item: dict) -> tuple[str, str] | None:
    """アプリの版の取り方を (方式, 引数) で返す。appx=スタートメニューの AppID から / apppath=App Paths レジストリの exe / file=exe の Linux パス。取らないなら None"""
    v = item.get("version")
    if v is False or item.get("private"):
        return None
    if isinstance(v, str) and ":" in v:
        mode, arg = v.split(":", 1)
        if mode in ("apppath", "file", "appx") and arg:
            return mode, arg
    if item.get("kind") == "app" and "!" in str(item.get("target") or ""):
        return "appx", str(item["target"])
    if item.get("kind") == "exe" and item.get("target") and v is not False:
        return "file", str(item["target"])
    return None


def fetch_versions(items: list[dict]) -> dict:
    """PowerShell（読み取りのみ・1回）で、各アプリの版を取る。{id: {version | error}}"""
    import base64, json, subprocess
    req = []
    for i in items:
        sp = version_spec(i)
        if not sp:
            continue
        mode, arg = sp
        if mode == "appx" and re.match(r"^[\w.!\-]+$", arg):
            req.append({"id": i["id"], "mode": "appx", "arg": arg.split("!")[0]})
        elif mode == "apppath" and re.match(r"^[\w.\-]+$", arg):
            req.append({"id": i["id"], "mode": "apppath", "arg": arg})
        elif mode == "file" and Path(arg).exists():
            win = windows_path(arg)
            req.append({"id": i["id"], "mode": "file", "arg": win})
        else:
            req.append({"id": i["id"], "mode": "none", "arg": ""})
    ps = r"""
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$items = @'
%s
'@ | ConvertFrom-Json
$pk = Get-AppxPackage
$out = [ordered]@{}
foreach ($i in $items) {
  $v = $null
  if ($i.mode -eq 'appx') { $v = ($pk | Where-Object { $_.PackageFamilyName -eq $i.arg } | Sort-Object { [version]$_.Version } -Descending | Select-Object -First 1).Version }
  elseif ($i.mode -eq 'apppath') {
    foreach ($h in 'HKLM:', 'HKCU:') { $k = Get-ItemProperty "$h\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$($i.arg)"; if ($k) { $p = $k.'(default)'; $v = (Get-Item -LiteralPath $p).VersionInfo.ProductVersion; if ($v) { break } } }
  }
  elseif ($i.mode -eq 'file') { $v = (Get-Item -LiteralPath $i.arg).VersionInfo.ProductVersion }
  if ($v) { $out[$i.id] = @{ version = "$v" } } else { $out[$i.id] = @{ error = 'not found' } }
}
$out | ConvertTo-Json -Compress
""" % json.dumps(req, ensure_ascii=True)
    enc = base64.b64encode(ps.encode("utf-16-le")).decode()
    r = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-EncodedCommand", enc],
                       capture_output=True, encoding="utf-8", errors="replace", timeout=90)
    out = r.stdout.strip()
    if not out:
        raise RuntimeError(f"バージョンを取得できません: {r.stderr.strip()[:200]}")
    return json.loads(out[out.index("{"):])


def load_versions() -> dict:
    import json
    try:
        return json.loads(VERSIONS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def refresh_versions() -> dict:
    """版を取り直して保存する。前回と違えば、前の版（prev）と更新を見つけた日時（changed_at）を残す"""
    import json
    now = dt.datetime.now().isoformat(timespec="seconds")
    old = load_versions().get("items", {})
    items = [i for i in launcher_items() if not i.get("private")]
    import launcher_home
    got = launcher_home.mac_versions(items) if launcher_home.IS_MAC else fetch_versions(items)
    res = {}
    for iid, r in got.items():
        o = old.get(iid, {})
        if r.get("version"):
            n = {"version": r["version"], "checked_at": now}
            if o.get("version") and o["version"] != r["version"]:
                n["prev"], n["changed_at"] = o["version"], now
            elif o.get("prev"):
                n["prev"], n["changed_at"] = o["prev"], o.get("changed_at")
        else:
            n = {"error": r.get("error", "取得できません"), "checked_at": now}
            if o.get("version"):
                n["version"] = o["version"]  # 取れなかったときは、前回の版を残す
        res[iid] = n
    doc = {"fetched_at": now, "ttl_h": VERSION_TTL_H, "items": res}
    VERSIONS_FILE.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    return doc


def versions_text() -> str:
    doc = refresh_versions()
    titles = {i["id"]: i.get("title") for i in launcher_items()}
    rows = [f"{titles.get(k, k):<24} {v.get('version') or '（取得できず）'}" for k, v in doc["items"].items()]
    return f"取得: {doc['fetched_at']}\n" + "\n".join(rows)
