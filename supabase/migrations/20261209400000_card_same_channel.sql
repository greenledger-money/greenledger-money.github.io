-- 刷卡自動記帳：同一個管道（例如兩則推播）15 分鐘內同金額，是兩筆消費，不合併、不當重複
create or replace function public.inbox_add_card(token text, item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid; list jsonb; it jsonb; out jsonb := '[]'::jsonb;
  via text; amt numeric; at timestamptz; merchant text; bankcat text; l4 text; m4 text; cardname text;
  acc uuid; cat uuid; key text; hit uuid; hit_status text; settings jsonb; parsed jsonb;
begin
  if token is null or length(token) < 32 then raise exception '記帳碼不對' using errcode = 'insufficient_privilege'; end if;
  update public.inbox_tokens set last_used_at = now()
   where token_hash = encode(extensions.digest(token, 'sha256'), 'hex') returning user_id into uid;
  if uid is null then raise exception '記帳碼不對或已經停用' using errcode = 'insufficient_privilege'; end if;

  list := case when jsonb_typeof(item->'items') = 'array' then item->'items' else jsonb_build_array(item) end;
  if jsonb_array_length(list) > 300 then raise exception '一次最多 300 筆'; end if;
  select p.settings into settings from public.profiles p where p.user_id = uid;

  for it in select * from jsonb_array_elements(list) loop
    -- 銀行 App 推播的原文：先解析；不是刷卡通知就略過
    if coalesce(it->>'text', '') <> '' then
      parsed := public.card_parse_notice(it->>'text');
      if parsed is null then out := out || jsonb_build_object('status', 'ignored'); continue; end if;
      it := (it - 'text') || parsed || jsonb_build_object('via', coalesce(nullif(it->>'via', ''), 'notify'));
    end if;
    via := lower(coalesce(nullif(btrim(it->>'via'), ''), 'shortcut'));
    if via not in ('applepay', 'sms', 'email', 'notify', 'shortcut') then via := 'shortcut'; end if;
    amt := round(nullif(regexp_replace(coalesce(it->>'amount', ''), '[^0-9.]', '', 'g'), '')::numeric, 2);
    if amt is null or amt <= 0 or amt > 100000000 then
      out := out || jsonb_build_object('status', 'bad_amount'); continue;
    end if;
    begin at := nullif(btrim(it->>'at'), '')::timestamptz; exception when others then at := null; end;
    at := coalesce(at, now());
    merchant := left(btrim(coalesce(it->>'merchant', '')), 60);
    bankcat := left(btrim(coalesce(it->>'bank_category', '')), 30);
    l4 := substring(coalesce(it->>'last4', '') from '(\d{4})');
    m4 := substring(coalesce(it->>'mobile4', '') from '(\d{4})');
    cardname := left(btrim(coalesce(it->>'card', '')), 40);

    -- 帳戶：末四碼、行動卡號、錢包卡片名稱
    select a.id into acc from public.accounts a
     where a.user_id = uid and not a.hidden
       and exists (select 1 from unnest(a.card_keys) k
                    where public.card_norm(k) in (coalesce(l4, '-'), coalesce(m4, '-'), public.card_norm(nullif(cardname, ''))))
     order by a.sort_order limit 1;

    -- 同一筆從別的管道進來過：合併（補店名、銀行類別、帳戶）
    select p.id, p.status::text into hit, hit_status from public.pending_items p
     where p.user_id = uid and p.source::text = 'card'
       and (p.payload->>'amount')::numeric = amt
       and abs(extract(epoch from ((p.payload->>'at')::timestamptz - at))) <= 900
       and (acc is null or p.payload->>'account_id' is null or p.payload->>'account_id' = acc::text
            or coalesce(p.payload->>'last4', '') = coalesce(l4, '#'))
       and not (coalesce(p.payload->'vias', '[]'::jsonb) ? via)   -- 同一個管道進來的是另一筆消費
     order by abs(extract(epoch from ((p.payload->>'at')::timestamptz - at))) limit 1;
    if hit is not null then
      if hit_status = 'pending' then
        update public.pending_items p set payload = p.payload
          || jsonb_strip_nulls(jsonb_build_object(
               'merchant', case when coalesce(p.payload->>'merchant', '') = '' then nullif(merchant, '') end,
               'bank_category', case when coalesce(p.payload->>'bank_category', '') = '' then nullif(bankcat, '') end,
               'account_id', case when p.payload->>'account_id' is null then acc end,
               'last4', case when p.payload->>'last4' is null then l4 end))
          || jsonb_build_object('vias', (select jsonb_agg(distinct v) from jsonb_array_elements_text(coalesce(p.payload->'vias', '[]'::jsonb) || to_jsonb(via)) v))
         where p.id = hit;
      end if;
      out := out || jsonb_build_object('status', 'merged'); continue;
    end if;

    -- 已經記過（手動記的、或別的方式記的）
    if exists (select 1 from public.transactions x
                left join public.pending_items pi on pi.id = x.pending_item_id and pi.source::text = 'card'
                where x.user_id = uid and x.type = 'expense' and x.amount = amt
                  and not coalesce(pi.payload->'vias' ? via, false)   -- 同管道確認過的那筆不算重複
                  and (acc is null or x.account_id = acc)
                  and (abs(extract(epoch from (x.occurred_at - at))) <= 900
                       or (acc is not null and x.source = 'manual'
                           and (x.occurred_at at time zone 'Asia/Taipei')::date = (at at time zone 'Asia/Taipei')::date))) then
      out := out || jsonb_build_object('status', 'duplicate'); continue;
    end if;

    -- 分類：同一家店上次的分類 → 銀行消費類別的對應
    cat := null;
    if merchant <> '' then
      select x.category_id into cat from public.transactions x
       where x.user_id = uid and x.type = 'expense' and x.category_id is not null
         and (public.card_norm(x.counterparty) = public.card_norm(merchant) or public.card_norm(x.note) = public.card_norm(merchant))
       order by x.occurred_at desc limit 1;
    end if;
    if cat is null and bankcat <> '' then
      select c.id into cat from public.categories c
       where c.user_id = uid and c.kind = 'expense' and not c.archived
         and c.id::text = settings->'bankCatMap'->>bankcat;
    end if;

    key := 'card:' || via || ':' || left(coalesce(nullif(it->>'ref', ''),
             md5(concat_ws('|', amt::text, at::text, l4, m4, cardname, merchant))), 120);
    insert into public.pending_items (user_id, source, due_date, dedupe_key, payload)
    values (uid, 'card', (at at time zone 'Asia/Taipei')::date, key, jsonb_strip_nulls(jsonb_build_object(
      'amount', amt, 'currency', upper(coalesce(nullif(it->>'currency', ''), 'TWD')), 'at', at,
      'merchant', nullif(merchant, ''), 'bank_category', nullif(bankcat, ''), 'card', nullif(cardname, ''),
      'last4', l4, 'mobile4', m4, 'account_id', acc, 'category_id', cat, 'vias', jsonb_build_array(via))))
    on conflict (user_id, dedupe_key) do nothing;
    out := out || jsonb_build_object('status', 'pending');
  end loop;

  return jsonb_build_object('ok', true, 'results', out,
    'summary', (select string_agg(s || ' ' || n, '、') from (
      select r->>'status' s, count(*) n from jsonb_array_elements(out) r group by 1 order by 1) z));
end $$;

