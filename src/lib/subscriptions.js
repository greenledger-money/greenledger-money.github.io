// 訂閱：每月扣款（背後是一個固定收支）或一次付好幾個月（記一筆平攤）
import { addMonthsClamped, addDays } from './dates.js';
import { nextDate, splitMine } from './recurring.js';

/** 固定收支換算成每月多少（有分帳的只算自己出的）：每年扣 1200 → 100；每 3 個月 300 → 100；每週 100 → 約 433 */
export function monthlyOf(rule) {
  const amt = rule.split ? splitMine(rule.amount, rule.split) : Number(rule.amount) || 0;
  const n = Math.max(1, Number(rule.interval_count) || 1);
  const perMonth = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }[rule.interval_unit] ?? 1;
  return Math.round((amt * perMonth / n) * 100) / 100;
}

/** 一次付 N 個月：從 start 起算的到期日（最後一天） */
export const prepaidEnd = (start, months) => addDays(addMonthsClamped(start, months), -1);

/** 續訂後的新到期日：還沒到期就接在原本到期日後面，已經過期就從付款日算 */
export function renewedEnd(sub, payDate, months) {
  const from = sub.end_date && sub.end_date >= payDate ? addDays(sub.end_date, 1) : payDate;
  return prepaidEnd(from, months);
}

/**
 * 每個訂閱現在的狀態
 * 回傳 { active, monthly（換算每月）, due（下次扣款／到期日）, daysLeft, label }
 */
export function subscriptionStatus(sub, rule, today) {
  const days = (d) => (d ? Math.round((Date.parse(`${d}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 864e5) : null);
  if (sub.billing === 'prepaid') {
    const active = !!sub.end_date && sub.end_date >= today;
    const monthly = Math.round((Number(sub.amount) / Math.max(1, Number(sub.period_months) || 1)) * 100) / 100;
    return { active, monthly, due: sub.end_date, daysLeft: days(sub.end_date), label: active ? '到期' : '已到期' };
  }
  // 定期扣款：狀態完全看背後的固定收支（停訂＝固定收支有結束日，之後沒有下一次扣款）
  const next = rule && rule.active ? nextDate(rule) : null;
  const active = !!next;
  return { active, monthly: rule ? monthlyOf(rule) : Number(sub.amount), due: next, daysLeft: days(next), label: active ? '下次扣款' : '已停' };
}

/** 一次付的訂閱：快到期（7 天內，含今天）而且還沒續訂 */
export function expiringSoon(subs, today, within = 7) {
  return subs.filter((s) => s.billing === 'prepaid' && s.end_date && s.end_date >= today
    && (Date.parse(`${s.end_date}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 864e5 <= within);
}
