"""Tests during one turn of DayShirube AI (tools/bridge_ai_agent.py): when to run them, what the AI is told, what the person reads.

The result at the end of the reply is written here from what the tests printed, not by the AI.
"""
from __future__ import annotations

from pathlib import Path

import code_tests

MAX_REPAIRS = 2     # how many times one turn is sent back because tests fail
MAX_STEPS = 32      # a turn that changes code gets more steps than others: running tests uses some
CODE = {".py", ".js", ".cjs", ".mjs", ".ts", ".mts", ".cts", ".tsx", ".jsx"}
MAX_ORIGINAL = 1_000_000
TOOL = {"type": "function", "name": "run_tests",
        "description": "作業フォルダの試験を動かす（unittest・pytest・node --test・vitest・jest）。files は試験のファイルのパス。省くと、この依頼で直したコードに関係する試験を選ぶ。"
                       "外部への接続なし・書き込みは作業フォルダと一時フォルダだけ・2分まで。",
        "parameters": {"type": "object", "properties": {"files": {"type": "array", "items": {"type": "string"}}}}}
GUIDE = ("# 試験\n作業フォルダのコードを直したら、返事の前に run_tests で関係する試験を動かし、落ちたら原因を直す。試験を消したり緩めたりして合格にしない。"
         "頼まれた変更で古い試験の期待が合わなくなったときは、その試験を新しい動きに直す。古い試験を通すためだけに、古い動きを残す引数や分岐を足さない。"
         "「変更の前から」の失敗は、頼まれていなければ直さない。試験の件数と結果は DayShirube が返事の末尾に書くので、自分では書かない。")


class Turn:
    def __init__(self, folder: Path, ask, language: str = "ja", on_run=None):
        self.folder, self.ask, self.language = folder.resolve(), ask, language
        self.originals: dict[str, str | None] = {}
        self.on_run = on_run or (lambda names: None)   # told before tests the AI did not ask for
        self.edits = 0
        self.results: dict[str, tuple[int, dict]] = {}   # test file -> (edits made before it ran, row)
        self.stop: dict | None = None
        self.repairs = 0

    def opening(self, path: Path) -> None:
        """Call before each write."""
        if self.folder not in path.parents or path.suffix.lower() not in CODE:
            return
        self.edits += 1
        name = path.relative_to(self.folder).as_posix()
        if name in self.originals:
            return
        try:
            self.originals[name] = path.read_text(encoding="utf-8") if path.exists() else None
        except (OSError, ValueError):
            return

    def changed(self) -> bool:
        return bool(self.edits)

    def _related(self) -> list[str]:
        files = [self.folder / n for n in self.originals]
        return [t.relative_to(self.folder).as_posix() for t in code_tests.related(self.folder, [f for f in files if f.exists()])]

    def _run(self, names: list[str]) -> list[dict]:
        small = {n: t for n, t in self.originals.items() if len(t or "") <= MAX_ORIGINAL}
        answer = self.ask({"files": names, "originals": small})
        if "files" not in answer:
            self.stop = answer
            return []
        for row in answer["files"]:
            self.results[row["file"]] = (self.edits, row)
        return answer["files"]

    def tool(self, files: list[str] | None = None) -> str:
        names = []
        for f in files or []:
            p = Path(f)
            p = (p if p.is_absolute() else self.folder / p).resolve()
            if self.folder not in p.parents or not p.is_file() or not code_tests.is_test(p):
                raise ValueError(f"作業フォルダの中の試験のファイルではありません: {f}")
            names.append(p.relative_to(self.folder).as_posix())
        names = names[:code_tests.MAX_FILES] or self._related()
        if not names:
            return "関係する試験は見つかりませんでした。"
        if self.stop:
            return self.stop["say"]
        rows = self._run(names)
        return self.stop["say"] if self.stop else _for_ai(rows)

    def finish(self) -> str | None:
        """Run what is still unchecked. Returns what the AI has to repair, or None."""
        if not self.edits or self.stop:
            return None
        stale = [n for n in self._related() if self.results.get(n, (-1,))[0] != self.edits]
        if stale:
            self.on_run(stale)
            self._run(stale)
        bad = [row for _, row in self.results.values() if row["state"] in ("fail", "time")]
        if not bad or self.repairs >= MAX_REPAIRS:
            return None
        self.repairs += 1
        return _for_ai(bad)

    def line(self) -> str:
        """The result for the person, to put after the reply."""
        en = self.language != "ja"
        if not (self.edits or self.results or self.stop):   # nothing changed and nobody asked for tests
            return ""
        if self.stop:
            if en:
                why = {"refused": "you chose not to run tests in this folder", "unasked": "running tests in this folder has not been approved yet",
                       "sandbox": "this PC cannot restrict them safely"}.get(self.stop["stop"], "they could not be started")
                return f"Tests: not run ({why})"
            return f"試験: 動かしていません（{self.stop['say']}）"
        rows = [row for n, (_, row) in self.results.items() if (self.folder / n).is_file()]
        if not rows:
            if not code_tests.test_files(self.folder):
                return ""
            return "Tests: none found for this change" if en else "試験: 関係する試験は見つかりませんでした"
        passed, skipped = sum(r["passed"] for r in rows), sum(r["skipped"] for r in rows)
        bad = [r for r in rows if r["state"] == "fail"]
        parts = [f"{passed} passed" if en else f"{passed}件合格"]
        if bad:
            n = sum(len(r["failed"]) for r in bad)
            parts.append(f"{n} failed" if en else f"{n}件不合格")
        if skipped:
            parts.append(f"{skipped} skipped" if en else f"{skipped}件は省略")
        head = ("Tests: " + ", ".join(parts)) if en else "試験: " + "・".join(parts)
        notes = []
        for state, ja, eng in (("before", "この変更の前から落ちていた試験", "Failing before this change too"),
                               ("blocked", "この制限（外部への接続なしなど）では確かめられない試験", "Could not be checked under the restrictions (no network and so on)"),
                               ("time", "時間内に終わらなかった試験", "Did not finish in time")):
            if names := [f"`{r['file']}`" for r in rows if r["state"] == state]:
                notes.append(f"{eng if en else ja}: " + (", " if en else "、").join(names))
        if not bad and not any(r["state"] == "time" for r in rows):
            return "\n".join([head, *(f"- {x}" for x in notes)]) if notes else head
        failed = [f"`{r['file']}`: " + (", " if en else "、").join(r["failed"][:5]) + ("…" if len(r["failed"]) > 5 else "") for r in bad]
        return "\n".join([f"> [!WARNING]\n> {head}", *(f"> - {x}" for x in failed + notes)])


def _for_ai(rows: list[dict]) -> str:
    say = {"pass": "合格", "fail": "不合格", "before": "不合格（変更の前から。頼まれていなければ直さない）", "none": "試験が入っていません",
           "blocked": "この制限では確かめられない（コードの間違いとは限らない）", "time": "時間内に終わらなかった"}
    out = []
    for r in rows:
        out.append(f"{r['file']}: {say[r['state']]}（合格 {r['passed']}・不合格 {len(r['failed'])}・省略 {r['skipped']}）")
        if r["state"] in ("fail", "blocked", "time") and r["output"]:
            out.append(r["output"])
    return "\n".join(out)
