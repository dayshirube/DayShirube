"""Where DayShirube connects, and the switch that holds back the connections it makes by itself (Settings > Network).

- quiet() is `quiet_network: true` in data/local.yaml: this PC only, never synced. The file can be written before the
  first start.
- The switch stops the rows of the "auto" group. What the person presses and the services they linked keep working.
- ROWS is the list on the screen. tests/test_net_policy.py compares it with the hosts written in the source, so a new
  destination fails the test until it has a row here.
"""
from __future__ import annotations

from pathlib import Path

KEY = "quiet_network"
NOTE = "# 自動で行う外部との通信を控える（この PC だけ。画面の「設定 → 通信」）"

# Text is Japanese and translated on the screen (app/js/locales/settings-network.js).
# hosts: "" entries never appear; a host may start with "*.". `site` names a destination that differs for each person.
# terms: pages with the conditions of a service whose data DayShirube shows. Read them before adding a row.
# pack: shown only while that official pack is on. git: shown only in a git checkout.
ROWS = [
    # ---- auto: stopped by the switch
    {"group": "auto", "name": "アプリの更新の確認", "when": "起動時と6時間ごと", "hosts": ["api.github.com"], "send": ""},
    {"group": "auto", "name": "Claude Code と Codex の新しい版の確認", "when": "1日1回", "hosts": ["registry.npmjs.org"], "send": ""},
    {"group": "auto", "name": "ランチャーに登録したサイトのアイコン", "when": "アイコンが無いとき", "site": "登録したサイト", "hosts": [], "send": ""},
    {"group": "auto", "name": "パックの一覧と取り下げの確認", "when": "「パック」を開いたときと1日1回", "hosts": ["raw.githubusercontent.com"], "send": ""},
    {"group": "auto", "name": "風景に映す今の天気", "when": "「ブラウザ」を開いている間", "hosts": ["aviationweather.gov"], "send": "選んだ空港", "pack": "browser",
     "terms": ["https://www.weather.gov/disclaimer"]},
    {"group": "auto", "name": "ブラウザの音声認識", "when": "マイクを使ったとき", "site": "ブラウザの提供元（Chrome は Google）", "hosts": [], "send": "話した声"},
    {"group": "auto", "name": "本体の部品の脆弱性の確認", "when": "1日1回",
     "hosts": ["registry.npmjs.org", "api.osv.dev", "api.github.com", "raw.githubusercontent.com"], "send": "部品の名前と版", "git": True},
    # ---- press: only when the person uses it
    {"group": "press", "name": "パックの追加と更新", "hosts": ["api.github.com", "raw.githubusercontent.com", "codeload.github.com", "github.com"], "send": ""},
    {"group": "press", "name": "アプリの更新", "hosts": ["github.com", "*.githubusercontent.com"], "send": ""},
    {"group": "press", "name": "高精度の音声入力の準備", "hosts": ["huggingface.co", "*.hf.co", "github.com", "*.githubusercontent.com", "formulae.brew.sh", "ghcr.io"], "send": ""},
    {"group": "press", "name": "話している人を分ける準備", "hosts": ["github.com", "*.githubusercontent.com", "huggingface.co", "*.hf.co"], "send": ""},
    {"group": "press", "name": "ワードローブの「写真で仕上げる」の準備", "pack": "wardrobe",
     "hosts": ["github.com", "*.githubusercontent.com", "pypi.org", "files.pythonhosted.org", "huggingface.co", "*.hf.co"], "send": "",
     "terms": ["https://github.com/fashn-AI/fashn-vton-1.5/blob/main/LICENSE"]},
    {"group": "press", "name": "AI の道具を入れる・更新する",
     "hosts": ["claude.ai", "registry.npmjs.org", "api.github.com", "github.com", "antigravity.google", "nodejs.org"], "send": ""},
    {"group": "press", "name": "地図", "hosts": ["tile.openstreetmap.org"], "send": "見ている場所",
     "terms": ["https://operations.osmfoundation.org/policies/tiles/"]},
    {"group": "press", "name": "Web を開く・検索する", "site": "開いたサイト", "hosts": ["www.bing.com", "www.google.com"], "send": "検索の言葉"},
    {"group": "press", "name": "図のロゴ・記事やスライドの写真", "hosts": ["registry.npmjs.org", "*.wikimedia.org", "lucide.dev"], "send": "検索の言葉",
     "terms": ["https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia"]},
    {"group": "press", "name": "週間予報", "hosts": ["api.met.no", "www.jma.go.jp"], "send": "選んだ空港", "pack": "browser",
     "terms": ["https://api.met.no/doc/TermsOfService", "https://www.jma.go.jp/jma/kishou/info/coment.html"]},
    {"group": "press", "name": "エネルギーマップの公開データの取り込み", "pack": "energy-atlas",
     "hosts": ["api.worldbank.org", "data.un.org", "files.ember-energy.org", "policies.env.go.jp",
               "raw.githubusercontent.com", "www.e-stat.go.jp", "www.fit-portal.go.jp", "www.jepx.jp", "www.soumu.go.jp"],
     "send": "",
     "terms": ["https://www.jepx.jp/disclaimer/", "https://www.e-stat.go.jp/terms-of-use", "https://www.fit-portal.go.jp/Terms",
               "https://www.env.go.jp/mail.html", "https://data.un.org/Host.aspx?Content=UNdataUse"]},
    {"group": "press", "name": "漏えいの確認", "hosts": ["api.pwnedpasswords.com"], "send": "変換した値の先頭5文字（パスワードは送らない）", "pack": "passwords",
     "terms": ["https://haveibeenpwned.com/API/v3"]},
    # ---- link: only after the person connected the service
    {"group": "link", "name": "Claude", "hosts": ["api.anthropic.com", "claude.ai", "platform.claude.com"], "send": "依頼文と AI が読んだファイル"},
    {"group": "link", "name": "Codex / ChatGPT", "hosts": ["chatgpt.com", "auth.openai.com", "api.openai.com"], "send": "依頼文と AI が読んだファイル"},
    {"group": "link", "name": "Antigravity", "hosts": ["*.googleapis.com", "accounts.google.com"], "send": "依頼文と AI が読んだファイル"},
    {"group": "link", "name": "DayShirube のアカウント・スマホとの接続", "hosts": ["app.dayshirube.com", "*.servicebus.windows.net"], "send": "契約の状態とスマホの画面の内容"},
    {"group": "link", "name": "スマホへの通知", "hosts": ["fcm.googleapis.com", "*.push.apple.com", "*.push.services.mozilla.com", "*.notify.windows.com"], "send": "通知の内容（暗号化）"},
    {"group": "link", "name": "Google カレンダー", "hosts": ["accounts.google.com", "oauth2.googleapis.com", "openidconnect.googleapis.com", "www.googleapis.com"], "send": "予定と時間割"},
    {"group": "link", "name": "購読したカレンダー", "site": "登録したサイト", "hosts": [], "send": ""},
    {"group": "link", "name": "Slack", "hosts": ["slack.com", "*.slack.com"], "send": "bot の結果と返事"},
    {"group": "link", "name": "PC 間の同期", "site": "登録した Git の置き場", "hosts": [], "send": "ワークスペースのデータ"},
    {"group": "link", "name": "請求メールの取り込み", "hosts": ["gmail.googleapis.com", "oauth2.googleapis.com"], "send": "検索の言葉", "pack": "bookkeeping"},
    {"group": "link", "name": "Cloud の稼働と費用", "hosts": ["management.azure.com", "api.loganalytics.io", "login.microsoftonline.com"], "send": "調べる対象の名前", "pack": "cloud-costs"},
]


def quiet(ws: Path) -> bool:
    import pcsync
    return pcsync.local_conf(ws).get(KEY) is True


def set_quiet(ws: Path, on: bool) -> None:
    import pcsync
    import settings
    if not isinstance(on, bool):
        raise ValueError("オンかオフを指定してください")
    f = ws / "data" / "local.yaml"
    settings.set_top_scalar(f, KEY, on, NOTE)
    pcsync._MAP_CACHE.pop(str(f), None)   # two writes can share one timestamp


def rows(core: Path, enabled: list[dict]) -> list[dict]:
    """The rows for this PC. `enabled`: the packs that are on (packs.enabled_packs)."""
    from urllib.parse import urlsplit
    import pack_sources
    import yaml
    on = {p["id"] for p in enabled}
    git = (core / ".git").exists()
    out = [{k: v for k, v in r.items() if k not in ("pack", "git")} for r in ROWS
           if (not r.get("pack") or r["pack"] in on) and (not r.get("git") or git)]
    for p in enabled:   # hosts that a pack declares itself; a pack without the permission cannot connect
        try:
            manifest = yaml.safe_load((Path(p["dir"]) / "pack.yaml").read_text(encoding="utf-8")) or {}
            declared = manifest.get("network") or []
        except (OSError, ValueError, yaml.YAMLError):
            continue
        hosts = [h for u in declared if (h := urlsplit(str(u)).hostname)]
        if hosts:
            out.append({"group": "press", "name": p["name"], "hosts": list(dict.fromkeys(hosts)),
                        "send": "パックの説明を参照", "from_pack": True,
                        "terms": pack_sources.terms(manifest, set(hosts))})
    return out
