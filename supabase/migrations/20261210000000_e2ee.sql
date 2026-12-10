-- 資料加密（每個帳號自己的設定；目的是「打開資料庫看不到朋友的內容」，不是防駭客等級）
--   - 每張使用者資料表加 enc：敏感欄位在手機上打包加密，原欄位放佔位值。
--   - 鑰匙：每個人一把＝HMAC(總鑰匙, user_id)。總鑰匙放在 API 讀不到的 private schema，
--     登入的人用 e2ee_key() 只拿得到自己那把。開發者要看得自己寫 SQL 拿總鑰匙，打開資料表看不到。
--   - e2ee_users：已經加密的帳號；e2ee_exempt：不加密的帳號（開發者本人，只能從後台用 SQL 加）。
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

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.e2ee_master (
  id int primary key check (id = 1),
  secret bytea not null check (length(secret) = 32)
);
insert into private.e2ee_master (id, secret) values (1, extensions.gen_random_bytes(32)) on conflict (id) do nothing;

create table if not exists public.e2ee_users (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.e2ee_users enable row level security;
create policy e2ee_users_select on public.e2ee_users for select to authenticated using (user_id = (select auth.uid()));
grant select on public.e2ee_users to authenticated;

create table if not exists public.e2ee_exempt (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.e2ee_exempt enable row level security;
create policy e2ee_exempt_select on public.e2ee_exempt for select to authenticated using (user_id = (select auth.uid()));
grant select on public.e2ee_exempt to authenticated;

-- 'exempt'＝不加密名單；'encrypted'＝已經開始加密；'unset'＝還沒用過新版
create or replace function public.e2ee_mode(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.e2ee_exempt e where e.user_id = uid) then 'exempt'
              when exists (select 1 from public.e2ee_users k where k.user_id = uid) then 'encrypted'
              else 'unset' end;
$$;
revoke all on function public.e2ee_mode(uuid) from public, anon;

-- 還沒加密的列有幾筆（app 打開時看這個決定要不要轉換；還原舊備份後也會被抓到）
create or replace function public.e2ee_legacy_count(uid uuid) returns int
language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.accounts where user_id = uid and enc is null)
       + (select count(*) from public.categories where user_id = uid and enc is null)
       + (select count(*) from public.transactions where user_id = uid and enc is null)
       + (select count(*) from public.templates where user_id = uid and enc is null)
       + (select count(*) from public.recurring_rules where user_id = uid and enc is null)
       + (select count(*) from public.subscriptions where user_id = uid and enc is null)
       + (select count(*) from public.stock_trades where user_id = uid and enc is null)
       + (select count(*) from public.dividends where user_id = uid and enc is null)
       + (select count(*) from public.manual_prices where user_id = uid and enc is null)
       + (select count(*) from public.pending_items where user_id = uid and enc is null and source = 'recurring' and status = 'pending')
       + (select count(*) from public.profiles where user_id = uid and enc is null and settings <> '{}'::jsonb);
$$;
revoke all on function public.e2ee_legacy_count(uuid) from public, anon, authenticated;

-- 登入的人拿自己的鑰匙；第一次拿就算開始加密。不加密名單的人拿不到（回 exempt）
create or replace function public.e2ee_key() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); m bytea;
begin
  if uid is null then raise exception '請先登入' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.e2ee_exempt e where e.user_id = uid) then return jsonb_build_object('exempt', true); end if;
  select secret into m from private.e2ee_master where id = 1;
  insert into public.e2ee_users (user_id) values (uid) on conflict (user_id) do nothing;
  return jsonb_build_object('exempt', false, 'key', encode(extensions.hmac(convert_to('mountney-e2ee:' || uid::text, 'UTF8'), m, 'sha256'), 'base64'),
    'legacy', public.e2ee_legacy_count(uid));
end $$;
revoke all on function public.e2ee_key() from public, anon;
grant execute on function public.e2ee_key() to authenticated;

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
    plain := new.name ~ ph_name and new.opening_balance = 0 and coalesce(cardinality(new.card_keys), 0) = 0 and new.icon is null;
  elsif tg_table_name = 'categories' then
    plain := new.name ~ ph_name and new.icon is null;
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

-- 備份帶走「誰是加密帳號」；異地備份另外帶總鑰匙（整個專案不見時，還原到新專案要先放回去）
create or replace function backup.tables() returns text[] language sql immutable as $$
  select array['e2ee_users', 'profiles', 'accounts', 'categories', 'recurring_rules', 'pending_items', 'transactions',
               'stock_trades', 'dividends', 'templates', 'subscriptions', 'manual_prices', 'inbox_tokens'];
$$;

create or replace function public.backup_latest()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'taken_at', s.taken_at, 'checksum', s.checksum, 'counts', s.counts,
    'data', s.data || jsonb_build_object('e2ee_master', (select encode(m.secret, 'base64') from private.e2ee_master m where m.id = 1)))
  from backup.snapshots s order by s.id desc limit 1;
$$;
revoke all on function public.backup_latest() from public, anon, authenticated;
grant execute on function public.backup_latest() to service_role;

-- 加密帳號放著不處理的待確認（刷卡推播、捷徑的原文）：30 天後自動略過，原文一起清掉（e2ee_guard 會清）
create or replace function public.e2ee_purge_pending() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.pending_items p set status = 'skipped'
   where p.status = 'pending' and p.source <> 'recurring' and p.created_at < now() - interval '30 days'
     and public.e2ee_mode(p.user_id) = 'encrypted';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.e2ee_purge_pending() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('e2ee-purge-pending') where exists (select 1 from cron.job where jobname = 'e2ee-purge-pending');
    perform cron.schedule('e2ee-purge-pending', '20 19 * * *', 'select public.e2ee_purge_pending()');
  end if;
end $$;
