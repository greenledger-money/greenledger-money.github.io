-- 端對端加密（每個帳號自己的設定）
--   - 每張使用者資料表加 enc：敏感欄位打包加密後的內容，原欄位放佔位值。
--   - user_keys：包好的資料鑰匙（Face ID / 復原碼各一份），伺服器解不開。有這列＝加密帳號。
--   - e2ee_exempt：不加密的帳號（開發者本人），只能從後台用 SQL 加。
--   - 加密帳號寫入明文會被 e2ee_guard 擋下；待確認處理完就清掉原文。
--   - 股價要抓的代號改由 app 回報到 tracked_symbols（不記是誰）。

alter table public.profiles        add column if not exists enc text check (length(enc) <= 200000);
alter table public.accounts        add column if not exists enc text check (length(enc) <= 20000);
alter table public.categories      add column if not exists enc text check (length(enc) <= 20000);
alter table public.transactions    add column if not exists enc text check (length(enc) <= 20000);
alter table public.templates       add column if not exists enc text check (length(enc) <= 20000);
alter table public.recurring_rules add column if not exists enc text check (length(enc) <= 20000);
alter table public.subscriptions   add column if not exists enc text check (length(enc) <= 20000);
alter table public.pending_items   add column if not exists enc text check (length(enc) <= 20000);
alter table public.stock_trades    add column if not exists enc text check (length(enc) <= 20000);
alter table public.dividends       add column if not exists enc text check (length(enc) <= 20000);
alter table public.manual_prices   add column if not exists enc text check (length(enc) <= 20000);

create table if not exists public.user_keys (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  prf_salt text not null check (length(prf_salt) between 16 and 100),
  wraps jsonb not null check (jsonb_typeof(wraps) = 'array' and jsonb_array_length(wraps) between 1 and 20 and length(wraps::text) <= 20000),
  key_check text not null check (length(key_check) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_keys enable row level security;
create policy user_keys_select on public.user_keys for select to authenticated using (user_id = (select auth.uid()));
create policy user_keys_insert on public.user_keys for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_keys_update on public.user_keys for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update on public.user_keys to authenticated;

create table if not exists public.e2ee_exempt (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.e2ee_exempt enable row level security;
create policy e2ee_exempt_select on public.e2ee_exempt for select to authenticated using (user_id = (select auth.uid()));
grant select on public.e2ee_exempt to authenticated;

-- 'exempt'＝不加密名單；'encrypted'＝已經設定鑰匙；'unset'＝還沒設定（app 會先要求設定）
create or replace function public.e2ee_mode(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.e2ee_exempt e where e.user_id = uid) then 'exempt'
              when exists (select 1 from public.user_keys k where k.user_id = uid) then 'encrypted'
              else 'unset' end;
$$;
revoke all on function public.e2ee_mode(uuid) from public, anon;

create or replace function public.e2ee_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ph_name constant text := '^~[0-9a-z]{10}$'; ph_sym constant text := '^Z[0-9A-Z]{10}$'; plain boolean;
begin
  if public.e2ee_mode(new.user_id) <> 'encrypted' then return new; end if;

  if tg_table_name = 'pending_items' then
    -- 伺服器產生的（刷卡、捷徑）是原文；處理完就清掉
    if new.status <> 'pending' then new.payload := '{}'::jsonb; end if;
    if new.source = 'recurring' and new.status = 'pending' and (new.enc is null or new.payload <> '{}'::jsonb) then
      raise exception '加密帳號的資料要先加密' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if tg_table_name = 'profiles' then
    if new.settings <> '{}'::jsonb then raise exception '加密帳號的資料要先加密' using errcode = 'check_violation'; end if;
    return new;
  end if;

  if tg_table_name = 'accounts' then
    plain := new.name ~ ph_name and new.opening_balance = 0 and coalesce(cardinality(new.card_keys), 0) = 0;
  elsif tg_table_name = 'categories' then
    plain := new.name ~ ph_name;
  elsif tg_table_name = 'transactions' then
    plain := new.amount = 0 and new.fx_rate = 1 and coalesce(new.to_amount, 0) = 0 and coalesce(new.to_fx_rate, 1) = 1
             and coalesce(new.note, '') = '' and new.counterparty is null and new.orig_amount is null;
  elsif tg_table_name = 'templates' then
    plain := new.name ~ ph_name and coalesce(new.amount, 0) = 0 and coalesce(new.note, '') = '';
  elsif tg_table_name = 'recurring_rules' then
    plain := new.name ~ ph_name and new.amount = 0 and coalesce(new.note, '') = '' and new.split is null;
  elsif tg_table_name = 'subscriptions' then
    plain := new.name ~ ph_name and new.amount = 0 and coalesce(new.note, '') = '';
  elsif tg_table_name = 'stock_trades' then
    plain := new.symbol ~ ph_sym and new.name is null and new.shares = 1 and new.price = 0 and new.fee = 0 and new.tax = 0
             and new.settle_amount is null and new.order_no is null and coalesce(new.note, '') = '';
  elsif tg_table_name = 'dividends' then
    plain := new.symbol ~ ph_sym and new.gross = 0 and new.withholding = 0 and new.nhi_premium = 0 and coalesce(new.note, '') = '';
  elsif tg_table_name = 'manual_prices' then
    plain := new.symbol ~ ph_sym and new.close = 0;
  else
    plain := true;
  end if;
  if new.enc is null or not plain then
    raise exception '加密帳號的資料要先加密' using errcode = 'check_violation';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles', 'accounts', 'categories', 'transactions', 'templates', 'recurring_rules',
                           'subscriptions', 'pending_items', 'stock_trades', 'dividends', 'manual_prices'] loop
    execute format('drop trigger if exists e2ee_guard on public.%I', t);
    execute format('create trigger e2ee_guard before insert or update on public.%I for each row execute function public.e2ee_guard()', t);
  end loop;
end $$;

-- 股價要抓哪些代號：加密帳號的 stock_trades 看不到代號，由 app 回報（不記是誰回報的）
create table if not exists public.tracked_symbols (
  market public.market not null,
  symbol text not null check (symbol ~ '^[A-Z0-9.\-]{1,12}$'),
  since date,
  added_at timestamptz not null default now(),
  primary key (market, symbol)
);
alter table public.tracked_symbols enable row level security;

create or replace function public.track_symbols(items jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if auth.uid() is null then raise exception '請先登入' using errcode = 'insufficient_privilege'; end if;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 300 then raise exception '資料格式不對'; end if;
  insert into public.tracked_symbols (market, symbol, since)
  select (e->>'market')::public.market, upper(e->>'symbol'), nullif(e->>'since', '')::date
    from jsonb_array_elements(items) e
   where e->>'market' in ('TW', 'US') and upper(coalesce(e->>'symbol', '')) ~ '^[A-Z0-9.\-]{1,12}$'
  on conflict (market, symbol) do update set since = least(public.tracked_symbols.since, excluded.since);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.track_symbols(jsonb) from public, anon;
grant execute on function public.track_symbols(jsonb) to authenticated;

-- 捷徑記帳：加密帳號不能在伺服器上直接寫成交易，一律進待確認
create or replace function public.inbox_add(token text, item jsonb)
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  uid uuid; kind text := coalesce(item->>'kind', 'quick'); amt numeric; typ public.txn_type;
  cat uuid; acc uuid; acc_cur text; at timestamptz; today date := (now() at time zone 'Asia/Taipei')::date;
  key text; settings jsonb; new_id uuid; enc boolean;
begin
  if token is null or length(token) < 32 then raise exception '記帳碼不對' using errcode = 'insufficient_privilege'; end if;
  update public.inbox_tokens set last_used_at = now()
   where token_hash = encode(extensions.digest(token, 'sha256'), 'hex') returning user_id into uid;
  if uid is null then raise exception '記帳碼不對或已經停用' using errcode = 'insufficient_privilege'; end if;
  enc := public.e2ee_mode(uid) = 'encrypted';

  amt := round(nullif(regexp_replace(coalesce(item->>'amount', ''), '[^0-9.]', '', 'g'), '')::numeric, 2);
  if amt is null or amt <= 0 or amt > 100000000 then raise exception '金額不對'; end if;
  at := coalesce(nullif(item->>'at', '')::timestamptz, now());

  if kind = 'email' then
    key := 'email:' || left(coalesce(nullif(item->>'message_id', ''), md5(item::text)), 200);
    insert into public.pending_items (user_id, source, due_date, dedupe_key, payload)
    values (uid, 'email', (at at time zone 'Asia/Taipei')::date, key, jsonb_build_object(
      'amount', amt, 'currency', upper(coalesce(nullif(item->>'currency', ''), 'TWD')),
      'merchant', left(coalesce(item->>'merchant', ''), 100), 'at', at,
      'bank', left(coalesce(item->>'bank', ''), 20), 'card', left(coalesce(item->>'card', ''), 8),
      'subject', left(coalesce(item->>'subject', ''), 200)))
    on conflict (user_id, dedupe_key) do nothing;
    return jsonb_build_object('ok', true, 'status', 'pending');
  end if;

  typ := case when item->>'type' in ('income', '收入') then 'income'::public.txn_type else 'expense'::public.txn_type end;
  if not enc then
    cat := public.inbox_find_category(uid, typ::text::public.category_kind, item->>'category');
    select a.id, a.currency into acc, acc_cur from public.accounts a
     where a.user_id = uid and a.name = btrim(coalesce(item->>'account', '')) limit 1;
    if acc is null then
      select p.settings into settings from public.profiles p where p.user_id = uid;
      select a.id, a.currency into acc, acc_cur from public.accounts a
       where a.user_id = uid and a.id::text = coalesce(settings->>'defaultAccountId', '') limit 1;
    end if;
    if acc is null then
      select a.id, a.currency into acc, acc_cur from public.transactions x join public.accounts a on a.id = x.account_id
       where x.user_id = uid and x.type <> 'transfer' and a.type not in ('brokerage', 'friends_owe')
       order by x.created_at desc limit 1;
    end if;

    if cat is not null and acc is not null and acc_cur = 'TWD' then
      insert into public.transactions (user_id, type, occurred_at, account_id, amount, fx_rate, category_id, note, source)
      values (uid, typ, at, acc, amt, 1, cat, left(coalesce(item->>'note', ''), 500), 'shortcut')
      returning id into new_id;
      return jsonb_build_object('ok', true, 'status', 'recorded', 'id', new_id);
    end if;
  end if;

  insert into public.pending_items (user_id, source, due_date, dedupe_key, payload)
  values (uid, 'shortcut', today, 'shortcut:' || gen_random_uuid(), jsonb_build_object(
    'amount', amt, 'type', typ, 'category', left(coalesce(item->>'category', ''), 60), 'category_id', cat,
    'account', left(coalesce(item->>'account', ''), 40), 'account_id', acc, 'note', left(coalesce(item->>'note', ''), 500), 'at', at));
  return jsonb_build_object('ok', true, 'status', 'pending');
end $function$;

-- 備份也要帶走包好的鑰匙，不然還原後資料解不開
create or replace function backup.tables() returns text[] language sql immutable as $$
  select array['user_keys', 'profiles', 'accounts', 'categories', 'recurring_rules', 'pending_items', 'transactions',
               'stock_trades', 'dividends', 'templates', 'subscriptions', 'manual_prices', 'inbox_tokens'];
$$;
