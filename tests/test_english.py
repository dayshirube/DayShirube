"""英会話パック: 会話の1往復（記録しない）・終えたときの振り返りと表現帳・復習の間隔・動画・サマリ。AI の呼び出しは差し替える。"""
from datetime import date, timedelta
import io
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
import tasks

REVIEW = {"summary": "週末の話をした。", "good": ["質問を返せた"],
          "better": [{"said": "I go to Kyoto last week.", "natural": "I went to Kyoto last week.", "note": "過去のことは過去形"}],
          "phrases": [{"en": "It was a nice change of pace.", "ja": "いい気分転換になった", "example": "The trip was a nice change of pace."}]}


def day(offset=0):
    return (date.today() + timedelta(days=offset)).isoformat()


class English(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for target, value in (("ROOT", self.root), ("backup", lambda *a, **k: "")):
            p = patch.object(tasks, target, value)
            p.start()
            self.addCleanup(p.stop)
        self.calls = []

    def ai(self, reply):
        def fake(instructions, text, model):
            self.calls.append((instructions, text, model))
            return reply if isinstance(reply, str) else "```json\n" + json.dumps(reply) + "\n```"
        p = patch.object(tasks, "_en_ask", fake)
        p.start()
        self.addCleanup(p.stop)

    def test_talk_is_not_saved_and_uses_light_model(self):
        self.ai({"reply": "Hi! How was your weekend?", "ja": "やあ！週末はどうだった？", "hint": "It was great."})
        out = tasks.english_save({"action": "talk", "mode": "work", "topic": "定例の報告", "history": []})
        self.assertEqual(out["reply"], "Hi! How was your weekend?")
        self.assertEqual(out["hint"], "It was great.")
        self.assertFalse((self.root / "data" / "english.json").exists())
        instructions, text, model = self.calls[0]
        self.assertEqual(model, "haiku")
        self.assertIn("status update", instructions)
        self.assertIn("定例の報告", instructions)
        self.assertIn("Start the conversation", text)

    def test_talk_falls_back_to_plain_text(self):
        self.ai("Sure, tell me more about it.")
        out = tasks.english_save({"action": "talk", "history": [{"role": "me", "text": "I like hiking."}]})
        self.assertEqual(out["reply"], "Sure, tell me more about it.")
        self.assertIn("ME: I like hiking.", self.calls[0][1])

    def test_finish_saves_session_review_and_phrases_once(self):
        self.ai(REVIEW)
        turns = [{"role": "ai", "text": "How was your weekend?"}, {"role": "me", "text": "I go to Kyoto last week."}]
        out = tasks.english_save({"action": "finish", "mode": "chat", "minutes": 9.5, "turns": turns})
        self.assertEqual(out["added"], 1)
        self.assertEqual(self.calls[0][2], "sonnet")
        session = out["sessions"][0]
        self.assertEqual((session["date"], session["minutes"], session["review"]["better"][0]["natural"]),
                         (day(), 9.5, "I went to Kyoto last week."))
        phrase = out["phrases"][0]
        self.assertEqual((phrase["en"], phrase["recall"]["due"]), ("It was a nice change of pace.", day(1)))
        # 同じ表現は二度入らない（大文字小文字・句読点の違いも同じ）
        again = tasks.english_save({"action": "finish", "mode": "chat", "minutes": 3, "turns": turns})
        self.assertEqual((again["added"], len(again["phrases"]), len(again["sessions"])), (0, 1, 2))
        self.assertIn("It was a nice change of pace.", self.calls[1][0])   # 知っている表現として渡す
        with self.assertRaises(ValueError):
            tasks.english_save({"action": "phrase-add", "en": "it was a nice change of pace"})

    def test_finish_keeps_conversation_when_review_fails(self):
        self.ai("申し訳ありません")
        out = tasks.english_save({"action": "finish", "minutes": 2, "turns": [{"role": "me", "text": "Hello"}]})
        self.assertIn("振り返り", out["reviewError"])
        self.assertIsNone(out["sessions"][0]["review"])
        with self.assertRaises(ValueError):   # 自分が話していない会話は残さない
            tasks.english_save({"action": "finish", "minutes": 1, "turns": [{"role": "ai", "text": "Hi"}]})

    def test_review_runs_without_holding_the_lock(self):
        """振り返りの AI を待つ間も、ほかの保存（復習・表現の追加）は止まらない。"""
        import fcntl
        def fake(instructions, text, model):
            with (self.root / ".bridge" / "english.lock").open("a+b") as guard:
                fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)   # 鍵を持ったままなら BlockingIOError
                fcntl.flock(guard, fcntl.LOCK_UN)
            tasks.english_save({"action": "phrase-add", "en": f"Sounds good {len(self.calls)}."})   # 待つ間の別の保存
            self.calls.append(model)
            return json.dumps(REVIEW)
        with patch.object(tasks, "_en_ask", fake):
            out = tasks.english_save({"action": "finish", "minutes": 4, "turns": [{"role": "me", "text": "I go to Kyoto."}]})
            self.assertEqual((out["added"], len(out["phrases"])), (1, 2))   # 待つ間に足した表現も消えない
            self.assertEqual(out["sessions"][0]["review"]["summary"], REVIEW["summary"])
            again = tasks.english_save({"action": "review-again", "id": out["sessionId"]})
            self.assertEqual(again["sessionId"], out["sessionId"])

    def test_review_again_reports_errors_and_missing_session(self):
        self.ai("申し訳ありません")
        out = tasks.english_save({"action": "finish", "minutes": 2, "turns": [{"role": "me", "text": "Hello"}]})
        with self.assertRaises(ValueError):
            tasks.english_save({"action": "review-again", "id": out["sessionId"]})
        with self.assertRaises(ValueError):
            tasks.english_save({"action": "review-again", "id": "nope"})

    def test_practice_targets_go_into_talk_and_review(self):
        for en in ("old one", "fresh one", "due one", "learned one"):
            tasks.english_save({"action": "phrase-add", "en": en})
        raw = json.loads((self.root / "data" / "english.json").read_text())
        by = {p["en"]: p for p in raw["phrases"]}
        by["old one"]["addedOn"] = day(-30)
        by["due one"]["recall"]["due"] = day(-1)            # 期日が来たものが先
        by["learned one"]["recall"]["due"] = None           # 覚え終わったものは選ばない
        (self.root / "data" / "english.json").write_text(json.dumps(raw))
        picked = [t["en"] for t in tasks._en_pick_targets(tasks.english_get())]
        self.assertEqual(picked, ["due one", "fresh one", "old one"])

        self.ai({"reply": "Hi!", "ja": "やあ", "hint": ""})
        first = tasks.english_save({"action": "talk", "history": []})
        self.assertEqual([t["en"] for t in first["targets"]], picked)
        self.assertIn('"due one"', self.calls[-1][0])
        ids = [t["id"] for t in first["targets"]]
        later = tasks.english_save({"action": "talk", "targets": ids[:1] + ["gone"], "history": [{"role": "me", "text": "Hello"}]})
        self.assertNotIn("targets", later)
        self.assertIn('"due one"', self.calls[-1][0])
        self.assertNotIn('"fresh one"', self.calls[-1][0])
        off = tasks.english_save({"action": "talk", "practice": False, "history": []})
        self.assertEqual(off["targets"], [])
        self.assertNotIn("practicing", self.calls[-1][0])

        review = {**REVIEW, "better": [{**REVIEW["better"][0], "ja": "先週京都に行った"}], "used": ["Due one.", "made up"]}
        self.ai(review)
        out = tasks.english_save({"action": "finish", "minutes": 3, "targets": ids,
                                  "turns": [{"role": "me", "text": "That was the due one."}]})
        session = out["sessions"][0]
        self.assertEqual([t["en"] for t in session["targets"]], picked)
        self.assertEqual([t["used"] for t in session["review"]["targets"]], [True, False, False])
        self.assertIn('"fresh one"', self.calls[-1][0])
        self.assertEqual(session["review"]["better"][0]["ja"], "先週京都に行った")
        used = lambda state: {p["en"]: p.get("usedCount", 0) for p in state["phrases"]}
        self.assertEqual(used(out)["due one"], 1)
        again = tasks.english_save({"action": "review-again", "id": out["sessionId"]})
        self.assertEqual(used(again)["due one"], 1)   # 作り直しでは二度数えない

    def test_focus_from_repeated_corrections(self):
        self.assertIsNone(tasks.english_view()["focus"])
        def review(*kinds):
            return {**REVIEW, "better": [{"said": f"s{i}", "natural": f"n{i}", "note": "", "kind": k} for i, k in enumerate(kinds)]}
        me = [{"role": "me", "text": "Hi"}]
        self.ai(review("tense", "word_choice", "word_choice", "nonsense"))
        out = tasks.english_save({"action": "finish", "minutes": 3, "turns": me})
        self.assertIsNone(out["focus"])                          # 1回だけ・的を絞れない種類は選ばない
        self.assertEqual(out["sessions"][0]["review"]["better"][3]["kind"], "other")
        self.assertIn("tense", self.calls[-1][0])                # 種類の一覧を AI に渡す
        self.ai(review("article", "tense"))
        out = tasks.english_save({"action": "finish", "minutes": 3, "turns": me})
        self.assertEqual(out["sessions"][1]["focus"], None)      # この会話の前には、まだ無かった
        focus = out["focus"]
        self.assertEqual((focus["kind"], focus["count"], focus["sessions"], focus["example"]["natural"]), ("tense", 2, 2, "n1"))
        self.assertIn("時制", focus["label"])
        self.assertNotIn("focus", json.loads((self.root / "data" / "english.json").read_text()))   # 集計は保存しない
        self.ai({"reply": "Hi!", "ja": "", "hint": ""})
        tasks.english_save({"action": "talk", "history": []})
        self.assertIn("verb tense", self.calls[-1][0])           # 会話で練習の機会を作る
        self.assertIn("次に意識すること: 時制", tasks._en_summary(date.today())[0])
        self.ai(review())
        out = tasks.english_save({"action": "finish", "minutes": 3, "turns": me})
        self.assertEqual(out["sessions"][2]["focus"], "tense")   # 意識して話した会話

    def test_recall_steps_and_reset(self):
        state = tasks.english_save({"action": "phrase-add", "en": "Let me double-check.", "ja": "確認させて"})
        pid = state["phrases"][0]["id"]
        for expected in (3, 7, 21, 60):
            state = tasks.english_save({"action": "recall", "id": pid, "remembered": True})
            self.assertEqual(state["phrases"][0]["recall"]["due"], day(expected))
        state = tasks.english_save({"action": "recall", "id": pid, "remembered": True})
        self.assertIsNone(state["phrases"][0]["recall"]["due"])   # 最後まで覚えたらもう出さない
        state = tasks.english_save({"action": "recall", "id": pid, "remembered": False})
        self.assertEqual((state["phrases"][0]["recall"]["step"], state["phrases"][0]["recall"]["due"]), (0, day(1)))

    def test_videos_and_summary(self):
        self.assertEqual(tasks._en_summary(date.today()), [])
        state = tasks.english_save({"action": "video-add", "url": "https://www.ted.com/talks/x", "title": "A talk", "minutes": 12,
                                    "why": "仕事に効く"})
        vid = state["videoId"]
        self.assertEqual(state["videos"][0]["week"], tasks._en_monday())
        with self.assertRaises(ValueError):
            tasks.english_save({"action": "video-add", "url": "https://www.ted.com/talks/x", "title": "dup"})
        with self.assertRaises(ValueError):
            tasks.english_save({"action": "video-add", "url": "javascript:alert(1)", "title": "bad"})
        line = tasks._en_summary(date.today())[0]
        self.assertIn("未視聴の動画 1本", line)
        state = tasks.english_save({"action": "video-note", "id": vid, "summary": "要約",
                                    "phrases": [{"en": "move the needle", "ja": "大きな変化を生む"}]})
        self.assertEqual((state["videos"][0]["status"], state["videos"][0]["watchedOn"]), ("watched", day()))
        self.assertEqual(state["phrases"][0]["source"], "動画: A talk")
        self.assertNotIn("未視聴", tasks._en_summary(date.today())[0])

    def test_settings_validation(self):
        state = tasks.english_save({"action": "settings", "level": "B2", "goalMinutes": 15, "interests": "クラウド、料理"})
        self.assertEqual(state["settings"], {"level": "B2", "goalMinutes": 15, "interests": "クラウド、料理"})
        for bad in ({"level": "Z9"}, {"goalMinutes": 0}, {"goalMinutes": "10"}):
            with self.assertRaises(ValueError):
                tasks.english_save({"action": "settings", **bad})

    def test_cli_hides_transcripts_and_refuses_talk(self):
        self.ai(REVIEW)
        tasks.english_save({"action": "finish", "minutes": 5, "turns": [{"role": "me", "text": "Hi there"}]})
        with patch("sys.stdout", new=io.StringIO()) as out:
            self.assertEqual(tasks.english_cli(["tasks.py", "english"]), 0)
        self.assertEqual(json.loads(out.getvalue())["sessions"][0]["turns"], 1)
        with patch("sys.stdin", new=io.StringIO('{"action": "talk"}')), patch("sys.stderr", new=io.StringIO()):
            self.assertEqual(tasks.english_cli(["tasks.py", "english", "apply"]), 1)


if __name__ == "__main__":
    unittest.main()
