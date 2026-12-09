-- 2026-12-09 Money+ 匯入的紀錄標記來源，重新匯入時可以整批刪掉
alter table public.transactions drop constraint if exists transactions_source_check;
alter table public.transactions add constraint transactions_source_check
  check (source in ('manual','template','recurring','split','stock','dividend','cw_import','email','shortcut','1sec_import','moneyplus_import'));
