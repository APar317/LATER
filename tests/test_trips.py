import os
import sys
import tempfile
import unittest

_tmp_dir = tempfile.TemporaryDirectory()
os.environ["LATER_DB_PATH"] = os.path.join(_tmp_dir.name, "test_trips.db")

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app  # noqa: E402
from db import DB_PATH, init_db  # noqa: E402


class TripsExpenseManagerTest(unittest.TestCase):
    def setUp(self):
        if os.path.exists(DB_PATH):
            os.remove(DB_PATH)
        init_db()
        self.apar = app.test_client()
        self.rahul = app.test_client()
        self.outsider = app.test_client()

        self.apar.post(
            "/api/auth/register",
            json={"display_name": "Apar", "email": "apar.trip@test.local", "password": "password123"},
        )
        self.rahul.post(
            "/api/auth/register",
            json={"display_name": "Rahul", "email": "rahul.trip@test.local", "password": "password123"},
        )
        self.outsider.post(
            "/api/auth/register",
            json={"display_name": "Outsider", "email": "out.trip@test.local", "password": "password123"},
        )

    def test_manali_4_friends_exact_example_and_settlements(self):
        # Create Manali Trip 2026 with Apar (creator), Rahul (registered by email), Aman & Priya (manual)
        r = self.apar.post(
            "/api/trips",
            json={
                "name": "Manali Trip 2026",
                "destination": "Manali",
                "start_date": "2026-12-15",
                "end_date": "2026-12-19",
                "currency": "INR",
                "participants": [
                    {"display_name": "Rahul", "email": "rahul.trip@test.local"},
                    {"display_name": "Aman"},
                    {"display_name": "Priya"},
                ],
            },
        )
        self.assertEqual(r.status_code, 201)
        ledger = r.get_json()
        tid = ledger["trip"]["id"]
        self.assertEqual(ledger["trip"]["duration_days"], 5)
        self.assertEqual(len(ledger["members"]), 4)

        by_name = {m["display_name"]: m["id"] for m in ledger["members"]}

        # Outsider is blocked (403)
        self.assertEqual(self.outsider.get(f"/api/trips/{tid}").status_code, 403)

        # Rahul (registered participant) CAN view the trip
        self.assertEqual(self.rahul.get(f"/api/trips/{tid}").status_code, 200)

        all_splits = [{"member_id": mid} for mid in by_name.values()]

        # Add the 4 expenses from Section E example (Total = 12,000)
        self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Hotel Booking",
                "amount": 8000,
                "paid_by_member_id": by_name["Apar"],
                "category": "Hotel / Accommodation",
                "expense_date": "2026-12-15",
                "split_method": "equal",
                "splits": all_splits,
            },
        )
        self.rahul.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Food Expense",
                "amount": 2000,
                "paid_by_member_id": by_name["Rahul"],
                "category": "Food & Restaurants",
                "expense_date": "2026-12-16",
                "split_method": "equal",
                "splits": all_splits,
            },
        )
        self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Fuel Expense",
                "amount": 1500,
                "paid_by_member_id": by_name["Aman"],
                "category": "Fuel",
                "expense_date": "2026-12-17",
                "split_method": "equal",
                "splits": all_splits,
            },
        )
        res = self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Shopping Expense",
                "amount": 500,
                "paid_by_member_id": by_name["Priya"],
                "category": "Shopping",
                "expense_date": "2026-12-18",
                "split_method": "equal",
                "splits": all_splits,
            },
        )
        self.assertEqual(res.status_code, 201)
        ledger = res.get_json()

        # Verify exact Section E net balances
        rep = {x["display_name"]: x for x in ledger["participant_reports"]}
        self.assertEqual(rep["Apar"]["raw_net_balance"], 5000.0)
        self.assertEqual(rep["Rahul"]["raw_net_balance"], -1000.0)
        self.assertEqual(rep["Aman"]["raw_net_balance"], -1500.0)
        self.assertEqual(rep["Priya"]["raw_net_balance"], -2500.0)

        # Minimum practical transactions: 3 transfers -> Apar
        self.assertEqual(len(ledger["pending_transfers"]), 3)

        # Mark trip completed -> must NOT auto-settle!
        comp = self.apar.patch(f"/api/trips/{tid}", json={"status": "completed"}).get_json()
        self.assertEqual(comp["trip"]["status"], "completed")
        self.assertFalse(comp["trip"]["is_all_settled"])
        self.assertEqual(comp["trip"]["settlement_status"], "Pending Settlements")

        # Partial settlement: Rahul pays 400 to Apar
        s1 = self.rahul.post(
            f"/api/trips/{tid}/settlements",
            json={"from_member_id": by_name["Rahul"], "to_member_id": by_name["Apar"], "amount": 400},
        ).get_json()
        sid1 = s1["recorded_settlements"][0]["id"]
        # Unconfirmed payment must NOT reduce outstanding balance yet!
        rep_unconf = {x["display_name"]: x for x in s1["participant_reports"]}
        self.assertEqual(rep_unconf["Rahul"]["remaining_net_balance"], -1000.0)

        # Rahul cannot confirm his own payment to Apar (403)
        self.assertEqual(self.rahul.post(f"/api/trips/{tid}/settlements/{sid1}/confirm").status_code, 403)

        # Apar confirms receipt -> Rahul now owes 600, Apar owed 4600
        s1_conf = self.apar.post(f"/api/trips/{tid}/settlements/{sid1}/confirm").get_json()
        rep_conf = {x["display_name"]: x for x in s1_conf["participant_reports"]}
        self.assertEqual(rep_conf["Rahul"]["remaining_net_balance"], -600.0)
        self.assertEqual(rep_conf["Apar"]["remaining_net_balance"], 4600.0)

        # Settle remaining balances (Rahul 600, Aman 1500, Priya 2500)
        for payer_name, amt in [("Rahul", 600), ("Aman", 1500), ("Priya", 2500)]:
            sr = self.apar.post(
                f"/api/trips/{tid}/settlements",
                json={"from_member_id": by_name[payer_name], "to_member_id": by_name["Apar"], "amount": amt},
            ).get_json()
            sid = sr["recorded_settlements"][0]["id"]
            final_ledger = self.apar.post(f"/api/trips/{tid}/settlements/{sid}/confirm").get_json()

        self.assertTrue(final_ledger["trip"]["is_all_settled"])
        self.assertEqual(final_ledger["trip"]["settlement_status"], "Settled")
        self.assertEqual(len(final_ledger["pending_transfers"]), 0)

    def test_custom_percentage_exclusion_edit_delete_and_rounding(self):
        # 3-person trip via invite link join + 2 manual friends -> total 5 participants test
        r = self.apar.post(
            "/api/trips",
            json={
                "name": "Goa 5 Friends",
                "destination": "Goa",
                "start_date": "2026-12-20",
                "end_date": "2026-12-22",
                "participants": [
                    {"display_name": "Karan"},
                    {"display_name": "Meera"},
                    {"display_name": "Kabir"},
                ],
            },
        )
        trip_data = r.get_json()
        tid = trip_data["trip"]["id"]
        code = trip_data["trip"]["invite_code"]

        # Rahul joins via invite code (now 5 participants!)
        j = self.rahul.post("/api/trips/join", json={"invite_code": code})
        self.assertEqual(j.status_code, 200)
        members = j.get_json()["members"]
        self.assertEqual(len(members), 5)
        by_name = {m["display_name"]: m["id"] for m in members}

        # 1. Equal split with indivisible amount (100 / 3 = 33.34 + 33.33 + 33.33) excluding 2 people
        r_eq = self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Cab for 3",
                "amount": 100,
                "paid_by_member_id": by_name["Apar"],
                "category": "Transportation",
                "expense_date": "2026-12-20",
                "split_method": "equal",
                "splits": [
                    {"member_id": by_name["Apar"]},
                    {"member_id": by_name["Rahul"]},
                    {"member_id": by_name["Karan"]},
                ],
            },
        )
        self.assertEqual(r_eq.status_code, 201)
        exp1 = r_eq.get_json()["expenses"][0]
        self.assertAlmostEqual(sum(s["share_amount"] for s in exp1["splits"]), 100.0, places=2)

        # 2. Custom split mismatch rejected (400)
        bad_custom = self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Bad Custom",
                "amount": 6000,
                "paid_by_member_id": by_name["Apar"],
                "category": "Other",
                "expense_date": "2026-12-20",
                "split_method": "custom",
                "splits": [
                    {"member_id": by_name["Apar"], "share_amount": 3000},
                    {"member_id": by_name["Rahul"], "share_amount": 2000},
                ],
            },
        )
        self.assertEqual(bad_custom.status_code, 400)

        # 3. Valid custom split (6000 across 4)
        good_custom = self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Villa Night",
                "amount": 6000,
                "paid_by_member_id": by_name["Rahul"],
                "category": "Hotel / Accommodation",
                "expense_date": "2026-12-21",
                "split_method": "custom",
                "splits": [
                    {"member_id": by_name["Apar"], "share_amount": 2000},
                    {"member_id": by_name["Rahul"], "share_amount": 1500},
                    {"member_id": by_name["Karan"], "share_amount": 1500},
                    {"member_id": by_name["Meera"], "share_amount": 1000},
                ],
            },
        )
        self.assertEqual(good_custom.status_code, 201)
        villa_id = good_custom.get_json()["expenses"][0]["id"]

        # 4. Percentage split validation (must equal 100%)
        bad_pct = self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Bad Pct",
                "amount": 1000,
                "paid_by_member_id": by_name["Apar"],
                "category": "Food & Restaurants",
                "expense_date": "2026-12-21",
                "split_method": "percentage",
                "splits": [
                    {"member_id": by_name["Apar"], "share_percentage": 50},
                    {"member_id": by_name["Rahul"], "share_percentage": 30},
                ],
            },
        )
        self.assertEqual(bad_pct.status_code, 400)

        good_pct = self.apar.post(
            f"/api/trips/{tid}/expenses",
            json={
                "title": "Dinner 40-30-20-10",
                "amount": 1000,
                "paid_by_member_id": by_name["Karan"],
                "category": "Food & Restaurants",
                "expense_date": "2026-12-21",
                "split_method": "percentage",
                "splits": [
                    {"member_id": by_name["Apar"], "share_percentage": 40},
                    {"member_id": by_name["Rahul"], "share_percentage": 30},
                    {"member_id": by_name["Karan"], "share_percentage": 20},
                    {"member_id": by_name["Meera"], "share_percentage": 10},
                ],
            },
        )
        self.assertEqual(good_pct.status_code, 201)

        # 5. Edit expense and verify recalculation
        edited = self.apar.patch(
            f"/api/trips/{tid}/expenses/{villa_id}",
            json={"amount": 4000, "split_method": "equal", "splits": [{"member_id": by_name["Apar"]}, {"member_id": by_name["Rahul"]}]},
        )
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(edited.get_json()["trip"]["total_expenses"], 5100.0)

        # 6. Delete expense and verify recalculation
        deleted = self.apar.delete(f"/api/trips/{tid}/expenses/{villa_id}")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.get_json()["trip"]["total_expenses"], 1100.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
