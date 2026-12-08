// 粉紅主題的首頁（記帳本）、錢包、更多。功能跟原本的頁面一樣，只換版面。
import { useMemo, useRef, useState } from 'react';
import { useLedger, remember } from '../store.jsx';
import { Cute, Icon, Item, MoveButtons, Money, go, useAction, accountIcon, categoryIcon } from '../ui/kit.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { BudgetCard } from './Budget.jsx';
import { HomeNotices, PendingList, WorthCard, useTemplates } from './Home.jsx';
import { AccountSheet, GoalsStrip } from './Accounts.jsx';
import { useMoreLinks } from './Manage.jsx';
import { counts, twdOf, accountTypeLabel, orderedTypes } from '../lib/ledger.js';
import { fmt } from '../lib/money.js';
import { localDate, monthRange, parseYmd, shiftMonth, todayStr, daysInMonth, pad } from '../lib/dates.js';
import { APP } from '../config.js';

const short = (v) => Math.round(Math.abs(v)).toLocaleString('en-US');

/** 這個月每天的收入、支出（照首頁「含例外」的設定） */
function useDaily(month, incExc) {
  const { data } = useLedger();
  return useMemo(() => {
    const m = new Map();
    for (const t of data.statTxns) {
      const d = localDate(t.occurred_at);
      if (!d.startsWith(month) || !counts(t, data.accById, incExc)) continue;
      const x = m.get(d) ?? { exp: 0, inc: 0 };
      if (t.type === 'expense') x.exp += twdOf(t); else x.inc += twdOf(t);
      m.set(d, x);
    }
    return m;
  }, [data, month, incExc]);
}

/** 本月結餘的小走勢圖（每天累計） */
function Spark({ month, daily }) {
  const [y, m] = month.split('-').map(Number);
  const n = daysInMonth(y, m - 1);
  const today = todayStr();
  const last = today.startsWith(month) ? Number(today.slice(8)) : today < month ? 0 : n;
  const pts = [0];
  let acc = 0;
  for (let d = 1; d <= last; d++) { const x = daily.get(`${month}-${pad(d)}`); if (x) acc += x.inc - x.exp; pts.push(acc); }
  const W = 150; const H = 56;
  const lo = Math.min(0, ...pts); const hi = Math.max(0, ...pts);
  const span = hi - lo || 1;
  const X = (i) => (i / Math.max(last, 7)) * W;
  const Y = (v) => H - 6 - ((v - lo) / span) * (H - 12);
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
  const endX = X(pts.length - 1); const endY = Y(pts[pts.length - 1]);
  return (
    <svg className="pk-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" preserveAspectRatio="none">
      <path d={`${line}L${endX} ${H}L0 ${H}Z`} className="area" />
      <path d={`M0 ${Y(0)}H${W}`} className="zero" />
      <path d={line} className="ln" />
      <circle cx={endX} cy={endY} r="3.5" className="dot" />
    </svg>
  );
}

const WEEK = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];

function MonthCalendar({ month, day, setDay, daily, show }) {
  const [y, m] = month.split('-').map(Number);
  const n = daysInMonth(y, m - 1);
  const lead = parseYmd(`${month}-01`).getDay();
  const today = todayStr();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => `${month}-${pad(i + 1)}`)];
  return (
    <div className="pk-cal">
      {WEEK.map((w, i) => <span key={w} className={`wh ${i === 0 || i === 6 ? 'we' : ''}`}>{w}</span>)}
      {cells.map((d, i) => {
        if (!d) return <span key={`e${i}`} />;
        const x = daily.get(d);
        const v = !x ? 0 : show === 'exp' ? x.exp : show === 'inc' ? x.inc : x.inc - x.exp;
        const wd = (lead + Number(d.slice(8)) - 1) % 7;
        return (
          <button key={d} type="button" className={`cd ${wd === 0 || wd === 6 ? 'we' : ''} ${d === today ? 'today' : ''}`} aria-pressed={d === day} onClick={() => setDay(d)}>
            <b className="num">{Number(d.slice(8))}</b>
            <span className={`num amt ${show === 'exp' || v < 0 ? 'expense' : 'income'}`}>{v ? short(v) : ''}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PinkHome() {
  const { data, user, actions } = useLedger();
  const [run] = useAction();
  const today = todayStr();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState(today);
  const [mode, setModeRaw] = useState(() => remember.get('pinkHomeMode', 'list'));
  const [show, setShow] = useState('net');
  const pendingRef = useRef(null);
  const setMode = (v) => { setModeRaw(v); remember.set('pinkHomeMode', v); };
  const incExc = data.settings.includeExceptions !== false;
  const daily = useDaily(month, incExc);
  const { homeShowWorth, homeShowTemplates, homeShowBudget } = data.settings;
  const tpl = useTemplates();

  let income = 0; let expense = 0;
  for (const x of daily.values()) { income += x.inc; expense += x.exp; }
  const net = income - expense;
  const monthTxns = useMemo(() => {
    const { from, to } = monthRange(month);
    return data.transactions.filter((t) => { const ms = Date.parse(t.occurred_at); return ms >= from.getTime() && ms < to.getTime(); });
  }, [data.transactions, month]);
  const dayTxns = useMemo(() => data.transactions.filter((t) => localDate(t.occurred_at) === day), [data.transactions, day]);
  const moveMonth = (k) => { const next = shiftMonth(month, k); setMonth(next); setDay(next === today.slice(0, 7) ? today : `${next}-01`); };
  const [y, m] = month.split('-');

  return (
    <>
      <header className="pk-hero">
        <div className="pk-toprow">
          <button className="pk-ibtn" aria-label="搜尋明細" onClick={() => go('transactions')}><Icon name="search" /></button>
          <span className="grow" />
          <div className="pk-mode" role="group" aria-label="顯示方式">
            <button type="button" aria-label="詳情" aria-pressed={mode === 'list'} onClick={() => setMode('list')}><Cute name="list" />{mode === 'list' && '詳情'}</button>
            <button type="button" aria-label="日曆" aria-pressed={mode === 'cal'} onClick={() => setMode('cal')}><Cute name="calendar" />{mode === 'cal' && '日曆'}</button>
          </div>
        </div>
        <h1>{APP.name}{user.demo && <small>（試用）</small>}</h1>
        {homeShowTemplates && (
          <div className="pk-shelf" aria-label="範本">
            {tpl.sorted.map((t) => (
              <button key={t.id} type="button" className="pk-shelf-item" disabled={tpl.busy} onClick={() => tpl.use(t)}>
                <Cute name={t.type === 'transfer' ? 'swap' : categoryIcon(data.tree, t.category_id)} size={44} /><span>{t.mode === 'instant' ? '⚡︎' : ''}{t.name}</span>
              </button>
            ))}
            <button type="button" className="pk-shelf-item add" onClick={() => go('templates')}>
              <span className="plus" aria-hidden="true">＋</span><span>{tpl.sorted.length ? '管理範本' : '新增範本'}</span>
            </button>
          </div>
        )}
      </header>

      <main className="pk-body">
        <section className="pk-card pk-summary">
          <span className="pk-badge"><Cute name="book" size={54} /></span>
          <div className="pk-monthbar">
            <button type="button" className="pk-arrow prev" aria-label="上個月" onClick={() => moveMonth(-1)}><Icon name="back" /></button>
            <label className="pk-month">
              <span className="num">{y}/{m}</span><span className="caret" aria-hidden="true">▾</span>
              <input type="month" value={month} aria-label="選月份" onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setDay(`${e.target.value}-01`); } }} />
            </label>
            <button type="button" className="pk-arrow" aria-label="下個月" onClick={() => moveMonth(1)}><Icon name="chev" /></button>
            <span className="grow" />
            <button type="button" className="pk-ibtn2" aria-label={`待確認 ${data.pending.length} 筆`} onClick={() => pendingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              <Cute name="mail" size={40} />{data.pending.length > 0 && <i className="pk-dot">{data.pending.length}</i>}
            </button>
            <span className="pk-vsep" />
            <button type="button" className="pk-ibtn2" aria-pressed={incExc} aria-label={incExc ? '收支含例外（按一下改成不含）' : '收支不含例外（按一下改成含）'}
              onClick={() => run(() => actions.updateSettings({ includeExceptions: !incExc }))}>
              <Cute name="eye" size={40} />{incExc && <i className="pk-check"><Icon name="check" /></i>}
            </button>
          </div>
          <div className="pk-netrow">
            <button type="button" className={`pk-net num ${net < 0 ? 'expense' : 'income'}`} onClick={() => go('reports')}>
              {net < 0 ? '-' : ''}${short(net)}<Icon name="chev" className="chev" />
            </button>
            <Spark month={month} daily={daily} />
          </div>
          <div className="pk-io">
            <button type="button" onClick={() => go('reports')}><span>支出</span><b className="num expense">${short(expense)}</b><Icon name="chev" className="chev" /></button>
            <button type="button" onClick={() => go('reports')}><span>收入</span><b className="num income">${short(income)}</b><Icon name="chev" className="chev" /></button>
          </div>
          {!incExc && <div className="small muted pk-note">不含例外</div>}
        </section>

        <HomeNotices />
        {homeShowWorth && <WorthCard />}
        {homeShowBudget && <BudgetCard month={month} />}

        {mode === 'cal' ? (
          <>
            <section className="pk-card pk-calcard">
              <MonthCalendar month={month} day={day} setDay={setDay} daily={daily} show={show} />
              <div className="pk-seg" role="group" aria-label="日曆顯示">
                {[['exp', '支出'], ['inc', '收入'], ['net', '總額']].map(([v, l]) => <button key={v} type="button" aria-pressed={show === v} onClick={() => setShow(v)}>{l}</button>)}
              </div>
              <div className="pk-totals">
                <div><b className={`num ${net < 0 ? 'expense' : 'income'}`}>{net < 0 ? '-' : ''}${short(net)}</b><span>總額</span></div>
                <div><b className="num income">${short(income)}</b><span>收入</span></div>
                <div><b className="num expense">${short(expense)}</b><span>支出</span></div>
              </div>
            </section>
            {dayTxns.length ? <TxnList txns={dayTxns} /> : <PinkEmpty text={day === today ? '今天還沒有記帳喔！' : '這天沒有記帳'} />}
          </>
        ) : monthTxns.length ? <TxnList txns={monthTxns} /> : <PinkEmpty text="當期還沒有記帳喔！" />}

        <div ref={pendingRef} style={{ scrollMarginTop: 12 }}><PendingList /></div>
      </main>
    </>
  );
}

function PinkEmpty({ text }) {
  return <div className="pk-empty"><Cute name="face" size={64} /><b>{text}</b></div>;
}

export function PinkAccounts() {
  const { data, actions } = useLedger();
  const [run] = useAction();
  const [edit, setEdit] = useState(null);
  const [sorting, setSorting] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const inc = data.settings.worthIncludeStocks;
  const rows = data.worth.rows.filter((r) => inc || r.account.type !== 'brokerage');
  const assets = rows.reduce((s, r) => s + Math.max(0, r.twd), 0);
  const debts = rows.reduce((s, r) => s + Math.min(0, r.twd), 0);
  const total = inc ? data.worth.total : data.worthNoStocks;
  const visible = data.accounts.filter((a) => !a.hidden);
  const hidden = data.accounts.filter((a) => a.hidden);
  const types = orderedTypes(data.settings.accountTypeOrder);
  const shownTypes = types.filter((t) => visible.some((a) => a.type === t.value));
  const moveType = (ids) => {
    const rest = types.map((t) => t.value).filter((v) => !ids.includes(v));
    run(() => actions.updateSettings({ accountTypeOrder: [...ids, ...rest] }));
  };
  const row = (a, groupIds) => {
    if (sorting) {
      return (
        <Item key={a.id} title={a.name} sub={accountTypeLabel(a.type)} chevron={false} left={<Cute name={accountIcon(a)} size={44} />}>
          <MoveButtons ids={groupIds} id={a.id} label={a.name} onMove={(ids) => run(() => actions.reorder('accounts', ids))} />
        </Item>
      );
    }
    const isBrk = a.type === 'brokerage';
    const native = isBrk ? data.stockValue.get(a.id)?.native ?? 0 : data.balances.get(a.id);
    const twd = data.worth.rows.find((r) => r.account.id === a.id)?.twd;
    const sub = isBrk ? '股票市值' : data.unsettled.get(a.id) ? `待交割 ${fmt(data.unsettled.get(a.id), a.currency, { sign: true })}` : null;
    return (
      <button key={a.id} type="button" className="pk-acc" onClick={() => go('account', a.id)}>
        <Cute name={accountIcon(a)} size={56} />
        <span className="grow"><b>{a.name}</b>{sub && <small>{sub}</small>}</span>
        <span className="right">
          <Money value={native} currency={a.currency} className={native < 0 ? 'expense' : ''} />
          <small className="num">{a.currency}{a.currency !== 'TWD' && twd != null ? ` ≈ ${fmt(twd)}` : ''}</small>
        </span>
      </button>
    );
  };
  return (
    <>
      <header className="pk-hero pk-wallet">
        <div className="pk-toprow">
          <button className="pk-ibtn" aria-label="淨資產走勢" onClick={() => go('worth')}><Icon name="book" /></button>
          <span className="grow" />
          <button className={`pk-ibtn ${inc ? 'on' : ''}`} aria-pressed={!!inc} aria-label={inc ? '淨資產含股票（按一下改成不含）' : '淨資產不含股票（按一下改成含）'}
            onClick={() => run(() => actions.updateSettings({ worthIncludeStocks: !inc }))}><Icon name="stock" /></button>
          <button className="pk-ibtn" aria-label={sorting ? '完成排序' : '排序'} onClick={() => setSorting(!sorting)}>{sorting ? <Icon name="check" /> : <Icon name="list" />}</button>
          {!sorting && <button className="pk-ibtn" aria-label="新增帳戶" onClick={() => setEdit({})}><Icon name="plus" /></button>}
        </div>
        <h1>錢包</h1>
        <div className="pk-worth">
          <span>淨資產{inc ? '' : '（不含股票）'}</span>
          <b className="num">{fmt(total)}</b>
        </div>
        <div className="pk-ad">
          <div><span>資產</span><b className="num">{fmt(assets)}</b></div>
          <div><span>負債</span><b className="num">{fmt(Math.abs(debts))}</b></div>
        </div>
        {data.worth.missingRate.length > 0 && <div className="small">缺少 {data.worth.missingRate.map((a) => a.currency).join('、')} 匯率，未計入</div>}
      </header>
      <main className="pk-body pk-flat">
        {shownTypes.map((t) => {
          const list = visible.filter((a) => a.type === t.value);
          const sum = data.worth.rows.filter((r) => r.account.type === t.value).reduce((s, r) => s + r.twd, 0);
          return (
            <section key={t.value} className="pk-card pk-group">
              <div className="pk-ghead">
                <span className="grow">{t.label}</span>
                {sorting
                  ? <MoveButtons label={`「${t.label}」這一類`} ids={shownTypes.map((x) => x.value)} id={t.value} onMove={moveType} />
                  : <span className="num">{sum < 0 ? '負債' : '資產'}: {fmt(Math.abs(sum))}</span>}
              </div>
              {list.map((a) => row(a, list.map((x) => x.id)))}
            </section>
          );
        })}
        {hidden.length > 0 && (
          <section className="pk-card pk-group">
            <button type="button" className="pk-ghead" onClick={() => setShowHidden(!showHidden)}>
              <span className="grow">已隱藏的帳戶（{hidden.length}）</span><Icon name={showHidden || sorting ? 'up' : 'down'} className="chev" />
            </button>
            {(showHidden || sorting) && hidden.map((a) => row(a, hidden.map((x) => x.id)))}
          </section>
        )}
        <GoalsStrip />
      </main>
      {edit && <AccountSheet original={edit.id ? edit : null} onClose={() => setEdit(null)} />}
    </>
  );
}

export function PinkMore() {
  const links = useMoreLinks();
  return (
    <>
      <header className="pk-bar">
        <h1>更多</h1>
        <button className="pk-ibtn" aria-label="設定" onClick={() => go('settings')}><Icon name="gear" /></button>
      </header>
      <main className="pk-grid">
        {links.map(([href, icon, title, sub]) => (
          <a key={href} href={`#${href}`} className="pk-tile" title={sub || undefined}>
            <Cute name={icon} size={64} />
            <b>{title}</b>
          </a>
        ))}
      </main>
    </>
  );
}
