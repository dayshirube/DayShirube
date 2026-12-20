"""Self-contained, searchable year index. No remote dependencies or file reads in the viewer."""
import base64
import csv
import hashlib
from html import escape
import json
from pathlib import Path
from string import Template

GROUPS = {
    "帳簿": ("試算表", "仕訳帳", "総勘定元帳", "証憑台帳"),
    "計算の根拠": ("固定資産台帳", "消費税設定", "家事按分ルール"),
    "変更と管理": ("仕訳履歴", "月締め履歴", "期首残高履歴", "帳簿点検記録", "事務処理規程"),
}
NOTES = {
    "試算表": "期首・当期・期末の貸借と仕訳の合計を検算済みです。末尾は合計行です。",
    "仕訳帳": "承認済みの仕訳です。仕訳IDで元帳・履歴と照合できます。",
    "証憑台帳": "無効分も含みます。原本の列は保管場所を示します。",
    "固定資産台帳": "差額は資産IDで照合した承認済み事業分から台帳の事業分を引いた額です。手動の仕訳は別途確認してください。",
    "消費税設定": "対象年の適用期間と設定の変更履歴です。登録番号は省略しています。",
    "家事按分ルール": "保存時の設定です。開始日未記録のルールは対象年に使ったか仕訳帳の按分根拠で確認してください。",
    "帳簿点検記録": "帳簿全体の点検記録です。対象年以外の確認を含みます。",
    "月締め履歴": "対象年の締め・解除の順に確認できます。記録がない月は表示されません。",
    "期首残高履歴": "繰越元の変更を含め、対象年までの履歴を表示します。",
    "事務処理規程": "出力時点の規程です。年度内の旧版は含みません。担当者名などの記載にご注意ください。",
}


def render(out, info):
    data, nav = [], []
    for label, names in GROUPS.items():
        nav.append("<h3>" + label + "</h3>")
        for name in names:
            path = out / (name + ".csv")
            with path.open(encoding="utf-8-sig", newline="") as f:
                header, *rows = csv.reader(f, strict=True)
            if any(len(row) != len(header) for row in rows):
                raise ValueError(name + "の列数が一致しません")
            nav.append(f'<button type="button" data-table="{len(data)}">{name}<small>{len(rows):,} 行</small></button>')
            data.append(dict(name=name, note=NOTES.get(name,""), header=header, rows=rows))
    if {t["name"] for t in data} != {p.stem for p in out.glob("*.csv")}:
        raise ValueError("目次と帳票の一覧が一致しません")
    payload = json.dumps(data, ensure_ascii=False, separators=(",",":")).replace("<", r"\u003c")
    folder = Path(__file__).parent
    script = (folder/"audit-view.js").read_text(encoding="utf-8")
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    template = Template((folder/"audit-view.html").read_text(encoding="utf-8"))
    links = ["manifest.json"] + [p.name for p in sorted(out.iterdir()) if p.suffix in (".pdf",".zip")]
    files = "".join(f'<a href="./{escape(name)}">{escape(name)}</a>' for name in links)
    warnings = "".join("<li>" + escape(w) + "</li>" for w in info["warnings"])
    page = template.substitute(year=info["year"], data=payload, script=script, digest=digest,
        nav="".join(nav), links=files, warnings=warnings, generation=escape(info["generation"]),
        approved=f'{info["approved"]:,}', pending=info["pending"], void=info["void"], evidence=f'{info["evidence"]:,}',
        originals="原本ZIPあり" if "証憑原本.zip" in links else "原本ZIPなし")
    (out / "index.html").write_text(page, encoding="utf-8")
    info["tables"] = {t["name"]:len(t["rows"]) for t in data}
    info["index"] = "index.html"
