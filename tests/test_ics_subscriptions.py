"""Calendar parsing, cache replacement and network isolation for ICS subscriptions."""
import datetime as dt
import json
from pathlib import Path
import socket
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import ics_calendar
import ics_subscriptions

CALENDAR = r"""BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:recurring
DTSTART;TZID=Tokyo Standard Time:20261207T093000
DTEND;TZID=Tokyo Standard Time:20261207T103000
RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=MO,TU
EXDATE;TZID=Tokyo Standard Time:20261208T093000
SUMMARY:Weekly\, project
  review
END:VEVENT
BEGIN:VEVENT
UID:recurring
RECURRENCE-ID;TZID=Tokyo Standard Time:20261214T093000
DTSTART:20261214T040000Z
DURATION:PT45M
SUMMARY:Moved meeting
END:VEVENT
BEGIN:VEVENT
UID:recurring
RECURRENCE-ID;TZID=Tokyo Standard Time:20261215T093000
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:all-day
DTSTART;VALUE=DATE:20261207
DTEND;VALUE=DATE:20261209
SUMMARY:Trip
END:VEVENT
END:VCALENDAR
"""


class IcsCalendarTest(unittest.TestCase):
    def test_recurring_exceptions_windows_zone_and_all_day(self):
        first, stop = dt.date(2026, 12, 7), dt.date(2026, 12, 16)
        days, skipped = ics_calendar.read_range(CALENDAR, first, stop, ics_calendar.timezone("Asia/Tokyo"))
        self.assertEqual(skipped, 0)
        self.assertCountEqual([row["title"] for row in days["2026-12-07"]], ["Weekly, project review", "Trip"])
        self.assertEqual(days["2026-12-08"], [{"title": "Trip", "start": "", "end": ""}])
        self.assertEqual(days["2026-12-14"], [{"title": "Moved meeting", "start": "13:00", "end": "13:45"}])
        self.assertNotIn("2026-12-15", days)

    def test_unsupported_recurrence_is_reported(self):
        data = CALENDAR.replace("FREQ=WEEKLY;COUNT=4;BYDAY=MO,TU", "FREQ=MONTHLY;BYDAY=2MO")
        _, skipped = ics_calendar.read_range(data, dt.date(2026, 12, 7), dt.date(2026, 12, 16), dt.timezone.utc)
        self.assertEqual(skipped, 1)

    def test_count_respected_when_display_range_starts_later(self):
        days, skipped = ics_calendar.read_range(
            CALENDAR, dt.date(2026, 12, 19), dt.date(2026, 12, 27), dt.timezone.utc)
        self.assertEqual((days, skipped), ({}, 0))


class SubscriptionsTest(unittest.TestCase):
    def test_registration_refresh_failure_and_removal_keep_url_private(self):
        with TemporaryDirectory() as tmp:
            store = ics_subscriptions.Subscriptions(Path(tmp))
            url = "webcal://example.test/calendar.ics?private_token=abc"
            with patch.object(ics_subscriptions, "download", return_value=CALENDAR) as fetch:
                state = store.change({"action": "add", "url": url, "name": "Team"})
            fetch.assert_called_once_with("https://example.test/calendar.ics?private_token=abc")
            ident = state["feeds"][0]["id"]
            self.assertNotIn("private_token", json.dumps(state))
            with patch.object(ics_subscriptions, "download", side_effect=OSError(url)):
                failed = store.change({"action": "refresh", "id": ident})
            self.assertNotIn("private_token", json.dumps(failed))
            self.assertTrue(failed["feeds"][0]["error"])
            self.assertIn("2026-12-07", store.view("2026-12-07", "2026-12-09", "Asia/Tokyo")["days"])
            self.assertEqual(store.change({"action": "remove", "id": ident}), {"feeds": []})
            self.assertEqual(store.view("2026-12-07", "2026-12-09", "Asia/Tokyo")["days"], {})

    def test_failed_registration_does_not_persist_url(self):
        with TemporaryDirectory() as tmp:
            store = ics_subscriptions.Subscriptions(Path(tmp))
            with patch.object(ics_subscriptions, "download", return_value="<html/>"):
                with self.assertRaises(ValueError):
                    store.change({"action": "add", "name": "Invalid", "url": "https://example.test/a"})
            self.assertFalse(store.path.exists())

    def test_private_addresses_and_non_https_urls_are_rejected(self):
        for url in ("http://example.test", "https://name:pass@example.com/a", "https://example.test:1234"):
            with self.assertRaises(ValueError):
                ics_subscriptions._url(url)
        for ip in ("127.0.0.1", "100.64.0.1", "169.254.0.1", "192.168.1.1", "::ffff:127.0.0.1"):
            info = (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (ip, 443))
            with patch.object(socket, "getaddrinfo", return_value=[info]):
                with self.assertRaises(ValueError):
                    ics_subscriptions._public_addresses("example.test")
