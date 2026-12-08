// 入口：掛上 React，註冊 Service Worker（讓 app 可以加入主畫面、離線也能打開看快取）
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(<App />);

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
