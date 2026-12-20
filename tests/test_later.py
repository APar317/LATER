import os
import tempfile
import unittest

# Configure isolated temp DB before importing app
_tmp_dir = tempfile.TemporaryDirectory()
os.environ["LATER_DB_PATH"] = os.path.join(_tmp_dir.name, "test_later.db")

import sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app  # noqa: E402
from db import init_db  # noqa: E402


class LaterFullStackTest(unittest.TestCase):
    def setUp(self):
        init_db()
        self.client_a = app.test_client()
        self.client_b = app.test_client()
        self.client_c = app.test_client()

    def test_two_friends_collaboration_and_security(self):
        # 1. Unauthenticated access blocked
        r = self.client_a.get("/api/wishlists/fake/products")
        self.assertEqual(r.status_code, 401)

        # 2. User A (Apar) registers and creates a shared wishlist
        r = self.client_a.post(
            "/api/auth/register",
            json={
                "display_name": "Apar",
                "email": "apar@test.local",
                "password": "password123",
                "wishlist_name": "Dream Setup",
            },
        )
        self.assertEqual(r.status_code, 201)
        data_a = r.get_json()
        wid = data_a["active_wishlist_id"]
        invite_code = data_a["wishlists"][0]["invite_code"]
        self.assertEqual(data_a["wishlists"][0]["name"], "Dream Setup")

        # 3. Preview invite endpoint works without exposing products
        r = self.client_b.get(f"/api/wishlists/preview/{invite_code}")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["name"], "Dream Setup")

        # 4. User B (Riya) registers using the invite code
        r = self.client_b.post(
            "/api/auth/register",
            json={
                "display_name": "Riya",
                "email": "riya@test.local",
                "password": "password123",
                "invite_code": invite_code,
            },
        )
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.get_json()["active_wishlist_id"], wid)
        self.assertEqual(len(r.get_json()["wishlists"][0]["members"]), 2)

        # 5. User C (Outsider) registers their own wishlist and CANNOT access A/B's wishlist
        r = self.client_c.post(
            "/api/auth/register",
            json={
                "display_name": "Outsider",
                "email": "outsider@test.local",
                "password": "password123",
            },
        )
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.client_c.get(f"/api/wishlists/{wid}/products").status_code, 403)

        # 6. Apar adds Sony Headphones
        r = self.client_a.post(
            f"/api/wishlists/{wid}/products",
            json={
                "name": "Sony WH-1000XM5",
                "brand": "Sony",
                "expected_price": 15000,
                "category": "Electronics",
                "priority": "Must Have",
                "purchase_url": "https://www.sony.co.in/headphones",
                "notes": "Noise cancelling for deep work",
            },
        )
        self.assertEqual(r.status_code, 201)
        prod = r.get_json()["product"]
        pid = prod["id"]

        # 7. Duplicate detection warns Riya
        dup = self.client_b.get(f"/api/wishlists/{wid}/products/check-duplicate?name=Sony%20WH-1000").get_json()
        self.assertEqual(len(dup["duplicates"]), 1)

        # 8. Authorization: Riya CANNOT edit or delete Apar's product
        self.assertEqual(
            self.client_b.patch(f"/api/products/{pid}", json={"name": "Hacked"}).status_code,
            403,
        )
        self.assertEqual(self.client_b.delete(f"/api/products/{pid}").status_code, 403)

        # 9. Riya CAN view, update savings, and comment
        prods_b = self.client_b.get(f"/api/wishlists/{wid}/products").get_json()["products"]
        self.assertEqual(len(prods_b), 1)
        self.assertFalse(prods_b[0]["is_mine"])

        sav = self.client_a.put(f"/api/products/{pid}/savings", json={"amount_saved": 5000}).get_json()["product"]
        self.assertEqual(sav["status"], "Saving")
        self.assertAlmostEqual(sav["progress_percent"], 33.3, places=1)
        self.assertEqual(sav["remaining_amount"], 10000.0)

        c_res = self.client_b.post(f"/api/products/{pid}/comments", json={"content": "Great pick!"})
        self.assertEqual(c_res.status_code, 201)

        # 10. Mark as purchased and check Price Difference Tracker
        pur = self.client_a.post(
            f"/api/products/{pid}/purchase",
            json={"actual_price": 13500, "purchase_date": "2026-12-10"},
        ).get_json()["product"]
        self.assertEqual(pur["status"], "Purchased")
        self.assertEqual(pur["price_difference"], -1500.0)

        # 11. Analytics reflects real DB records
        ana = self.client_a.get(f"/api/wishlists/{wid}/analytics").get_json()
        self.assertEqual(ana["summary"]["purchased_items"], 1)
        self.assertEqual(ana["summary"]["total_purchased_value"], 13500.0)
        self.assertEqual(ana["summary"]["net_price_difference"], -1500.0)

        # 12. Activity logs recorded
        acts = self.client_a.get(f"/api/wishlists/{wid}/activity").get_json()["activities"]
        self.assertGreaterEqual(len(acts), 5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
