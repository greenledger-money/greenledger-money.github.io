-- 2026-11-30 自動查帳機器人（stock-auto-accounting）送券商成交進來
-- 機器人解析國泰的日對帳單／買賣報告書後，呼叫 inbox_add_trades(記帳碼, [成交…])。
-- 每筆成交變成一筆 pending_items（source = broker）。資料齊全的（找得到代號、證券戶、交割戶）標 auto = true，
-- app 打開時會自動照「記一筆成交」的流程存好（交割轉帳、匯率、已實現損益都沿用 app 的計算）；
-- 不齊全的留在「待確認」讓使用者檢查。
-- 防重複：委託書號（台股：成交日-委託書號前 5 碼，跟 CSV 匯入的一樣；美股：US-交易序號），
-- 美股舊資料沒有序號，另外比對「代號＋成交日＋股數」。

create or replace function public.inbox_add_trades(token text, items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid; settings jsonb; it jsonb; v_out jsonb := '[]';
  v_mkt text; v_sym text; v_nm text; v_side text; v_tdate date; v_sdate date; v_shares numeric; v_price numeric;
  v_ord text; v_brk uuid; v_settle uuid; v_key text; v_dup boolean; v_auto boolean; v_ins int;
begin
  if token is null or length(token) < 32 then raise exception '記帳碼不對' using errcode = 'insufficient_privilege'; end if;
  update public.inbox_tokens set last_used_at = now()
   where token_hash = encode(extensions.digest(token, 'sha256'), 'hex') returning user_id into uid;
  if uid is null then raise exception '記帳碼不對或已經停用' using errcode = 'insufficient_privilege'; end if;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 200 then raise exception '資料格式不對'; end if;
  select p.settings into settings from public.profiles p where p.user_id = uid;

  for it in select * from jsonb_array_elements(items) loop
    v_mkt := upper(coalesce(it->>'market', 'TW'));
    v_side := it->>'side';
    v_nm := left(btrim(coalesce(it->>'name', '')), 60);
    v_sym := upper(btrim(coalesce(it->>'symbol', '')));
    v_tdate := nullif(it->>'trade_date', '')::date;
    v_sdate := nullif(it->>'settle_date', '')::date;
    v_shares := nullif(it->>'shares', '')::numeric;
    v_price := nullif(it->>'price', '')::numeric;
    v_ord := nullif(btrim(coalesce(it->>'order_no', '')), '');
    if v_mkt not in ('TW', 'US') or v_side not in ('buy', 'sell') or v_tdate is null or not (v_shares > 0) or not (v_price > 0) then
      v_out := v_out || jsonb_build_object('order_no', v_ord, 'status', 'invalid'); continue;
    end if;

    -- 代號：PDF 沒寫就用名稱找（以前的成交、股價表）
    if v_sym = '' and v_nm <> '' then
      select t.symbol into v_sym from public.stock_trades t
       where t.user_id = uid and t.market::text = v_mkt and t.name = v_nm order by t.trade_date desc limit 1;
      if v_sym is null then
        select p.symbol into v_sym from public.stock_prices p where p.market::text = v_mkt and p.name = v_nm order by p.price_date desc limit 1;
      end if;
      v_sym := coalesce(v_sym, '');
    end if;

    -- 已經記過就跳過
    v_dup := v_ord is not null and exists (select 1 from public.stock_trades t where t.user_id = uid and t.order_no = v_ord);
    if not v_dup and v_mkt = 'US' and v_sym <> '' then
      v_dup := exists (select 1 from public.stock_trades t where t.user_id = uid and t.market = 'US' and t.symbol = v_sym
                     and t.trade_date = v_tdate and t.shares = v_shares);
    end if;
    if v_dup then v_out := v_out || jsonb_build_object('order_no', v_ord, 'symbol', v_sym, 'status', 'duplicate'); continue; end if;

    -- 證券戶：名稱或幣別看得出是美股的給美股，其餘給台股
    select a.id into v_brk from public.accounts a
     where a.user_id = uid and a.type = 'brokerage' and not a.hidden
       and ((a.name ~* '美股|複委託|US' or a.currency = 'USD') = (v_mkt = 'US'))
     order by a.sort_order, a.created_at limit 1;
    -- 交割戶：設定裡的預設，沒有就用這個市場上一筆成交的
    v_settle := nullif(settings->>case when v_mkt = 'US' then 'settlementUS' else 'settlementTW' end, '')::uuid;
    if v_settle is null or not exists (select 1 from public.accounts a where a.id = v_settle and a.user_id = uid) then
      select t.settlement_account_id into v_settle from public.stock_trades t
       where t.user_id = uid and t.market::text = v_mkt and t.settlement_account_id is not null order by t.trade_date desc limit 1;
    end if;
    v_auto := v_sym <> '' and v_brk is not null and v_settle is not null;

    v_key := 'trade:' || coalesce(v_ord, v_mkt || ':' || v_sym || ':' || v_tdate || ':' || v_shares || ':' || v_price);
    insert into public.pending_items (user_id, source, due_date, dedupe_key, payload)
    values (uid, 'broker', v_tdate, v_key, jsonb_build_object(
      'auto', v_auto, 'from', 'bot', 'market', v_mkt, 'symbol', nullif(v_sym, ''), 'name', v_nm, 'side', v_side,
      'trade_date', v_tdate, 'settle_date', v_sdate, 'shares', v_shares, 'price', v_price,
      'fee', coalesce(nullif(it->>'fee', '')::numeric, 0), 'tax', coalesce(nullif(it->>'tax', '')::numeric, 0),
      'currency', case when v_mkt = 'US' then 'USD' else 'TWD' end,
      'settle_amount', nullif(it->>'settle_amount', '')::numeric,
      'points', coalesce(nullif(it->>'points', '')::numeric, 0),
      'order_no', v_ord, 'brokerage_account_id', v_brk, 'settlement_account_id', v_settle))
    on conflict (user_id, dedupe_key) do nothing;
    get diagnostics v_ins = row_count;
    v_out := v_out || jsonb_build_object('order_no', v_ord, 'symbol', nullif(v_sym, ''),
      'status', case when v_ins = 0 then 'duplicate' when v_auto then 'queued' else 'pending' end);
  end loop;
  return jsonb_build_object('ok', true, 'items', v_out);
end $$;

revoke all on function public.inbox_add_trades(text, jsonb) from public;
grant execute on function public.inbox_add_trades(text, jsonb) to anon, authenticated;
