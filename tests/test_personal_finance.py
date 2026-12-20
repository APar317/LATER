import os
import sys
import tempfile
import unittest

_tmp_dir = tempfile.TemporaryDirectory()
os.environ["LATER_DB_PATH"] = os.path.join(_tmp_dir.name, "test_pf.db")

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app  # noqa: E402
from db import DB_PATH, init_db  # noqa: E402


class PersonalFinanceTest(unittest.TestCase):
    def setUp(self):
        if os.path.exists(DB_PATH):
            os.remove(DB_PATH)
        init_db()
        self.user_a = app.test_client()
        self.user_b = app.test_client()

        self.user_a.post(
            "/api/auth/register",
            json={"display_name": "Apar", "email": "apar.pf@test.local", "password": "password123"},
        )
        self.user_b.post(
            "/api/auth/register",
            json={"display_name": "Riya", "email": "riya.pf@test.local", "password": "password123"},
        )

    def test_expenses_budgets_alerts_income_goals_exports_and_isolation(self):
        # 1. Set budgets for 2026-12: Monthly = 20000, Food = 5000, Shopping = 4000, Transport = 1000
        b_res = self.user_a.put(
            "/api/personal/budgets",
            json={
                "month_key": "2026-12",
                "monthly_limit": 20000,
                "weekly_limit": 5000,
                "daily_target": 650,
                "category_budgets": {
                    "Food & Restaurants": 5000,
                    "Shopping": 4000,
                    "Transportation": 1000,
                },
            },
        )
        self.assertEqual(b_res.status_code, 200)

        # 2. Add expenses across last month (2026-11) and this month (2026-12)
        self.user_a.post(
            "/api/personal/expenses",
            json={
                "name": "Nov Shopping",
                "amount": 1000,
                "purchase_date": "2026-11-15",
                "category": "Shopping",
                "payment_method": "UPI",
            },
        )
        e_food = self.user_a.post(
            "/api/personal/expenses",
            json={
                "name": "Dinner at Cafe",
                "amount": 3800,  # 76% of 5000 -> warning alert!
                "purchase_date": "2026-12-10",
                "category": "Food & Restaurants",
                "payment_method": "UPI",
                "merchant_name": "Third Wave",
            },
        ).get_json()["expense"]

        self.user_a.post(
            "/api/personal/expenses",
            json={
                "name": "Winter Jacket",
                "amount": 1200,  # +20% vs Nov Shopping 1000!
                "purchase_date": "2026-12-11",
                "category": "Shopping",
                "payment_method": "Credit Card",
            },
        )

        self.user_a.post(
            "/api/personal/expenses",
            json={
                "name": "Cab & Metro",
                "amount": 1100,  # 110% of 1000 Transport -> exceeded!
                "purchase_date": "2026-12-11",
                "category": "Transportation",
                "payment_method": "Cash",
            },
        )

        # 3. Dashboard period check (month = 2026-12) -> total = 3800 + 1200 + 1100 = 6100 (NO double counting!)
        dash = self.user_a.get("/api/personal/dashboard?period=month&ref_date=2026-12-11").get_json()
        self.assertEqual(dash["summary"]["total_expenses"], 6100.0)
        self.assertEqual(dash["summary"]["monthly_budget"], 20000.0)
        self.assertEqual(dash["summary"]["remaining_budget"], 13900.0)
        self.assertEqual(dash["summary"]["total_transactions"], 3)

        # Verify today filter (2026-12-11 -> 1200 + 1100 = 2300)
        dash_today = self.user_a.get("/api/personal/dashboard?period=today&ref_date=2026-12-11").get_json()
        self.assertEqual(dash_today["summary"]["total_expenses"], 2300.0)

        # Verify budget alerts: Food warning (76%) and Transportation exceeded (110%)
        alerts = {a["scope"]: a for a in dash["budgets"]["alerts"]}
        self.assertEqual(alerts["Food & Restaurants"]["level"], "warning")
        self.assertEqual(alerts["Transportation"]["level"], "exceeded")

        # Verify Smart Insights generated accurately
        insight_msgs = " | ".join(i["message"] for i in dash["analytics"]["insights"])
        self.assertIn("Shopping expenses increased by 20.0%", insight_msgs)

        # 4. Edit & delete expenses + filtering & sorting
        self.user_a.patch(f"/api/personal/expenses/{e_food['id']}", json={"amount": 3500})
        hist = self.user_a.get("/api/personal/expenses?date=2026-12-10").get_json()
        self.assertEqual(hist["count"], 1)
        self.assertEqual(hist["expenses"][0]["amount"], 3500.0)

        # 5. Income vs Expenses
        self.user_a.post(
            "/api/personal/income",
            json={"source": "Salary", "amount": 25000, "date_received": "2026-12-01", "payment_method": "Bank Transfer"},
        )
        inc = self.user_a.get("/api/personal/income").get_json()
        self.assertEqual(inc["summary"]["total_income"], 25000.0)
        # Total all-time expenses = 1000 (Nov) + 3500 + 1200 + 1100 = 6800
        self.assertEqual(inc["summary"]["total_expenses"], 6800.0)
        self.assertEqual(inc["summary"]["remaining_balance"], 18200.0)

        # 6. Savings Goals stay separate from expenses!
        g_res = self.user_a.post(
            "/api/personal/goals",
            json={"title": "Buy a New Laptop", "target_amount": 60000, "initial_savings": 15000, "target_date": "2027-03-01"},
        ).get_json()
        gid = g_res["goals"][0]["id"]
        self.assertEqual(g_res["goals"][0]["remaining_amount"], 45000.0)

        g_res2 = self.user_a.post(
            f"/api/personal/goals/{gid}/contribute",
            json={"amount": 5000, "contribution_date": "2026-12-11"},
        ).get_json()
        self.assertEqual(g_res2["goals"][0]["current_savings"], 20000.0)

        # Confirm expenses did NOT increase after savings contribution!
        inc_after = self.user_a.get("/api/personal/income").get_json()
        self.assertEqual(inc_after["summary"]["total_expenses"], 6800.0)

        # 7. Exports: CSV, Excel (.xls), JSON
        csv_resp = self.user_a.get("/api/personal/export?format=csv&start_date=2026-12-01&end_date=2026-12-31")
        self.assertEqual(csv_resp.status_code, 200)
        self.assertIn("Dinner at Cafe", csv_resp.get_data(as_text=True))

        xls_resp = self.user_a.get("/api/personal/export?format=xls&start_date=2026-12-01&end_date=2026-12-31")
        self.assertEqual(xls_resp.status_code, 200)
        self.assertIn("Category Summary", xls_resp.get_data(as_text=True))

        # 8. Strict User Isolation: User B cannot see or delete User A's records!
        dash_b = self.user_b.get("/api/personal/dashboard?period=month&ref_date=2026-12-11").get_json()
        self.assertEqual(dash_b["summary"]["total_expenses"], 0.0)
        self.assertEqual(self.user_b.delete(f"/api/personal/expenses/{e_food['id']}").status_code, 403)
        self.assertEqual(self.user_b.delete(f"/api/personal/goals/{gid}").status_code, 403)


if __name__ == "__main__":
    unittest.main(verbosity=2)
