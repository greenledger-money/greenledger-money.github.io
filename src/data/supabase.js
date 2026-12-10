// 正式模式的後端：Supabase（Postgres＋Auth）。
// supabase-js 在執行時從 CDN 載入，所以專案本身不用安裝它。
// 前端只放 publishable key；所有權限由資料庫的 Row Level Security 保證。

import { TABLES } from './relations.js';
import { holdPassword } from './pendingPassword.js';

// Passkey 需要 supabase-js 2.105.0 以上
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const PAGE = 1000;
// 分頁要有固定順序；不是每張表都有 id 欄位
const ORDER = { profiles: ['user_id'], fx_rates: ['currency', 'rate_date'], stock_prices: ['market', 'symbol', 'price_date'] };
const CHUNK = 500;

const unwrap = ({ data, error }) => { if (error) throw error; return data; };

export async function createSupabaseBackend({ url, key, createClient: injected }) {
  const sdk = SDK_URL;
  const createClient = injected ?? (await import(/* @vite-ignore */ sdk)).createClient; // 測試時可以換成假的
  const sb = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, experimental: { passkey: true } },
  });

  const toUser = (u) => (u ? { id: u.id, email: u.email, demo: false } : null);

  /** 讀整張表：第一頁順便拿總筆數，剩下的頁同時抓 */
  async function selectAll(table, build = (q) => q) {
    const page = (from, count) => {
      let q = build(sb.from(table).select('*', count ? { count: 'exact' } : undefined));
      for (const col of ORDER[table] ?? ['id']) q = q.order(col);
      return q.range(from, from + PAGE - 1);
    };
    const first = await page(0, true);
    if (first.error) throw first.error;
    const out = [...first.data];
    const total = first.count ?? out.length;
    if (out.length < PAGE || total <= PAGE) return out;
    const rest = await Promise.all(Array.from({ length: Math.ceil(total / PAGE) - 1 }, (_, i) => page((i + 1) * PAGE).then(unwrap)));
    for (const rows of rest) out.push(...rows);
    return out;
  }

  const redirect = () => `${location.origin}${location.pathname}`;

  return {
    kind: 'supabase',
    client: sb,
    async getUser() {
      const { data } = await sb.auth.getSession();
      return toUser(data.session?.user);
    },
    onAuth(cb) {
      const { data } = sb.auth.onAuthStateChange((event, session) => cb(toUser(session?.user), event));
      return () => data.subscription.unsubscribe();
    },
    async signUp(email, password) {
      return unwrap(await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect() } }));
    },
    async signIn(email, password) {
      holdPassword(password);   // 登入事件可能比這裡先回來，所以先放著；失敗就清掉
      const r = await sb.auth.signInWithPassword({ email, password });
      if (r.error) holdPassword(null);
      return unwrap(r);
    },
    /** 確認密碼對不對（加密那邊用；同一個帳號重新登入一次） */
    async checkPassword(email, password) { const { error } = await sb.auth.signInWithPassword({ email, password }); return !error; },
    async resetPassword(email) { return unwrap(await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect() })); },
    async updatePassword(password) { holdPassword(password);
      const r = await sb.auth.updateUser({ password });
      if (r.error) holdPassword(null);
      return unwrap(r); },
    async signOut() { await sb.auth.signOut(); },
    /** 自動備份的狀態（上次快照、上次異地備份的時間），只有時間沒有資料內容 */
    async backupStatus() { return unwrap(await sb.rpc('backup_status')); },
    /** 用備份檔的資料覆蓋自己帳號的全部資料（覆蓋前資料庫會自動再存一份快照） */
    async restoreBackup(data, fromUser) { return unwrap(await sb.rpc('restore_my_backup', { p_data: data, p_from_user: fromUser })); },
    async deleteAccount() {
      unwrap(await sb.rpc('delete_my_account'));
      await sb.auth.signOut({ scope: 'local' });
    },
    passkey: {
      supported: typeof window !== 'undefined' && !!window.PublicKeyCredential && typeof sb.auth.signInWithPasskey === 'function',
      signIn: async () => unwrap(await sb.auth.signInWithPasskey()),
      register: async () => unwrap(await sb.auth.registerPasskey()),
      list: async () => unwrap(await sb.auth.passkey.list()) ?? [],
      remove: async (passkeyId) => unwrap(await sb.auth.passkey.delete({ passkeyId })),
    },

    async loadAll() {
      const entries = await Promise.all(TABLES.map(async (t) => [t, await selectAll(t)]));
      return Object.fromEntries(entries);
    },

    /** 公開資料：用到的幣別的匯率、持有股票最近 13 個月的收盤價 */
    async loadShared({ currencies = [], symbols = [], since }) {
      const [fx_rates, stock_prices] = await Promise.all([
        currencies.length ? selectAll('fx_rates', (q) => q.in('currency', currencies)) : [],
        symbols.length ? selectAll('stock_prices', (q) => q.in('symbol', symbols).gte('price_date', since)) : [],
      ]);
      return { fx_rates, stock_prices };
    },

    async insert(table, rows, { ignoreDuplicates = false, onConflict } = {}) {
      const out = [];
      for (let i = 0; i < rows.length; i += CHUNK) {
        const chunk = rows.slice(i, i + CHUNK);
        const q = sb.from(table);
        const res = ignoreDuplicates || onConflict
          ? await q.upsert(chunk, { onConflict, ignoreDuplicates, defaultToNull: false }).select()
          : await q.insert(chunk, { defaultToNull: false }).select();
        out.push(...unwrap(res));
      }
      return out;
    },

    async update(table, id, patch) {
      const keyCol = table === 'profiles' ? 'user_id' : 'id';
      return unwrap(await sb.from(table).update(patch).eq(keyCol, id).select().single());
    },

    /** 單列（加密帳號部分更新時，快取裡找不到完整內容才用） */
    async getRow(table, id) {
      const keyCol = table === 'profiles' ? 'user_id' : 'id';
      return unwrap(await sb.from(table).select('*').eq(keyCol, id).maybeSingle());
    },

    /** 端對端加密：不加密名單、包好的鑰匙、要抓股價的代號 */
    e2ee: {
      async status() {
        const [ex, keys] = await Promise.all([
          sb.from('e2ee_exempt').select('user_id').maybeSingle(),
          sb.from('user_keys').select('*').maybeSingle(),
        ]);
        if (ex.error) throw ex.error;
        if (keys.error) throw keys.error;
        return { exempt: !!ex.data, keys: keys.data ?? null };
      },
      async saveKeys(row, isNew) {
        return isNew
          ? unwrap(await sb.from('user_keys').insert([row]).select().single())
          : unwrap(await sb.from('user_keys').update({ ...row, updated_at: new Date().toISOString() }).eq('user_id', row.user_id).select().single());
      },
      async trackSymbols(items) { if (items.length) unwrap(await sb.rpc('track_symbols', { items })); },
    },

    /** 捷徑／信箱用的記帳碼（只存雜湊，原本的碼只在產生時顯示一次） */
    inboxTokens: {
      list: async () => unwrap(await sb.from('inbox_tokens').select('id,label,created_at,last_used_at').order('created_at')) ?? [],
      add: async (row) => unwrap(await sb.from('inbox_tokens').insert([row]).select('id,label,created_at,last_used_at').single()),
      remove: async (id) => { unwrap(await sb.from('inbox_tokens').delete().eq('id', id)); },
    },
    inboxUrl: `${url.replace(/\/$/, '')}/rest/v1/rpc/inbox_add`,
    cardUrl: `${url.replace(/\/$/, '')}/rest/v1/rpc/inbox_add_card`,
    inboxKey: key,

    /** 多筆改成同樣的內容（一次 100 筆） */
    async updateMany(table, ids, patch) {
      const out = [];
      for (let i = 0; i < ids.length; i += 100) {
        out.push(...unwrap(await sb.from(table).update(patch).in('id', ids.slice(i, i + 100)).select()));
      }
      return out;
    },

    async remove(table, ids) {
      // id 放在網址裡，一次 100 個以免網址太長
      for (let i = 0; i < ids.length; i += 100) {
        unwrap(await sb.from(table).delete().in('id', ids.slice(i, i + 100)));
      }
    },

    /** 刪掉之前從某個 App 匯入的交易（重新匯入用）；source：'cw_import'｜'moneyplus_import' */
    async removeImported(source = 'cw_import') {
      unwrap(await sb.from('transactions').delete().eq('source', source));
    },
  };
}
