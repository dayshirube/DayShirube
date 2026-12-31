"""初回の設定の案内（画面の「はじめに」）: 何が済んでいて、次に何をするかを、データから判定する。

画面（app/js/features/start.js）は、ここが返す手順を一画面ずつ案内する。
判定はデータを読むだけで、何も書き換えない。AI への依頼文は「DayShirube のセットアップ」と書く
（Codex などで「/setup」だけだと、その AI 自身の初期設定と取り違えることがあるため）。
"""
from __future__ import annotations

import os
import json
from functools import lru_cache
import subprocess
import sys
from pathlib import Path

from settings import HM
import wsl_env

DESKTOP_MARK = Path.home() / ".config" / "bridge" / "desktop-shortcut"   # setup.py --desktop-shortcut が書く（中身は .lnk の場所）


@lru_cache(maxsize=1)
def _translations():
    return json.loads(Path(__file__).with_name("onboarding_translations.json").read_text(encoding="utf-8"))


def _text(language, ja, en):
    if language == "ja":
        return ja
    if language == "en":
        return en
    return _translations().get(ja, {}).get(language, en)


def _service_enabled() -> bool:
    if sys.platform == "darwin":   # Mac: launchd の LaunchAgent（tools/autostart_mac.py）
        import autostart_mac
        return autostart_mac.enabled()
    try:
        r = subprocess.run(["systemctl", "--user", "is-enabled", "bridge-serve"], capture_output=True, text=True, timeout=5)
        return r.stdout.strip() == "enabled"
    except Exception:
        return False


def _desktop_shortcut() -> bool:
    try:
        return Path(DESKTOP_MARK.read_text(encoding="utf-8").strip()).exists()
    except Exception:
        return False


def steps(ctx: dict, *, language: str = "ja") -> list[dict]:
    """ctx: profile・projects・work_folders・doc_folders・launcher_private_items・agents・ws。

    1手順 = {id, title, why, done, detail, actions:[{kind, label, ...}], optional}。AI の手順だけ paths（2択のカード）と connected（つないだ AI の id）も持つ
      action の kind: route（画面へ）・chat（AI に依頼文を送る）・setup（AI の接続の確認。agent-setup.js）・copy（コマンドをコピー）・day（1日の回し方を試す）・form（画面で入力する。basics・project・person。POST /api/start → tools/onboarding_edit.py）・add-folder（フォルダを足すダイアログ。folder: work / doc）・add-launch（ランチャーに足すダイアログ）・autostart（ログイン時の自動起動を登録。POST /api/start）
    """
    def t(ja: str, en: str) -> str:
        return _text(language, ja, en)

    prof = ctx.get("profile") or {}
    wh = prof.get("work_hours") or {}
    start = str(wh.get("start") or "")
    end = str(wh.get("end") or "")
    valid_hours = bool(HM.fullmatch(start) and HM.fullmatch(end) and start < end)
    meetings = len(prof.get("every_weekday") or []) + sum(len(v or []) for v in (prof.get("weekly_meetings") or {}).values()) + len(prof.get("biweekly_meetings") or [])
    ags = [a for a in ctx.get("agents") or [] if a.get("ok")]
    ws = ctx.get("ws") or ""
    core = ctx.get("core") or ""
    n_own = sum(1 for p in ctx.get("projects") or [] if p.get("id") != "misc")   # テンプレートの「その他・庶務」は数えない
    n_folders = len(ctx.get("work_folders") or [])
    n_libraries = len(ctx.get("doc_folders") or [])
    n_items = ctx.get("launcher_private_items") or 0
    mac, windows, linux = sys.platform == "darwin", sys.platform == "win32", wsl_env.native_linux()
    desktop, service = False, False
    startup = []
    if windows:
        import autostart_windows
        if core and autostart_windows.supported(Path(core)):
            registered = autostart_windows.enabled(Path(core))
            startup.append({
                "id": "open", "title": t("自動で開く", "Open automatically"), "optional": True,
                "why": t("Windows にログインすると、DayShirube が最小化した状態で起動します。",
                         "DayShirube starts minimized when you sign in to Windows."),
                "done": registered,
                "detail": t("登録済み", "Registered") if registered else t("まだ", "Not configured"),
                "actions": [{"kind": "autostart-off", "label": t("自動起動を解除する", "Remove startup shortcut")}]
                if registered else [{"kind": "autostart", "label": t("ログイン時に自動で起動する", "Start at login")}],
            })
    else:
        desktop = Path(ws, "Bridge.command").is_file() if mac and ws else _desktop_shortcut()
        service = _service_enabled()
    import onboarding_edit
    outside = onboarding_edit.app_outside_applications()   # アプリを DMG などから直接開いている → 自動起動を登録させない
    ask = lambda text, title: {"kind": "chat", "label": t("AI に頼む", "Ask AI"), "text": text, "title": title}
    out = [
        {"id": "ai", "title": t("AI 秘書をつなぐ", "Connect your AI assistant"), "optional": False,
         "why": t("あとから設定で変えられます。", "You can change this later in Settings."),
         "done": bool(ags), "detail": t("、", ", ").join(t("{name}（{model}）", "{name} ({model})").format(
             name=a["label"], model=a.get("default_model") or t("既定のモデル", "default model")) for a in ags) or t("まだつないでいません", "Not connected yet"),
         "connected": [a.get("id") for a in ags],
         # 画面は2択のカードで出す（start.js の startAiPaths）。own = 自分の契約の AI、dayshirube = アカウントの有料プラン
         "paths": [
             {"id": "own", "title": t("契約している AI を使う", "Use your AI plan"), "tag": t("接続無料", "Free to connect"),
              "desc": "",
              "items": [
                  {"agent": "claude", "name": "Claude Code", "plan": t("Claude（Pro・Max など）", "Claude (Pro, Max, etc.)")},
                  {"agent": "codex", "name": "Codex", "plan": t("ChatGPT（Plus・Pro など）", "ChatGPT (Plus, Pro, etc.)")},
                  {"agent": "antigravity", "name": "Antigravity", "plan": t("Google アカウント（無料から）", "Google account (free tier available)")}]},
             {"id": "dayshirube", "title": t("DayShirube AI を使う", "Use DayShirube AI"), "tag": t("有料プラン", "Paid plan"),
              "desc": t("AI 付きプランで PC やスマホから使えます。PC では Claude Code などと併用できます。",
                        "A plan that includes AI lets you use DayShirube AI on your PC or phone. On your PC, you can also use it alongside Claude Code or another AI."),
              "agent": "bridge-ai", "label": t("アカウントを作る・つなぐ", "Create account or link"), "route": "settings?tab=account"}],
         "actions": []},
        {"id": "hours", "title": t("働く時間を設定", "Set your work hours"), "optional": False,
         "why": t("時間割を作る土台になります。", "Your daily schedule is built on these."),
         "done": bool(valid_hours and ctx.get("me_name") or ctx.get("hours_deferred")),   # テンプレートに勤務時間の既定値があるので、名前が入ったら済み（会議は無い人もいる）
         "detail": t("勤務 {start}〜{end}・固定の会議 {count}件", "Hours {start}–{end} · Recurring meetings: {count}").format(
             start=wh.get("start", "?"), end=wh.get("end", "?"), count=meetings),
         "actions": [{"kind": "form", "form": "basics", "label": t("ここで入力する", "Fill in here"),
                      "values": {"name": ctx.get("me_name") or "", "work_start": start if HM.fullmatch(start) else "09:00", "work_end": end if HM.fullmatch(end) else "17:30",
                                 "no_lunch": "lunch" in prof and not prof["lunch"],
                                 "lunch_start": str((prof.get("lunch") or {}).get("start") or "12:00"), "lunch_end": str((prof.get("lunch") or {}).get("end") or "13:00")}},
                     ask(t("DayShirube のセットアップの続きです。勤務時間を聞いて data/profile.yaml に書いてください。昼休み・出社日・毎日・毎週・隔週の固定の会議もあれば聞いて書き、無ければ空のままにしてください。", "Continue DayShirube setup. Ask me for my work hours and save them in data/profile.yaml. Ask about lunch breaks, office days, and daily, weekly, or biweekly recurring meetings. Leave entries blank when they do not apply."), t("DayShirube のセットアップ: 勤務時間と会議", "DayShirube setup: hours and meetings")),
                     {"kind": "route", "label": t("今週を見る", "View this week"), "route": "week"}]},
        {"id": "projects", "title": t("最初に何を進めますか？", "What will you work on first?"), "optional": False,
         "why": t("フォルダを選ぶと、タスクと AI への相談がまとまります。", "Pick a folder to keep tasks and AI chats together."),
         "done": n_own > 0 or bool(ctx.get("deferred") or ctx.get("project_selected")), "detail": t("プロジェクト {count}件・メンバー {people}人", "Projects: {count} · People: {people}").format(count=n_own, people=len(ctx.get("people") or [])),
         # 画面はその場で足す欄と、足した名前の一覧を出す（start.js の startProjectsBody）
         "projects": [str(p.get("name") or p.get("id")) for p in ctx.get("projects") or [] if p.get("id") != "misc"], "people": list(ctx.get("people") or []),
         "actions": [{"kind": "form", "form": "project", "label": t("プロジェクトを足す", "Add a project")},
                     {"kind": "form", "form": "person", "label": t("メンバーを足す", "Add a person")},
                     ask(t("DayShirube のセットアップの続きです。今抱えている仕事の大枠（プロジェクト）と、一緒に仕事をするメンバー・報告の相手を聞いて登録してください。最後に tasks.py check。", "Continue DayShirube setup. Ask about my current projects, collaborators, and reporting contacts and register them. Then run tasks.py check."), t("DayShirube のセットアップ: 大枠とメンバー", "DayShirube setup: projects and people")),
                     {"kind": "route", "label": t("カテゴリを見る", "View categories"), "route": "projects"}]},
        {"id": "folders", "title": t("作業フォルダ", "Work folders"), "optional": True,
         "why": t("プロジェクトとフォルダを結ぶと、チャットの作業先・議事録の置き場になります。", "Link a folder to a project to use it as Chat's workspace and minutes folder."),
         "done": n_folders > 0, "detail": t("{count}件", "Folders: {count}").format(count=n_folders),
         "actions": [{"kind": "add-folder", "folder": "work", "label": t("作業フォルダを足す", "Add a work folder")},
                     ask(t("DayShirube のセットアップの続きです。対象の大枠と作業フォルダのパスを確認し、docs/folder-standard.md に沿って整えてください。tasks.py new-folder で不足している入口を作り、既存のファイルは残してください。README.md と STATUS.yaml には確認できた内容を書き、最後に tasks.py sync と tasks.py check をしてください。", "Continue DayShirube setup. Confirm the project and work folder path and follow docs/folder-standard.md. Use tasks.py new-folder to fill in missing entry-point files while preserving existing files. Write verified information in README.md and STATUS.yaml, then run tasks.py sync and tasks.py check."), t("DayShirube のセットアップ: 作業フォルダ", "DayShirube setup: work folders"))]},
        {"id": "docs", "title": t("資料庫", "Document libraries"), "optional": True,
         "why": t("手順書・共有の資料など、読むだけのフォルダです。", "Read-only folders for manuals and shared documents."),
         "done": n_libraries > 0, "detail": t("{count}件", "Libraries: {count}").format(count=n_libraries),
         "actions": [{"kind": "add-folder", "folder": "doc", "label": t("資料庫を足す", "Add a library")}]},
        {"id": "launcher", "title": t("ランチャー", "Launcher"), "optional": True,
         "why": t("よく開くサイト・アプリ・フォルダを、ボタン1つで開けます。", "Open frequently used websites, apps, and folders in one click."),
         "done": n_items > 0, "detail": t("自分用 {count}件", "Personal items: {count}").format(count=n_items),
         "actions": [{"kind": "add-launch", "label": t("アプリ・サイトを足す", "Add an app or site")}]},
        *(startup if windows else [
        {"id": "open", "title": t("自動で開く", "Open automatically"), "optional": True,
         "why": (t("DayShirube を「アプリケーション」フォルダへ移して開き直すと、使えるようになります。", "Move DayShirube to the Applications folder and reopen it to use this.")
                 if outside and not service else t("PC にログインしたら、DayShirube を裏で起動しておきます。", "Start DayShirube in the background when you sign in.")),
         "done": service if mac else desktop or service,   # Mac の Bridge.command は自動ではないので、済みにしない
         "detail": t("・", " · ").join(x for x, ok in (((t("Finder から開く Bridge.command", "Bridge.command for Finder") if mac else t("アプリの一覧", "App menu") if linux else t("デスクトップのショートカット", "Desktop shortcut")), desktop), (t("ログイン時に自動で起動", "Starts at login"), service)) if ok) or t("まだ", "Not configured"),
         "actions": [*([{"kind": "autostart-off", "label": t("自動起動を解除する", "Turn off start at login")}] if service and not mac else []),
                     *([] if service or outside else [{"kind": "autostart", "label": t("ログイン時に自動で起動する", "Start at login")}]),
                     *([] if mac or desktop else [{"kind": "copy", "label": t("アプリの一覧に加えるコマンド", "Copy command to add it to your app menu") if linux else t("デスクトップに置くコマンド", "Copy desktop shortcut command"), "text": f"python3 {core}/tools/setup.py {ws} --desktop-shortcut"}])]}]),
    ]
    _order_ai_paths(out[0], ctx.get("channel"), t)
    return out


def _order_ai_paths(step: dict, channel: str | None, t) -> None:
    """Put the suggestion that fits where the person came from first (tools/install_channel.py).
    The source (GitHub) usually comes with Claude Code or Codex; the desktop app often does not."""
    first = {"app": "dayshirube", "github": "own"}.get(channel or "")
    if not first:
        return
    step["paths"].sort(key=lambda p: p["id"] != first)
    step["paths"][0]["recommended"] = t("おすすめ", "Suggested")


def first_steps(ctx: dict, *, language: str = "ja") -> list[dict]:
    """設定のあとの「はじめの一歩」。1日の流れを一度ずつ試すと済みになる（データを読むだけ）。

    1つ = {id, title, why, done, action:{kind: chat|route, text|route, label}}。画面は start.js の startFirstSteps。
    """
    def t(ja: str, en: str) -> str:
        return _text(language, ja, en)

    chat = lambda text: {"kind": "chat", "text": text}
    return [
        {"id": "plan", "title": t("朝「おはよう」で今日の計画を作る", "Say \"Good morning\" to plan your day"),
         "why": t("AI が予定とタスクから時間割を作ります。", "The AI builds a schedule from your meetings and tasks."),
         "done": bool(ctx.get("n_daily")), "action": chat(t("おはよう", "Good morning")) | {"label": t("話しかける", "Ask")}},
        {"id": "task", "title": t("やることをタスクにする", "Turn a to-do into a task"),
         "why": t("チャットで頼むか、ボードで直接足せます。", "Ask in chat or add it on the board."),
         "done": bool(ctx.get("n_tasks")), "action": chat(t("今抱えている仕事を聞いて、タスクに登録して。", "Ask about my current work and register it as tasks.")) | {"label": t("話しかける", "Ask")}},
        {"id": "memo", "title": t("会議や思いつきをメモ帳に書く", "Write a note in Notes"),
         "why": t("あとで「議事録にして」「タスクにして」と頼めます。", "Later, ask the AI to turn it into minutes or tasks."),
         "done": bool(ctx.get("n_memos")), "action": {"kind": "route", "route": "memo", "label": t("メモ帳を開く", "Open Notes")}},
        {"id": "review", "title": t("終わりに「お疲れ」で振り返る", "Say \"Done for today\" to review"),
         "why": t("今日を振り返り、明日の時間割まで作ります。", "The AI reviews today and plans tomorrow."),
         "done": bool(ctx.get("reviewed")), "action": chat(t("お疲れ", "Done for today")) | {"label": t("話しかける", "Ask")}},
    ]


def summary(st: list[dict]) -> dict:
    need = [s for s in st if not s["optional"]]
    return {"done": sum(1 for s in st if s["done"]), "total": len(st), "need_left": sum(1 for s in need if not s["done"]),
            "next": next((s["id"] for s in need if not s["done"]), None)}


def mark_desktop_shortcut(lnk: Path | None) -> None:
    """setup.py --desktop-shortcut / --remove-desktop-shortcut から呼ぶ。"""
    try:
        if lnk:
            DESKTOP_MARK.parent.mkdir(parents=True, exist_ok=True)
            DESKTOP_MARK.write_text(str(lnk), encoding="utf-8")
        elif DESKTOP_MARK.exists():
            os.remove(DESKTOP_MARK)
    except OSError:
        pass


def cloud_ai_check(ws: Path) -> dict:
    """Check the current plan and balance without starting a trial or sending an AI request."""
    import account
    import cloud_link
    import vault_crypt

    try:
        if not cloud_link.load(ws):
            return {"state": "setup", "reason": "link"}
        info = account.status(ws, refresh_plan=True)
        if not info.get("linked") or info.get("key_invalid"):
            return {"state": "setup", "reason": "link"}
        plan = info.get("plan")
        if plan is None:
            return {"state": "error"}
        if info.get("ai_usage_source") == "payment_required":
            return {"state": "setup", "reason": "payment"}
        if info.get("ai_usage_source") == "plan":
            if plan.get("active") is not True or plan.get("ai") is not True:
                return {"state": "setup", "reason": "plan"}
            balance = info.get("allowance")
            if balance is None:
                return {"state": "error"}
            if balance["included_remaining_microusd"] + balance["purchased_remaining_microusd"] > 0:
                return {"state": "ready"}
            return {"state": "setup", "reason": "empty"}
        trial = account.trial_usage(ws)
        if trial["state"] == "unavailable":
            return {"state": "error"}
        if trial["state"] == "consent_required":
            return {"state": "setup", "reason": "consent", "consent_url": trial["consent_url"], **({"desktop": True} if info.get("desktop") else {})}
        if trial["state"] == "ready" and trial.get("remaining_pct", 0) > 0:
            return {"state": "ready"}
        return {"state": "setup", "reason": "link" if trial["state"] in ("unlinked", "key_invalid") else "plan"}
    except (OSError, ValueError, KeyError, vault_crypt.Unavailable):
        return {"state": "error"}


def palettes(core: Path, ws: Path | None = None, current: str = "") -> dict:
    """Preview bundled themes and the current validated skin. Do not install or enable any pack here."""
    import theme
    out = {}
    for key in ("skin-aurora", "skin-fuji", "skin-grove", "skin-amber"):
        path = core / "packs" / key / "theme.yaml"
        if path.is_file():
            palette, errors, _ = theme.load(path)
            if not errors:
                out[key] = palette["modes"]
    if ws and current and current not in out:
        import packs
        for pack in packs.enabled_packs(ws):
            if pack["id"] == current and pack["kind"] == "skin" and pack.get("theme"):
                palette, errors, _ = theme.load_dir(Path(pack["dir"]), ws=ws)
                if not errors:
                    out[current] = palette["modes"]
                break
    return out
