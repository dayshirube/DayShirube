"""資料本文に対する指摘、照合箇所、同じ版への複数の修正。"""
import hashlib
import re

from organizer_files import MARKDOWN, MAX_TEXT

FOCUS = {"redundancy", "fact", "contradiction", "structure", "diagram"}
DIAGRAM = re.compile(r"(?ims)^[ \t]{0,3}\x60{3}mermaid[ \t]*\r?\n(.+?)^[ \t]{0,3}\x60{3}[ \t]*\r?$")


def editorial_fields(path, spec, sources, text, locate, patch):
    focus = spec.get("focus")
    if not isinstance(focus, str) or focus not in FOCUS:
        raise ValueError("指摘の観点を指定してください")
    md = path.suffix.lower() in MARKDOWN
    mode = spec.get("mode", "edit" if md else "memo")
    if mode not in ("edit", "memo", "question") or (mode == "edit" and not md):
        raise ValueError("本文への適用は Markdown、PDF・Office は改訂メモとして登録してください")
    headline = text(spec.get("headline"), "指摘の見出し", 160)
    before = text(spec.get("before"), "該当する原文", 16000)
    after = spec.get("after")
    fields = {"focus": focus, "mode": mode, "headline": headline, "sources": sources}
    if focus == "fact" and mode != "question" and not sources:
        raise ValueError("事実の訂正には照合した出典が必要です。未確認なら question を使ってください")
    if focus == "contradiction" and not (spec.get("related") or sources):
        raise ValueError("矛盾するもう一方の記述か、照合した出典を指定してください")
    if md:
        body, match = locate(path, spec["revision"], before)
        fields["line"] = body.count(b"\n", 0, match.start()) + 1
        fields["base_bytes"] = len(body)
    else:
        fields["location"] = text(spec.get("location"), "ページ・スライド・シートなどの場所", 200)
    if spec.get("related"):
        related = text(spec["related"], "照合した別の一節", 8000)
        if related.strip() == before.strip():
            raise ValueError("矛盾の照合には異なる一節を指定してください")
        fields["related"] = related
        if md:
            _, other = locate(path, spec["revision"], related)
            if other.start() < match.end() and match.start() < other.end():
                raise ValueError("照合する二つの一節は、別々の場所を引用してください")
            fields["related_line"] = body.count(b"\n", 0, other.start()) + 1
    if mode == "edit":
        fields.update(patch(path, spec["revision"], before, after, allow_delete=True, located=(body, match)))
    else:
        fields.update(before=before, after=text(after, "改訂案または確認事項", 16000))
    blocks = DIAGRAM.findall(fields["after"])
    starts = re.findall(r"(?im)^[ \t]{0,3}\x60{3}mermaid[ \t]*\r?$", fields["after"])
    if ((focus == "diagram" and mode != "question" and not blocks)
            or len(starts) != len(blocks) or any(not safe_diagram(code) for code in blocks)):
        raise ValueError("図解案には、外部の操作や埋め込みを含まない Mermaid 図を付けてください")
    return fields


def safe_diagram(code):
    return bool(code.strip()) and not re.search(
        r"(?im)^\s*(?:click\b|link\s+\w+\s+https?:|---\s*$)|%%\s*\{|<\s*/?\s*[a-zA-Z]|(?:https?|data|javascript):", code)


def records_only(row):
    return row["kind"] in {"keep", "note"} or (row["kind"] == "editorial" and row["mode"] != "edit")


class ChangedPassage(ValueError):
    pass


def _transform(body, edits, reverse=False):
    """全ての位置は同じ提案時の原文に対するバイト位置。適用済みの差を順に補正する。"""
    parts, cursor, delta, previous_end = [], 0, 0, -1
    for row in sorted(edits, key=lambda r: r["start"]):
        start = row["start"]
        before, after = row["before"].encode(), row["after"].encode()
        if start < previous_end:
            raise ChangedPassage("適用済みの案と同じ一節を変更します。最新の本文で再診断してください")
        previous_end = start + len(before)
        offset = start + delta if reverse else start
        old, new = (after, before) if reverse else (before, after)
        if offset < cursor or body[offset:offset + len(old)] != old:
            raise ChangedPassage("資料の該当箇所が変わりました。最新の本文で再診断してください")
        parts.extend((body[cursor:offset], new))
        cursor = offset + len(old)
        delta += len(after) - len(before)
    return b"".join([*parts, body[cursor:]])


def editorial_result(path, row, others, reverse, recovering):
    """同じ原本の別々の指摘だけを合成する。外から加わった編集は全体のハッシュで検出する。"""
    siblings = [r for r in others if r["id"] != row["id"] and r["path"] == row["path"]
                and r["kind"] == "editorial" and r["mode"] == "edit" and r["revision"] == row["revision"]]
    if any(r["status"] in {"applying", "undoing"} for r in siblings):
        raise ValueError("この資料には処理途中の指摘があります。先にその操作を再開してください")
    active = [r for r in siblings if r["status"] == "applied"]
    affected = active + [row] if row["mode"] == "edit" else active
    before, after = (affected, active) if reverse else (active, affected)
    # 外部で大きな別ファイルに替わった場合も、承認済みの変更で説明できるサイズまでしか読まない。
    limit = row.get("base_bytes", MAX_TEXT) + sum(max(0, len(r["after"].encode()) - len(r["before"].encode())) for r in affected)
    with path.open("rb") as stream:
        body = stream.read(limit + 1)
    if len(body) > limit:
        raise ChangedPassage("資料が提案時から変わりました。最新の本文で再診断してください")
    for expected in ([before, after] if recovering else [before]):
        try:
            original = _transform(body, expected, reverse=True)
        except ChangedPassage:
            if recovering:
                continue
            raise
        if hashlib.sha256(original).hexdigest() != row["revision"]:
            continue
        if not reverse and expected is before:
            quotes = [row.get("related")]
            if row["mode"] != "edit":
                quotes.append(row["before"])
            if any(body.decode("utf-8").replace("\r\n", "\n").count(q.replace("\r\n", "\n")) != 1 for q in quotes if q):
                raise ChangedPassage("照合した一節が変わりました。最新の本文で再診断してください")
        return body, _transform(original, after) if row["mode"] == "edit" else body
    raise ChangedPassage("資料が提案時から変わりました。最新の本文で再診断してください")
