-- LATER. ("Want it now. Buy it later.")
-- Complete Supabase PostgreSQL Schema + Row Level Security (RLS) + Storage Policies
-- Run this in your Supabase SQL Editor when deploying to Supabase cloud.

create extension if not exists "pgcrypto";

-- 1. USERS (Profiles linked to auth.users)
create table if not exists public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null,
  avatar_url text,
  avatar_color text not null default '#8B5CF6',
  currency text not null default 'INR',
  theme text not null default 'obsidian',
  created_at timestamptz not null default now()
);

-- 2. SHARED WISHLISTS
create table if not exists public.shared_wishlists (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Our Future Wishlist',
  invite_code text not null unique,
  custom_categories text[] not null default '{}',
  created_by uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 3. WISHLIST MEMBERS
create table if not exists public.wishlist_members (
  id uuid primary key default gen_random_uuid(),
  wishlist_id uuid not null references public.shared_wishlists(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  unique (wishlist_id, user_id)
);

-- 4. PRODUCTS
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  wishlist_id uuid not null references public.shared_wishlists(id) on delete cascade,
  owner_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  brand text not null,
  expected_price numeric(12, 2) not null check (expected_price >= 0),
  category text not null,
  image_url text,
  purchase_url text,
  priority text not null default 'Important' check (priority in ('Must Have', 'Important', 'Someday')),
  target_date date,
  notes text,
  quantity integer not null default 1 check (quantity >= 1),
  store_name text,
  status text not null default 'Want to Buy' check (status in ('Want to Buy', 'Saving', 'Purchased')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. PURCHASE RECORDS
create table if not exists public.purchase_records (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null unique references public.products(id) on delete cascade,
  wishlist_id uuid not null references public.shared_wishlists(id) on delete cascade,
  purchased_by uuid not null references public.users(id) on delete cascade,
  expected_price numeric(12, 2) not null,
  actual_price numeric(12, 2) not null check (actual_price >= 0),
  purchase_date date not null default current_date,
  created_at timestamptz not null default now()
);

-- 6. SAVINGS / PROGRESS RECORDS
create table if not exists public.savings_records (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null unique references public.products(id) on delete cascade,
  wishlist_id uuid not null references public.shared_wishlists(id) on delete cascade,
  updated_by uuid not null references public.users(id) on delete cascade,
  amount_saved numeric(12, 2) not null default 0 check (amount_saved >= 0),
  note text,
  updated_at timestamptz not null default now()
);

-- 7. COMMENTS
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  wishlist_id uuid not null references public.shared_wishlists(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now()
);

-- 8. ACTIVITY LOGS
create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  wishlist_id uuid not null references public.shared_wishlists(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  action_type text not null,
  target_type text not null,
  target_id uuid,
  description text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- HELPER FUNCTION FOR RLS MEMBERSHIP CHECK
create or replace function public.is_wishlist_member(target_wishlist_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1
    from public.wishlist_members wm
    where wm.wishlist_id = target_wishlist_id
      and wm.user_id = auth.uid()
  );
$$;

-- ENABLE ROW LEVEL SECURITY
alter table public.users enable row level security;
alter table public.shared_wishlists enable row level security;
alter table public.wishlist_members enable row level security;
alter table public.products enable row level security;
alter table public.purchase_records enable row level security;
alter table public.savings_records enable row level security;
alter table public.comments enable row level security;
alter table public.activity_logs enable row level security;

-- RLS POLICIES
create policy "Users can view self and co-members" on public.users
  for select using (
    id = auth.uid() or exists (
      select 1 from public.wishlist_members wm1
      join public.wishlist_members wm2 on wm1.wishlist_id = wm2.wishlist_id
      where wm1.user_id = auth.uid() and wm2.user_id = users.id
    )
  );

create policy "Users can update own profile" on public.users
  for update using (id = auth.uid());

create policy "Users can insert own profile" on public.users
  for insert with check (id = auth.uid());

create policy "Members can view their wishlists" on public.shared_wishlists
  for select using (public.is_wishlist_member(id));

create policy "Authenticated users can create wishlists" on public.shared_wishlists
  for insert with check (created_by = auth.uid());

create policy "Members can update their wishlist" on public.shared_wishlists
  for update using (public.is_wishlist_member(id));

create policy "Members can view wishlist members" on public.wishlist_members
  for select using (public.is_wishlist_member(wishlist_id));

create policy "Users can join wishlists as themselves" on public.wishlist_members
  for insert with check (user_id = auth.uid());

create policy "Wishlist owner or self can remove membership" on public.wishlist_members
  for delete using (
    user_id = auth.uid() or exists (
      select 1 from public.wishlist_members wm
      where wm.wishlist_id = wishlist_members.wishlist_id
        and wm.user_id = auth.uid()
        and wm.role = 'owner'
    )
  );

create policy "Members can view wishlist products" on public.products
  for select using (public.is_wishlist_member(wishlist_id));

create policy "Members can add products as owner" on public.products
  for insert with check (public.is_wishlist_member(wishlist_id) and owner_id = auth.uid());

create policy "Only product owner can edit product" on public.products
  for update using (public.is_wishlist_member(wishlist_id) and owner_id = auth.uid());

create policy "Only product owner can delete product" on public.products
  for delete using (public.is_wishlist_member(wishlist_id) and owner_id = auth.uid());

create policy "Members can view purchase records" on public.purchase_records
  for select using (public.is_wishlist_member(wishlist_id));

create policy "Members can create purchase records" on public.purchase_records
  for insert with check (public.is_wishlist_member(wishlist_id) and purchased_by = auth.uid());

create policy "Buyer or product owner can delete purchase record" on public.purchase_records
  for delete using (
    public.is_wishlist_member(wishlist_id) and (
      purchased_by = auth.uid() or exists (
        select 1 from public.products p where p.id = purchase_records.product_id and p.owner_id = auth.uid()
      )
    )
  );

create policy "Members can manage savings records" on public.savings_records
  for all using (public.is_wishlist_member(wishlist_id))
  with check (public.is_wishlist_member(wishlist_id));

create policy "Members can view comments" on public.comments
  for select using (public.is_wishlist_member(wishlist_id));

create policy "Members can create comments" on public.comments
  for insert with check (public.is_wishlist_member(wishlist_id) and user_id = auth.uid());

create policy "Comment author can delete comment" on public.comments
  for delete using (user_id = auth.uid());

create policy "Members can view activity logs" on public.activity_logs
  for select using (public.is_wishlist_member(wishlist_id));

create policy "Members can insert activity logs" on public.activity_logs
  for insert with check (public.is_wishlist_member(wishlist_id) and user_id = auth.uid());

-- STORAGE BUCKET FOR PRODUCT & AVATAR IMAGES
insert into storage.buckets (id, name, public)
values ('later-media', 'later-media', true)
on conflict (id) do nothing;

create policy "Authenticated users can upload media" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'later-media');

create policy "Public read access for media" on storage.objects
  for select using (bucket_id = 'later-media');

-- =====================================================================
-- 18. TRIPS & SHARED EXPENSE MANAGER TABLES + ROW LEVEL SECURITY
-- =====================================================================

-- 9. TRIPS
create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  destination text not null,
  start_date date not null,
  end_date date not null,
  currency text not null default 'INR',
  description text,
  cover_image_url text,
  invite_code text not null unique,
  status text not null default 'active' check (status in ('active', 'completed')),
  created_by uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 10. TRIP MEMBERS (Supports both registered users and manual non-registered participants)
create table if not exists public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid references public.users(id) on delete set null,
  display_name text not null,
  email text,
  avatar_url text,
  avatar_color text not null default '#8B5CF6',
  role text not null default 'member' check (role in ('creator', 'member')),
  joined_at timestamptz not null default now()
);

create unique index if not exists idx_trip_members_unique_user
  on public.trip_members(trip_id, user_id) where user_id is not null;

-- 11. TRIP EXPENSES
create table if not exists public.trip_expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null,
  amount numeric(12, 2) not null check (amount > 0),
  paid_by_member_id uuid not null references public.trip_members(id) on delete restrict,
  category text not null,
  expense_date date not null default current_date,
  split_method text not null default 'equal' check (split_method in ('equal', 'custom', 'percentage')),
  notes text,
  receipt_url text,
  merchant_name text,
  created_by uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 12. EXPENSE PARTICIPANTS / SPLITS
create table if not exists public.expense_splits (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.trip_expenses(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id) on delete cascade,
  share_amount numeric(12, 2) not null check (share_amount >= 0),
  share_percentage numeric(6, 2)
);

-- 13. SETTLEMENTS
create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  from_member_id uuid not null references public.trip_members(id) on delete cascade,
  to_member_id uuid not null references public.trip_members(id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  status text not null default 'paid' check (status in ('pending', 'paid', 'confirmed')),
  note text,
  marked_paid_by uuid references public.users(id) on delete set null,
  confirmed_by uuid references public.users(id) on delete set null,
  paid_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

-- 14. TRIP ACTIVITY LOGS
create table if not exists public.trip_activity_logs (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  action_type text not null,
  description text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.is_trip_member(target_trip_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.trip_members tm
    where tm.trip_id = target_trip_id and tm.user_id = auth.uid()
  );
$$;

alter table public.trips enable row level security;
alter table public.trip_members enable row level security;
alter table public.trip_expenses enable row level security;
alter table public.expense_splits enable row level security;
alter table public.settlements enable row level security;
alter table public.trip_activity_logs enable row level security;

create policy "Trip members can view trips" on public.trips
  for select using (public.is_trip_member(id));

create policy "Authenticated users can create trips" on public.trips
  for insert with check (created_by = auth.uid());

create policy "Trip members can update trips" on public.trips
  for update using (public.is_trip_member(id));

create policy "Trip creator can delete trip" on public.trips
  for delete using (created_by = auth.uid());

create policy "Trip members can view participants" on public.trip_members
  for select using (public.is_trip_member(trip_id));

create policy "Trip members or joining users can insert participants" on public.trip_members
  for insert with check (public.is_trip_member(trip_id) or user_id = auth.uid());

create policy "Trip members can manage expenses" on public.trip_expenses
  for all using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id));

create policy "Trip members can manage expense splits" on public.expense_splits
  for all using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id));

create policy "Trip members can view and record settlements" on public.settlements
  for select using (public.is_trip_member(trip_id));

create policy "Trip members can insert settlements" on public.settlements
  for insert with check (public.is_trip_member(trip_id));

create policy "Receiver or creator can confirm settlements" on public.settlements
  for update using (public.is_trip_member(trip_id));

create policy "Trip members can view and add activity logs" on public.trip_activity_logs
  for all using (public.is_trip_member(trip_id))
  with check (public.is_trip_member(trip_id) and user_id = auth.uid());

-- =====================================================================
-- PERSONAL EXPENSE TRACKER & BUDGET MANAGER TABLES + ROW LEVEL SECURITY
-- =====================================================================

-- 15. EXPENSE CATEGORIES
create table if not exists public.personal_expense_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete cascade,
  name text not null,
  color text not null default '#8B5CF6',
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

-- 16. PERSONAL EXPENSES
create table if not exists public.personal_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  amount numeric(12, 2) not null check (amount > 0),
  purchase_date date not null default current_date,
  category text not null,
  payment_method text not null,
  brand_name text,
  merchant_name text,
  description text,
  quantity integer not null default 1 check (quantity >= 1),
  receipt_url text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 17. MONTHLY BUDGETS
create table if not exists public.monthly_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  month_key text not null,
  monthly_limit numeric(12, 2) not null default 0 check (monthly_limit >= 0),
  weekly_limit numeric(12, 2) not null default 0 check (weekly_limit >= 0),
  daily_target numeric(12, 2) not null default 0 check (daily_target >= 0),
  updated_at timestamptz not null default now(),
  unique (user_id, month_key)
);

-- 18. CATEGORY BUDGETS
create table if not exists public.category_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  month_key text not null,
  category text not null,
  budget_limit numeric(12, 2) not null default 0 check (budget_limit >= 0),
  updated_at timestamptz not null default now(),
  unique (user_id, month_key, category)
);

-- 19. INCOME RECORDS
create table if not exists public.income_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  source text not null,
  amount numeric(12, 2) not null check (amount > 0),
  date_received date not null default current_date,
  payment_method text not null default 'Bank Transfer',
  notes text,
  created_at timestamptz not null default now()
);

-- 20. SAVINGS GOALS
create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  title text not null,
  target_amount numeric(12, 2) not null check (target_amount > 0),
  target_date date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 21. SAVINGS CONTRIBUTIONS
create table if not exists public.savings_contributions (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.savings_goals(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  contribution_date date not null default current_date,
  notes text,
  created_at timestamptz not null default now()
);

alter table public.personal_expense_categories enable row level security;
alter table public.personal_expenses enable row level security;
alter table public.monthly_budgets enable row level security;
alter table public.category_budgets enable row level security;
alter table public.income_records enable row level security;
alter table public.savings_goals enable row level security;
alter table public.savings_contributions enable row level security;

create policy "Users view default and own expense categories" on public.personal_expense_categories
  for select using (is_default = true or user_id = auth.uid());

create policy "Users manage own custom expense categories" on public.personal_expense_categories
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Users manage own personal expenses" on public.personal_expenses
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Users manage own monthly budgets" on public.monthly_budgets
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Users manage own category budgets" on public.category_budgets
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Users manage own income records" on public.income_records
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Users manage own savings goals" on public.savings_goals
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Users manage own savings contributions" on public.savings_contributions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- =====================================================================
-- IN-APP NOTIFICATIONS & HTML EMAIL OUTBOX
-- =====================================================================

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  link_route text not null default '/dashboard',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_email text not null,
  subject text not null,
  html_body text not null,
  text_body text not null,
  status text not null default 'queued_no_smtp',
  error_message text,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.notifications enable row level security;
alter table public.email_outbox enable row level security;

create policy "Users manage own notifications" on public.notifications
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Users view sent emails they created" on public.email_outbox
  for select using (created_by = auth.uid());
