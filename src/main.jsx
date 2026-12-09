// 入口：掛上 React，註冊 Service Worker（讓 app 可以加入主畫面、離線也能打開看快取）
import { Component } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// 畫面出錯時不要整個白掉：顯示錯誤訊息（截圖給維護的人），可以重新整理
class Crash extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  render() {
    const { err } = this.state;
    if (!err) return this.props.children;
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui', lineHeight: 1.5 }}>
        <h2>畫面出錯了</h2>
        <p>請截圖這頁給維護的人。</p>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: '#eee', color: '#111', padding: 8, borderRadius: 8 }}>{String(err?.message ?? err)}{'\n'}{String(err?.stack ?? '').split('\n').slice(0, 6).join('\n')}</pre>
        <button type="button" onClick={() => location.reload()} style={{ padding: '10px 16px', fontSize: 16 }}>重新整理</button>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(<Crash><App /></Crash>);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      // 從背景切回來時檢查有沒有新版本
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => { /* 預覽環境不支援就算了 */ });
  });
  // 新版本接手後自動重新整理；記帳畫面開著就等關掉再重新整理，免得打到一半的資料不見
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    const tryReload = () => (document.querySelector('.sheet, .dialog') ? setTimeout(tryReload, 1500) : location.reload());
    tryReload();
  });
}
