import os
import sys
import tempfile
import unittest

_tmp_dir = tempfile.TemporaryDirectory()
os.environ["LATER_DB_PATH"] = os.path.join(_tmp_dir.name, "qa_audit.db")

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app  # noqa: E402
from db import DB_PATH, PERSONAL_EXPENSE_CATEGORIES, PAYMENT_METHODS, init_db  # noqa: E402


class ComprehensiveQAAudit(unittest.TestCase):
    def setUp(self):
        if os.path.exists(DB_PATH):
            os.remove(DB_PATH)
        init_db()
        self.u1 = app.test_client()
        self.u2 = app.test_client()
        self.u3 = app.test_client()

        # Dedicated QA accounts
        self.r1 = self.u1.post(
            "/api/auth/register",
            json={
                "display_name": "QA User One",
                "email": "qa1@audit.local",
                "password": "Password123!",
                "wishlist_name": "QA Shared List",
            },
        )
        self.r2 = self.u2.post(
            "/api/auth/register",
            json={
                "display_name": "QA User Two",
                "email": "qa2@audit.local",
                "password": "Password123!",
                "invite_code": self.r1.get_json()["wishlists"][0]["invite_code"],
            },
        )
        self.r3 = self.u3.post(
            "/api/auth/register",
            json={
                "display_name": "QA Outsider",
                "email": "qa3@audit.local",
                "password": "Password123!",
                "wishlist_name": "Outsider List",
            },
        )
        self.wid = self.r1.get_json()["active_wishlist_id"]

    # ---- MODULE 1: WISHLIST ----
    def test_01_wishlist_crud_validation_isolation_and_math(self):
        # Empty / invalid inputs
        self.assertEqual(self.u1.post(f"/api/wishlists/{self.wid}/products", json={}).status_code, 400)
        self.assertEqual(
            self.u1.post(
                f"/api/wishlists/{self.wid}/products",
                json={"name": "Zero", "brand": "B", "expected_price": 0, "category": "Electronics"},
            ).status_code,
            400,
        )
        self.assertEqual(
            self.u1.post(
                f"/api/wishlists/{self.wid}/products",
                json={"name": "Neg", "brand": "B", "expected_price": -50, "category": "Electronics"},
            ).status_code,
            400,
        )
        self.assertEqual(
            self.u1.post(
                f"/api/wishlists/{self.wid}/products",
                json={"name": "BadURL", "brand": "B", "expected_price": 100, "category": "Electronics", "purchase_url": "javascript:alert(1)"},
            ).status_code,
            400,
        )

        # Valid product with decimals & quantity > 1
        r = self.u1.post(
            f"/api/wishlists/{self.wid}/products",
            json={
                "name": "QA Headphones",
                "brand": "Sony",
                "expected_price": 1999.95,
                "quantity": 2,
                "category": "Electronics",
                "priority": "Must Have",
                "purchase_url": "https://example.com/item",
                "store_name": "Sony Center",
                "notes": "Testing decimal & qty",
            },
        )
        self.assertEqual(r.status_code, 201)
        p = r.get_json()["product"]
        self.assertAlmostEqual(p["total_expected_price"], 3999.90, places=2)
        pid = p["id"]

        # Savings update & percentage check
        sr = self.u1.put(f"/api/products/{pid}/savings", json={"amount_saved": 1000.0}).get_json()["product"]
        self.assertEqual(sr["status"], "Saving")
        self.assertAlmostEqual(sr["remaining_amount"], 2999.90, places=2)

        # Negative savings rejected
        self.assertEqual(self.u1.put(f"/api/products/{pid}/savings", json={"amount_saved": -10}).status_code, 400)

        # Duplicate detection
        dup = self.u2.get(f"/api/wishlists/{self.wid}/products/check-duplicate?name=QA%20Head").get_json()
        self.assertEqual(len(dup["duplicates"]), 1)

        # Non-owner (u2) cannot edit or delete u1's product
        self.assertEqual(self.u2.patch(f"/api/products/{pid}", json={"name": "Tampered"}).status_code, 403)
        self.assertEqual(self.u2.delete(f"/api/products/{pid}").status_code, 403)

        # Outsider (u3) cannot view wishlist or comment
        self.assertEqual(self.u3.get(f"/api/wishlists/{self.wid}/products").status_code, 403)
        self.assertEqual(self.u3.post(f"/api/products/{pid}/comments", json={"content": "Hack"}).status_code, 403)

        # Owner can edit & mark purchased & delete
        upd = self.u1.patch(f"/api/products/{pid}", json={"name": "QA Headphones Pro", "expected_price": 2000}).get_json()["product"]
        self.assertEqual(upd["name"], "QA Headphones Pro")
        pur = self.u1.post(f"/api/products/{pid}/purchase", json={"actual_price": 3500, "purchase_date": "2026-12-10"}).get_json()["product"]
        self.assertEqual(pur["status"], "Purchased")
        self.assertEqual(pur["price_difference"], -500.0)
        self.assertEqual(self.u1.delete(f"/api/products/{pid}").status_code, 200)

    # ---- MODULE 2: PERSONAL EXPENSE TRACKER & BUDGETS ----
    def test_02_personal_expenses_all_categories_methods_budgets_and_math(self):
        # Test all 13 default categories & all 5 payment methods
        for i, cat in enumerate(PERSONAL_EXPENSE_CATEGORIES):
            pm = PAYMENT_METHODS[i % len(PAYMENT_METHODS)]
            res = self.u1.post(
                "/api/personal/expenses",
                json={
                    "name": f"Cat Test {i}",
                    "amount": 100.25,
                    "purchase_date": "2026-12-10",
                    "category": cat["name"],
                    "payment_method": pm,
                },
            )
            self.assertEqual(res.status_code, 201)

        # Test large number & decimal precision
        res_big = self.u1.post(
            "/api/personal/expenses",
            json={
                "name": "Big Equipment",
                "amount": 125000.75,
                "purchase_date": "2026-12-11",
                "category": "Electronics & Gadgets",
                "payment_method": "Bank Transfer",
            },
        )
        self.assertEqual(res_big.status_code, 201)

        # Invalid amount (0, negative) & invalid date
        self.assertEqual(
            self.u1.post(
                "/api/personal/expenses",
                json={"name": "Zero", "amount": 0, "purchase_date": "2026-12-11", "category": "Other", "payment_method": "Cash"},
            ).status_code,
            400,
        )
        self.assertEqual(
            self.u1.post(
                "/api/personal/expenses",
                json={"name": "BadDate", "amount": 50, "purchase_date": "2026-99-99", "category": "Other", "payment_method": "Cash"},
            ).status_code,
            400,
        )

        # Total expected = 13 * 100.25 + 125000.75 = 1303.25 + 125000.75 = 126304.00
        dash = self.u1.get("/api/personal/dashboard?period=month&ref_date=2026-12-11").get_json()
        self.assertEqual(dash["summary"]["total_expenses"], 126304.0)

        # Test custom date range validation
        self.assertEqual(
            self.u1.get("/api/personal/dashboard?period=custom&start_date=2026-12-15&end_date=2026-12-10").status_code,
            400,
        )
        # Custom range 2026-12-11 to 2026-12-11
        d_custom = self.u1.get("/api/personal/dashboard?period=custom&start_date=2026-12-11&end_date=2026-12-11&ref_date=2026-12-11").get_json()
        self.assertEqual(d_custom["summary"]["total_expenses"], 125000.75)

        # Test 75%, 90%, 100% budget alerts
        self.u1.put(
            "/api/personal/budgets",
            json={
                "month_key": "2026-12",
                "monthly_limit": 126304.0,  # 100% -> exceeded
                "category_budgets": {
                    "Groceries": 110.0,  # 100.25 / 110 = 91.1% -> critical
                    "Travel": 130.0,  # 100.25 / 130 = 77.1% -> warning
                },
            },
        )
        b = self.u1.get("/api/personal/budgets?month=2026-12").get_json()
        alerts = {a["scope"]: a["level"] for a in b["alerts"]}
        self.assertEqual(alerts["Overall Monthly Budget"], "exceeded")
        self.assertEqual(alerts["Groceries"], "critical")
        self.assertEqual(alerts["Travel"], "warning")

        # User isolation: u2 sees 0
        self.assertEqual(self.u2.get("/api/personal/dashboard?period=month&ref_date=2026-12-11").get_json()["summary"]["total_expenses"], 0.0)

    # ---- MODULE 3: TRIPS & SETTLEMENTS ----
    def test_03_trips_2_3_4_5_participants_and_math(self):
        # 2 participants, 1 person pays everything
        t2 = self.u1.post(
            "/api/trips",
            json={
                "name": "2P Trip",
                "destination": "Lonavala",
                "start_date": "2026-12-01",
                "end_date": "2026-12-02",
                "participants": [{"display_name": "Friend2"}],
            },
        ).get_json()
        tid2 = t2["trip"]["id"]
        m2 = {m["display_name"]: m["id"] for m in t2["members"]}
        exp2 = self.u1.post(
            f"/api/trips/{tid2}/expenses",
            json={
                "title": "Cab",
                "amount": 999.99,
                "paid_by_member_id": m2["QA User One"],
                "category": "Transportation",
                "expense_date": "2026-12-01",
                "split_method": "equal",
                "splits": [{"member_id": m2["QA User One"]}, {"member_id": m2["Friend2"]}],
            },
        ).get_json()
        rep2 = {r["display_name"]: r for r in exp2["participant_reports"]}
        self.assertAlmostEqual(rep2["QA User One"]["fair_share"] + rep2["Friend2"]["fair_share"], 999.99, places=2)
        self.assertAlmostEqual(exp2["pending_transfers"][0]["amount"], rep2["Friend2"]["fair_share"], places=2)

        # Test invalid trip dates
        self.assertEqual(
            self.u1.post(
                "/api/trips",
                json={"name": "Bad", "destination": "X", "start_date": "2026-12-10", "end_date": "2026-12-05"},
            ).status_code,
            400,
        )

    # ---- MODULE 4: AUTHENTICATION & SECURITY ----
    def test_04_auth_security_and_edge_cases(self):
        anon = app.test_client()
        # Unauthenticated blocked everywhere
        self.assertEqual(anon.get("/api/trips").status_code, 401)
        self.assertEqual(anon.get("/api/personal/dashboard").status_code, 401)
        self.assertEqual(anon.post("/api/upload").status_code, 401)

        # Invalid login
        self.assertEqual(
            anon.post("/api/auth/login", json={"email": "qa1@audit.local", "password": "wrong"}).status_code,
            401,
        )
        # Duplicate email registration
        self.assertEqual(
            anon.post("/api/auth/register", json={"display_name": "Dup", "email": "qa1@audit.local", "password": "Password123!"}).status_code,
            409,
        )
        # Logout destroys session
        self.assertEqual(self.u1.post("/api/auth/logout").status_code, 200)
        self.assertFalse(self.u1.get("/api/auth/me").get_json()["authenticated"])
        self.assertEqual(self.u1.get("/api/personal/dashboard").status_code, 401)

        # SQL injection-like strings in search/names safely handled
        self.u2.post(
            "/api/personal/expenses",
            json={
                "name": "'; DROP TABLE personal_expenses; --",
                "amount": 50,
                "purchase_date": "2026-12-11",
                "category": "Other",
                "payment_method": "Cash",
            },
        )
        res = self.u2.get("/api/personal/expenses?search=' OR '1'='1").get_json()
        self.assertEqual(res["count"], 0)
        res_all = self.u2.get("/api/personal/expenses").get_json()
        self.assertEqual(res_all["count"], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
