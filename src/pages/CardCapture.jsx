// 刷卡自動記帳：銀行 App 推播（iOS 27，即時）、Apple Pay、網購驗證碼簡訊、銀行消費彙整 Email（隔天補漏），全部進「待確認」
import { useEffect, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Page, Section, back, go, useAction, useUI } from '../ui/kit.jsx';
import { newToken } from './Inbox.jsx';

const SMS_REGEX = '末碼(\\d{4}).*?TWD\\$([\\d,]+)';

export default function CardCapture() {
  const { backend, user, data } = useLedger();
  const { toast } = useUI();
  const [run, busy] = useAction();
  const [fresh, setFresh] = useState(null);
  const [count, setCount] = useState(null);
  const api = backend.inboxTokens;
  useEffect(() => { if (api) api.list().then((l) => setCount(l.length)).catch(() => setCount(0)); }, [api]);

  if (user.demo || !api) {
    return <Page title="刷卡自動記帳" onBack={() => back('more')}><div className="card">試用模式不能用，登入後再設定。</div></Page>;
  }
  const copy = async (text, what = '已複製') => {
    try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('複製失敗，請手動選取'); }
  };
  async function create() {
    await run(async () => {
      const { token, hash } = await newToken();
      await api.add({ token_hash: hash, label: '刷卡自動記帳' });
      setFresh(token); setCount((n) => (n ?? 0) + 1);
    });
  }
  const tok = fresh ?? '記帳碼';
  const applePay = JSON.stringify({ token: tok, item: { via: 'applepay', amount: '金額', merchant: '商家', card: '卡片名稱' } });
  const notify = JSON.stringify({ token: tok, item: { via: 'notify', text: '通知內容' } });
  const sms = JSON.stringify({ token: tok, item: { via: 'sms', last4: '末四碼', amount: '金額' } });
  const cards = data.accounts.filter((a) => !a.hidden && ['credit_card', 'bank', 'e_payment'].includes(a.type));
  const unmapped = cards.filter((a) => a.type === 'credit_card' && !(a.card_keys ?? []).length);

  const Url = () => (
    <>
      <div className="kv"><span>URL</span><code onClick={() => copy(backend.cardUrl, '已複製 URL')}>{backend.cardUrl}</code></div>
      <div className="kv"><span>方法</span><code>POST</code></div>
      <div className="kv"><span>標頭</span><code onClick={() => copy(backend.inboxKey, '已複製')}>apikey：{backend.inboxKey}</code></div>
      <div className="kv"><span>要求本文</span><code>JSON</code></div>
    </>
  );

  return (
    <Page title="刷卡自動記帳" onBack={() => back('more')}>
      <div className="card small">
        刷卡後自動進首頁「待確認」，按「記好」或改一下再確認。同一筆從不同管道進來只會留一筆，手動記過的不會再進來。
      </div>

      <Section title="1. 帳戶對應卡片">
        <div className="list">
          {cards.map((a) => (
            <button key={a.id} type="button" className="item" onClick={() => go('account', a.id)}>
              <div className="main"><div className="title">{a.name}</div>
                <div className="sub">{(a.card_keys ?? []).length ? a.card_keys.join('、') : '還沒設定'}</div></div>
            </button>
          ))}
        </div>
        {unmapped.length > 0 && <p className="small muted" style={{ margin: '6px 4px 0' }}>點帳戶 › 右上角修改 ›「刷卡自動記帳」填末四碼和 Apple Pay 的卡片名稱。</p>}
      </Section>

      <Section title="2. 記帳碼">
        {fresh ? (
          <div className="card form token-card">
            <code className="token">{fresh}</code>
            <div className="small muted">只顯示這一次。下面兩個捷徑都貼這組。</div>
            <button className="btn primary" onClick={() => copy(fresh, '已複製記帳碼')}>複製記帳碼</button>
          </div>
        ) : (
          <>
            {count > 0 && <p className="small muted" style={{ margin: '0 4px 8px' }}>已經有 {count} 組記帳碼。忘記的話產生一組新的。</p>}
            <button className="btn primary block" disabled={busy} onClick={create}>產生記帳碼</button>
          </>
        )}
      </Section>

      <Section title="3. 銀行 App 推播（即時，iOS 27）">
        <ol className="card steps">
          <li>自動化 › <b>＋</b> › <b>通知</b>（When I receive a notification）› App 選 <b>國泰世華</b>（CUBE），不要加篩選 › 立即執行。</li>
          <li>加「<b>取得 URL 內容</b>」：
            <Url />
            <div className="small muted">item：via 填 notify；text 選「捷徑輸入」的通知內容（Body）。行銷推播會自動略過。</div>
            <button className="btn small" onClick={() => copy(notify, '已複製範例')}>複製 JSON 範例</button>
          </li>
        </ol>
        <p className="small muted" style={{ margin: '6px 4px 0' }}>實體卡、LINE Pay、OP 錢包綁卡都會即時進來；有這個就不太需要下面的簡訊。</p>
      </Section>

      <Section title="4. Apple Pay（即時）">
        <ol className="card steps">
          <li>「捷徑」App › 自動化 › <b>＋</b> › <b>交易</b>。</li>
          <li>卡片選你的信用卡，類別全選，選「<b>立即執行</b>」› 下一步 › 新增空白自動化。</li>
          <li>加「<b>取得 URL 內容</b>」：
            <Url />
            <div className="small muted">JSON 加 token（文字，貼記帳碼）、item（字典）：via 填 applepay；amount、merchant、card 分別選「捷徑輸入」的金額、商家、卡片。</div>
            <button className="btn small" onClick={() => copy(applePay, '已複製範例')}>複製 JSON 範例</button>
          </li>
        </ol>
      </Section>

      <Section title="5. 網購驗證碼簡訊（即時）">
        <ol className="card steps">
          <li>自動化 › <b>＋</b> › <b>訊息</b> ›「訊息包含」填 <code>國泰世華通知</code>，不用選寄件人 › 立即執行 › 新增空白自動化。</li>
          <li>加「<b>比對文字</b>」：文字選「捷徑輸入」的「內容」，規則貼：
            <div className="kv"><span>規則</span><code onClick={() => copy(SMS_REGEX, '已複製規則')}>{SMS_REGEX}</code></div></li>
          <li>加「<b>取得群組</b>」（比對結果裡的群組），再加兩次「<b>取得清單中的項目</b>」：第 1 個是末四碼，第 2 個是金額。</li>
          <li>加「<b>取得 URL 內容</b>」：
            <Url />
            <div className="small muted">item：via 填 sms；last4、amount 選上一步的兩個項目。</div>
            <button className="btn small" onClick={() => copy(sms, '已複製範例')}>複製 JSON 範例</button>
          </li>
        </ol>
        <p className="small muted" style={{ margin: '6px 4px 0' }}>只送末四碼和金額，驗證碼不會離開手機。沒付款成功的在待確認按「跳過」。</p>
      </Section>

      <Section title="6. Email（隔天補漏）">
        <div className="card small">
          查帳機器人每天晚上讀國泰「消費彙整通知」，補上實體刷卡、綁卡的 LINE Pay 這些，順便補店名和銀行的消費類別。要在 GitHub 的 stock-auto-accounting › Settings › Secrets 設 <code>GREENLEDGER_TOKEN</code>（貼一組記帳碼）。
        </div>
      </Section>
    </Page>
  );
}
