#!/usr/bin/env python3
"""Bridge のワークスペース（データのフォルダ）を作る / つなぎ直す。/setup スキルから呼ぶ。

  python3 tools/setup.py <ワークスペースのパス> [--name 名前]   新しく作る（既にあれば足りない物だけ足す）
  python3 tools/setup.py <ワークスペースのパス> --link          既存のワークスペースを、この本体につなぎ直す（リンク・設定だけ）
  python3 tools/setup.py <ワークスペースのパス> --join <URL>    2台目の PC: 1台目が同期しているワークスペースを clone して参加する
                                                               （認証の確認・data/local.yaml・自動起動の付け替えまで。tools/join.py）
  追加のオプション（どちらにも付けられる）:
    --keep-default          このワークスペースを既定にしない
    --workspace-only        ユーザー共通の設定（下の 4〜6）に触れず、ワークスペースの中だけを作る（開発版の見本データ用。tools/dev_app.py）
    --desktop-shortcut      Windows のデスクトップに「Bridge」を置く（ダブルクリックで WSL の serve を起動し、応答してからブラウザで開く）
                            On desktop Linux: add DayShirube to the application menu (tools/linux_menu.py)
    --remove-desktop-shortcut   上のショートカットを消す
    --mac-launcher          Mac 用。ワークスペースに「Bridge.command」を置く（ダブルクリックで serve を起動し、応答してからブラウザで開く。既にあれば作らない）
    --install-codex [版]    チャット用に Codex CLI の公式の単体版（＋同じ版の codex-code-mode-host）を ~/.local/opt/codex/ に入れる
                            （既定は検証した版。latest で最新）。ログインは別に codex login
    （ログオン時の自動起動は別: bash tools/autostart.sh install。WSL・Mac とも）

すること:
  1. template/workspace/ を写す（既にあるファイルは上書きしない）
  2. tools/ ・ .claude/rules/bridge.md（共通ルール）を本体へのリンクにする
     .claude/skills/ と .agents/skills/（Codex など用）には、本体の skills/ と、ワークスペースの skills/（自分だけのスキル）を
     1つずつリンクで並べる（同じ名前なら自分のほうを使う）。自分のスキルは本体を更新しても消えない
  2b. .gitignore に、生成物（.bridge/）・リンク・会計帳簿の原本と台帳の行が無ければ足す
  2c. ハーネスの約束（rules/harness.yaml ＋ data/harness.yaml）を .claude/settings.json と AGENTS.md・CLAUDE.md の区画へ配る（tools/harness.py）
  3. CLAUDE.md の {{NAME}} などを埋める（新規のときだけ）
  4. skills-global/ のスキルを ~/.claude/skills/ と ~/.agents/skills/ にリンクする（どのフォルダでも使える /bridge-log など）
     ~/.codex/AGENTS.md に、作業フォルダで Bridge のタスクを見るための案内を足す（Codex 用。フックの代わり）
     ~/.gemini/ があれば ~/.gemini/GEMINI.md にも同じ案内を足す（Antigravity 用）
  5. ~/.claude/settings.json に、作業フォルダ用の SessionStart フック（folder_brief.py）を足す（既にあれば足さない）
  6. ~/.config/bridge/home にワークスペースのパスを書く（tasks.py がデータを探す最後の手がかり）
  7. Git を初期化する（自動バックアップ用。リモートは付けない）
"""
import json, os, re, shutil, subprocess, sys
from pathlib import Path

import git_runtime
import wsl_env

APP = Path(__file__).resolve().parent.parent
TPL = APP / "template" / "workspace"


def install_global_hook() -> str:
    """作業フォルダで会話を始めたとき、そのフォルダのタスクを渡すフックを ~/.claude/settings.json に足す（重複させない）。"""
    sp = Path.home() / ".claude" / "settings.json"
    try:
        conf = json.loads(sp.read_text(encoding="utf-8")) if sp.exists() else {}
    except Exception:
        print("~/.claude/settings.json を読めないので、フックは足しません"); return ""
    import python_shim   # Python を入れていない Mac（DayShirube.app）では、同梱の Python への中継ファイルを絶対パスで
    cmd = f'{python_shim.command()} "{APP / "tools" / "hooks" / "folder_brief.py"}"'
    starts = conf.setdefault("hooks", {}).setdefault("SessionStart", [])
    for g in starts:
        for h in g.get("hooks", []):
            if "folder_brief.py" in h.get("command", ""):
                if h["command"] == cmd:
                    return ""
                h["command"] = cmd  # 本体の場所が変わった
                break
        else:
            continue
        break
    else:
        starts.append({"hooks": [{"type": "command", "command": cmd, "timeout": 30, "statusMessage": "Bridge: このフォルダのタスクを読み込み中"}]})
    if sp.exists():
        shutil.copy2(sp, sp.with_name("settings.json.bak"))
    sp.parent.mkdir(parents=True, exist_ok=True)
    sp.write_text(json.dumps(conf, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return f"~/.claude/settings.json に SessionStart フック（{cmd}）"


CODEX_BEGIN, CODEX_END = "<!-- bridge:begin（tools/setup.py が書く。手で直さない） -->", "<!-- bridge:end -->"


def install_codex_note(f: Path | None = None) -> str:
    """~/.codex/AGENTS.md（Codex がどのフォルダでも読むルール）に Bridge の案内を足す / 置き換える。
    Claude Code では SessionStart フック（folder_brief.py）がしていることを、Codex には文章で頼む。
    f を渡すと別のファイルに同じ案内を書く（Antigravity の ~/.gemini/GEMINI.md）。"""
    f = f or Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "AGENTS.md"
    block = f"""{CODEX_BEGIN}
## Bridge（タスク管理）との連携
- 会話を始めたら、まず `python3 "{APP}/tools/tasks.py" folder-tasks "$PWD" --brief` を実行する。登録済みの作業フォルダなら、タスクの要点と今日の枠が出る。全件・次の一手の全文・再開メモが必要なときは `--brief` を外す（「登録された作業フォルダではありません」なら、以降の Bridge の案内は無視してよい）。
- 作業フォルダなら: フォルダに `CLAUDE.md` があれば読み、そのルールにも従う。依頼がどのタスクの作業かを踏まえて進める。`STATUS.yaml` があれば、状況が変わったときに更新を提案する。
- 作業の区切りや会話の終わりには、`bridge-log` スキルに従う。`folder-tasks` に自動記録の案内が出たら、毎回の確認を待たずに記録する。
{CODEX_END}"""
    old = f.read_text(encoding="utf-8") if f.exists() else ""
    if CODEX_BEGIN in old and CODEX_END in old:
        new = old[:old.index(CODEX_BEGIN)] + block + old[old.index(CODEX_END) + len(CODEX_END):]
    else:
        new = (old.rstrip() + "\n\n" if old.strip() else "") + block + "\n"
    if new == old:
        return ""
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(new, encoding="utf-8")
    return f"{f} に Bridge の案内"


GITIGNORE_NEED = [
    ("# 生成物（画面のデータ・アイコン。tasks.py html / serve が作る）", ".bridge/"),
    ("# 本体と自分のスキルへのリンク（tools/setup.py --link が作る。自分のスキルの正は skills/）", ".claude/skills/"),
    (None, ".agents/skills/"),
    ("# この PC だけの設定（PC 間の同期で送らない。パスの読み替えなど）", "data/local.yaml"),
    (None, "*.local.yaml"),
    # The bookkeeping pack keeps these out of the backup Git and refuses to save evidence without them
    ("# Receipt originals, the evidence register, local recovery key and restored copies.", "/data/receipts/"),
    (None, "/data/docs/事業/証憑/"),
    (None, "/data/pack-store/bookkeeping/group-evidence/"),
    (None, "/data/pack-store/bookkeeping/group-filing/"),
    (None, "/data/pack-store/bookkeeping/group-outlook/"),
    (None, "/data/pack-store/bookkeeping/group-intake/"),
    (None, "/data/bookkeeping-intake/"),
    (None, "/.bookkeeping-local/"),
]


MAC_LAUNCHER = """#!/bin/bash
# Bridge を開く（Mac）。ダブルクリックで serve を起動し、応答してからブラウザで開く。tools/setup.py --mac-launcher が作る
set -e
cd -- "$(dirname -- "$0")"
bridge_workspace="$PWD"
bridge_url="http://127.0.0.1:8765"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export BRIDGE_HOME="$bridge_workspace"
export PYTHONPATH="$HOME/.config/bridge/python${PYTHONPATH:+:$PYTHONPATH}"   # DayShirube.command（first_run.py）が PyYAML を入れる場所

bridge_ready() {
    /usr/bin/curl -fsS --max-time 1 "$bridge_url/data.js" 2>/dev/null |
        /usr/bin/grep -Fq "\\"root\\": \\"$bridge_workspace\\""
}

if bridge_ready; then
    exec /usr/bin/open "$bridge_url/"
fi
if /usr/bin/curl -s --max-time 1 "$bridge_url/" -o /dev/null; then
    printf 'ポート 8765 は別のアプリが使用中です。\\n' >&2
    exit 1
fi
(
    for ((i=0; i<40; i++)); do
        if bridge_ready; then
            /usr/bin/open "$bridge_url/"
            exit
        fi
        /bin/sleep 0.25
    done
) &
exec python3 tools/tasks.py serve 8765
"""


def install_mac_launcher(ws: Path) -> str:
    """Mac 用の「Bridge.command」をワークスペースに置く（既にあれば、そのまま）。"""
    f = ws / "Bridge.command"
    if f.exists():
        return "Bridge.command は既にあるので、そのままにします"
    f.write_text(MAC_LAUNCHER, encoding="utf-8")
    f.chmod(0o755)
    return "Bridge.command（Finder でダブルクリックすると Bridge が開く）"


def ensure_gitignore(ws: Path) -> list[str]:
    """ワークスペースの .gitignore に、生成物とリンクの行が無ければ足す。"""
    f = ws / ".gitignore"
    old = f.read_text(encoding="utf-8") if f.exists() else ""
    have = {ln.strip().rstrip("/") for ln in old.splitlines()}
    add = []
    for comment, line in GITIGNORE_NEED:
        if line.rstrip("/") not in have:
            add += ([comment] if comment else []) + [line]
    if not add:
        return []
    f.write_text(old.rstrip("\n") + ("\n" if old else "") + "\n".join(add) + "\n", encoding="utf-8")
    return [".gitignore に " + "、".join(x for x in add if not x.startswith("#"))]


def link_skills(ws: Path) -> list[str]:
    """.claude/skills/ と .agents/skills/ に、本体の skills/ と自分の skills/ を1つずつリンクする。
    以前の形（フォルダごと本体へのリンク）は置き換える。リンクでない（直接置いた）スキルは skills/ へ移してからリンクする。"""
    if sys.platform == "win32":
        return []
    made = []
    mine = ws / "skills"
    for rel in (".claude/skills", ".agents/skills"):
        d = ws / rel
        if d.is_symlink():
            d.unlink()
        d.mkdir(parents=True, exist_ok=True)
        for e in list(d.iterdir()):
            if e.is_symlink():
                e.unlink()
            elif e.is_dir() and (e / "SKILL.md").exists():
                mine.mkdir(exist_ok=True)
                if (mine / e.name).exists():
                    print(f"{e} は skills/{e.name} と同じ名前なので、そのままにします（どちらかに寄せてください）")
                    continue
                shutil.move(str(e), str(mine / e.name))
                made.append(f"{rel}/{e.name} を skills/{e.name} に移動（本体の更新で消えないように）")
        names = {}
        try:
            import packs
            off = packs.hidden_skills(ws)   # 外したパックのスキルはリンクしない（tools/packs.py）
            pack_skills = [Path(p["dir"]) / "skills" / s for p in packs.enabled_packs(ws) for s in p["own_skills"]]
        except Exception:
            off, pack_skills = set(), []
        for src in sorted((APP / "skills").glob("*/SKILL.md")):
            if src.parent.name in off:
                continue
            names[src.parent.name] = src.parent
        for src in pack_skills:   # 入っているパックが持つスキル（packs/<id>/skills/）
            names[src.name] = src
        for src in sorted(mine.glob("*/SKILL.md")) if mine.is_dir() else []:
            names[src.parent.name] = src.parent   # 同じ名前なら自分のスキルを優先
        for name, src in names.items():
            (d / name).symlink_to(src, target_is_directory=True)
        n_mine = sum(1 for s in names.values() if mine in s.parents)
        made.append(f"{rel}/ に本体のスキル {len(names) - n_mine} 個・自分のスキル {n_mine} 個をリンク")
    try:
        import packs
        made += packs.link_rules(ws)   # 入っているパックの AI へのルール（.claude/rules/pack-<id>.md）
    except Exception as ex:
        made.append(f"パックのルールをリンクできませんでした: {ex}")
    return made


MISC_EN = {"name: その他・庶務": "name: Other and admin", "short: 庶務": "short: Admin",
           "どの大枠にも入らない庶務・手続き系のタスクを管理する": "Admin and other tasks that don't belong to any project"}


def initial_language(default: str) -> str:
    """Display language for a new workspace: on a Mac, Japanese when it is the first system language, otherwise English.

    Other systems, and a Mac whose setting cannot be read, keep the template's language.
    """
    if sys.platform != "darwin":
        return default
    try:
        r = subprocess.run(["/usr/bin/defaults", "read", "-g", "AppleLanguages"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return default
    first = re.search(r"[A-Za-z]{2,3}", r.stdout) if r.returncode == 0 else None
    return default if not first else "ja" if first[0].lower() == "ja" else "en"


def _install_user_wide(ws: Path) -> list[str]:
    """Link the shared skills and register the notes and hook that apply to every folder of this user."""
    made = []
    # どのフォルダでも使うスキル（作業フォルダから記録する /bridge-log など）は、ユーザー共通の ~/.claude/skills にリンク
    for gdir in (Path.home() / ".claude" / "skills", Path.home() / ".agents" / "skills"):   # Claude Code / Codex など
        for src in sorted((APP / "skills-global").glob("*/SKILL.md")):
            dst = gdir / src.parent.name
            gdir.mkdir(parents=True, exist_ok=True)
            if dst.is_symlink():
                dst.unlink()
            elif dst.exists():
                print(f"{dst} は既にあるので、そのままにします"); continue
            dst.symlink_to(src.parent, target_is_directory=True)
            made.append(f"{dst} → {src.parent}")
    try:   # 外から取り込んだユーザー共通のスキル（ワークスペースの skills-user/）を ~/.claude/skills などへ（tools/skill_import.py）
        import skill_import
        made += skill_import.link_user_skills(ws)
    except Exception as ex:
        print(f"取り込んだスキルをリンクできませんでした（{ex}）")
    try:   # skills of packs marked skills_scope: user
        import pack_user_skills
        made += pack_user_skills.link(ws)
    except Exception as ex:
        print(f"どのフォルダでも使うパックのスキルをリンクできませんでした（{ex}）")
    note = install_codex_note()
    if note:
        made.append(note)
    if (Path.home() / ".gemini").is_dir():   # Antigravity（agy）を入れた PC: どのフォルダでも読むルールに同じ案内
        note = install_codex_note(Path.home() / ".gemini" / "GEMINI.md")
        if note:
            made.append(note)
    hook = install_global_hook()
    if hook:
        made.append(hook)
    return made


def _register_workspace(ws: Path, *, make_default: bool) -> list[str]:
    """Optionally remember the workspace and initialize its local Git backup."""
    if make_default:
        cfg = Path.home() / ".config" / "bridge"
        cfg.mkdir(parents=True, exist_ok=True)
        (cfg / "home").write_text(str(ws) + "\n", encoding="utf-8")
    if not (ws / ".git").exists() and (git := git_runtime.find()):
        if subprocess.run([git, "init", "-q", str(ws)], check=False).returncode == 0:
            return [".git（自動バックアップ用・リモートなし）"]
    return []


def _show_workspace(ws: Path, made: list[str], *, make_default: bool) -> None:
    print(f"ワークスペース: {ws}")
    for item in made:
        print(f"  + {item}")
    if make_default:
        print(f"  ~/.config/bridge/home = {ws}")


def main() -> int:
    args = [a for a in sys.argv[1:]]
    if not args or args[0].startswith("-"):
        print(__doc__); return 1
    ws = Path(args[0]).expanduser().resolve()
    name = args[args.index("--name") + 1] if "--name" in args else ""
    link_only = "--link" in args or "--join" in args
    workspace_only = "--workspace-only" in args   # leave ~/.claude, ~/.agents, ~/.codex and the default workspace alone
    make_default = "--keep-default" not in args and not workspace_only
    if ws == APP or APP in ws.parents:
        print("ワークスペースは本体の外に作ってください"); return 1
    if sys.platform == "win32" and {"--join", "--mac-launcher", "--desktop-shortcut",
                                    "--remove-desktop-shortcut", "--install-codex"}.intersection(args[1:]):
        print("Windows 単体では、本体の DayShirube.exe から開いてください。")
        return 1
    made = []
    prev_home = ""
    try:
        prev_home = (Path.home() / ".config" / "bridge" / "home").read_text(encoding="utf-8").strip()
    except OSError:
        pass
    if "--join" in args:
        import join
        i = args.index("--join")
        try:
            made += join.prepare(ws, args[i + 1] if i + 1 < len(args) else "")
        except ValueError as ex:
            print(f"✗ {ex}"); return 1
    ws.mkdir(parents=True, exist_ok=True)
    if (ws / "data" / "profile.yaml").exists():
        try:   # before the skills of the chosen packs are linked
            import packs
            if packs.record_legacy_choice(ws):
                made.append("data/packs.yaml（今までのパックだけを引き継ぎ。ほかは画面の「見つける」から追加）")
        except Exception as ex:   # a missing PyYAML or a damaged file must not stop the linking
            print(f"パックの選択を引き継げませんでした: {ex}")
    if not link_only:
        fresh = not (ws / "data" / "profile.yaml").exists()
        if fresh:
            import packs
            packs.initialize_workspace(ws)
        for src in TPL.rglob("*"):
            dst = ws / src.relative_to(TPL)
            if src.is_dir():
                dst.mkdir(parents=True, exist_ok=True); continue
            if dst.exists():
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            if src.name == "CLAUDE.md":
                t = src.read_text(encoding="utf-8")
                t = (t.replace("{{BRIDGE}}", str(APP)).replace("{{NAME}}", name or "自分")
                      .replace("{{DISTRO}}", os.environ.get("WSL_DISTRO_NAME", "Ubuntu")).replace("{{HOME}}", str(Path.home())))
                dst.write_text(t, encoding="utf-8")
            elif src.name in ("README.md", "STATUS.yaml") and src.parent == TPL:
                # 入口の資料の日付を、作った日で埋める
                today = __import__("datetime").date.today().isoformat()
                t = src.read_text(encoding="utf-8").replace("（セットアップした日）", today).replace("updated: ''", f"updated: '{today}'")
                dst.write_text(t, encoding="utf-8")
            elif fresh and src == TPL / "data" / "ui.yaml":
                import yaml
                ui = yaml.safe_load(src.read_text(encoding="utf-8"))
                ui["nav_hidden"] = ["bots", "people", "retro"]
                ui["language"] = initial_language(ui["language"])
                dst.write_text("# ワークスペースの表示設定\n" + yaml.safe_dump(ui, allow_unicode=True, sort_keys=False), encoding="utf-8")
            elif fresh and src == TPL / "data" / "projects" / "misc.yaml" and initial_language("ja") != "ja":
                # The catch-all project is the only name the template writes into the sidebar
                t = src.read_text(encoding="utf-8")
                for ja, en in MISC_EN.items():
                    t = t.replace(ja, en)
                dst.write_text(t, encoding="utf-8")
            else:
                shutil.copy2(src, dst)
            made.append(str(dst.relative_to(ws)))
    if sys.platform == "win32":
        # Windows 単体版では本体の tools から実行する。
        # データを作るだけならシンボリックリンクの権限や AI の設定は不要。
        made += ensure_gitignore(ws)
        made += _register_workspace(ws, make_default=make_default)
        _show_workspace(ws, made, make_default=make_default)
        return 0
    # 本体へのリンク
    for rel, target in (("tools", APP / "tools"), (".claude/rules/bridge.md", APP / "rules" / "BRIDGE.md")):
        p = ws / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        if p.is_symlink():
            p.unlink()
        elif p.exists():
            bak = p.with_name(p.name + ".bak")
            print(f"既存の {rel} を {bak.name} に退避"); p.rename(bak)
        p.symlink_to(target, target_is_directory=target.is_dir())
        made.append(f"{rel} → {target}")
    made += link_skills(ws)
    made += ensure_gitignore(ws)
    try:   # ハーネス: AI に守らせる約束（rules/harness.yaml ＋ data/harness.yaml）を、settings.json と AGENTS.md・CLAUDE.md の区画へ配る
        import harness
        made += [f"{x}（ハーネスの約束）" for x in harness.build(ws)]
    except Exception as ex:
        print(f"ハーネスを配れませんでした（{ex}）。あとで python3 tools/tasks.py harness build を実行してください")
    if not workspace_only:
        made += _install_user_wide(ws)
    made += _register_workspace(ws, make_default=make_default)
    if "--mac-launcher" in args:
        made.append(install_mac_launcher(ws))
    if "--desktop-shortcut" in args:
        if wsl_env.native_linux():
            import linux_menu
            made += linux_menu.install(APP, ws)
        else:
            import windows_setup
            made += windows_setup.install_desktop_shortcut(APP, ws)
    if "--remove-desktop-shortcut" in args:
        if wsl_env.native_linux():
            import linux_menu as shortcut
            remove = shortcut.remove
        else:
            import windows_setup
            remove = windows_setup.remove_desktop_shortcut
        made += remove() or ["デスクトップのショートカットはありませんでした"]
    if "--install-codex" in args:
        import codex_setup
        i = args.index("--install-codex")
        ver = args[i + 1] if i + 1 < len(args) and not args[i + 1].startswith("-") else codex_setup.PINNED
        print(f"Codex CLI {ver} を入れます…")
        st = codex_setup.install(ver, log=print)
        made.append(f"Codex CLI {st['version']}: {st['path']}（状態 DB: {st['state_dir']}）。ログイン: {st['login']}"
                    + ("" if st.get("logged_in") else " → ターミナルで codex login を実行してください"))
    if "--join" in args:
        import join
        made += join.switch(ws, APP, prev_home)
    _show_workspace(ws, made, make_default=make_default)
    return 0


if __name__ == "__main__":
    sys.exit(main())
