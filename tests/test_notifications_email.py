import os
import sys
import tempfile
import unittest

os.environ["LATER_DISABLE_SMTP"] = "1"
_tmp_dir = tempfile.TemporaryDirectory()
os.environ["LATER_DB_PATH"] = os.path.join(_tmp_dir.name, "test_notif.db")

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app  # noqa: E402
from db import DB_PATH, init_db  # noqa: E402


class NotificationsAndEmailTest(unittest.TestCase):
    def setUp(self):
        if os.path.exists(DB_PATH):
            os.remove(DB_PATH)
        init_db()
        self.apar = app.test_client()
        self.riya = app.test_client()

        r1 = self.apar.post(
            "/api/auth/register",
            json={"display_name": "Apar", "email": "apar.mail@test.local", "password": "password123", "wishlist_name": "Shared List"},
        )
        self.wid = r1.get_json()["active_wishlist_id"]

        self.riya.post(
            "/api/auth/register",
            json={"display_name": "Riya", "email": "riya.mail@test.local", "password": "password123", "wishlist_name": "Riya List"},
        )

    def test_html_email_invites_and_in_app_notifications(self):
        # 1. Wishlist HTML email invite to registered user Riya
        inv_wl = self.apar.post(f"/api/wishlists/{self.wid}/invite-email", json={"email": "riya.mail@test.local"})
        self.assertEqual(inv_wl.status_code, 201)
        self.assertEqual(inv_wl.get_json()["email_result"]["status"], "queued_no_smtp")

        # Riya sees wishlist invite notification
        n_riya = self.riya.get("/api/notifications").get_json()
        self.assertEqual(n_riya["unread_count"], 1)
        self.assertIn("Invited to", n_riya["notifications"][0]["title"])

        # Apar cannot mark Riya's notification as read (403)
        nid = n_riya["notifications"][0]["id"]
        self.assertEqual(self.apar.post(f"/api/notifications/{nid}/read").status_code, 403)

        # 2. Trip creation with Riya (registered) and Aman (non-registered email)
        t_res = self.apar.post(
            "/api/trips",
            json={
                "name": "Spiti Valley 2026",
                "destination": "Spiti",
                "start_date": "2026-12-20",
                "end_date": "2026-12-25",
                "participants": [
                    {"display_name": "Riya", "email": "riya.mail@test.local"},
                    {"display_name": "Aman", "email": "aman.guest@test.local"},
                ],
            },
        )
        self.assertEqual(t_res.status_code, 201)
        ledger = t_res.get_json()
        tid = ledger["trip"]["id"]
        members = {m["display_name"]: m["id"] for m in ledger["members"]}

        # Riya now has 2 unread notifications (wishlist invite + added to trip)
        n_riya2 = self.riya.get("/api/notifications").get_json()
        self.assertEqual(n_riya2["unread_count"], 2)
        self.assertEqual(n_riya2["notifications"][0]["type"], "trip_added")

        # Outbox has HTML emails for Riya & Aman
        outbox = self.apar.get("/api/emails/outbox").get_json()["emails"]
        self.assertGreaterEqual(len(outbox), 3)
        self.assertIn("LATER", outbox[0]["html_body"])
        self.assertIn("Spiti Valley 2026", outbox[0]["html_body"])

        # 3. Settlement Paid + Confirm notifies both parties
        self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Homestay",
                "amount": 3000,
                "paid_by_member_id": members["Apar"],
                "category": "Hotel / Accommodation",
                "expense_date": "2026-12-20",
                "split_method": "equal",
                "splits": [{"member_id": mid} for mid in members.values()],
            },
        )
        s_res = self.riya.post(
            f"/api/trips/{tid}/settlements",
            json={"from_member_id": members["Riya"], "to_member_id": members["Apar"], "amount": 1000},
        ).get_json()
        sid = s_res["recorded_settlements"][0]["id"]

        # Apar received settlement_paid notification
        n_apar = self.apar.get("/api/notifications").get_json()
        self.assertTrue(any(n["type"] == "settlement_paid" for n in n_apar["notifications"]))

        # Apar confirms -> Riya gets settlement_confirmed notification
        self.apar.post(f"/api/trips/{tid}/settlements/{sid}/confirm")
        n_riya3 = self.riya.get("/api/notifications").get_json()
        self.assertTrue(any(n["type"] == "settlement_confirmed" for n in n_riya3["notifications"]))

        # Mark all read works
        self.riya.post("/api/notifications/read-all")
        self.assertEqual(self.riya.get("/api/notifications").get_json()["unread_count"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
