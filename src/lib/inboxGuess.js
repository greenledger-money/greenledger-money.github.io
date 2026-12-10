// 刷卡推播、捷徑進來的待確認：伺服器沒猜到（加密帳號伺服器看不到內容）的帳戶和分類，在手機上補猜。
// 也標出「可能已經記過」：同一天、同金額、同帳戶已經有一筆支出。

const norm = (s) => String(s ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '');
const localDay = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function cardAccount(x, accounts) {
  const keys = [x.last4, x.mobile4, x.card].map(norm).filter(Boolean);
  if (!keys.length) return null;
  return accounts.find((a) => !a.hidden && (a.card_keys ?? []).some((k) => keys.includes(norm(k)))) ?? null;
}

function merchantCategory(merchant, txns, catOk) {
  const m = norm(merchant);
  if (!m) return null;
  let best = null;
  for (const t of txns) {
    if (t.type !== 'expense' || !catOk(t.category_id)) continue;
    if (norm(t.note) !== m && norm(t.counterparty) !== m) continue;
    if (!best || String(t.occurred_at) > String(best.occurred_at)) best = t;
  }
  return best?.category_id ?? null;
}

/** p＝待確認列；data＝store 的 data（accounts、transactions、categories、settings、tree） */
export function guessInbox(p, data) {
  const x = { ...(p.payload ?? {}) };
  const catOk = (id) => !!id && (data.tree?.byId ? data.tree.byId.has(id) : (data.categories ?? []).some((c) => c.id === id && !c.archived));
  if (p.source === 'card') {
    if (!x.account_id) x.account_id = cardAccount(x, data.accounts ?? [])?.id;
    if (!catOk(x.category_id)) {
      const map = data.settings?.bankCatMap ?? {};
      x.category_id = merchantCategory(x.merchant, data.transactions ?? [], catOk)
        ?? (catOk(map[x.bank_category]) ? map[x.bank_category] : undefined);
    }
  } else if (p.source === 'shortcut') {
    const kind = x.type === 'income' ? 'income' : 'expense';
    if (!catOk(x.category_id) && x.category) {
      const c = (data.categories ?? []).find((y) => y.kind === kind && !y.archived && norm(y.name) === norm(x.category));
      if (c) x.category_id = c.id;
    }
    if (!x.account_id && x.account) x.account_id = (data.accounts ?? []).find((a) => norm(a.name) === norm(x.account))?.id;
    if (!x.account_id && data.settings?.defaultAccountId) x.account_id = data.settings.defaultAccountId;
  } else return p;

  const day = localDay(x.at);
  const amt = Number(x.amount);
  x.maybe_dup = !!day && (data.transactions ?? []).some((t) => t.type === 'expense' && Number(t.amount) === amt
    && (!x.account_id || t.account_id === x.account_id) && localDay(t.occurred_at) === day && t.pending_item_id !== p.id);
  return { ...p, payload: x };
}
