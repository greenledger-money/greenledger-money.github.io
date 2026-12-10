// App 外框：決定用哪個後端（Supabase 或試用模式）、登入狀態、頁面切換、底部分頁列
import Budget from './pages/Budget.jsx';
import { useEffect, useMemo, useState } from 'react';
import { LedgerProvider, useLedger } from './store.jsx';
import { Cute, Icon, PinkProvider, UIProvider, go, useRoute } from './ui/kit.jsx';
import { PinkAccounts, PinkHome, PinkMore } from './pages/Pink.jsx';
import EntrySheet from './ui/EntrySheet.jsx';
import RefundSheet from './ui/RefundSheet.jsx';
import Auth, { NewPassword } from './pages/Auth.jsx';
import Home from './pages/Home.jsx';
import Accounts, { AccountDetail } from './pages/Accounts.jsx';
import Transactions from './pages/Transactions.jsx';
import Reports, { ReportCategory, ReportTxns } from './pages/Reports.jsx';
import Stocks, { StockDetail, TradeSheet } from './pages/Stocks.jsx';
import { Categories, More, Recurring, Templates } from './pages/Manage.jsx';
import Subscriptions from './pages/Subscriptions.jsx';
import Import from './pages/Import.jsx';
import Inbox from './pages/Inbox.jsx';
import CardCapture from './pages/CardCapture.jsx';
import Friends from './pages/Friends.jsx';
import Worth from './pages/Worth.jsx';
import Goals from './pages/Goals.jsx';
import Year from './pages/Year.jsx';
import { Export, Privacy, Settings } from './pages/Settings.jsx';
import { createLocalBackend } from './data/local.js';
import { E2EEGate } from './ui/E2EEGate.jsx';
import { createSupabaseBackend } from './data/supabase.js';
import { seedDemo } from './data/sample.js';
import { hasSupabase, SUPABASE } from './config.js';
import { appearanceOf, applyAppIcon, iconKeyOf, statusBarColor } from './lib/themes.js';

const MODE_KEY = 'ledger.mode';
const THEME_KEY = 'ledger.theme';
const ACCENT_KEY = 'ledger.accent';
const ICON_KEY = 'ledger.icon';
// 粉紅主題用 justfont 的「粉圓」圓體（Google Fonts，OFL 授權）；只在選粉紅時才下載
function loadPinkFont() {
  if (document.getElementById('pink-font')) return;
  const l = document.createElement('link');
  l.id = 'pink-font'; l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Huninn&display=swap';
  document.head.appendChild(l);
}
// 打開 app 時先套上次的主題，不用等資料載完（避免先閃一下別的顏色）
try {
  const t = localStorage.getItem(THEME_KEY);
  if (t && t !== 'system') document.documentElement.dataset.theme = t;
  if (t === 'pink') loadPinkFont();
  const ac = localStorage.getItem(ACCENT_KEY);
  if (ac) document.documentElement.dataset.accent = ac;
  const ic = localStorage.getItem(ICON_KEY);
  if (ic && ic !== 'hamster') applyAppIcon(ic);
} catch { /* ignore */ }
const LAST_USER = 'ledger.lastUser';
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* ignore */ } },
};

/** 沒網路、連 supabase-js 都載不到時：用最後一次的快取資料，只能看不能改 */
function offlineBackend(user) {
  const no = () => Promise.reject(new Error('offline'));
  return {
    kind: 'supabase', offline: true, getUser: async () => user, onAuth: () => () => {}, loadAll: no, loadShared: no,
    insert: no, update: no, remove: no, removeImported: no, deleteAccount: no, signOut: async () => { store.set(LAST_USER, null); location.reload(); },
    passkey: { supported: false },
  };
}

const TABS = [
  { name: 'home', label: '首頁', icon: 'home' },
  { name: 'accounts', label: '帳戶', icon: 'wallet' },
  { name: 'add', label: '記一筆', icon: 'plus' },
  { name: 'reports', label: '報表', icon: 'chart' },
  { name: 'more', label: '更多', icon: 'more' },
];
// 粉紅主題的底部分頁（記一筆改成首頁右下角的鉛筆）
const PINK_TABS = [
  { name: 'home', label: '記帳本', icon: 'book' },
  { name: 'accounts', label: '錢包', icon: 'wallet' },
  { name: 'reports', label: '圖表分析', icon: 'pie' },
  { name: 'more', label: '更多', icon: 'more' },
];
const TAB_OF = { budget: 'more', rcat: 'reports', rtx: 'reports', account: 'accounts', transactions: 'more', stocks: 'more', stock: 'more', templates: 'more', recurring: 'more', subscriptions: 'more', categories: 'more', import: 'more', inbox: 'more', cards: 'more', friends: 'more', worth: 'accounts', goals: 'more', year: 'reports', export: 'more', settings: 'more', privacy: 'more' };

function Shell({ openEntry }) {
  const { status, data, actions, backend } = useLedger();
  const route = useRoute();
  const look = appearanceOf(data?.settings);
  const theme = look.girly ? 'pink' : look.mode;
  const pink = look.girly;
  const iconKey = iconKeyOf(data?.settings);
  useEffect(() => { applyAppIcon(iconKey); store.set(ICON_KEY, iconKey); }, [iconKey]);
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    store.set(THEME_KEY, theme === 'system' ? null : theme);
    if (theme === 'pink') loadPinkFont();
    document.documentElement.dataset.accent = look.accent;
    store.set(ACCENT_KEY, look.accent);
    // 手機最上面狀態列的顏色
    document.querySelectorAll('meta[name=theme-color]').forEach((meta) => {
      if (!meta.dataset.orig) meta.dataset.orig = meta.content;
      meta.content = statusBarColor(look) ?? meta.dataset.orig;
    });
  }, [theme, look.accent]); // eslint-disable-line react-hooks/exhaustive-deps
  if (status.loading && !data) return <div className="auth"><p className="center muted">載入中…</p></div>;
  if (status.error && !data) {
    return (
      <div className="auth">
        <div className="notice warn">{status.error}</div>
        <button className="btn primary" onClick={() => actions?.reload?.() ?? location.reload()}>重試</button>
        <button className="btn" onClick={() => backend.signOut()}>登出</button>
      </div>
    );
  }
  let page;
  switch (route.name) {
    case 'accounts': page = pink ? <PinkAccounts /> : <Accounts />; break;
    case 'account': page = <AccountDetail id={route.arg} key={route.arg} />; break;
    case 'transactions': page = <Transactions />; break;
    case 'reports': page = <Reports />; break;
    case 'rcat': page = <ReportCategory id={route.arg} key={route.arg} />; break;
    case 'rtx': page = <ReportTxns id={route.arg} key={route.arg} />; break;
    case 'more': page = pink ? <PinkMore /> : <More />; break;
    case 'budget': page = <Budget />; break;
    case 'stocks': page = <Stocks />; break;
    case 'stock': page = <StockDetail id={route.arg} key={route.arg} />; break;
    case 'templates': page = <Templates />; break;
    case 'recurring': page = <Recurring />; break;
    case 'subscriptions': page = <Subscriptions />; break;
    case 'categories': page = <Categories />; break;
    case 'import': page = <Import />; break;
    case 'inbox': page = <Inbox />; break;
    case 'cards': page = <CardCapture />; break;
    case 'friends': page = <Friends />; break;
    case 'worth': page = <Worth />; break;
    case 'goals': page = <Goals />; break;
    case 'year': page = <Year />; break;
    case 'export': page = <Export />; break;
    case 'settings': page = <Settings />; break;
    case 'privacy': page = <Privacy />; break;
    default: page = pink ? <PinkHome /> : <Home />;
  }
  const current = TAB_OF[route.name] ?? (TABS.some((t) => t.name === route.name) ? route.name : 'home');
  const banners = (
    <>
      {status.warning && <div className="notice warn banner" style={{ marginTop: 'calc(env(safe-area-inset-top) + 8px)' }}>{status.warning}</div>}
      {status.offline ? (
        <div className="notice warn banner" style={{ marginTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
          離線中：記的帳先存在手機，有網路會自動上傳{status.queued ? `（${status.queued} 筆待上傳）` : ''}
        </div>
      ) : status.queued > 0 && (
        <div className="notice banner" style={{ marginTop: 'calc(env(safe-area-inset-top) + 8px)' }}>{status.queued} 筆離線記的帳上傳中…</div>
      )}
    </>
  );
  if (pink) {
    const onHome = current === 'home';
    return (
      <div className="app pink-app">
        {banners}
        {page}
        {onHome && (
          <button type="button" className="pink-fab" aria-label="記一筆" onClick={() => openEntry({})}><Cute name="pencil" /></button>
        )}
        <nav className="pink-tabbar" aria-label="主選單">
          {PINK_TABS.map((t) => (
            <button key={t.name} className="ptab" aria-current={current === t.name ? 'page' : undefined} onClick={() => go(t.name)}>
              <Cute name={t.icon} />{t.label}
            </button>
          ))}
        </nav>
      </div>
    );
  }
  return (
    <div className="app">
      {banners}
      {page}
      <div className="tabbar">
        <nav aria-label="主選單">
          {TABS.map((t) => (t.name === 'add' ? (
            <button key={t.name} className="tab tab-add" aria-label="記一筆" onClick={() => openEntry({})}>
              <span><Icon name="plus" /></span>
            </button>
          ) : (
            <button key={t.name} className="tab" aria-current={current === t.name ? 'page' : undefined} onClick={() => go(t.name)}>
              <Icon name={t.icon} />{t.label}
            </button>
          )))}
        </nav>
      </div>
    </div>
  );
}

/** 把「是不是粉紅主題」傳給所有元件（Tile 會換成彩色圖示） */
function ThemeBridge({ children }) {
  const { data } = useLedger();
  return <PinkProvider value={appearanceOf(data?.settings).girly}>{children}</PinkProvider>;
}

function SignedIn({ backend, user }) {
  const [entry, setEntry] = useState(null);
  const [trade, setTrade] = useState(null);
  // key：連續開兩次記一筆（例如「再記一筆」）時重新建立表單，才會帶入新的資料
  const extra = useMemo(() => ({ openEntry: (o = {}) => setEntry({ ...o, key: Date.now() }), openTrade: (o = {}) => setTrade(o) }), []);
  return (
    <LedgerProvider backend={backend} user={user} key={user.id}>
      <ThemeBridge>
        <UIProvider extra={extra}>
          <Shell openEntry={extra.openEntry} />
          {entry && (entry.refundFor || entry.original?.refund_of
            ? <RefundSheet key={entry.key} originalId={entry.refundFor?.id} refundId={entry.original?.refund_of ? entry.original.id : null} onClose={() => setEntry(null)} />
            : <EntrySheet key={entry.key} original={entry.original} initial={entry.initial} onClose={() => setEntry(null)} />)}
          {trade && <TradeSheet original={trade.original} initial={trade.initial} onClose={() => setTrade(null)} />}
        </UIProvider>
      </ThemeBridge>
    </LedgerProvider>
  );
}

export default function App() {
  const local = useMemo(() => createLocalBackend(), []);
  const [supa, setSupa] = useState(null);
  const [state, setState] = useState({ ready: false, backend: null, user: null, recovery: false });

  useEffect(() => {
    let off = () => {};
    let offLocal = () => {};
    (async () => {
      // 1. 試用模式
      offLocal = local.onAuth((u) => setState((s) => (u ? { ...s, ready: true, backend: local, user: u } : s.backend === local ? { ...s, backend: null, user: null } : s)));
      if (store.get(MODE_KEY) === 'demo') {
        const u = await local.getUser();
        if (u) { setState({ ready: true, backend: local, user: u }); }
      }
      // 2. Supabase
      if (!hasSupabase) { setState((s) => ({ ...s, ready: true })); return; }
      let sb;
      try {
        sb = await createSupabaseBackend(SUPABASE);
      } catch {
        const last = store.get(LAST_USER);
        if (last && store.get(MODE_KEY) !== 'demo') setState({ ready: true, backend: offlineBackend(JSON.parse(last)), user: JSON.parse(last) });
        else setState((s) => ({ ...s, ready: true }));
        return;
      }
      setSupa(sb);
      off = sb.onAuth((u, event) => {
        if (event === 'PASSWORD_RECOVERY') { setState((s) => ({ ...s, recovery: true })); return; }
        if (u) {
          store.set(MODE_KEY, 'supabase'); store.set(LAST_USER, JSON.stringify(u));
          setState((s) => (s.user?.id === u.id && s.backend === sb ? s : { ...s, ready: true, backend: sb, user: u }));
        } else if (event === 'SIGNED_OUT') {
          store.set(LAST_USER, null);
          setState((s) => (s.backend === sb ? { ...s, backend: null, user: null } : s));
        }
      });
      if (store.get(MODE_KEY) !== 'demo') {
        const u = await sb.getUser();
        if (u) { store.set(LAST_USER, JSON.stringify(u)); setState({ ready: true, backend: sb, user: u }); return; }
      }
      setState((s) => ({ ...s, ready: true }));
    })();
    return () => { off(); offLocal(); };
  }, [local]);

  if (!state.ready) return <div className="auth"><p className="center muted">載入中…</p></div>;
  if (state.recovery && supa) return <NewPassword backend={supa} onDone={() => setState((s) => ({ ...s, recovery: false }))} />;
  if (!state.backend || !state.user) {
    return (
      <Auth supa={supa} hasDemoData={local.hasData()} onDemo={async () => {
        store.set(MODE_KEY, 'demo');
        const u = await local.startDemo(seedDemo);
        setState({ ready: true, backend: local, user: u });
      }} />
    );
  }
  return <E2EEGate backend={state.backend} user={state.user}>{(b) => <SignedIn backend={b} user={state.user} />}</E2EEGate>;
}
