// 訂閱：每月扣款（停訂／重新訂閱）或一次付好幾個月（平攤、續訂）；最上面是每月訂閱總花費
import { useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Item, Page, Section, Seg, Sheet, Toggle, back, useAction, useUI } from '../ui/kit.jsx';
import { AccountSelect, CategoryButton } from '../ui/pickers.jsx';
import { subscriptionStatus, prepaidEnd, renewedEnd, monthlyOf } from '../lib/subscriptions.js';
import { describe, splitMine } from '../lib/recurring.js';
import { dayLabel, todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';

const BILLING = [{ value: 'monthly', label: '每月扣款' }, { value: 'prepaid', label: '一次付好幾個月' }];

/** 從現有的固定收支挑一條變成訂閱 */
function PickRecurring({ onClose }) {
  const { data, actions } = useLedger();
  const [run, busy] = useAction();
  const linked = new Set(data.subscriptions.map((s) => s.recurring_id).filter(Boolean));
  const rules = data.recurring_rules.filter((r) => r.type === 'expense' && !linked.has(r.id));
  return (
    <Sheet title="從固定收支加入" onClose={onClose}>
      <div className="list">
        {rules.length ? rules.map((r) => (
          <Item key={r.id} title={r.name} sub={`${describe(r)} · ${fmt(r.amount)}${r.interval_unit !== 'month' || Number(r.interval_count) !== 1 ? ` · 每月約 ${fmt(monthlyOf(r))}` : ''}`}
            onClick={async () => { if (!busy && await run(() => actions.setRecurringSubscription(r, true), `已加入 ${r.name}`)) onClose(); }} chevron />
        )) : <Empty>沒有可以加入的支出固定收支</Empty>}
      </div>
    </Sheet>
  );
}

function SubSheet({ original, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const lastAcc = data.subscriptions.at(-1)?.account_id ?? null;
  const [f, setF] = useState(() => (original
    ? { ...original, amount: String(Number(original.amount)), period_months: String(original.period_months) }
    : { name: '', billing: 'monthly', amount: '', period_months: '3', account_id: lastAcc, category_id: null, start_date: todayStr(), note: '', record: true }));
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const prepaid = f.billing === 'prepaid';

  async function save() {
    if (!f.name.trim()) return setErr('請輸入名稱');
    if (!(Number(f.amount) > 0)) return setErr('請輸入金額');
    if (prepaid && !(Number(f.period_months) >= 1)) return setErr('請輸入幾個月');
    if (!f.account_id) return setErr('請選擇付款帳戶');
    if (!f.category_id) return setErr('請選擇分類');
    if (await run(() => actions.saveSubscription(f, original), '已儲存')) onClose();
  }
  async function remove() {
    if (!(await confirm(`刪除「${original.name}」？已經記好的帳不會被刪。`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.deleteSubscription(original), '已刪除')) onClose();
  }

  return (
    <Sheet title={original ? '修改訂閱' : '新增訂閱'} onClose={onClose} onSave={save} saving={busy} full>
      <div className="form">
        <Field label="名稱"><input className="input" value={f.name} onChange={set('name')} placeholder="例如：Netflix、YouTube Premium" /></Field>
        {!original && <Seg value={f.billing} onChange={set('billing')} options={BILLING} />}
        <div className="grid2">
          <Field label={prepaid ? '一次付多少' : '每月多少'}><input className="input num" inputMode="decimal" value={f.amount} onChange={set('amount')} /></Field>
          {prepaid
            ? <Field label="付幾個月"><input className="input num" inputMode="numeric" value={f.period_months} onChange={set('period_months')} /></Field>
            : <Field label={original ? '開始日' : '第一次扣款'}><input className="input" type="date" value={f.start_date} onChange={set('start_date')} disabled={!!original} /></Field>}
        </div>
        {prepaid && !original && <Field label="付款日"><input className="input" type="date" value={f.start_date} onChange={set('start_date')} /></Field>}
        <div className="formlist">
          <div className="frow"><span className="lbl">付款帳戶</span><div className="ctrl"><AccountSelect className="" value={f.account_id} onChange={set('account_id')} /></div></div>
          <div className="frow"><span className="lbl">分類</span><div className="ctrl"><CategoryButton kind="expense" value={f.category_id} onChange={set('category_id')} /></div></div>
          {prepaid && !original && (
            <div className="frow"><span className="lbl">記一筆支出</span><span className="grow small muted">已經自己記過就關掉</span><Toggle label="記一筆支出" checked={f.record} onChange={set('record')} /></div>
          )}
        </div>
        {prepaid && Number(f.amount) > 0 && Number(f.period_months) >= 1 && (
          <p className="small muted" style={{ margin: 0 }}>
            到期日 {prepaidEnd(f.start_date, Number(f.period_months))}；報表每月算 {fmt(Number(f.amount) / Number(f.period_months))}
          </p>
        )}
        {!prepaid && !original && <p className="small muted" style={{ margin: 0 }}>每月到期會出現在首頁「待確認」，停訂後就不再產生。</p>}
        {err && <div className="error">{err}</div>}
        {original && <button className="btn danger block" onClick={remove} disabled={busy}>刪除訂閱</button>}
      </div>
    </Sheet>
  );
}

/** 續訂（一次付）或重新訂閱／停訂（每月扣款） */
function ActionSheet({ sub, mode, onClose }) {
  const { actions } = useLedger();
  const [run, busy] = useAction();
  const today = todayStr();
  const [f, setF] = useState({ date: today, amount: String(Number(sub.amount)), months: String(sub.period_months) });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const title = { renew: `續訂 ${sub.name}`, restart: `重新訂閱 ${sub.name}`, stop: `停訂 ${sub.name}` }[mode];
  async function save() {
    const fn = mode === 'renew' ? () => actions.renewSubscription(sub, f)
      : mode === 'restart' ? () => actions.restartSubscription(sub, f.date) : () => actions.stopSubscription(sub, f.date);
    if (await run(fn, mode === 'stop' ? '已停訂' : '已續訂')) onClose();
  }
  return (
    <Sheet title={title} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label={mode === 'stop' ? '停訂日（這天之後不再扣款）' : mode === 'restart' ? '下次扣款日' : '付款日'}>
          <input className="input" type="date" value={f.date} onChange={set('date')} />
        </Field>
        {mode === 'renew' && (
          <>
            <div className="grid2">
              <Field label="付多少"><input className="input num" inputMode="decimal" value={f.amount} onChange={set('amount')} /></Field>
              <Field label="幾個月"><input className="input num" inputMode="numeric" value={f.months} onChange={set('months')} /></Field>
            </div>
            <p className="small muted" style={{ margin: 0 }}>會記一筆支出，新的到期日 {renewedEnd(sub, f.date, Number(f.months) || 1)}</p>
          </>
        )}
      </div>
    </Sheet>
  );
}

export default function Subscriptions() {
  const { data } = useLedger();
  const [sheet, setSheet] = useState(null);
  const today = todayStr();
  const rows = useMemo(() => data.subscriptions.map((s) => ({
    s, st: subscriptionStatus(s, data.recurring_rules.find((r) => r.id === s.recurring_id), today),
  })), [data.subscriptions, data.recurring_rules, today]);
  const active = rows.filter((r) => r.st.active).sort((a, b) => String(a.st.due ?? '9').localeCompare(String(b.st.due ?? '9')));
  const ended = rows.filter((r) => !r.st.active).sort((a, b) => String(b.s.end_date ?? '').localeCompare(String(a.s.end_date ?? '')));
  const monthly = active.reduce((x, r) => x + r.st.monthly, 0);

  const row = ({ s, st }) => {
    const acc = data.accById.get(s.account_id);
    const rule = data.recurring_rules.find((r) => r.id === s.recurring_id);
    const when = st.due ? `${st.label} ${dayLabel(st.due)}${st.active && st.daysLeft != null ? `（${st.daysLeft <= 0 ? '今天' : `${st.daysLeft} 天後`}）` : ''}` : st.label;
    const soon = s.billing === 'prepaid' && st.active && st.daysLeft != null && st.daysLeft <= 7;
    return (
      <div key={s.id} className="item" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="main" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', font: 'inherit', color: 'inherit' }} onClick={() => setSheet({ kind: 'edit', sub: s })}>
          <div className="title">{s.name}</div>
          <div className={`sub ${soon ? 'expense' : ''}`}>{when}</div>
          <div className="sub">{s.billing === 'prepaid' ? `一次 ${fmt(s.amount)}／${s.period_months} 個月` : rule ? `${describe(rule)} ${fmt(rule.amount)}${rule.split ? `，我出 ${fmt(splitMine(rule.amount, rule.split))}` : ''}` : '每月扣款'} · {acc?.name ?? ''}</div>
        </button>
        <div className="value"><span className="num">{fmt(st.monthly)}</span><span className="small muted">每月</span></div>
        <div className="row-flex" style={{ width: '100%', justifyContent: 'flex-end' }}>
          {s.billing === 'prepaid'
            ? <button className="btn small" onClick={() => setSheet({ kind: 'renew', sub: s })}>續訂</button>
            : st.active
              ? <button className="btn small" onClick={() => setSheet({ kind: 'stop', sub: s })}>停訂</button>
              : <button className="btn small" onClick={() => setSheet({ kind: 'restart', sub: s })}>重新訂閱</button>}
        </div>
      </div>
    );
  };

  return (
    <Page title="訂閱" onBack={() => back('more')}>
      <div className="card hero">
        <div>
          <div className="label">每月訂閱</div>
          <div className="big num">{fmt(monthly)}</div>
        </div>
        <div className="small muted">在訂 {active.length} 個 · 一年約 {fmt(monthly * 12)}</div>
      </div>
      <div className="grid2">
        <button className="btn primary" onClick={() => setSheet({ kind: 'edit' })}>＋ 新增訂閱</button>
        <button className="btn" onClick={() => setSheet({ kind: 'pick' })}>從固定收支加入</button>
      </div>
      <Section title="在訂中">
        <div className="list">{active.length ? active.map(row) : <Empty>沒有在訂的</Empty>}</div>
      </Section>
      {ended.length > 0 && (
        <Section title="已停">
          <div className="list">{ended.map(row)}</div>
        </Section>
      )}
      {sheet?.kind === 'edit' && <SubSheet original={sheet.sub} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'pick' && <PickRecurring onClose={() => setSheet(null)} />}
      {sheet && !['edit', 'pick'].includes(sheet.kind) && <ActionSheet sub={sheet.sub} mode={sheet.kind} onClose={() => setSheet(null)} />}
    </Page>
  );
}
