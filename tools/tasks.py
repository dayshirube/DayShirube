#!/usr/bin/env python3
"""個人タスク管理ツール。

使い方:
  python3 tools/tasks.py summary [YYYY-MM-DD]   朝/棚卸用のサマリ（Markdown）を出力
  python3 tools/tasks.py children <親ID>   直下の子タスクの集計と残りをJSONで出力（読み取り専用）
  python3 tools/tasks.py check                  データの整合性チェック
  python3 tools/tasks.py html                   Webアプリ用データ <ワークスペース>/.bridge/data.js を生成（build でも可）
  python3 tools/tasks.py version               本体の版を表示（配布・更新は tools/release.py）
  python3 tools/tasks.py ext [new <id> [名前]]  個人の拡張（ワークスペースの extensions/）の一覧 / 雛形を作る
  python3 tools/tasks.py pack [on|off <id>]     パック（職種ごとの機能のまとまり。本体とワークスペースの packs/）の一覧 / 入れる・外す
  python3 tools/tasks.py pack publish <id> --preview  パックの配布候補とハッシュを手元で確認する
  python3 tools/tasks.py pack add <出どころ>      手元のフォルダ・GitHub からパックを写す（入れるのは pack on <id> --yes）。pack show・pack remove・pack uninstall・pack pause|resume も
  python3 tools/tasks.py pack new <id> [名前]     配れるパック（枠の中の画面）の雛形を作る。自分だけの改造は ext new
  python3 tools/tasks.py pack check <id>          パックの定義とアイコンの設定を点検する
  python3 tools/tasks.py pack fork <元> <新しいid> [名前] [--mode code]  もとにして作る（画面のあるパックは改造版・着せ替え・自分用のコード派生）
  python3 tools/tasks.py pack rebase <id> [--yes|--undo]  元の更新を確認・適用・復帰する（改造版・コード派生・手元で直したパック）
  python3 tools/tasks.py next-id <project-id>   次のタスクIDを表示
  python3 tools/tasks.py scan [日数]            登録フォルダの更新を吸い上げ候補として表示（既定7日）
  python3 tools/tasks.py sync                   各フォルダに TASKS.md（タスクの自動生成ビュー）を書き出す
  python3 tools/tasks.py serve [port]           Webアプリを編集モードで開くローカルサーバー（既定 8765）
  python3 tools/tasks.py attention [on|off|recent [件数]|clear --yes]   本人がチャットに使った秒数と割り込みの計測（初めはオフ。この PC の中だけ）
  python3 tools/tasks.py chat-activity [--at ISO日時]   画面が起動したAIの稼働状況・直近の稼働時刻を読み出す（JSON）
  python3 tools/tasks.py dev-backlog [--commit]   本体に溜まった未コミットの変更を、直した会話ごとにまとめる（--commit で会話ごとにコミット。tools/dev_backlog.py）
  python3 tools/tasks.py pr-check [フォルダ] [--base ブランチ] [--accept 理由]   PR を作る・レビューを頼む前に、遅れ・ぶつかり・入れ忘れを確かめる（tools/pr_check.py）
  python3 tools/tasks.py set-status <ID> <status> [メモ]   タスクの状態を変える（log にも追記）
  python3 tools/tasks.py capacity [YYYY-MM-DD]  負荷（期限までの見積合計と空き時間）を表示
  python3 tools/tasks.py report [YYYY-MM-DD]    次の会議で報告すること（報告先ごとの文面）を表示
  python3 tools/tasks.py worklog <ID> --log "やったこと" [--next "次の一手"] [--resume "再開メモ"]
                                               作業の記録（log に [作業] …・次の一手・再開メモ・最終更新）。どのフォルダからでも
                                               決めたことは --decision "1文" [--why "理由"] [--replaces D-012] で決定の台帳にも残す
  python3 tools/tasks.py achieve <ID か大枠> "できたこと" --log "何がどう変わったか" [--date YYYY-MM-DD]
                                               タスクに登録せずにやった仕事を、完了した実績として1件積む（unplanned: true）
  python3 tools/tasks.py backlog [propose --from <JSON>]
                                               長く触っていないバックログと、手入れ案の作り方を表示。propose で案を保存（選ぶのはボード）
  python3 tools/tasks.py decision [add|replace|drop|find|list|missed]   決定の台帳（data/decisions.yaml）。find は有効・無効の印つき
  python3 tools/tasks.py folder-tasks [パス] [--brief]    そのフォルダ（既定: 今のフォルダ）の大枠の、終わっていないタスクを表示
  python3 tools/tasks.py where                  ワークスペース（データ）と本体の場所を表示
  python3 tools/tasks.py retro [YYYY-MM-DD]     その週のふりかえり（時間の使い方・見積と実績・週報の下書き）
  python3 tools/tasks.py health [日数]              計画の健康状態（計画がある日・前夜に作った・期限超過の割合・計画どおり率。既定は直近14営業日）
  python3 tools/tasks.py quick-review [日付]        1分の棚卸: 時間割のタスクと案（apply ID=done|carry … [--note "ひとこと"] で記録し、翌営業日の下書きを作る）
  python3 tools/tasks.py event import <JSON|-> [--dry]  予定のスクショから読んだ単発の予定（[{date,time:"HH:MM-HH:MM",title,project?}]）を schedule_exceptions に追加（重複・固定会議は除く。event list [日付] でその日の会議）
  python3 tools/tasks.py overdue                    期限を過ぎたタスクと新しい日付の案（apply ID=today|tomorrow|friday|monday|nudge|none|done|dropped|keep|YYYY-MM-DD[:target|:promise] … か apply --all で反映）
  python3 tools/tasks.py plan draft [日付] [--dry]  ルールで時間割を下書きする（既定は翌営業日。確定・仮・画面で直した計画は上書きしない）
  python3 tools/tasks.py recur                  定常タスク（data/recurring.yaml）のうち、時期が来たものをタスクにする
  python3 tools/tasks.py versions               ランチャーのアプリのバージョンを取り直して表示（画面は1日以上たつと自動で取り直す）
  python3 tools/tasks.py new-folder <パス> <大枠id> "<名前>"   新しい作業フォルダに入口5点（README/CHANGELOG/CLAUDE/AGENTS/STATUS）を作り、folders.yaml に登録
  python3 tools/tasks.py new-topic <大枠id> <話題> "<名前>"    作業フォルダの docs/ に話題のフォルダを作る
  python3 tools/tasks.py backup [メッセージ]     変更を Git にコミット（html・画面の操作のたびに自動でも実行）
  python3 tools/tasks.py habits                 習慣（profile.yaml の habits）の今週の記録と連続（時間割の過ぎた枠から）
  python3 tools/tasks.py search <言葉…>          横断検索（チャットの会話・メモ・議事録・日々の計画・資料の本文）
  python3 tools/tasks.py notify [test|today]    計画の通知（OS の通知）の状態 / 試しに1つ出す / 今日これから出す通知の一覧
  python3 tools/tasks.py gcal [push|preview [日付]]  Google カレンダーへ書き込めるか / 時間割を書き出す / 書き出すと何件変わるか（既定は今日）
  python3 tools/tasks.py gcal memos             スマホのカレンダーの「メモ …」の予定を、今すぐメモ帳に取り込む（ふだんは serve が1分おきに）
  python3 tools/tasks.py gcal auth [番号]       Google カレンダーを、書き込みの権限（calendar.events）で認証し直す（ブラウザが開く。既定はアカウント 1）
  python3 tools/tasks.py offsite [run|maybe]    外へのバックアップ（Git を bundle にして OneDrive などへ写す）の状態 / 今すぐ写す / 期限なら裏で写す
  python3 tools/tasks.py pcsync [init <URL>|now|pull|push]  PC 間の同期（非公開のリモートを介して2台以上で使う）の状態 / つなぐ / 今すぐ取り込んで送る
  python3 tools/tasks.py task-sync [list|now|preview|start|join|leave|end <大枠>]  選んだ大枠のタスクだけを Cloud で PC 間にそろえる（試作。docs/commands/task-sync.md）
  python3 tools/tasks.py work-job "<頼みたいこと>" [--copy-only|--new-only] | list | show <番号>  仕事を1件 DayShirube Cloud に任せ、資料を直した見本か新しい文書を受け取る（試作。docs/commands/work-job.md）
  python3 tools/tasks.py drawio assets [図]    draw.io の素材庫（diagram-assets/）にある素材の名前 / build <図.drawio>: image=asset:<名前> を埋め込んで確かめる / check <図>: 確かめるだけ / png <図>: 画像にする（見た目の見直し）
  python3 tools/tasks.py doc shot <資料>         資料を資料の画面の見た目で PNG にする（AI が見直す。編集モードが動いているとき。--width・--scale・--out）
  python3 tools/tasks.py doc word <資料.md>      資料の画面の［Word］と同じ Word を同じフォルダに保存する（編集モードが動いているとき。--overwrite で置き換え）
  python3 tools/tasks.py doc material <資料・フォルダ・番号・URL…> [--find 語…]  材料を行番号つきでまとめて読む（文書を作る前）
  python3 tools/tasks.py doc check <資料.md>     文書の数字を、書いてある出どころ（末尾の <!-- doc --> の refs）と照らし合わせる
  python3 tools/tasks.py doc sync <資料.md|ファイル.xlsx> [--dry]  Excel とつないだ文書の数字を、今の Excel の値に直す
  python3 tools/tasks.py sheet make <内容.yaml|-> <保存先.xlsx> | show <xlsx> | set <xlsx> 期間=4 … | check <xlsx>  数式入りの Excel を作る・読む・値を変える・点検する
  python3 tools/tasks.py doc cites <資料>        資料の出典（リンク）を1つずつ開き、開けるか・ページの題名を一覧にする。URL の無い出典も知らせる
  python3 tools/tasks.py doc difference <基準値> <比較値>  同じ単位の数値の差（比較値 − 基準値）を表示する
  python3 tools/tasks.py doc slides <資料.md>    スライドの素材を用意する（見出しごとの骨組み slides.json と、埋め込みの SVG・draw.io・Mermaid・HTML を余白を切った画像に。--out）
  python3 tools/tasks.py bots [run <id>|inbox]  AI の bot（data/bots/）の一覧 / 今すぐ1回動かす / まだ決めていない案（tools/bots.py）
  python3 tools/tasks.py routines [on|off|set <パック/仕事> --every daily|workdays|week|month --week mon,fri --day N --at HH:MM --agent … --model … --effort …]  自動で始める仕事の一覧 / 変更（tools/routines.py）
  python3 tools/tasks.py spare [add "依頼" --folder <パス>|--web]  空いたらやる（余った枠で読むだけの仕事を動かす）の一覧 / 追加。show・remove・decide <番号> yes|no も（tools/spare_queue.py）
"""
from __future__ import annotations

import copy
import datetime as dt
import os
import re
import sys
from pathlib import Path

import yaml

import wsl_env  # noqa: E402
import yaml_cache  # noqa: E402  （tools/ は実行時に読み込み先に入っている）

if __name__ == "__main__":
    wsl_env.ensure()

if __name__ == "__main__" and sys.platform == "win32" and os.environ.get("BRIDGE_WINDOWS_DESKTOP_MANAGED") == "1":
    # Use Windows chain building so a fresh Windows install can retrieve missing CA certificates.
    import truststore

    truststore.inject_into_ssl()

# Static release checks must run before workspace discovery and pack server imports.
if __name__ == "__main__" and sys.argv[1:3] == ["pack", "check"] and "--release" in sys.argv[3:]:
    import pack_release_check
    sys.exit(pack_release_check.cli(sys.argv[3:]))

if __name__ == "__main__" and sys.argv[1:2] == ["serve"]:   # before any other part of the app is read
    import autoreload
    autoreload.mark(Path(__file__).resolve().parent)

yaml_cache.install()   # 同じ中身の YAML は解析し直さない（/api/data を速くする。tools/yaml_cache.py）

APP = Path(__file__).resolve().parent.parent   # アプリ本体（Bridge のリポジトリ: app/ tools/ docs/ skills/）


def _find_workspace() -> Path:
    """データの置き場所（ワークスペース: data/ ・minutes/ ・CLAUDE.md）を決める。
    1. 環境変数 BRIDGE_HOME  2. 今のフォルダか親に data/profile.yaml がある所  3. ~/.config/bridge/home に書いたパス  4. アプリと同じ場所"""
    import os
    env = os.environ.get("BRIDGE_HOME")
    if env:
        return Path(env).expanduser().resolve()
    cwd = Path.cwd().resolve()
    for d in (cwd, *cwd.parents):
        if (d / "data" / "profile.yaml").exists():
            return d
    cfg = Path.home() / ".config" / "bridge" / "home"
    if cfg.exists() and cfg.read_text(encoding="utf-8").strip():
        return Path(cfg.read_text(encoding="utf-8").strip()).expanduser().resolve()
    return APP


ROOT = _find_workspace()   # ワークスペース（データ側）。Git の自動バックアップもここ
DATA = ROOT / "data"
# 生成物（画面のデータ data.js・ランチャーのアイコンなど）。個人の情報を含むので本体ではなくワークスペース側に置く（.gitignore）
GEN = ROOT / ".bridge"
PROJECTS = DATA / "projects"

STATUSES = {"todo", "doing", "waiting", "done", "dropped"}
PRIORITIES = {"high": 0, "mid": 1, "low": 2}
KINDS = {"deadline", "long-term", "routine"}
WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
WEEKDAYS_JA = ["月", "火", "水", "木", "金", "土", "日"]


# ---------- 機能ごとのファイル（tools/parts/NN_*.py）を、番号の順にこの名前空間へ読み込む ----------
# 分ける前の tasks.py と同じ動き（1つの名前空間）のまま、ファイルだけを機能ごとに分けている。
# エラーの行番号は、それぞれのファイルの行で出る。
def _load_parts() -> None:
    for f in sorted((Path(__file__).resolve().parent / "parts").glob("[0-9][0-9]_*.py")):
        exec(compile(f.read_text(encoding="utf-8"), str(f), "exec"), globals())


_load_parts()


# ---------- パックのサーバーの処理（packs/<id>/server.py）。parts と同じ名前空間に読み込む ----------
# server.py は pack_register(<id>, ...) で、本体のつなぎ目（下の種類）に自分の処理を登録する。
# 本体は pack_hooks(<種類>) で「入っているパック」の処理だけを呼ぶ（外したパックは呼ばない。読み込みはするので、切り替えに再起動は要らない）。
#   payload:   {キー: 関数()}           画面のデータ（data.js）に足す
#   get:       {パス: 関数(q)}          GET /api/...（q は parse_qs の結果）
#   post:      {パス: 関数(req)}        POST /api/...（編集モード。X-Focus が要る）
#   cli:       {コマンド: 関数(argv)}   tasks.py <コマンド>（戻り値は終了コード）
#   summary:   [関数(day) -> 行の一覧]  tasks.py summary（会話の始めに AI が読む）に足す
#   doc_saved: [関数(Path)]             画面で資料を保存したあと
PACK_HOOKS: dict[str, dict] = {}


def pack_register(pack_id: str, **hooks) -> None:
    PACK_HOOKS[pack_id] = hooks


def pack_hooks(kind: str) -> list:
    """入っているパックの、その種類の処理（dict なら (名前, 関数)、list なら関数）を並べる。"""
    try:
        import packs
        off, replacements = packs.hook_selection(ROOT)
    except Exception as ex:
        print(f"パックの利用状態を読み込めませんでした: {ex}", file=sys.stderr)
        return []
    if replacements:
        import pack_code_fork
    out = []
    for pid in dict.fromkeys((*PACK_HOOKS, *replacements)):
        if pid in replacements:
            hooks = pack_code_fork.server_hooks(replacements[pid], globals())
        elif pid not in off:
            hooks = PACK_HOOKS[pid]
        else:
            continue
        if kind not in hooks:
            continue
        h = hooks[kind]
        out += list(h.items()) if isinstance(h, dict) else list(h)
    return out


def pack_hook(kind: str, key: str):
    """payload / get / post / cli のうち、その名前の処理（入っているパックのもの）。無ければ None。"""
    return dict(pack_hooks(kind)).get(key)


def pack_source_dir(pack_id: str) -> Path:
    """有効なコード派生がある場合、その補助ファイルを使う。"""
    import packs
    record = packs.hook_selection(ROOT)[1].get(pack_id)
    return Path(record["dir"]) if record else APP / "packs" / pack_id


def _load_pack_servers() -> None:
    for f in sorted((APP / "packs").glob("*/server.py")):
        try:
            exec(compile(f.read_text(encoding="utf-8"), str(f), "exec"), globals())
        except Exception as ex:   # 1つのパックが壊れていても本体は動かす
            print(f"パック {f.parent.name} の server.py を読めませんでした: {ex}", file=sys.stderr)


_load_pack_servers()
# Routes of the app itself: the viewer opens documents without any pack, and no pack has this name, so they stay on
pack_register("core", get={"/api/document-sheet": document_sheet}, post={"/api/document-proof": document_proof, "/api/document-sync": document_sync})   # noqa: F821 (parts/53_doc_proof.py)


def main(argv):
    cmd = argv[1] if len(argv) > 1 else "summary"
    arg = argv[2] if len(argv) > 2 else None
    fn = pack_hook("cli", cmd)   # 入っているパックのコマンド（learn など。packs/<id>/server.py）
    if fn:
        return fn(argv) or 0
    if cmd == "summary":
        print(summary(to_date(arg) if arg else dt.date.today()))
    elif cmd == "children":
        if len(argv) != 3:
            print("Usage: tasks.py children <parent-id>", file=sys.stderr)
            return 2
        index = task_index(load_projects())
        if arg not in index:
            print(f"Unknown parent task: {arg}", file=sys.stderr)
            return 2
        print(json.dumps(task_children_report(arg, index), ensure_ascii=False, default=str))
    elif cmd == "check":
        return check()
    elif cmd == "chat-activity":
        return chat_activity.cli(GEN, argv[2:])
    elif cmd == "disk":  # what fills the disk, what to leave alone, and a look before deleting (tools/pc_tidy.py)
        import pc_tidy
        return pc_tidy.cli(ROOT, GEN, argv[2:])
    elif cmd == "attention":  # how long the person spends on each chat turn (tools/attention.py)
        import attention
        return attention.cli(ROOT, argv[2:])
    elif cmd == "pr-check":  # what would make somebody approve twice (tools/pr_check.py)
        import pr_check
        return pr_check.cli(GEN, argv[2:])
    elif cmd == "dev-backlog":
        import dev_backlog
        running = lambda: {r[k] for r in chat_activity.query(GEN)["active"] if Path(r["cwd"]).resolve() == APP.resolve()
                           for k in ("session", "native_session") if r.get(k)}
        return dev_backlog.cli(APP, lambda: dev_backlog.sessions(CHAT_LOGS, claude_sessions_all, _chat_session_rows()), running, argv[2:])
    elif cmd == "drift":
        # 引数なし: 今日（終わった枠は除く）以降の時間割 / 日付を渡す: その日の時間割を全部
        if arg:
            print(drift_text(dt.date.today(), days=[to_date(arg)]) or "食い違いなし")
        else:
            print(drift_text(dt.date.today(), dt.datetime.now().strftime("%H:%M")) or "食い違いなし")
    elif cmd == "retro":
        print(retro_text(to_date(arg) if arg else dt.date.today()))
    elif cmd == "recur":
        made = generate_recurring(dt.date.today())
        print("\n".join(f"追加: {m}" for m in made) or "追加する定常タスクはありません")
        if made:
            refresh_outputs()
            backup("定常タスクを追加: " + "、".join(made))
    elif cmd in ("html", "build"):
        print(build_app())
        b = backup("更新")
        if b:
            print(f"backup: {b}")
    elif cmd == "capacity":
        print("\n".join(capacity_text(to_date(arg) if arg else dt.date.today(), now=not arg)).strip())
    elif cmd == "report":
        print("\n\n".join(r["text"] for r in reports(to_date(arg) if arg else dt.date.today())) or "report_to の付いた会議がありません")
    elif cmd == "backup":
        print(backup(" ".join(argv[2:])) or "変更なし（コミットするものがありません）")
    elif cmd == "habits":
        print(habits_text(to_date(arg) if arg else dt.date.today()))
    elif cmd == "search":
        print(search_text(" ".join(argv[2:])))
    elif cmd == "notify":  # notify [test|today]: 計画の通知（parts/19_plan_notify.py）
        st = notify_test() if arg == "test" else notify_status()
        osname = {"windows": "Windows の通知", "mac": "macOS の通知", "linux": "Linux の通知"}.get(st["os"], "この PC では出せません")
        click_note = ""
        if st["available"] and not st["opens"]:
            click_note = " ／ 押しても対象画面は開きません"
            if st["os"] == "mac":
                click_note += "（DayShirube の通知アプリか terminal-notifier が使えるときに開きます）"
        print(f"通知: {osname} ／ 設定（preferences.notify_os）: {'オン' if st['enabled'] else 'オフ'}"
              f"{' ／ 今日は止めています' if st['muted'] else ''} ／ 今日送った数: {st['sent']}"
              f"{click_note}")
        if arg == "test":
            print("試しの通知を出しました" if st["shown"] else "試しの通知を出せませんでした")
            return 0 if st["shown"] else 1
        if arg == "today":
            for e in sorted(plan_events(dt.date.today()), key=lambda e: (e["at"], e.get("prio", 0))):
                print(f"  {e['at'] // 60:02d}:{e['at'] % 60:02d}  {e['title']}{'  — ' + e['body'].splitlines()[0] if e['body'] else ''}")
    elif cmd == "gcal":  # gcal [push|preview [日付]]: 時間割を Google カレンダーへ（parts/23_gcal_push.py）
        if arg in ("push", "preview"):
            day = to_date(argv[3]) if len(argv) > 3 else dt.date.today()
            for b in gcal_blocks(day) if arg == "preview" else []:
                print(f"  {b['start']}-{b['end']}  {b['title']}")
            r = gcal_push(day, dry=arg == "preview")
            print(gcal_push_text(r, dry=arg == "preview"))
            return 1 if r.get("error") else 0
        if arg == "memos":
            r = gcal_memo_take()
            for t in r["taken"]:
                print(f"取り込み: {t['id']} {t['title']}")
            print(r.get("error") or ("" if r["taken"] else "取り込む予定はありません"))
            return 1 if r.get("error") else 0
        import google_calendar
        if arg == "auth":
            try:
                google_calendar.authorize(GEN, int(argv[3]) if len(argv) > 3 else 1)
            except google_calendar.CalendarError as ex:
                print(ex); return 1
            print("認証し直しました。`tasks.py gcal` で「書き込めます」になっていることを確かめてください")
            return 0
        on = bool((load_profile().get("preferences") or {}).get("gcal_push"))
        print(f"自動の書き出し（preferences.gcal_push）: {'オン（serve が今日・明日の時間割を書き出す）' if on else 'オフ'}")
        for a in google_calendar.write_status(GEN):
            print(f"アカウント {a['index']}: " + (a["error"] or ("書き込めます" if a["writable"] else "読み取りだけ（" + google_calendar.NEED_WRITE + "）")))
    elif cmd == "health":  # health [日数]: plan health (parts/33_plan_health.py)
        return plan_health_cli(argv[2:])
    elif cmd == "overdue":  # overdue [apply ID=choice[:target|:promise] ... | apply --all]: overdue triage (parts/32_overdue.py)
        return overdue_cli(argv[2:])
    elif cmd == "quick-review":  # quick-review [日付] / apply ID=done|carry ... [--note] [--date]: one-minute review (parts/35_quick_review.py)
        return quick_review_cli(argv[2:])
    elif cmd == "event":  # event import <json|-> [--dry] / event list [日付]: one-off events from a screenshot (parts/34_events.py)
        return event_cli(argv[2:])
    elif cmd == "plan":  # plan draft [日付] [--dry]: 計画の自動下書き（tools/plan_draft.py・parts/31_plan_draft.py）
        return midday_cli(argv[3:]) if arg == "midday" else plan_draft_cli(argv[2:])
    elif cmd == "offsite":  # offsite [run|maybe]: 外へのバックアップ（tools/offsite.py）
        import offsite
        sub = arg or "status"
        if sub == "run":
            st = offsite.run(ROOT, GEN, load_profile(), work_folders())
            if st.get("error"):
                print(st["error"]); return 1
            for r in st["results"]:
                print(f"{'NG' if r.get('error') else 'OK'} {r['name']}.bundle  " + (r.get("error") or f"HEAD {r['head']}・{r['bytes'] // 1024}KB・未コミット {r['uncommitted']}件"))
            print(f"写し先: {st['dest']}")
            return 0 if st["ok"] else 1
        if sub == "maybe":
            print(offsite.maybe(Path(__file__).resolve(), ROOT, GEN, load_profile()) or "まだ期限ではありません（または未設定）")
        else:
            print(offsite.status_text(ROOT, GEN, load_profile(), work_folders()))
    elif cmd == "task-sync":  # tasks shared between one person's PCs (tools/task_sync_gate.py, parts/54_task_sync.py)
        return task_sync_cmd(argv[2:])
    elif cmd == "work-job":  # work-job "<what to do>" | list | show <id> (tools/work_job.py, parts/55_work_job.py)
        return work_job_cmd(argv[2:])
    elif cmd == "pcsync":  # pcsync [init <URL>|now|pull|push]: PC 間の同期（tools/pcsync.py・parts/26_pcsync.py）
        return pcsync_cmd(argv[2:])
    elif cmd == "bots":  # bots [run <id>|inbox]: AI の bot（parts/27_bots.py・tools/bots.py）
        return bots_cli(argv[2:])
    elif cmd == "routines":  # routines [on|off|set <key> …]: work that starts by itself (parts/42_routines.py)
        return routines_cli(argv[2:])
    elif cmd == "spare":  # spare [add|show|remove|decide]: read-only work for spare quota (parts/38_spare_queue.py)
        return spare_cli(argv[2:])
    elif cmd == "code-tests":  # code-tests [forget <folder>]: folders where DayShirube AI may run tests (tools/code_tests.py)
        import code_tests
        return code_tests.cli(ROOT, argv[2:])
    elif cmd == "where":
        print(f"ワークスペース: {ROOT}\n本体: {APP}")
    elif cmd == "worklog":  # worklog <ID> --log … [--next …] [--resume …]
        return worklog_cli(argv[2:])
    elif cmd == "achieve":  # achieve <ID|project> "what got done" --log … (parts/44_achievements.py)
        return achieve_cli(argv[2:])
    elif cmd == "backlog":  # backlog [propose --from <file>]: suggestions for old backlog tasks (parts/45_backlog.py)
        return backlog_cli(argv[2:])
    elif cmd == "loose-ends":  # loose-ends [task|later|drop <conversation>]: talks that stopped halfway (parts/52_loose_ends.py)
        return loose_ends_cli(argv[2:])
    elif cmd == "decision":  # decision add|replace|drop|find|list|missed (parts/39_decisions.py)
        return decision_cli(argv[2:])
    elif cmd == "contact":  # contact add|list|remove: who you talked to (parts/40_contacts.py)
        return contact_cli(argv[2:])
    elif cmd == "place-log":  # place-log <フォルダ> --log …: 登録していない場所の作業を場所ごとのメモに（parts/29_places.py）
        return place_log_cli(argv[2:])
    elif cmd == "folder-tasks":
        args = [value for value in argv[2:] if value != "--brief"]
        return folder_tasks(args[0] if args else ".", brief="--brief" in argv[2:])
    elif cmd == "scan":
        print(scan(int(arg) if arg else 7))
    elif cmd == "sync":
        print("\n".join(sync(dt.date.today())))
    elif cmd == "versions":
        print(versions_text())
    elif cmd == "recap":  # recap <テキストファイル> [YYYY-MM-DD HH:MM-HH:MM 会議名]
        if not arg:
            print("使い方: recap <ファイル> [日付 時間 会議名]"); return 1
        ctx = {"date": argv[3], "time": argv[4], "title": "🗓 " + " ".join(argv[5:]), "kind": "meeting"} if len(argv) > 5 else None
        try:
            r = import_recap(Path(arg).read_text(encoding="utf-8"), ctx)
        except ValueError as ex:
            print(ex); return 1
        print(f"取り込み: data/memos/{r['id']}.md（{r['meta'].get('context', {}).get('title')} {r['meta'].get('context', {}).get('date')} {r['meta'].get('context', {}).get('time', '')}）")
        backup(f"メモ: {r['id']} を取り込み")
    elif cmd == "minutes":
        source = argv[3:]
        if not arg:
            print("使い方: minutes <メモid> [整理済みの .md | --text <Markdown本文>]")
            return 1
        if not source:
            print(minutes_dest(arg))
            return 0
        if source[0] == "--text":
            if len(source) != 2 or not source[1].strip():
                print("--text の後に議事録の本文を1つの引数で渡してください。")
                return 1
            organized = source[1]
        else:
            organized = Path(source[0]).read_text(encoding="utf-8")
        dest = publish_minutes(arg, organized)
        print(f"議事録: {dest}")
        refresh_outputs()
        backup(f"議事録: {dest.name}")
    elif cmd == "doc":  # doc shot <資料> [--out] [--width] [--scale]: 資料を PNG に（tools/doc_shot.py）| doc slides <資料.md> [--out]: スライドの素材（tools/doc_slides.py）| doc cites <資料>: 出典を開いて確かめる（tools/doc_cites.py）
        if argv[2:3] == ["cites"]:
            import doc_cites
            return doc_cites.cli(argv[3:])
        if argv[2:3] == ["difference"]:
            import doc_difference
            return doc_difference.cli(argv[3:])
        if argv[2:3] in (["material"], ["check"], ["sync"]):   # read the material, compare the numbers of a document with it
            import doc_proof
            return doc_proof.cli(argv[2:], ROOT)
        if argv[2:3] == ["slides"]:
            import doc_slides
            return doc_slides.cli(argv[3:])
        import doc_shot
        return doc_shot.cli_word(argv[3:]) if argv[2:3] == ["word"] else doc_shot.cli(argv[2:])
    elif cmd == "sheet":  # sheet make <spec.yaml|-> <out.xlsx> | show | set | check: Excel files with formulas (tools/sheet_book.py)
        import sheet_book
        return sheet_book.cli(argv[2:], ROOT)
    elif cmd == "drawio":  # drawio assets [図] | build <図.drawio> | check <図>: draw.io の図の素材庫と、AI が書いた図の仕上げ（tools/drawio.py）
        import drawio
        return drawio.cli(argv[2:], drawio_asset_dirs)
    elif cmd == "memo-comment":  # memo-comment <メモid> "<コメント>" [--quote "<本文の文字>"] [--by AI] | --list。メモへのコメント（AI のレビュー。tools/memo_versions.py）
        import memo_versions
        rc = memo_versions.cli(argv[2:], MEMO_DIR)
        if not rc and "--list" not in argv:
            backup(f"メモ: {arg} にコメント")
        return rc
    elif cmd == "memo-tasks":  # memo-tasks <メモid> [タスクID ...]。ふつうのメモをタスクにした印（ID なし＝タスクにしなかった）
        if not arg:
            print("使い方: memo-tasks <メモid> [タスクID ...]"); return 1
        try:
            r = memo_tasked(arg, argv[3:])
        except ValueError as ex:
            print(ex); return 1
        print(f"メモ {r['id']}: 整理済み" + (f"（タスク {'、'.join(r['tasks'])}）" if r["tasks"] else "（タスクにしなかった）"))
        refresh_outputs()
        backup(f"メモ: {r['id']} をタスクに")
    elif cmd == "claude":  # Claude Code の使用量・セッションの集計（確認用）
        o = claude_overview()
        tot = [sum(x["tok"][i] for x in o["sessions"]) for i in range(4)]
        print(f"セッション {len(o['sessions'])}件（実行中 {sum(x['running'] for x in o['sessions'])}）／ 入力 {tot[0]:,} 出力 {tot[1]:,} キャッシュ読 {tot[2]:,} キャッシュ書 {tot[3]:,}")
        print(f"スキル {len(o['skills'])}件 ／ スコープ {len(o['scopes'])}件 ／ タスクに紐づく会話 {len(o['by_task'])}タスク")
    elif cmd == "weekly":  # weekly [YYYY-MM-DD]（その日を含む週の週報を作る・自動部分を更新。週の区切りは profile の week_end、既定は金〜木）
        if arg == "words":  # weekly words [YYYY-MM-DD]: what the person wrote to the AI that week (read only)
            day = argv[3] if len(argv) > 3 else ""
            print(weekly_words(weekly_end(to_date(day) if day else dt.date.today())))
            return 0
        thu = weekly_end(to_date(arg) if arg and arg[0].isdigit() else dt.date.today())
        f, new = weekly_make(thu)
        print(f"{'作成' if new else '更新（自動部分だけ）'}: {f}")
        refresh_outputs()
        backup(f"週報 {thu:%m/%d}")
    elif cmd == "memos":
        print(memos_text(all_=arg == "--all"))
    elif cmd == "icons":
        titles = {i["id"]: i.get("title") for i in launcher_items()}
        res = refresh_icons(force=arg == "--force")
        print("\n".join(f"{titles.get(k, k):<24} {'OK' if v == 'ok' else '取得できず: ' + v}" for k, v in res.items()) or "取得するアイコンはありません（取り直すときは icons --force）")
    elif cmd == "new-folder":  # new-folder <パス> <大枠id> "<名前>" [--git]（Git は任意。--no-git は以前の書き方で、今は何もしない）
        rest = [a for a in argv[2:] if a not in ("--git", "--no-git")]
        if len(rest) < 3:
            print('使い方: new-folder <パス> <大枠id> "<名前>" [--git]'); return 1
        print("\n".join(new_folder(rest[0], rest[1], " ".join(rest[2:]), git="--git" in argv)))
        refresh_outputs()
        backup(f"作業フォルダ: {rest[0]}")
    elif cmd == "new-project":  # new-project <id> <PREFIX> "<名前>" [--goal "<目的>"] [--folder <パス>] [--git]
        import argparse
        ap = argparse.ArgumentParser(prog="tasks.py new-project")
        ap.add_argument("id"); ap.add_argument("prefix"); ap.add_argument("name", nargs="+")
        ap.add_argument("--goal", default=""); ap.add_argument("--folder"); ap.add_argument("--git", action="store_true"); ap.add_argument("--no-git", action="store_true")
        a = ap.parse_args(argv[2:])
        print("\n".join(new_project(a.id, a.prefix, " ".join(a.name), a.goal, a.folder, git=a.git)) or "作るものはありません（大枠もフォルダももうあります）")
        refresh_outputs()
        backup(f"大枠: {a.id}")
    elif cmd == "new-topic":  # new-topic <大枠id> <フォルダ名> "<名前>"（docs/ の下に話題ごとのフォルダ）
        if len(argv) < 5:
            print('使い方: new-topic <大枠id> <フォルダ名> "<名前>"'); return 1
        print("\n".join(new_topic(argv[2], argv[3], " ".join(argv[4:]))) or "もうあります")
    elif cmd == "version":
        import release
        return release.main(["version"])
    elif cmd == "ext":  # ext [new <id> [名前]]: 個人の拡張の一覧 / 雛形
        import extensions
        if argv[2:3] == ["new"] and len(argv) > 3:
            d = extensions.scaffold(ROOT, argv[3], " ".join(argv[4:]))
            print(f"作りました: {d}（画面を開き直すと、サイドバーの「拡張」に出ます）")
        else:
            print(extensions.text(ROOT))
    elif cmd == "pack":  # pack [on|off <id> [--yes]|add <出どころ>|remove <id>|show <id>]: パックの一覧 / 入れる・外す / 置き場から写す（tools/packs.py）
        import packs
        sub = argv[2] if len(argv) > 2 else ""
        if sub in ("on", "off") and len(argv) > 3 and argv[3] in {x["id"] for x in packs.extension_items(ROOT)} \
                and argv[3] not in {x["id"] for x in packs.list_packs(ROOT)}:   # 自分の拡張（extensions/）
            import extensions
            extensions.set_enabled(ROOT, argv[3], sub == "on")
            build_app()
        elif sub == "new" and len(argv) > 3:   # 配れるパックの雛形（ワークスペースの packs/<id>）。--skin で着せ替え
            skin = "--skin" in argv
            rest = [x for x in argv[3:] if x != "--skin"]
            d = packs.new_pack(ROOT, rest[0], " ".join(rest[1:]), skin=skin)
            if skin:
                print(f"作りました（まだ入れていません）: {d}\ntheme.yaml の色を変えたら tasks.py pack check {rest[0]} で点検し、tasks.py pack on {rest[0]} --yes で入れて試す。配るときは github.com/dayshirube/packs に PR")
                build_app()
                return 0
            print(f"作りました（まだ入れていません）: {d}\n画面とアイコンを作ったら tasks.py pack check {argv[3]} で点検し、tasks.py pack on {argv[3]} --yes で入れて試す。配るときは github.com/dayshirube/packs に PR")
            build_app()
            return 0
        elif sub in ("on", "off") and len(argv) > 3:
            p = next((x for x in packs.list_packs(ROOT) if x["id"] == argv[3]), None)
            if sub == "on" and p and not p["official"] and "--yes" not in argv:
                print(packs.describe(p) + f"\n\n本体の外のパックです。中身を確かめてから、tasks.py pack on {argv[3]} --yes で入れてください。")
                return 1
            packs.set_enabled(ROOT, argv[3], sub == "on", confirm="--yes" in argv)
            build_app()   # 画面のデータ（data.js）に反映
        elif sub == "revoked":   # withdrawn packs: fetch the catalogs and stop what they withdrew (tools/pack_revoke.py)
            import pack_revoke
            res = pack_revoke.check(ROOT)
            for pid in res["stopped"]:
                print(f"止めました: {pid}（置き場が取り下げたパック）")
            for pid in res["warned"]:
                print(f"知らせ: {pid}（置き場が問題を知らせています。pack show {pid} で確かめてください）")
            for pid, rec in (packs._state(ROOT).get("revoked") or {}).items():
                print(f"  {pid}: {rec.get('action')} · {rec.get('reason')} · {rec.get('note')} · {rec.get('date')}")
            if not (packs._state(ROOT).get("revoked") or {}):
                print("取り下げられたパックはありません")
            build_app()
        elif sub in ("catalog", "updates", "update"):   # 置き場の一覧・更新（tools/pack_catalog.py）
            import pack_catalog
            rc = pack_catalog.cli(argv[2:], ROOT)
            build_app()
            return rc
        elif sub in ("fork", "detach", "rebase"):
            import pack_fork
            rc = pack_fork.cli(argv[2:], ROOT)
            if not rc and (sub != "rebase" or "--yes" in argv or "--undo" in argv):
                build_app()
                backup(f"パックの派生: {sub}")
            return rc
        elif sub == "sharing":   # 派生の公開範囲（open・personal。tools/pack_lineage.py）
            import pack_lineage
            rc = pack_lineage.cli(ROOT, argv[3:])
            if len(argv) > 4 and not rc:
                build_app()
                backup(f"パックの公開範囲: {argv[3]}")
            return rc
        elif sub == "publish":
            import pack_publish
            return pack_publish.cli(ROOT, argv[3:])
        elif sub == "export":   # ファイル1つ（ZIP）に書き出す（tools/pack_bundle.py）
            import pack_bundle
            return pack_bundle.cli(ROOT, argv[3:])
        elif sub == "add" and len(argv) > 3:
            import pack_catalog
            src = argv[3]
            if src.lower().endswith(".zip") and Path(src).expanduser().is_file():   # 書き出したパックのファイル
                import pack_bundle
                p = pack_bundle.import_file(ROOT, src)
                print(f"写しました（まだ入れていません）: {packs.local_root(ROOT) / p['id']}\n\n{packs.describe(p)}\n\n"
                      f"中身を確かめてから、tasks.py pack on {p['id']} --yes で入れてください。")
                build_app()
                backup(f"パックをファイルから追加: {p['id']}")
                return 0
            catalog = argv[5] if len(argv) == 6 and argv[4] == "--catalog" else ""
            if len(argv) != 4 and not catalog:
                raise ValueError("tasks.py pack add <id> [--catalog <配布元>]")
            is_id = packs.ID_RE.match(src) and not Path(src).expanduser().exists()   # 置き場の一覧の id（owner/repo は / を含む）
            p = pack_catalog.add_from_catalog(ROOT, src, catalog) if is_id or catalog else packs.add(ROOT, src)
            print(f"写しました（まだ入れていません）: {packs.local_root(ROOT) / p['id']}\n\n{packs.describe(p)}\n\n"
                  f"中身を確かめてから、tasks.py pack on {p['id']} --yes で入れてください。")
            build_app()
            return 0
        elif sub == "remove" and len(argv) > 3:
            packs.remove(ROOT, argv[3])
            build_app()
        elif sub in ("pause", "resume") and len(argv) > 3:   # 標準パック・機能を持ったまま止める／再開する
            packs.set_paused(ROOT, argv[3], sub == "pause")
            build_app()
        elif sub == "uninstall" and len(argv) > 3:   # マイパックから除く（自作は packs/_uninstalled/ へ）
            packs.uninstall(ROOT, argv[3])
            build_app()
        elif sub in ("show", "check"):
            if len(argv) < 4:
                print(f"使い方: tasks.py pack {sub} <id>")
                return 1
            p = next((x for x in packs.list_packs(ROOT) if x["id"] == argv[3]), None)
            if not p:
                print(f"パック {argv[3]} はありません")
                return 1
            if sub == "show":
                print(packs.describe(p))
                return 0
            problem = packs.check_problem(p)
            print(f"{p['id']}: {problem or 'パックの定義とアイコンの設定を確認しました'}")
            import pack_lint   # 止めない助言（px の文字の大きさなど。tools/pack_lint.py）
            import icon_lint
            for x in pack_lint.px_font_warnings(Path(p["dir"])) + pack_lint.history_warnings(p) + icon_lint.pack_warnings(Path(p["dir"])):
                print(f"  助言: {x}")
            if not p.get("official"):   # the app stops such a frame, and the catalog refuses it
                for x in pack_lint.frame_escape_problems(Path(p["dir"])):
                    print(f"  エラー: {x}")
                for x in pack_lint.ai_findings(Path(p["dir"]), p.get("network") or []):
                    print(f"  {'エラー' if x['level'] == 'error' else '警告'}: AI への指示 {x['file']}:{x['line']}（{x['what']}）{x['text']}")
            if p.get("kind") == "skin" and (Path(p["dir"]) / "theme.yaml").is_file():   # 着せ替え: 形と見やすさの点検の一覧（tools/theme.py）
                import theme
                _, errors, warnings = theme.load_dir(Path(p["dir"]))
                for x in errors:
                    print(f"  エラー: {x}")
                for x in warnings:
                    print(f"  警告: {x}")
                if not errors:
                    print("  theme.yaml: 明るい・暗いの両方で、本文の文字の見やすさを確認しました"
                          + ("。警告を直すと置き場に公開できます" if warnings else ""))
            return 1 if problem else 0
        print(packs.text(ROOT))
    elif cmd == "skill":  # skill [add <出どころ> [--to user|workspace|<フォルダ>]|update|move|remove <名前>]: 外のスキルを取り込む（tools/skill_import.py）
        import skill_grow
        import skill_import
        if len(argv) > 2 and argv[2] in skill_grow.COMMANDS:
            folders = [str(f["path"]) for f in work_folders() if not f.get("read_only")]
            rc = skill_grow.main(ROOT, folders, argv[2:])
            if rc == 0 and argv[2] in ("note", "adopt", "dismiss"):
                backup(f"スキルの改善: {argv[2]}")
            return rc
        folders = [str(f["path"]) for f in work_folders()]
        if argv[2:3] and argv[2] in ("add", "update", "move", "remove"):
            with skill_grow.change_lock(ROOT):
                rc = skill_import.main(argv[2:], ROOT, folders)
        else:
            rc = skill_import.main(argv[2:], ROOT, folders)
        if rc == 0 and argv[2:3] and argv[2] in ("add", "update", "move", "remove"):
            backup(f"スキル: {' '.join(argv[2:4])}")
        return rc
    elif cmd == "harness":  # harness [build|check]: AI に守らせる約束（rules/harness.yaml ＋ data/harness.yaml）を各 AI へ配る（tools/harness.py）
        import harness
        return harness.main(argv[2:], ROOT)
    elif cmd == "next-id":
        print(next_id(arg))
    elif cmd == "serve":
        serve(int(arg) if arg else 8765)
    elif cmd == "set-status":
        if len(argv) < 4:
            print("使い方: set-status <ID> <status> [メモ]"); return 1
        r = set_status(argv[2], argv[3], note=" ".join(argv[4:]))
        refresh_outputs()
        backup(f"{r['id']} を{STATUS_JA[r['to']]}に")
        print(f"{r['id']}: {r['from']} → {r['to']}")
    else:
        owner = next((pid for pid, h in PACK_HOOKS.items() if cmd in (h.get("cli") or {})), None)
        if owner:   # 外したパックのコマンド
            print(f"{cmd} はパック {owner} のコマンドです。外しています（入れるときは tasks.py pack on {owner}）"); return 1
        print(__doc__); return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
