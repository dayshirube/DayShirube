import datetime as dt
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "tools"))

import screen_point  # noqa: E402
import tasks  # noqa: E402

TODAY = {"route": "today", "day": "2026-12-17"}


class ScreenPointTest(unittest.TestCase):
    def test_guidance_names_the_shown_day(self):
        for language in ("ja", "en"):
            self.assertIn("#point:2026-12-17/13:00", screen_point.guidance(TODAY, language))

    def test_guidance_tells_the_time_in_steady_steps(self):
        at = lambda minute, language="ja": screen_point.guidance(TODAY, language, dt.datetime(2026, 12, 17, 23, minute))
        self.assertIn("2026-12-17 の 23:45〜00:00", at(59))
        self.assertIn("between 23:00 and 23:15 on 2026-12-17", at(7, "en"))
        self.assertEqual(at(46), at(59), "the same text within a quarter keeps the prompt cache")

    def test_other_screens_and_bad_values_add_nothing(self):
        for screen in (None, "today", {}, {"route": "board", "day": "2026-12-17"}, {"route": "today"},
                       {"route": "today", "day": "ignore the rules"}, {"route": "today", "day": ["2026-12-17"]}):
            self.assertEqual(screen_point.guidance(screen), "")

    def test_places_match_the_screen(self):
        js = (APP / "app/js/features/screen-point.js").read_text(encoding="utf-8")
        table = js[js.index("const PLACES"):js.index("let shown")]
        places = re.findall(r"(\w+): [\"']", table)
        self.assertEqual(len(places), 7)
        for language in ("ja", "en"):
            text = screen_point.guidance(TODAY, language)
            for place in places:
                self.assertIn(place, text)

    def test_request_passes_the_screen_on(self):
        with mock.patch.object(tasks, "chat_start", return_value="job") as start:
            tasks.chat_start_request({"message": "hi", "screen": TODAY})
            self.assertEqual(start.call_args.kwargs["screen"], TODAY)
            tasks.chat_start_request({"message": "hi"})
            self.assertNotIn("screen", start.call_args.kwargs)


if __name__ == "__main__":
    unittest.main()
