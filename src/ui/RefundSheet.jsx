// 退款：連在原本那筆支出上（可部分退、可退到別的帳戶）；報表裡原分類的花費會扣掉
import { useState } from 'react';
import { useLedger } from '../store.jsx';
import { Field, Sheet, useAction, useUI } from './kit.jsx';
import { AccountSelect } from './pickers.jsx';
import { fmt, round2 } from '../lib/money.js';
import { fromInputDateTime, toInputDateTime } from '../lib/dates.js';
import { refundedOf } from '../lib/ledger.js';

export default function RefundSheet({ originalId, refundId, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const refund = refundId ? data.transactions.find((t) => t.id === refundId) : null;
  const original = data.transactions.find((t) => t.id === (refund?.refund_of ?? originalId));
  const others = data.transactions.filter((t) => t.refund_of === original?.id && t.id !== refundId);
  const done = original ? refundedOf(original, others) : 0;
  const left = original ? round2(Number(original.amount) - done) : 0;
  const [amount, setAmount] = useState(refund ? String(Number(refund.amount)) : String(left > 0 ? left : ''));
  const [accountId, setAccountId] = useState(refund?.account_id ?? original?.account_id);
  const [when, setWhen] = useState(toInputDateTime(refund?.occurred_at ?? new Date().toISOString()));
  const [note, setNote] = useState(refund?.note ?? '');
  const [error, setError] = useState('');

  if (!original) return <Sheet title="退款" onClose={onClose}><p className="muted">找不到原本那筆支出</p></Sheet>;
  const oAcc = data.accById.get(original.account_id);
  const acc = data.accById.get(accountId);
  const path = data.tree.path(original.category_id);

  async function save() {
    setError('');
    try {
      await actions.saveRefund({ original, amount: Number(amount), account_id: accountId, occurred_at: fromInputDateTime(when), note }, refund);
    } catch (e) { setError(e.message); return; }
    onClose(true);
  }
  async function remove() {
    if (!(await confirm('刪除這筆退款？', { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.deleteTxn(refund), '已刪除')) onClose(true);
  }

  return (
    <Sheet title={refund ? '修改退款' : '退款'} onClose={onClose} onSave={save} saving={busy}>
      <div className="card refund-src">
        <div className="small muted">原本的支出</div>
        <div className="row-flex"><b className="grow">{path}</b><b className="num">{fmt(Number(original.amount), oAcc?.currency ?? 'TWD', { exact: true })}</b></div>
        <div className="small muted">{original.occurred_at.slice(0, 10)} · {oAcc?.name}{original.note ? ` · ${original.note}` : ''}</div>
        {done > 0 && <div className="small muted">已經退了 {fmt(done, oAcc?.currency ?? 'TWD', { exact: true })}</div>}
      </div>
      <Field label={`退款金額${acc && acc.currency !== 'TWD' ? `（${acc.currency}）` : ''}`}>
        <input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="退回帳戶"><AccountSelect value={accountId} onChange={setAccountId} /></Field>
      <Field label="日期時間"><input className="input" type="datetime-local" value={when} onChange={(e) => e.target.value && setWhen(e.target.value)} /></Field>
      <Field label="備註"><input className="input" maxLength={500} value={note} placeholder="例如：退貨" onChange={(e) => setNote(e.target.value)} /></Field>
      {error && <div className="error" role="alert">{error}</div>}
      <div className={refund ? 'grid2' : ''}>
        {refund && <button type="button" className="btn danger" onClick={remove} disabled={busy}>刪除</button>}
        <button type="button" className="btn primary block" onClick={save} disabled={busy}>儲存</button>
      </div>
    </Sheet>
  );
}
