"""Local evidence and literal preflight checks."""
from test_work_job import Base
import decision_ledger
import work_support


class Support(Base):
    def test_current_decision_and_doc(self):
        decision_ledger.save(self.ws / "data", [
            dict(id="old", project="WEB", text="開始日は20日"),
            dict(id="new", project="WEB", task="WEB-1", text="開始日は18日", replaces=["old"]),
            dict(id="gone", project="WEB", text="開始日は19日", dropped=True),
            dict(id="other", project="ABC", text="開始日は17日")])
        reply = work_support.prepare(self.ws, {"id":"WEB"}, {"id":"WEB-1","title":"開始日"}, {"goal":"開始日を調べる"})
        self.assertEqual([r["ref"] for r in reply["refs"]], ["new","4"])
        self.assertEqual(reply["refs"][1]["path"], "data/docs/plan.md")
        self.assertFalse(reply["checks"])

    def test_old_table_after_correct_paragraph(self):
        rows = work_support.review("開始日は1月18日\n責任者", "開始日は1月18日\n| 開始日 | 1月20日 |")
        self.assertEqual((rows[0]["line"], rows[0]["missing"]), (2, ["18"]))
        self.assertTrue(all(row["uncertain"] for row in rows))
        self.assertIsNone(rows[1]["line"])
