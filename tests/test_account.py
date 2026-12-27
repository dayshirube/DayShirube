"""設定の「アカウント」（tools/account.py）の試し。入口とのやりとりは偽物に差し替える。"""
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import account
import cloud_link
import remote
import secrets_vault

PLANS = {"plans": [{"id": "free", "name": "無料", "price": 0, "features": []},
                   {"id": "ai", "name": "DayShirube AI", "price": 980, "features": []}], "billing": True, "test": True}


class AccountTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.ws = Path(folder.name)
        (self.ws / "data").mkdir()
        (self.ws / "data" / "profile.yaml").write_text("preferences:\n  cloud_url: https://cloud.example\n", encoding="utf-8")
        account.clear()
        self.addCleanup(account.clear)
        remote._BG["pairing"] = None
        self.addCleanup(lambda: remote._BG.update(pairing=None))
        patch.object(cloud_link, "plans", return_value=PLANS).start()
        self.addCleanup(patch.stopall)

    def link(self, expires=None):
        conf = {"url": "https://cloud.example", "token": "t" * 40, "user": "oid-1", "key_id": "a" * 32,
                "key_expires": expires or int(time.time()) + 3600}
        secrets_vault.action(self.ws / "data", {"action": "set", "name": cloud_link.SECRET, "value": json.dumps(conf)})

    def test_desktop_requires_matching_registration_and_explicit_consent(self):
        self.link()
        row = {"current": True, "id": "a" * 32, "expires": 1900000000}
        with patch.object(cloud_link, "_post", return_value={"devices": [{**row, "token": "ignored"}]}) as post:
            req = {"action": "desktop", "op": "devices", "connection": "another-pc"}
            for body in (req, {"action": "disconnect", "connection": "another-pc"},
                         {"action": "desktop", "op": "revoke"}, {"action": "desktop", "op": "agree"}):
                with self.assertRaises(ValueError):
                    account.action(self.ws, body)
            post.assert_not_called()
            req["connection"] = account._connection(cloud_link.load(self.ws))
            self.assertEqual(account.action(self.ws, req), {"devices": [row]})
            post.return_value = {"devices": [{**row, "id": "b" * 32}]}
            with self.assertRaises(ValueError):
                account.action(self.ws, req)

    def test_public_plans_only_reads_prices_even_with_a_linked_account(self):
        with (patch.object(cloud_link, "load", return_value={"url": "https://linked.example", "token": "private"}),
              patch.object(cloud_link, "me") as me, patch.object(cloud_link, "ai_usage") as usage):
            self.assertEqual(account.public_plans(self.ws), {"plans": PLANS["plans"], "test": True, "billing": True})
            cloud_link.plans.assert_called_once_with("https://linked.example")
            me.assert_not_called()
            usage.assert_not_called()

    def test_support_guest_history_survives_pairing_and_limits_forwarded_fields(self):
        with patch.object(cloud_link, "_post", side_effect=lambda *args, **kw: {"tickets": [], "identity": "owner"}) as post:
            req = {"action": "support", "op": "list", "token": "untrusted"}
            result = account.action(self.ws, req)
            self.assertFalse(result["account"])
            url, payload = post.call_args.args
            self.assertEqual((url, payload), ("https://cloud.example/support/app", {"op": "list"}))
            guest = post.call_args.kwargs["token"]
            self.assertRegex(guest, r"^guest\.[A-Za-z0-9_-]{32}$")
            self.assertNotIn(guest, str(result))
            self.link()
            result = account.action(self.ws, req)
            self.assertTrue(result["account"] and result["can_switch"])
            self.assertNotEqual(post.call_args.kwargs["token"], guest)
            self.assertFalse(account.action(self.ws, {**req, "scope": "guest"})["account"])
            self.assertEqual(post.call_args.kwargs["token"], guest)

    def test_trial_reads_current_shared_balance_without_exposing_costs(self):
        with patch.object(cloud_link, "ai_usage") as usage:
            self.assertEqual(account.trial_usage(self.ws), {"state": "unlinked"})
            usage.assert_not_called()
        self.link()
        initial = {"limit_microusd": 100, "remaining_microusd": 100, "reserved_microusd": 0,
                   "expires_at": None, "days": 30, "groups": {}}
        later = {**initial, "remaining_microusd": 35, "reserved_microusd": 50,
                 "expires_at": int(time.time()) + 3600, "groups": {"next_task": {"count": 2, "cost_microusd": 15}}}
        with patch.object(cloud_link, "_get", side_effect=[initial, later, {**later, "expires_at": 1}]) as get:
            self.assertIsNone(account.trial_usage(self.ws)["expires_at"])
            self.assertEqual(account.trial_usage(self.ws), {"state": "ready", "remaining_pct": 35, "reserved": True,
                             "groups": [{"purpose": "next", "count": 2}], "days": 30, "expires_at": later["expires_at"]})
            ended = account.trial_usage(self.ws)
            self.assertEqual((ended["state"], ended["remaining_pct"]), ("expired", 0))
            for call in get.call_args_list:
                self.assertEqual(call.args, ("https://cloud.example/api/ai/usage",))
                self.assertEqual(call.kwargs["token"], "t" * 40)

    def test_trial_closed_before_launch(self):
        self.link()
        closed = {"open": False, "limit_microusd": 0, "remaining_microusd": 0, "reserved_microusd": 0,
                  "expires_at": None, "days": 7, "groups": {}}
        with patch.object(cloud_link, "_get", return_value=closed):
            self.assertEqual(account.trial_usage(self.ws), {"state": "closed"})

    def test_trial_open_is_false_unless_the_cloud_accepts_trials(self):
        self.assertFalse(account.trial_open(self.ws))   # not linked
        self.link()
        for state, expected in (("ready", True), ("consent_required", True), ("expired", True), ("closed", False), ("unavailable", False)):
            account.clear()
            with self.subTest(state=state), patch.object(account, "trial_usage", return_value={"state": state}) as usage:
                self.assertEqual([account.trial_open(self.ws), account.trial_open(self.ws)], [expected, expected])
                usage.assert_called_once()

    def test_trial_open_does_not_wait_for_a_slow_cloud(self):
        self.link()
        account.clear()
        release, done = threading.Event(), threading.Event()

        def slow(_ws):
            release.wait(5)
            done.set()
            return {"state": "ready"}
        with patch.object(account, "trial_usage", side_effect=slow):
            started = time.monotonic()
            self.assertFalse(account.trial_open(self.ws, wait=0.05))
            self.assertLess(time.monotonic() - started, 2)
            release.set()
            self.assertTrue(done.wait(5))

    def test_trial_old_gateway_denial_and_failure(self):
        self.link()
        for status, reason, expected in ((401, "invalid_pc_key", "key_invalid"), (401, "ログインしてください", "unavailable"),
                                         (403, "invite_required", "not_invited"), (404, "", "unavailable"), (503, "", "unavailable")):
            data = io.BytesIO(json.dumps({"error": reason}).encode())
            error = urllib.error.HTTPError("https://cloud.example", status, "", {}, data)
            with self.subTest(status=status, reason=reason), patch.object(cloud_link, "ai_usage", side_effect=error):
                self.assertEqual(account.trial_usage(self.ws), {"state": expected})
        with patch.object(cloud_link, "ai_usage", return_value={}):
            self.assertEqual(account.trial_usage(self.ws), {"state": "unavailable"})

    def test_browser_links_use_the_matching_public_origin_only(self):
        for host, domain in (("bridge-dev-gateway.happydesert-a2ea0aa9", "dev.dayshirube.com"),
                             ("bridge-prod-gateway.calmcliff-db9080bf", "app.dayshirube.com")):
            raw = f"https://{host}.japaneast.azurecontainerapps.io"
            web = f"https://{domain}"
            conf = {"url": raw, "token": "fixture", "user": "fixture"}
            me = {"plan": "set", "ai": True, "active": True, "billing": True,
                  "allowance": {"included_microusd": 10, "included_remaining_microusd": 1,
                                "purchased_remaining_microusd": 0, "period_end": 1900000000},
                  "topup": {"price_jpy": 500, "credit_microusd": 1500000}}
            pend = {"url": raw, "verify_url": raw + "/link?code=12345678", "expires": time.time()+600, "code": "12345678"}
            with self.subTest(host=host), patch.object(cloud_link, "load", return_value=conf), \
                    patch.object(cloud_link, "me", return_value=me) as get_me, \
                    patch.object(remote, "get_pairing", return_value=pend), patch.object(account, "trial_open", return_value=False):
                state = account.status(self.ws)
                self.assertEqual(get_me.call_args.args[0]["url"], raw)
                self.assertEqual(state["cloud_url"], web)
                self.assertEqual(state["keys_url"], web + "/link/keys")
                self.assertEqual(state["billing_url"], web + "/billing")
                self.assertEqual(state["topup_url"], web + "/billing#ai-topup")
                self.assertEqual(state["pairing"]["verify_url"], web + "/link?code=12345678")
                self.assertEqual(cloud_link.link_url(pend, new=True), web + "/link?code=12345678&new=1")
                self.assertEqual(remote.mobile_connection(ws=self.ws)["cloud_url"], web)
                self.assertEqual(remote.status(self.ws)["cloud_url"], web)
                self.assertEqual(account.cloud_url(self.ws), raw)
                error = urllib.error.HTTPError(raw, 403, "", {}, io.BytesIO(b'{"error":"trial_consent_required"}'))
                with patch.object(cloud_link, "ai_usage", side_effect=error):
                    self.assertEqual(account.trial_usage(self.ws)["consent_url"], web + "/ai/trial/consent")
            for other in (raw + ".example", raw + ":8443", "https://cloud.example", "http://localhost:8765"):
                self.assertEqual(cloud_link.browser_url(other), other)

    def test_trial_consent_link_uses_connected_gateway(self):
        self.link()
        data = io.BytesIO(b'{"error":"trial_consent_required","consent_url":"https://elsewhere.example/"}')
        error = urllib.error.HTTPError("https://cloud.example", 403, "", {}, data)
        with patch.object(cloud_link, "ai_usage", side_effect=error):
            self.assertEqual(account.trial_usage(self.ws), {"state": "consent_required",
                             "consent_url": "https://cloud.example/ai/trial/consent"})

    def test_developer_byline_is_snapshotted_and_scoped_to_account(self):
        import packs
        import yaml
        name = '開発: "絵本"'
        body = {"action": "developer", "author": name, "author_icon": ""}
        self.assertEqual(account.action(self.ws, body)["account"]["developer"]["author"], name)
        pack = packs.new_pack(self.ws, "picture-books")
        self.assertEqual(yaml.safe_load((pack / "pack.yaml").read_text())["author"], name)
        self.link()
        with patch.object(cloud_link, "me", return_value={}):
            self.assertFalse(account.status(self.ws)["developer"])
            account.action(self.ws, dict(body, author="別の開発者"))
        self.assertEqual(packs.list_packs_in(pack, self.ws)["author"], name)
        with self.assertRaises(ValueError):
            account.action(self.ws, dict(body, author_icon="https://example.com/image"))

    def test_developer_page_fields_and_icon_sizes(self):
        import base64
        import struct
        import zlib
        import packs
        import yaml

        def png(side):
            raw = b"".join(b"\0" + b"\0\0\0" * side for _ in range(side))
            chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
            body = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
            return "data:image/png;base64," + base64.b64encode(body).decode()

        body = {"action": "developer", "author": "田中", "id": "tanaka-dev", "bio": "ひとこと", "links": ["https://example.com"],
                "author_icon": png(256), "public_icon": png(128), "pack_icon": png(64)}
        dev = account.action(self.ws, body)["account"]["developer"]
        self.assertEqual((dev["id"], dev["bio"], dev["links"]), ("tanaka-dev", "ひとこと", ["https://example.com"]))
        self.assertEqual(dev["author_icon"], body["author_icon"])
        meta = yaml.safe_load((packs.new_pack(self.ws, "my-board") / "pack.yaml").read_text())
        self.assertEqual((meta["author_id"], meta["author_icon"]), ("tanaka-dev", body["pack_icon"]), "packs get the small icon")
        for bad in ({"id": "Tanaka"}, {"links": ["http://example.com"]}, {"links": ["https://a.example"] * 2 + ["https://b.example", "https://c.example"]},
                    {"pack_icon": png(256)}, {"bio": "あ" * 161}):
            with self.assertRaises(ValueError, msg=bad):
                account.action(self.ws, dict(body, **bad))

    def test_not_linked_uses_configured_url_and_shows_plans(self):
        st = account.status(self.ws)
        self.assertFalse(st["linked"])
        self.assertEqual(st["cloud_url"], "https://cloud.example")
        self.assertEqual(st["billing_url"], "https://cloud.example/billing")
        self.assertEqual([p["id"] for p in st["plans"]], ["free", "ai"])
        self.assertTrue(st["test"])
        self.assertNotIn("token", json.dumps(st))

    def test_support_link_follows_gateway_capability(self):
        self.assertNotIn("support_url", account.status(self.ws))
        account.clear()
        with patch.object(cloud_link, "plans", return_value={**PLANS, "support_inbox": True}):
            self.assertEqual(account.status(self.ws)["support_url"], "https://cloud.example/support")

    def test_default_url_when_nothing_configured(self):
        (self.ws / "data" / "profile.yaml").write_text("preferences: {}\n", encoding="utf-8")
        self.assertEqual(account.cloud_url(self.ws), cloud_link.DEFAULT_URL)

    def test_cloud_invitation_is_separate_from_the_plan(self):
        self.link()
        for flag in (True, False, None):
            with patch.object(cloud_link, "me", return_value={"plan": "free", "cloud": False, "cloud_access": flag}):
                state = account.status(self.ws, refresh_plan=True)
                self.assertIs(state["cloud_access"], flag)
                self.assertFalse(state["plan"]["cloud"])

    def test_linked_reads_plan_once_and_hides_key(self):
        self.link()
        me = {"email": "alice@example.com", "plan": "ai", "plan_name": "DayShirube AI", "active": True, "status": "active",
              "period_end": 1_900_000_000, "ai": True, "cloud": False, "billing": True, "test": True,
              "billing_url": "https://cloud.example/billing", "keys_url": "https://cloud.example/link/keys"}
        with patch.object(cloud_link, "me", return_value=me) as call:
            st = account.status(self.ws)
            account.status(self.ws)   # 2回目は覚えている分を使う
        self.assertEqual(call.call_count, 1)
        self.assertEqual((st["email"], st["plan"]["plan"], st["key_id"]), ("alice@example.com", "ai", "a" * 8))
        self.assertNotIn("t" * 40, json.dumps(st))

    def test_where_the_account_started_is_passed_on_and_unknown_values_are_dropped(self):
        self.link()
        for given, shown in (("phone", "phone"), ("pc", "pc"), ("<b>", ""), (None, "")):
            account.clear()
            with self.subTest(given=given), patch.object(cloud_link, "me", return_value={"plan": "free", "signup": given}):
                self.assertEqual(account.status(self.ws)["signup"], shown)

    def test_check_after_checkout_bypasses_cached_free_plan(self):
        self.link()
        with patch.object(cloud_link, "me", side_effect=[{"plan": "free"}, {"plan": "ai", "ai": True}]) as me:
            self.assertEqual(account.status(self.ws)["plan"]["plan"], "free")
            self.assertEqual(account.status(self.ws, refresh_plan=True)["plan"]["plan"], "ai")
            self.assertEqual(account.status(self.ws)["plan"]["plan"], "ai")
            self.assertEqual(me.call_count, 2)

    def test_invalid_or_expired_key_and_unreachable_gateway(self):
        self.link(expires=int(time.time()) - 1)
        self.assertTrue(account.status(self.ws)["key_invalid"])
        account.clear()
        self.link()
        with patch.object(cloud_link, "me", side_effect=PermissionError("PC の鍵が無効です")):
            self.assertTrue(account.status(self.ws)["key_invalid"])
        account.clear()
        with patch.object(cloud_link, "me", side_effect=OSError("offline")):
            st = account.status(self.ws)
        self.assertFalse(st["key_invalid"])
        self.assertIn("入口に届きません", st["warning"])

    def test_paid_account_balance_and_offer_come_from_the_linked_gateway(self):
        self.link()
        balance = {"included_microusd": 5000000, "included_remaining_microusd": 400000,
                   "purchased_remaining_microusd": 1500000, "period_end": 1900000000}
        offer = {"price_jpy": 500, "credit_microusd": 1500000}
        me = {"plan": "set", "ai": True, "active": True, "billing": True, "allowance": balance, "topup": offer,
              "topup_url": "https://unrelated.example/checkout"}
        with patch.object(cloud_link, "me", return_value=me):
            st = account.status(self.ws)
        self.assertEqual(st["allowance"], balance)
        self.assertEqual(st["ai_usage_source"], "plan")
        for expiry, shown in ((1910000000, True), ("1910000000", False), (-1, False)):
            with self.subTest(expiry=expiry), patch.object(cloud_link, "me", return_value={
                    **me, "allowance": {**balance, "purchased_next_expiry": expiry}}):
                got = account.action(self.ws, {"action": "refresh"})["account"]["allowance"]
                self.assertEqual(got, {**balance, "purchased_next_expiry": expiry} if shown else balance)
        self.assertEqual(st["topup"], offer)
        self.assertEqual(st["topup_url"], "https://cloud.example/billing#ai-topup")
        tag = "b" * 24
        with patch.object(cloud_link, "me", return_value={**me, "desktop_account": 1, "account_tag": tag}):
            data = account.action(self.ws, {"action": "refresh"})["account"]
        self.assertEqual(data["billing_url"], "https://cloud.example/billing?account=" + tag)
        self.assertEqual(data["topup_url"], data["billing_url"] + "#ai-topup")
        self.assertEqual(data["close_url"], "https://cloud.example/account/delete?account=" + tag)
        for changes in ({"allowance": None}, {"allowance": {**balance, "included_remaining_microusd": -1}},
                        {"topup": {**offer, "price_jpy": True}}, {"ai": False}, {"billing": False}):
            with self.subTest(changes=changes), patch.object(cloud_link, "me", return_value={**me, **changes}):
                refreshed = account.action(self.ws, {"action": "refresh"})["account"]
                self.assertIsNone(refreshed["topup_url"])
                self.assertIsNone(refreshed["topup"])
                if "allowance" in changes:
                    self.assertIsNone(refreshed["allowance"])
                    self.assertEqual(refreshed["ai_usage_source"], "plan")

    def test_payment_pause_takes_precedence_over_allowance_and_trial(self):
        self.link()
        for status in ("incomplete", "past_due", "unpaid"):
            me = {"status": status, "ai": status == "past_due", "plan": "plus",
                  "allowance": {"included_microusd": 100, "included_remaining_microusd": 80,
                                "purchased_remaining_microusd": 20}}
            with self.subTest(status=status), patch.object(cloud_link, "me", return_value=me):
                st = account.action(self.ws, {"action": "refresh"})["account"]
                self.assertEqual(st["ai_usage_source"], "payment_required")
                for field in ("allowance", "topup", "topup_url"):
                    self.assertIsNone(st[field])

    def test_invited_ai_subscriber_uses_trial_on_gateway_without_plan_allowances(self):
        self.link()
        for me in ({"ai": True, "plan": "ai"}, {"ai": False, "plan": "free", "allowance": None}):
            with self.subTest(me=me), patch.object(cloud_link, "me", return_value=me):
                st = account.action(self.ws, {"action": "refresh"})["account"]
                self.assertEqual(st["ai_usage_source"], "trial")
                self.assertIsNone(st["allowance"])

    def test_connect_returns_url_with_code_and_poll_clears_cache(self):
        started = {"code": "12345678", "poll": "p", "verify_url": "https://cloud.example/link?code=12345678", "expires_in": 600, "url": "https://cloud.example"}
        with patch.object(cloud_link, "start_pairing", return_value=started) as start:
            r = account.action(self.ws, {"action": "connect"})
        start.assert_called_once_with("https://cloud.example")
        self.assertEqual(r["open"], "https://cloud.example/link?code=12345678")
        self.assertEqual(r["account"]["pairing"]["code"], "12345678")
        original_profile = (self.ws / "data/profile.yaml").read_text()
        account._CACHE["me"] = ("x", time.time() + 60, {})
        with patch.object(cloud_link, "poll_pairing", return_value="ok"), patch.object(remote, "ensure"):
            r = account.action(self.ws, {"action": "poll"})
        self.assertEqual((self.ws / "data/profile.yaml").read_text(), original_profile)
        self.assertEqual(r["result"], "ok")
        self.assertIsNone(r["account"]["pairing"])
        self.assertNotIn("me", account._CACHE)

    def test_browser_url_carries_the_code_and_new_user_flag(self):
        started = {"code": "12345678", "poll": "p", "verify_url": "https://cloud.example/link", "expires_in": 600, "url": "https://cloud.example"}
        with patch.object(cloud_link, "start_pairing", return_value=started):
            r = account.action(self.ws, {"action": "connect", "new": True})
        self.assertEqual(r["open"], "https://cloud.example/link?code=12345678&new=1")
        self.assertEqual(r["account"]["pairing"]["url"], "https://cloud.example")
        self.assertTrue(r["account"]["cloud_url"])
        with patch.object(cloud_link, "start_pairing", return_value={**started, "verify_url": None}):
            r = account.action(self.ws, {"action": "connect"})
        self.assertEqual(r["open"], "https://cloud.example/link?code=12345678")

    def test_busy_gateway_returns_wait_instead_of_error(self):
        err = urllib.error.HTTPError("https://cloud.example/link/start", 429, "busy", {"Retry-After": "42"}, io.BytesIO(b"{}"))
        with patch.object(cloud_link, "_post", side_effect=err):
            r = account.action(self.ws, {"action": "connect"})
        self.assertEqual(r["retry_after"], 42)
        self.assertIsNone(r["account"]["pairing"])

    def test_custom_gateway_is_remembered(self):
        started = {"code": "12345678", "poll": "p", "expires_in": 600, "url": "https://dev.example"}
        with patch.object(cloud_link, "start_pairing", return_value=started) as start:
            account.action(self.ws, {"action": "connect", "url": "https://dev.example/"})
        start.assert_called_once_with("https://dev.example/")
        account.action(self.ws, {"action": "cancel"})
        st = account.status(self.ws)
        self.assertEqual(st["cloud_url"], "https://dev.example")
        self.assertFalse(st["cloud_default"])

    def test_mobile_pairing_survives_serve_restart_and_turns_on_both_switches(self):
        started = {"code": "12345678", "poll": "p", "expires_in": 600, "url": "https://cloud.example"}
        with patch.object(cloud_link, "start_pairing", return_value=started):
            remote.action(self.ws, {"action": "cloud_start", "url": "https://cloud.example"})
        remote._BG["pairing"] = None   # serve が入れ替わってメモリが消えた
        with patch.object(cloud_link, "poll_pairing", return_value="ok"), patch.object(remote, "ensure") as ensure:
            r = remote.action(self.ws, {"action": "cloud_poll"})
        self.assertEqual(r["cloud_result"], "ok")
        ensure.assert_called()
        self.assertEqual(remote._prefs(self.ws), {"remote": True, "remote_cloud": True})
        self.assertIsNone(remote.get_pairing(self.ws))
        self.assertFalse((self.ws / ".bridge/remote/cloud_pair.json").exists())

    def test_expired_pairing_file_is_ignored(self):
        remote._set_pairing(self.ws, {"url": "https://cloud.example", "poll": "p", "code": "1", "verify_url": "v", "expires": time.time() - 1})
        remote._BG["pairing"] = None
        self.assertIsNone(remote.get_pairing(self.ws))
        self.assertIsNone(account.status(self.ws)["pairing"])

    def test_offline_plan_list_has_no_paid_prices(self):
        with patch.object(cloud_link, "plans", side_effect=OSError("offline")):
            st = account.status(self.ws)
        self.assertTrue(st["warning"])
        self.assertFalse(st["billing"])
        self.assertEqual([p["price"] for p in st["plans"]], [0, None, None, None])

    def test_unknown_action(self):
        with self.assertRaises(ValueError):
            account.action(self.ws, {"action": "nope"})


if __name__ == "__main__":
    unittest.main()
