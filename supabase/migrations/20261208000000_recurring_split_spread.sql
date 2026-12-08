-- 2026-12-08
-- 1. 固定收支可以分帳：split = { mode: 'fixed' | 'equal', mine: 自己出多少（fixed）, people: 幾人平分（equal）, who: 對象 }
--    每期產生時，自己的部分記支出，其餘轉進「朋友欠我」（跟記一筆的分帳一樣）
-- 2. 平攤：spread_months = N 表示這筆支出在統計裡分 N 個月攤（付款當月起算），帳戶餘額不受影響
alter table public.recurring_rules add column if not exists split jsonb;
alter table public.recurring_rules drop constraint if exists recurring_split_expense;
alter table public.recurring_rules add constraint recurring_split_expense check (
  split is null or (type = 'expense' and jsonb_typeof(split) = 'object' and split->>'mode' in ('fixed', 'equal')));

alter table public.transactions add column if not exists spread_months int;
alter table public.transactions drop constraint if exists transactions_spread_months;
alter table public.transactions add constraint transactions_spread_months check (
  spread_months is null or (spread_months between 2 and 60 and type <> 'transfer'));

-- 3. 訂閱：每月扣款（連到一個固定收支，停訂＝固定收支設結束日）或一次付好幾個月（記一筆平攤，end_date＝到期日）
create table if not exists public.subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name          text not null check (length(btrim(name)) between 1 and 40),
  billing       text not null check (billing in ('monthly', 'prepaid')),
  amount        numeric(18,2) not null check (amount >= 0),          -- 每月扣款：每月金額；一次付：一次付多少
  period_months int not null default 1 check (period_months between 1 and 60),  -- 一次付：一次付幾個月
  account_id    uuid not null,
  category_id   uuid not null,
  recurring_id  uuid,                                                 -- 每月扣款用的固定收支
  start_date    date not null,
  end_date      date,                                                 -- 一次付：到期日；每月扣款：停訂日（null＝還在訂）
  note          text not null default '' check (length(note) <= 200),
  created_at    timestamptz not null default now(),
  unique (id, user_id),
  foreign key (account_id, user_id)   references public.accounts(id, user_id) on delete cascade,
  foreign key (category_id, user_id)  references public.categories(id, user_id) on delete cascade,
  foreign key (recurring_id, user_id) references public.recurring_rules(id, user_id) on delete set null (recurring_id)
);
alter table public.subscriptions enable row level security;
drop policy if exists own_rows on public.subscriptions;
create policy own_rows on public.subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.subscriptions from anon;
grant select, insert, update, delete on public.subscriptions to authenticated;

-- 備份也要包含訂閱（照外鍵順序：放在固定收支、範本之後）
create or replace function backup.tables()
returns text[] language sql immutable as $$
  select array['profiles', 'accounts', 'categories', 'recurring_rules', 'pending_items', 'transactions',
               'stock_trades', 'dividends', 'templates', 'subscriptions', 'manual_prices', 'inbox_tokens'];
$$;
