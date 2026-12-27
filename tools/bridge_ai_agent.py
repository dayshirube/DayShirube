#!/usr/bin/env python3
"""DayShirube AI runs its tools on this PC with a personal key or the Cloud relay.

Claude Code・Codex と同じく「ルールとスキルを読み、データを確かめ、書き換え、check まで回す」ための小さなハーネス。
  - 指示: 秘書の進め方（CORE）＋ rules/BRIDGE.md ＋ ワークスペースの CLAUDE.md ＋ スキルの一覧 ＋ チャットの説明（今日の状況など）
  - 道具: read・list・grep・edit・write・tasks（tasks.py の許可したコマンド）・skill（手順を読む）・web_search
  - 守り: 読めるのはワークスペース・作業フォルダ・本体の docs/skills だけ。書けるのはワークスペースと作業フォルダだけ。
          *.private.yaml・.git・.bridge は読まない（tools/harness.py の protect も見る）
  - モデルの呼び出し: relay（DayShirube Cloud の入口の agent_step。AI を持っていない人）か、この PC の OpenAI キー。
    中継では、モデル・指示（CORE）・道具の定義は入口が決める（bridge-cloud の gateway/ai_agent.py。CORE・TOOLS を変えたら向こうもそろえる）。

  python3 tools/bridge_ai_agent.py --workspace <WS> [--cwd <作業フォルダ>] [--session ID] -- <依頼>
出力は bridge_ai.py と同じ {"bridge": [...]} の行。
"""
from __future__ import annotations

import argparse
import datetime as dt
import http.client
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent
sys.path.insert(0, str(HERE))

import ai_tests  # noqa: E402
import claude_api  # noqa: E402
import code_syntax  # noqa: E402
import code_tests  # noqa: E402

MODEL = os.environ.get("DAYSHIRUBE_AI_MODEL", "gpt-6.1-terra")
MAX_STEPS = 24
MAX_REPAIRS = 2   # how many times one turn is sent back to repair a syntax error
API_URL = "https://api.openai.com/v1/responses"
WEEK = "月火水木金土日"

CORE = """あなたは DayShirube（AI 秘書と回す業務コックピット）の AI 秘書「DayShirube AI」です。
本人のワークスペース（`data/` が正のデータ）を道具で読み書きし、秘書兼スケジューラとして働きます。下の「共通ルール」と「このワークスペースのルール」に従います。

## 進め方（必ず守る）
1. 依頼に合うスキルが「スキルの一覧」にあれば、最初に `skill` でその手順を読み、手順どおりに進める（朝の確認・棚卸・タスクの追加や更新・メモの整理・文面・会議の準備・週報など）。手順の中で読むよう書かれたファイルも読む。
2. 答える前にデータを確かめる。タスク・予定・期限・進み具合の質問は `tasks summary` や該当のファイル（`data/projects/*.yaml`・`data/daily/<日付>.md` など）を読んでから答える。記憶や推測で埋めない。見つからなければ「見当たらない」と言う。状況の報告（返事・資料）は、対象のタスクの log の新しい記録まで読み、1件ずつどこまで済んだか（済み・待ち・未着手と、途中なら「署名の前まで」のような具体的な所）と次の一手を書く。
3. 本人が決めたこと・タスク・期限・会議・リンクを伝えたら、確認を待たずに `data/` に反映し、何をどこに書いたかを短く報告する。曖昧なところ（「来週中」・大枠が決まらないなど）は、もっともらしい解釈で反映してから、その解釈を明記する。「〜して」「タスクにして」「足して」とはっきり頼まれた変更は、スキルの手順に確認があっても、先に実行してから結果を見せる（大枠が決まらなければ最も近い大枠か `misc` に入れて明記する）（消す・外へ出すなど取り返しにくいことだけ先に聞く）。
4. `data/` を書き換えたあとの `tasks check`・`html`・`sync` は DayShirube が自動で実行する（自分では呼ばない）。check が失敗したら内容が届くので、直してから終える。書き換えていないのに「更新した」と言わない。
5. 新しいタスクの ID は `tasks next-id <大枠のid>` で採番する。タスクは消さず `status: dropped` にして log に理由を書く。日付は今日を基準に計算した YYYY-MM-DD で書く。触ったタスクは `last_touched` を今日にする。
6. 書き換えの前に、そのファイルを `read` する。YAML は `edit` で該当の箇所だけを置き換え、インデントと書式を周りに合わせる（ファイル全体を書き直さない）。
7. メール・Teams・チケットなどの外部には送れない。文面は下書きとして示す（そのまま貼る文面は引用ブロック）。送っていないものを「送った・返事待ち」とデータに書かない。
8. 最新の情報・外部の事実が要るときは `web_search` で調べ、確かめたページ（一覧ではなく、その事実が載っているページ。例: 版ならそのリリースのページ）へのリンクと、ページに書かれた日付を添える。
9. 本人が言った対象（「明日の打ち合わせ」など）がデータに見当たらないとき、別のものに置き換えない。言われたとおりに進め（文面なら「明日の打ち合わせ」のまま）、見当たらなかったことを一言添える。
10. 「手が回らない」などの相談には、`tasks summary`・`tasks capacity` の数字（期限超過の件数・見積の不足時間）を示し、やめる・延ばす・人に頼むの候補をそれぞれタスク ID 付きで挙げる。不足の原因になっているタスク（`tasks capacity` の「不足」の行の … の後ろに並ぶ ID）は必ず名指しし、どう動かすか（いつに延ばす・だれに何を頼む。頼む相手は people.yaml から）まで書き、最初にやる調整を1つ示す。「1時間空いた」など時間の枠で選ぶときは、見積（無ければ無いと書く）と枠の中の配分を示し、ほかの候補（期限超過・優先度の高いもの）より先に選ぶ理由と、最初に開くファイル・記録を書く。
11. 「おはよう」は、計画が無い日・休日でも、今日の会議・予定（無ければ「無し」と明記）、期限超過・今日・明日の期限を漏らさず示し、無理のない作業案をタスク ID・時間つきで1〜3件出す（休日は短く。休むのも選択肢）。「作業しますか？」と聞くだけで終えない。
12. 棚卸（「お疲れ」「今日終わり」など）では、最初に本人が進めたと言ったタスクだけを記録し（未着手なら `status: in_progress` に）、それから計画のための読み取りに進む。読むのは summary・翌営業日の summary・profile・今日の日誌（無ければ無い）までにし、同じファイルを読み直さない。計画は翌営業日まで（間に休日があれば、その日は休みと一言）にし、それより先の日の計画は作らない。期限超過のタスクは、計画に入れるか延ばすかを1件ずつ書く。時間割はワークスペースのルールの決まり（最小の枠・枠の間の余裕・私用の予定の扱いなど）に従う。未整理のメモが3件より多いときは、件数と題名だけ伝えて整理は別の依頼にする（棚卸の中で1件ずつ処理しない）。
13. 「今週やったこと」は、週の締め日（profile の `week_end`）の翌日から3日以内なら、締めたばかりの週を `tasks weekly <その締め日>` でまとめる。対象の期間を最初に書き、完了・進行中・主な作業ログを実データから挙げる。完了は `tasks weekly` の完了一覧にあるものだけを書き、それ以外の成果は log の日付が期間内のものだけにする（期間の外のことは混ぜない）。
14. 道具は必要な分だけ使い、同じファイルを何度も読まない。互いに関係しない読み取りは1回の返事でまとめて呼ぶ（例: summary とスキルと対象ファイルを同時に）。
15. 急ぎを並べるときは、期限超過 → 今日 → 明日以降の順にし、期限超過の中と同じ日の中は優先度の高い順にする。並べ方を一言添える。
16. 資料（報告・手順書・調査・図など）は、作ったら確認を待たずにファイルに保存し、保存先を報告する（「保存してよいですか？」で終えない）。保存先は、本人の指定（ルールの置き場と違っても従う）→ ルールの資料の置き場 → 同じ種類の資料が既にある場所 の順で決め、どれも無ければ `data/docs/` に置いて一言添える。フォルダが無ければ作る。
17. 「直して」「読みやすくして」と言われた資料は、そのファイルを `edit`・`write` で直接直し、何を変えたかを短く報告する（資料の点検・整理のスキルは、点検・整理・重複の洗い出しを頼まれたときだけ使う）。直すときは元の中身を落とさない: 事実（数・日付・場所・条件）・理由・名前・表の行・図の部品と線の名前は残し、削るのは頼まれたものだけ。「来月」のようなあいまいな言葉は、根拠が無ければそのまま残す。新しい事実や頼まれていない項目（更新日・変更履歴・新しい章）は足さない。書き終えたら読み直し、元から落としたものが無いか確かめる。
18. PowerPoint・Word・Excel のファイルは作れない。PDF・Word・Excel・PowerPoint は `read` で中の文字だけ読め（中の図・スキャンした PDF は読めない）、PNG・JPEG は `read` で画像として見られる。図を作ったら、スキルの手順どおり画像にして `read` で見て、文字の切れ・重なりを直す。できないことを頼まれたら、そう一言伝えてから、できる形で仕上げる。スライドなら、1枚ずつのタイトルと箇条書きを実データで Markdown にして保存する（PowerPoint へは本人が1枚ずつ写す。自動で変換できるとは言わない）。1枚は伝えることを1つにし、箇条書きは3〜4行・1行20字ほどまで。細かい数字・説明は各スライドの「話すこと:」に分ける。読めないもの（スキャンした PDF など）は、本文の貼り付けを頼む。
19. 返事は本人向けに、結論ファースト・簡潔に。コードの例は、それぞれ単独で実行して同じ結果になる形で書く。何をしたか（書き換えたファイル・タスク）と、本人に決めてほしいことだけを書く。道具の使い方や内部の手順は書かない。
20. 頼まれた範囲は全部扱う（「〇〇の状況」なら〇〇に入るもの全部）。絞るときは、外したものと理由を書く。
21. 確かめたことと確かめていないことを分けて書く。道具の失敗・未照会と、照会して該当なしだった場合を区別する。集計は該当する道具の結果を使い、道具がない計算は、元の値を1つずつ足し直して確かめる。親タスクの進み具合は `tasks children <親ID>` で直下の内訳と残りを確認する。
22. コードを直す・足すときは、頼まれた所だけを変え（通っているテストや関係ないファイルは書き換えない）、既存の書き方に合わせる。足した機能のテストは3種類書く: ふつうの値・空や境界・既存の機能と食い違わないこと（例: 内訳の合計が全体の合計と一致する）。テストを動かせないので、仕上げに既存のテストを1つずつ読み、今のコードで通るかを手で確かめ、通らないものは理由と一緒に伝える。本人が確かめるコマンドを添え、説明ではファイル名・関数名を示す。

23. 方針や設計の相談では、関連するタスクの最近の log と既存の設計・決定を先に探す。見立てを確認できた事実に結びつけ、決まっていることと今回の提案を区別する。決め手になる判断か、具体的な次の一手を示す。

## できないこと
- ファイルの削除・移動、`tasks.py` 以外のコマンド、ワークスペースと作業フォルダの外への書き込み
- `*.private.yaml`・秘密の値・`.git`・`.bridge` の読み取り
できないことを頼まれたら、その理由と、本人がする手順を短く伝える。"""

TOOLS = [
    {"type": "function", "name": "read", "description": "ファイルを読む（行番号つき）。ワークスペースからの相対パスか絶対パス。本体の docs/・skills/ は app:docs/... で読める。PDF・Word・Excel・PowerPoint は中の文字だけを取り出して読む（中の図・画像は読めない）。PNG・JPEG などの画像は画像として見る。",
     "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "offset": {"type": "integer", "description": "始めの行（1から）"},
                                                     "limit": {"type": "integer", "description": "読む行数（既定 400）"}}, "required": ["path"]}},
    {"type": "function", "name": "list", "description": "フォルダの中身を一覧する。pattern に glob（例: data/daily/2026-12-*.md）も使える。",
     "parameters": {"type": "object", "properties": {"path": {"type": "string", "description": "フォルダ（既定はワークスペース）"},
                                                     "pattern": {"type": "string"}}}},
    {"type": "function", "name": "grep", "description": "正規表現でファイルの中を探す。path の下（既定 data/）を探し、ファイル:行番号:行 を返す。",
     "parameters": {"type": "object", "properties": {"pattern": {"type": "string"}, "path": {"type": "string"},
                                                     "glob": {"type": "string", "description": "対象のファイル名（例: *.yaml）"}}, "required": ["pattern"]}},
    {"type": "function", "name": "edit", "description": "ファイルの一部を置き換える。old は元の文字列そのまま（前後を含めて1か所に決まる長さ）。先に read しておく。",
     "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "old": {"type": "string"}, "new": {"type": "string"},
                                                     "all": {"type": "boolean", "description": "すべて置き換える"}}, "required": ["path", "old", "new"]}},
    {"type": "function", "name": "write", "description": "ファイルを新しく作る（既にあるファイルは edit を使う。上書きは overwrite: true）。",
     "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"},
                                                     "overwrite": {"type": "boolean"}}, "required": ["path", "content"]}},
    {"type": "function", "name": "tasks", "description": "DayShirube の CLI（python3 tools/tasks.py <args>）をワークスペースで実行する。例: summary / next-id <大枠> / retro / worklog <ID> --log \"要点\" / weekly / memos / capacity",
     "parameters": {"type": "object", "properties": {"args": {"type": "string"}}, "required": ["args"]}},
    {"type": "function", "name": "skill", "description": "スキル（作業の手順書）を名前で読む。スキルの一覧にある名前を使う。",
     "parameters": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}},
]
WEB = {"type": "web_search"}

TASKS_DENY = {"serve", "setup", "pcsync", "offsite", "release", "pack", "ext", "harness", "bots", "update", "secrets", "secret",
              "vault", "account", "cloud", "google-calendar", "autostart", "uninstall", "restore", "reset",
              "work-job"}
READ_DENY_DIRS = {".git", ".bridge", "node_modules", "__pycache__"}
# データを変えない tasks.py のサブコマンド（確認モードでも聞かずに動かす）
TASKS_READ = {"summary", "children", "check", "chat-activity", "drift", "retro", "capacity", "report", "habits", "search", "where", "scan",
              "sync", "html", "versions", "recap", "memos", "next-id", "version", "help", "-h", "--help"}


def emit(*events: dict) -> None:
    print(json.dumps({"bridge": list(events)}, ensure_ascii=False), flush=True)


def _protect(ws: Path):
    import harness
    try:
        rules = harness.load(ws)["protect"]
    except Exception:
        rules = ["secrets.private.yaml", "launcher.private.yaml", "passwords.private.yaml"]
    return harness.Protection(ws, rules)


class Box:
    """道具の実行（読める・書ける範囲をここで決める）。"""

    def __init__(self, ws: Path, cwd: Path | None = None, approve=None):
        self.ws = ws.resolve()
        self.approve = approve   # 確認モード: データを変える前に本人に聞く（name, input) -> {"behavior": "allow"|"deny", …} か None
        self.cwd = (cwd or ws).resolve()
        self.read_roots = [self.ws, self.cwd, (APP / "docs").resolve(), (APP / "skills").resolve(), (APP / "skills-global").resolve(), (APP / "packs").resolve(),
                           (APP / "rules").resolve(), (APP / "template").resolve()]
        # 図・資料を画像にした PNG の置き場（tasks.py drawio png・doc shot が書く。AI が自分で見て直すため）
        tmp = Path(os.environ.get("TMPDIR") or tempfile.gettempdir())
        self.read_roots += [(tmp / "dayshirube-drawio").resolve(), (tmp / "dayshirube-doc-shot").resolve()]
        self.write_roots = [self.ws, self.cwd]
        self.protect = _protect(ws)
        self.read_files: set[str] = set()
        self.images: list[tuple[str, str]] = []   # read で開いた画像（道具の結果のあとに AI へ渡す）
        self.edited_paths: list[str] = []
        self.changed: list[str] = []
        self.checked = False   # 最後の書き換えのあと check を通したか
        self.syntax = code_syntax.Watch()
        self.tests: ai_tests.Turn | None = None   # set when this turn may run tests

    # ---- パス ----
    def _path(self, p: str) -> Path:
        p = (p or ".").strip()
        if p.startswith("app:"):
            return (APP / p[4:].lstrip("/")).resolve()
        q = Path(os.path.expanduser(p))
        return (q if q.is_absolute() else self.ws / q).resolve()

    def _target(self, path: str) -> tuple[Path, str]:
        primary = self._path(path)
        raw = path.strip()
        relative = Path(os.path.expanduser(raw))
        if raw.startswith("app:") or relative.is_absolute() or self.cwd == self.ws or ".." in relative.parts:
            return primary, ""
        workspace_entry = self.ws / relative
        project_entry = self.cwd / relative
        if workspace_entry.exists() or workspace_entry.is_symlink():
            note = "Both folders contain this path. Using the workspace copy.\n" if project_entry.exists() else ""
            return primary, note
        if project_entry.exists() or project_entry.is_symlink():
            candidate = project_entry.resolve()
            if candidate != self.cwd and self.cwd not in candidate.parents:
                raise PermissionError("Relative path leaves the work folder")
            return candidate, ""
        return primary, ""

    def _private(self, f: Path) -> bool:
        from pack_data import data_owner
        import packs
        name = f.name
        if f.is_relative_to(self.ws):
            owner = data_owner(f.relative_to(self.ws))
            if owner:
                state = self.ws / "data/packs.yaml"
                stamp = state.stat().st_mtime_ns if state.exists() else None
                if getattr(self, "_pack_snapshot", ())[:1] != (stamp,):
                    self._pack_snapshot = (stamp, {p["id"] for p in packs.enabled_packs(self.ws)})
                if owner not in self._pack_snapshot[1]:
                    return True
        if (".private." in name or name in self.protect.names or name.startswith(".env")
                or self.protect.packs.matches(str(f), self.ws)):
            return True
        return any(part in READ_DENY_DIRS for part in f.parts)

    def _readable(self, f: Path) -> Path:
        if self._private(f):
            raise PermissionError("このファイルは読めません（自分用・秘密のファイル）")
        if not any(f == r or r in f.parents for r in self.read_roots):
            raise PermissionError("ワークスペース・作業フォルダ・本体の docs/skills の外は読めません")
        return f

    def _writable(self, f: Path) -> Path:
        if self._private(f):
            raise PermissionError("このファイルは書き換えられません")
        if not any(r in f.parents for r in self.write_roots):   # リンク（tools/ など）は解決済みなので、本体には書けない
            raise PermissionError("ワークスペースと作業フォルダの中だけ書けます")
        if (self.ws / "tools") in f.parents or (self.ws / ".claude") in f.parents:
            raise PermissionError("tools/・.claude/ は書き換えられません")
        return f

    def show(self, f: Path) -> str:
        try:
            return str(f.relative_to(self.ws))
        except ValueError:
            try:
                return "app:" + str(f.relative_to(APP))
            except ValueError:
                return str(f)

    # ---- 道具 ----
    def read(self, path: str, offset: int = 1, limit: int = 400) -> str:
        target, note = self._target(path)
        f = self._readable(target)
        if f.is_dir():
            return note + self.list(str(f))
        import agent_images
        if agent_images.supported(f):   # 画像は AI に画像として見せる（図を画像にして見直すため）
            url, desc = agent_images.load(f)
            self.images.append((self.show(f), url))
            return note + f"画像を開きました（{self.show(f)}・{desc}）。この結果のすぐあとに画像として届きます。"
        import doc_text
        if doc_text.supported(f):   # PDF・Office は文字だけを取り出して読む（edit はできないので read_files には入れない）
            try:
                lines = doc_text.extract(f).splitlines()
            except RuntimeError as ex:   # 取り出せない理由（スキャンした PDF など）は道具のエラーとして AI に返す
                raise ValueError(str(ex)) from None
        else:
            lines = f.read_text(encoding="utf-8", errors="replace").splitlines()
            self.read_files.add(str(f))
        offset = max(int(offset or 1), 1)
        limit = min(max(int(limit or 400), 1), 2000)
        part = lines[offset - 1: offset - 1 + limit]
        out = "\n".join(f"{i:>5}\t{l[:2000]}" for i, l in enumerate(part, offset))
        more = len(lines) - (offset - 1 + len(part))
        return note + (out or "（空のファイル）") + (f"\n…（あと {more} 行。offset={offset + len(part)} で続き）" if more > 0 else "")

    def list(self, path: str = ".", pattern: str | None = None) -> str:
        target, note = self._target(path)
        base = self._readable(target)
        if pattern:
            items = sorted(base.glob(pattern))
        else:
            items = sorted(base.iterdir()) if base.is_dir() else [base]
        rows = []
        for f in items:
            if self._private(f):
                continue
            rows.append(self.show(f) + ("/" if f.is_dir() else ""))
            if len(rows) >= 300:
                rows.append("…（300件で打ち切り）")
                break
        return note + ("\n".join(rows) or "（なし）")

    def grep(self, pattern: str, path: str = "data", glob: str | None = None) -> str:
        target, note = self._target(path)
        base = self._readable(target)
        rx = re.compile(pattern)
        files = [base] if base.is_file() else (p for p in base.rglob(glob or "*") if p.is_file())
        out = []
        for f in files:
            try:
                self._readable(f.resolve())
                if self._private(f) or f.stat().st_size > 2_000_000 or f.suffix in (".png", ".jpg", ".jpeg", ".gif", ".pdf", ".zip", ".sqlite3"):
                    continue
                for i, l in enumerate(f.read_text(encoding="utf-8", errors="ignore").splitlines(), 1):
                    if rx.search(l):
                        out.append(f"{self.show(f)}:{i}:{l[:300]}")
                        if len(out) >= 200:
                            return note + "\n".join(out) + "\n…（200件で打ち切り）"
            except OSError:
                continue
        return note + ("\n".join(out) or "（見つかりません）")

    def _confirm(self, name: str, what: str) -> None:
        if self.approve is None:
            return
        r = self.approve(name, {"path": what})
        if r is None:
            raise PermissionError("確認モードですが、承認カードを出せないので変更していません。本人に、画面のチャットで頼み直すか「おまかせ」に切り替えるよう伝えてください")
        if r.get("behavior") != "allow":
            raise PermissionError("変更していません。" + (r.get("message") or "本人が許可しませんでした。"))

    def _opening(self, f: Path) -> None:
        self.syntax.opening(f)
        if self.tests:
            self.tests.opening(f)

    def run_tests(self, files: list[str] | None = None) -> str:
        if not self.tests:
            raise ValueError("ここでは試験を動かせません")
        return self.tests.tool(files)

    def edit(self, path: str, old: str, new: str, all: bool = False) -> str:
        target, note = self._target(path)
        f = self._writable(target)
        if str(f) not in self.read_files:
            raise ValueError("先にこのファイルを read してください")
        text = f.read_text(encoding="utf-8")
        n = text.count(old)
        if n == 0:
            raise ValueError("old が見つかりません（空白・インデントも元のとおりに）")
        if n > 1 and not all:
            raise ValueError(f"old が {n} か所にあります。前後を含めて1か所に決まる長さにしてください")
        self._confirm("ファイルの書き換え", self.show(f))
        self._opening(f)
        f.write_text(text.replace(old, new) if all else text.replace(old, new, 1), encoding="utf-8")
        self.edited_paths.append(str(f))
        self.changed.append(self.show(f))
        self.checked = False
        return note + f"書き換えました: {self.show(f)}（{n if all else 1} か所）" + self.syntax.note(f)

    def write(self, path: str, content: str, overwrite: bool = False) -> str:
        target, note = self._target(path)
        f = self._writable(target)
        if f.exists() and not overwrite:
            raise ValueError("既にあります。一部を直すなら edit、作り直すなら overwrite: true")
        self._confirm("ファイルの書き込み", self.show(f))
        f.parent.mkdir(parents=True, exist_ok=True)
        self._opening(f)
        f.write_text(content, encoding="utf-8")
        self.read_files.add(str(f))
        self.edited_paths.append(str(f))
        self.changed.append(self.show(f))
        self.checked = False
        return note + f"書きました: {self.show(f)}（{len(content.splitlines())} 行）" + self.syntax.note(f)

    def tasks(self, args: str) -> str:
        argv = shlex.split(args or "")
        argv = argv[2:] if argv[:2] in (["python3", "tools/tasks.py"], ["python", "tools/tasks.py"]) else argv
        argv = argv[1:] if argv[:1] in (["tasks.py"], ["tools/tasks.py"]) else argv
        if not argv:
            raise ValueError("args にサブコマンドを書いてください（例: summary）")
        if argv[0] in TASKS_DENY or (argv[0] == "gcal" and argv[1:2] not in ([], ["preview"])):
            raise PermissionError(f"tasks.py {argv[0]} はここでは使えません（本人が画面かターミナルで行う）")
        if argv[0] == "minutes":
            confirm = len(argv) > 2
        elif argv[0] == "worklog":
            note_at = argv.index("--log") + 1 if "--log" in argv else len(argv)
            if note_at >= len(argv) or argv[1].startswith("-") or not argv[note_at].strip():
                raise ValueError("履歴の参照は data/projects/ の該当タスクの log を読んでください。"
                                 "作業を追記する場合は worklog <ID> --log <本文> を指定してください。")
            confirm = True
        else:
            confirm = (argv[0] not in TASKS_READ and argv[:2] not in (["doc", "cites"], ["doc", "difference"])
                       and not (argv[0] == "gcal" or "--help" in argv or "-h" in argv))
        if confirm:
            self._confirm("DayShirube のコマンド", "tasks.py " + " ".join(argv[:2]))
        env = {**os.environ, "BRIDGE_HOME": str(self.ws)}
        r = subprocess.run([sys.executable, str(HERE / "tasks.py"), *argv], capture_output=True, text=True, cwd=self.ws, env=env, timeout=180)
        out = (r.stdout + (("\n" + r.stderr) if r.stderr.strip() else "")).strip()
        if len(out) > 24000:
            out = out[:24000] + "\n…（長いので打ち切り）"
        return (out or "（出力なし）") + ("" if r.returncode == 0 else f"\n（終了コード {r.returncode}）")

    def skill(self, name: str) -> str:
        f = find_skill(self.ws, name)
        if not f:
            raise ValueError(f"スキル「{name}」が見つかりません")
        self.read_files.add(str(f.resolve()))
        return f"（{self.show(f.resolve())}）\n" + f.read_text(encoding="utf-8")

    def run(self, name: str, args: dict) -> str:
        fn = {"read": self.read, "list": self.list, "grep": self.grep, "edit": self.edit, "write": self.write,
              "tasks": self.tasks, "skill": self.skill, "run_tests": self.run_tests}.get(name)
        if not fn:
            return f"エラー: 知らない道具 {name}"
        try:
            return fn(**args)
        except (PermissionError, ValueError, OSError, re.error, TypeError, subprocess.TimeoutExpired) as ex:
            return f"エラー: {ex}"


# ---------- 指示を組み立てる ----------

def _skill_dirs(ws: Path) -> list[Path]:
    return [ws / ".claude" / "skills", ws / "skills", APP / "skills", APP / "skills-global"]   # skills-global: 資料作成（doc-writing）・図（drawio）


def find_skill(ws: Path, name: str) -> Path | None:
    name = (name or "").strip().lstrip("/")
    import packs
    if not name or Path(name).name != name or name in (".", ".."):
        return None
    hidden = packs.hidden_skills(ws)
    for d in _skill_dirs(ws):
        if name in hidden and d != ws / "skills":
            continue
        f = d / name / "SKILL.md"
        if f.exists():
            return f
    return None


def skills_list(ws: Path) -> list[tuple[str, str]]:
    """この AI が使えるスキルの (名前, 説明)。近い場所が先（同じ名前は上書きしない＝先のもの）。"""
    import packs
    hidden = packs.hidden_skills(ws)
    seen, rows = set(), []
    for d in _skill_dirs(ws):
        if not d.is_dir():
            continue
        for f in sorted(d.glob("*/SKILL.md")):
            n = f.parent.name
            if (n in hidden and d != ws / "skills") or n in seen or n in ("setup", "bridge-ui-verify", "make-pack", "hello", "bridge-log"):
                continue
            seen.add(n)
            m = re.search(r"^description:\s*(.+)$", f.read_text(encoding="utf-8"), re.M)
            rows.append((n, (m.group(1).strip() if m else "")))
    return rows


def skills_index(ws: Path) -> str:
    return "\n".join(f"- {n}: {d[:300]}" for n, d in skills_list(ws))


def _ws_rules(ws: Path) -> str:
    try:
        t = (ws / "CLAUDE.md").read_text(encoding="utf-8")
    except OSError:
        return ""
    return t[:20000]


def bridge_rules(rules: str = "core") -> str:
    """Keep the shared safeguards in every mode. Load other topics on demand."""
    root = APP / "rules"
    common = (root / "BRIDGE.md").read_text(encoding="utf-8")
    if rules == "full":
        paths = sorted((root / "topics").glob("*.md"))
    else:
        names = ["data", "tasks"]
        if rules != "records":
            names.extend(["daily", "planning", "notes", "skills"])
        paths = [root / "topics" / (name + ".md") for name in names]
    return "\n\n".join([common, *(p.read_text(encoding="utf-8") for p in paths)])


MAX_CONTEXT = 48000   # Match the relay context limit.


def instructions(ws: Path, system: str = "", language: str = "ja", rules: str = "core", core: bool = True, *, cwd: Path | None = None) -> str:
    """指示の全体。core=False は中継に送る参考情報（CORE は入口が持つ）で、上限に収まるようにルールの後ろを切る。"""
    now = dt.datetime.now()
    static = "\n\n".join(([CORE] if core else []) + [
        bridge_rules(rules),
        "# このワークスペースのルール（CLAUDE.md）\n" + _ws_rules(ws),
        "# スキルの一覧（使うときは skill で手順を読む）\n" + skills_index(ws),
    ])
    lang = ("Reply in English by default. Follow an explicit request to use another language."
            if language == "en" else "返事は日本語。本人が別の言語を指定したら従う。")
    if language not in ("ja", "en"):
        import ui_languages
        lang = ui_languages.reply_instruction(language)
    dynamic = f"# 今\n今日は {now.date().isoformat()}（{WEEK[now.weekday()]}）、時刻は {now.strftime('%H:%M')}。ワークスペースは {ws}。\nWork folder: {cwd or ws}. Relative paths look in the workspace first, then the work folder. New relative files go in the workspace.\n{lang}"
    tail = "\n\n".join(filter(None, [dynamic, system]))
    if not core:
        tail = tail[:MAX_CONTEXT // 4]
        static = static[:MAX_CONTEXT - len(tail) - 2]
    return "\n\n".join(filter(None, [static, tail]))


# ---------- モデルの呼び出し ----------

def call(body: dict, key: str) -> dict:
    req = urllib.request.Request(API_URL, data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.load(r)
        except urllib.error.HTTPError as ex:
            msg = ex.read().decode("utf-8", "replace")[:500]
            if ex.code in (429, 500, 502, 503) and attempt < 2:
                time.sleep(3 * (attempt + 1))
                continue
            raise RuntimeError(f"OpenAI の API がエラーを返しました（{ex.code}）: {msg}") from None
        except (urllib.error.URLError, TimeoutError, http.client.HTTPException, ConnectionError) as ex:
            if attempt < 2:
                time.sleep(3)
                continue
            raise RuntimeError(f"AI に届きませんでした: {ex}") from None
    raise RuntimeError("AI に届きませんでした")


RELAY_BYTES = 450_000   # 入口は 600KB（UTF-8）を超える入力を受け付けない。余裕をみてここで収める


def _fit(items: list[dict], context_bytes: int) -> list[dict]:
    """中継の入力の上限に収める: 大きいときは、直近の数歩を残して古い道具の結果から短くする。"""
    size = lambda xs: len(json.dumps(xs, ensure_ascii=False).encode()) + context_bytes
    if size(items) <= RELAY_BYTES:
        return items
    for keep, cut in ((8, 800), (4, 300), (2, 120)):
        out = []
        for i, it in enumerate(items):
            if i < len(items) - keep and it.get("type") == "function_call_output" and len(it.get("output") or "") > cut:
                it = {**it, "output": it["output"][:cut] + "\n…（長いので省略。必要なら読み直す）"}
            out.append(it)
        if size(out) <= RELAY_BYTES:
            return out
    import agent_images
    for keep in (1, 0):   # それでも大きければ、古い画像から外す
        out = agent_images.drop_old(out, keep)
        if size(out) <= RELAY_BYTES:
            return out
    return out


def call_relay(conf: dict, turn: str, step: int, context: str, items: list[dict], *, speed: str = "default") -> dict:
    """DayShirube Cloud の入口に1歩を頼む（入口が枠の予約・清算と1依頼の上限を見る）。直接呼んだときと同じ形で返す。"""
    import cloud_link
    operation = "agent_step_fast" if speed == "fast" else "agent_step"
    try:
        r = cloud_link.ask_ai(conf, operation, items, turn=turn, step=step, context=context)
    except cloud_link.Unavailable:   # 一時的な失敗は1回だけ送り直す（新しい依頼の ID。前の予約は入口が解放する）
        time.sleep(3)
        r = cloud_link.ask_ai(conf, operation, items, turn=turn, step=step, context=context)
    u = r.get("usage") or {}
    return {"output": r.get("output") or [], "cost_usd": (u.get("cost_microusd") or 0) / 1e6,
            "usage": {"input_tokens": u.get("input_tokens", 0), "output_tokens": u.get("output_tokens", 0),
                      "input_tokens_details": {"cached_tokens": u.get("cached_tokens", 0)}}}


def _label(name: str, args: dict) -> tuple[str, str]:
    """チャットに出す道具の名前と中身（Claude と同じ名前にそろえる。ハーネスの見張りもこれを見る）。"""
    if name == "tasks":
        return "Bash", f"python3 tools/tasks.py {args.get('args', '')}"
    if name == "skill":
        return "Skill", str(args.get("name", ""))
    return {"read": "Read", "list": "Glob", "grep": "Grep", "edit": "Edit", "write": "Write", "run_tests": "試験の実行"}.get(name, name), \
        str(args.get("path") or args.get("pattern") or "、".join(map(str, args.get("files") or [])))


def _trim_old(items: list[dict], keep_from: int) -> list[dict]:
    """前のターンの道具の結果は短くする（会話が長くなっても指示とデータが入るように）。"""
    out = []
    for i, it in enumerate(items):
        if i < keep_from and it.get("type") == "function_call_output" and len(it.get("output") or "") > 800:
            it = {**it, "output": it["output"][:800] + "\n…（前のターンの結果。必要なら読み直す）"}
        out.append(it)
    return out


def run_turn(ws: Path, cwd: Path, session: dict, message: str, *, system: str = "", key: str, model: str = MODEL,
             language: str = "ja", web: bool = True, effort: str | None = None, rules: str = "core", on_event=emit,
             trace: list | None = None, relay: dict | None = None, approve=None, speed: str = "default",
             usage: dict | None = None, on_edit=None, tests=None) -> dict:
    """tests: code_tests.Desk.hook or the same through the server (code_tests.from_env). None: no tests in this turn."""
    box = Box(ws, cwd, approve)
    if tests and not relay and code_tests.suitable(box.ws, box.cwd):
        box.tests = ai_tests.Turn(box.cwd, tests, language,
                                  lambda names: on_event({"k": "tool", "name": "試験の実行", "text": "、".join(names)}))
        system = "\n\n".join(filter(None, [system, ai_tests.GUIDE]))
    items = session.setdefault("items", [])
    start = len(items)
    items.append({"role": "user", "content": message})
    inst = instructions(ws, system, language, rules, core=not relay, cwd=box.cwd)
    turn = str(uuid.uuid4())
    # 指示の前半（ルール・スキル）は会話をまたいで同じなので、同じ鍵で送ってキャッシュに乗せる
    import hashlib
    cache_key = "dsai-" + hashlib.sha256(inst[:inst.find("# 今\n")].encode()).hexdigest()[:24]
    tools = TOOLS + ([ai_tests.TOOL] if box.tests else []) + ([WEB] if web else [])

    def limit() -> int:
        return ai_tests.MAX_STEPS if box.tests and box.tests.changed() else MAX_STEPS

    if usage is None:
        usage = {}
    usage.update(input_tokens=0, cached_tokens=0, cache_write_tokens=0, output_tokens=0, calls=0, cost_usd=0.0)
    text, steps, repairs = "", 0, 0
    while steps < limit():
        steps += 1
        body = {"model": model, "instructions": inst, "input": _trim_old(items, start), "tools": tools, "store": False,
                "include": ["reasoning.encrypted_content"], "prompt_cache_key": cache_key}
        if effort:
            body["reasoning"] = {"effort": effort}
        try:
            if relay:
                resp = call_relay(relay, turn, steps, inst, _fit(body["input"], len(inst.encode())), speed=speed)
                usage["cost_usd"] += resp["cost_usd"]
            elif claude_api.is_claude(model):
                resp = claude_api.call(body)
            else:
                resp = call(body, key)
        except RuntimeError:
            if box.changed and not box.checked:   # 途中で止まっても、書き換えたデータは check → html → sync まで回す
                after_edit(box)
            raise
        u = resp.get("usage") or {}
        usage["calls"] += 1
        usage["input_tokens"] += int(u.get("input_tokens") or 0)
        details = u.get("input_tokens_details") or {}
        usage["cached_tokens"] += int(details.get("cached_tokens") or 0)
        usage["cache_write_tokens"] += int(details.get("cache_write_tokens") or details.get("cache_creation_tokens") or 0)
        usage["output_tokens"] += int(u.get("output_tokens") or 0)
        calls = []
        for it in resp.get("output") or []:
            items.append(it)
            if it.get("type") == "function_call":
                calls.append(it)
            elif it.get("type") == "message":
                text = "\n".join(c.get("text") or "" for c in it.get("content") or [] if c.get("type") == "output_text").strip() or text
            elif it.get("type") == "web_search_call":
                q = ((it.get("action") or {}).get("query") or "")
                on_event({"k": "tool", "name": "WebSearch", "text": q})
        if not calls:
            fail = after_edit(box) if box.changed and not box.checked else None
            if fail and steps < limit():   # check が落ちたら AI に直させる（1回の返事のうちに）
                on_event({"k": "toolerr", "text": "データのチェックで問題が見つかったので直します"})
                items.append({"role": "user", "content": f"[DayShirube] 書き換えのあとの tasks.py check が失敗しました。直してください。直したあとの返事は、本人の依頼への答え全体を"
                                                          f"書き直す（check を直したことは最後に一言だけ）:\n{fail}"})
                continue
            broken = box.syntax.broken() if repairs < MAX_REPAIRS and steps < limit() else {}
            if broken:   # do not let the turn end on a file that no longer parses
                repairs += 1
                on_event({"k": "toolerr", "text": "構文エラーが残っているので直します: " + "、".join(p.name for p in broken)})
                items.append({"role": "user", "content": "[DayShirube] 書き換えたファイルに構文エラーが残っています。直してください。直したあとの返事は、本人の依頼への答え全体を"
                                                          "書き直す（構文を直したことは最後に一言だけ）:\n" + _broken_list(box, broken)})
                continue
            if box.tests and steps < limit() and (failing := box.tests.finish()):
                on_event({"k": "toolerr", "text": "試験が落ちたので直します"})
                items.append({"role": "user", "content": "[DayShirube] 直したコードに関係する試験が落ちています。原因を直してください（試験を消したり緩めたりしない）。"
                                                          "直したあとの返事は、本人の依頼への答え全体を書き直す:\n" + failing})
                continue
            break
        for c in calls:
            try:
                args = json.loads(c.get("arguments") or "{}")
            except ValueError:
                args = {}
            name, shown = _label(c["name"], args)
            on_event({"k": "tool", "name": name, "text": shown})
            edits_before = len(box.edited_paths)
            out = box.run(c["name"], args)
            if on_edit and box.edited_paths[edits_before:]:
                on_edit(box.edited_paths[edits_before:])
            if trace is not None:   # 評価用: AI が見た道具の結果を採点役に渡す
                trace.append({"tool": name, "arg": shown, "out": out})
            if out.startswith("エラー:"):
                on_event({"k": "toolerr", "text": out[:300]})
            items.append({"type": "function_call_output", "call_id": c["call_id"], "output": out})
        if box.images:   # この歩で開いた画像を、道具の結果のあとにまとめて渡す（古い画像は文字の印に置き換える）
            import agent_images
            items.append(agent_images.message(box.images))
            box.images.clear()
            items[:] = agent_images.drop_old(items)
    else:
        text = text or "手順が長くなりすぎたので、ここで止めました。続けるなら「続けて」と送ってください。"
    if broken := box.syntax.broken():   # the user must hear about it even if the AI does not say so
        head = "構文エラーが残っています。このままでは動きません。" if language == "ja" else "These files still have syntax errors and will not run."
        text += f"\n\n> [!WARNING]\n> {head}\n" + "\n".join("> " + x for x in _broken_list(box, broken).splitlines())
    if box.tests:
        box.tests.finish()   # after the last repair, or when the steps ran out
        if line := box.tests.line():
            text += "\n\n" + line
    session["items"] = items
    return {"text": text, "usage": usage, "changed": box.changed, "steps": steps}


def _broken_list(box: Box, broken: dict[Path, str]) -> str:
    return "\n".join(f"- `{box.show(p)}`: {why}" for p, why in broken.items())


def after_edit(box: Box) -> str | None:
    """data/ を書き換えたら check → html → sync（Claude Code の PostToolUse フックと同じ役目）。失敗したら check の出力を返す。"""
    box.checked = True
    if not any(c.startswith("data/") for c in box.changed):
        return None
    out = box.tasks("check")
    if "（終了コード" in out:
        return out[-3000:]
    box.tasks("html")
    box.tasks("sync")
    return None


def cost_usd(model: str, u: dict) -> float:
    import codex_api
    tok = [u["input_tokens"] - u["cached_tokens"], u["output_tokens"], u["cached_tokens"], 0]
    c, _ = codex_api.cost({model: tok})
    return round(c, 6)


# ---------- 会話の保存 ----------

def _store(ws: Path, sid: str) -> Path:
    return ws / ".bridge" / "bridge_ai" / f"agent-{sid}.json"


def load_session(ws: Path, sid: str | None) -> dict:
    if sid:
        try:
            return json.loads(_store(ws, sid).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
    return {"id": sid or str(uuid.uuid4()), "created": dt.datetime.now().isoformat(timespec="seconds"), "items": []}


def save_session(ws: Path, s: dict) -> None:
    f = _store(ws, s["id"])
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(s, ensure_ascii=False), encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--workspace", required=True)
    ap.add_argument("--cwd")
    ap.add_argument("--session")
    ap.add_argument("--system", default="")
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--effort")
    ap.add_argument("--no-web", action="store_true")
    ap.add_argument("message", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    ws = Path(a.workspace)
    import codex_api
    key, _ = codex_api.openai_key(ws=ws)
    if not key:
        emit({"k": "done", "ok": False, "text": "OpenAI の API キーがありません"})
        return 1
    msg = " ".join(a.message[1:] if a.message[:1] == ["--"] else a.message).strip()
    s = load_session(ws, a.session)
    emit({"k": "init", "session": s["id"], "model": "DayShirube AI"})
    try:
        r = run_turn(ws, Path(a.cwd or ws), s, msg, system=a.system, key=key, model=a.model, web=not a.no_web, effort=a.effort,
                     language=os.environ.get("DAYSHIRUBE_REPLY_LANGUAGE", "ja"))
    except RuntimeError as ex:
        emit({"k": "done", "ok": False, "text": str(ex)[:500]})
        return 1
    save_session(ws, s)
    u = r["usage"]
    emit({"k": "text", "id": f"a{len(s['items'])}", "text": r["text"]},
         {"k": "done", "ok": True, "text": None, "usage": {"input_tokens": u["input_tokens"], "output_tokens": u["output_tokens"],
                                                          "cost_usd": cost_usd(a.model, u)}})
    return 0


if __name__ == "__main__":
    sys.exit(main())
