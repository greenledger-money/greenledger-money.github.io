// 訂閱：每月扣款（背後是一個固定收支）或一次付好幾個月（記一筆平攤）
import { addMonthsClamped, addDays } from './dates.js';
import { nextDate } from './recurring.js';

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
  // 停訂日之後就沒有下一次扣款 → 算已停（停訂日設在未來的話，扣完最後一次才算停）
  const next = rule && rule.active ? nextDate(rule) : null;
  const active = !!next && (!sub.end_date || sub.end_date >= today);
  return { active, monthly: Number(sub.amount), due: next, daysLeft: days(next), label: active ? '下次扣款' : '已停' };
}

/** 一次付的訂閱：快到期（7 天內，含今天）而且還沒續訂 */
export function expiringSoon(subs, today, within = 7) {
  return subs.filter((s) => s.billing === 'prepaid' && s.end_date && s.end_date >= today
    && (Date.parse(`${s.end_date}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 864e5 <= within);
}
