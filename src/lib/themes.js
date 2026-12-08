// 外觀：兩種風格，各自有幾個顏色。實際的顏色變數在 styles.css（[data-accent=…]）。
// settings.theme：'system'｜'light'｜'dark' 是經典風的深淺；'pink' 就是少女風（舊資料沿用）。
// settings.accentClassic / settings.accentGirly：各風格選的顏色；settings.lastMode：切到少女風前的深淺。

export const CLASSIC_COLORS = [
  { key: 'sage', label: '鼠尾草綠', swatch: '#5f7d62' },
  { key: 'navy', label: '海軍藍', swatch: '#2f4f86' },
  { key: 'wine', label: '酒紅', swatch: '#8e3a4a' },
  { key: 'caramel', label: '焦糖橘', swatch: '#c06a2b' },
  { key: 'graphite', label: '石墨灰', swatch: '#4a4f57' },
];

export const GIRLY_COLORS = [
  { key: 'peach', label: '桃紅', swatch: '#f0609a' },
  { key: 'mint', label: '薄荷綠', swatch: '#a8d7c5' },
  { key: 'sky', label: '天空藍', swatch: '#3fa9e8' },
  { key: 'baby', label: '寶寶藍', swatch: '#a2cffe' },
  { key: 'chick', label: '小雞黃', swatch: '#f7cf3e' },
];

/** App 圖示：倉鼠是預設，其他三個可以在設定換。換了之後主畫面的 app 要刪掉重新加入才會變 */
export const APP_ICONS = [
  { key: 'hamster', label: '倉鼠' },
  { key: 'dog-ear', label: '垂耳狗' },
  { key: 'dog-sleep', label: '睡覺狗' },
  { key: 'dog-fluffy', label: '毛毛狗' },
];
export const iconKeyOf = (settings = {}) => (APP_ICONS.some((i) => i.key === settings.appIcon) ? settings.appIcon : 'hamster');
export const iconSrc = (key, size = 192) => `icons/icon-${key}-${size}.png`;

/** 把網頁的圖示、加入主畫面用的圖示、manifest 換成選的那個 */
export function applyAppIcon(key) {
  if (typeof document === 'undefined') return;
  const set = (sel, href) => document.querySelectorAll(sel).forEach((l) => { l.href = href; });
  set('link[rel=apple-touch-icon]', iconSrc(key, 180));
  set('link[rel=icon]', iconSrc(key, 192));
  set('link[rel=manifest]', key === 'hamster' ? 'manifest.webmanifest' : `manifest-${key}.webmanifest`);
}

/** 從設定算出現在的外觀：{ girly, mode, accent } */
export function appearanceOf(settings = {}) {
  const girly = settings.theme === 'pink';
  const list = girly ? GIRLY_COLORS : CLASSIC_COLORS;
  const want = girly ? settings.accentGirly : settings.accentClassic;
  const accent = list.some((c) => c.key === want) ? want : list[0].key;
  const mode = girly ? 'light' : (['light', 'dark'].includes(settings.theme) ? settings.theme : 'system');
  return { girly, mode, accent };
}

/** 少女風的手機狀態列顏色（＝上方色塊的顏色） */
export const statusBarColor = (a) => (a.girly ? GIRLY_COLORS.find((c) => c.key === a.accent)?.swatch : null);
