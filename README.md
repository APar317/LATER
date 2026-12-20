# LATER. — Shared Future Wishlist Platform

**Tagline:** *Want it now. Buy it later.*

A private, shared wishlist and future-purchase tracking platform designed for two friends.

## Features Implemented
- **Persistent Multi-User Authentication**: Individual user accounts with PBKDF2 password hashing and HTTP-only session cookies.
- **Friend Onboarding & Invite System**: Create a shared wishlist or join via unique invite code (`LTR-XXXXXX`) or shareable `/join/<code>` link.
- **Dashboard & Live Analytics**: Dynamic totals, estimated value, savings readiness ring, category spending bars, friend comparison donut, and priority breakdown.
- **Full Product Management**: Add/edit/delete products (owner-protected), image URL or local file upload, live duplicate detection, custom categories, priority & target date.
- **Saving & Purchase Tracker**: Track saved amounts, remaining balance, and progress percentage; mark items purchased with actual price and purchase date to track price differences.
- **Collaboration**: Shared wishlist view, friend activity timeline, per-product comments/notes, and one-click wishlist export.
- **Supabase Deployment Ready**: Includes complete PostgreSQL schema, Row Level Security (RLS) policies, and Storage bucket setup in `supabase/schema.sql`.

## Running Locally
```bash
pip install -r requirements.txt
python app.py
```
Then open `http://127.0.0.1:5050` in your browser.
