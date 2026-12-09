-- 1. 退款：連在原本那筆支出上
--    退款記成退回帳戶的「收入」，分類沿用原支出（支出分類）；統計時 app 把它當成原分類的負支出
--    原支出刪掉時退款一起刪
alter table public.transactions add column if not exists refund_of uuid;
alter table public.transactions drop constraint if exists transactions_refund_fk;
alter table public.transactions add constraint transactions_refund_fk
  foreign key (refund_of, user_id) references public.transactions(id, user_id) on delete cascade;
alter table public.transactions drop constraint if exists transactions_refund_check;
alter table public.transactions add constraint transactions_refund_check
  check (refund_of is null or (type = 'income' and spread_months is null and refund_of <> id));
create index if not exists transactions_refund on public.transactions (refund_of);

-- 分類類型檢查：退款（收入）要記在支出分類；其他照舊要一致
-- （這個函式也給範本、固定收支用，它們沒有 refund_of 欄位，所以用 to_jsonb 讀）
create or replace function public.check_category_kind()
returns trigger language plpgsql set search_path = '' as $$
declare k public.category_kind; is_refund boolean;
begin
  if new.category_id is not null then
    select c.kind into k from public.categories c
     where c.id = new.category_id and c.user_id = new.user_id;
    is_refund := (to_jsonb(new) ->> 'refund_of') is not null;
    if found and is_refund and k <> 'expense' then
      raise exception '退款要記在支出分類' using errcode = 'check_violation';
    elsif found and not is_refund and k::text <> new.type::text then
      raise exception '分類的收支類型跟交易不一致' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

-- 2. 「朋友欠我」改名「應收款」（只改還叫原名的系統帳戶；已經有叫「應收款」的帳戶就不動）
update public.accounts a set name = '應收款'
 where a.system_key = 'friends_owe' and a.name = '朋友欠我'
   and not exists (select 1 from public.accounts b where b.user_id = a.user_id and b.name = '應收款');
