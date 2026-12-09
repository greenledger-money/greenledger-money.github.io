// 粉紅主題用的彩色圖示：淡色填色＋紫色外框。圖案是這個 app 自己畫的。
// 沒有畫專屬版本的圖示，就用原本的線條圖加一塊淡色圓點。

const P = '#5f4b7d';
const C = {
  pink: '#f7b6cb', rose: '#ef7aa0', yellow: '#fadf8f', cream: '#fcefdc', blue: '#acd8f6', mint: '#a6e0c6',
  green: '#7fcb9c', lav: '#cdc6ea', peach: '#f8c8aa', red: '#f39393', grey: '#dcd8e6', brown: '#dfae84', white: '#fff',
};
const s = (fill = 'none', extra) => ({ fill, stroke: P, strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', ...extra });

const ART = {
  food: <>
    <path d="M4 11.5a8 6.2 0 0 1 16 0z" {...s(C.yellow)} />
    <path d="M8.5 8.5h.01M12 7.6h.01M15.5 8.5h.01" {...s('none', { strokeWidth: 1.8 })} />
    <path d="M3.5 13c1.2-.9 2.3.9 3.6 0s2.3.9 3.6 0 2.3.9 3.6 0 2.3.9 3.6 0 1.6.4 2.6.3" {...s('none', { stroke: '#4aa874', strokeWidth: 1.8 })} />
    <rect x="4" y="14" width="16" height="2.6" rx="1.3" {...s(C.brown)} />
    <path d="M4 17.6h16v.9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" {...s(C.yellow)} />
  </>,
  coffee: <>
    <path d="M8.5 3.5c-1 1 1 2 0 3M12 3.5c-1 1 1 2 0 3" {...s()} />
    <path d="M4.5 9h11.5v5.5A4.5 4.5 0 0 1 11.5 19h-2.5a4.5 4.5 0 0 1-4.5-4.5z" {...s(C.cream)} />
    <path d="M4.5 11h11.5" {...s()} />
    <path d="M16 10.3h1.4a2.6 2.6 0 0 1 0 5.2H16" {...s()} />
    <path d="M3 21h15" {...s()} />
  </>,
  beer: <>
    <path d="M6 9h10v10.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 6 19.5z" {...s(C.yellow)} />
    <path d="M5.5 9.5a2.5 2.5 0 0 1 1-5 3 3 0 0 1 5-1 3 3 0 0 1 5 2.5 2 2 0 0 1-.5 3.5z" {...s(C.white)} />
    <path d="M16 11.5h2a2 2 0 0 1 2 2V16a2 2 0 0 1-2 2h-2M9.5 13v5m3-5v5" {...s()} />
  </>,
  bus: <>
    <rect x="5" y="3" width="14" height="15.5" rx="3" {...s(C.yellow)} />
    <rect x="7" y="5.5" width="10" height="6" rx="1" {...s(C.blue)} />
    <path d="M12 5.5v6" {...s()} />
    <circle cx="8.6" cy="14.8" r="1" {...s(C.white)} /><circle cx="15.4" cy="14.8" r="1" {...s(C.white)} />
    <path d="M7.5 18.5v2.2m9-2.2v2.2" {...s('none', { strokeWidth: 2.4 })} />
  </>,
  car: <>
    <path d="M4 16.5V12l2.2-5h11.6L20 12v4.5z" {...s(C.red)} />
    <path d="M7 11.5 8.3 8.3h7.4l1.3 3.2z" {...s(C.blue)} />
    <rect x="4.5" y="16.5" width="3" height="3" rx="1" {...s(C.grey)} /><rect x="16.5" y="16.5" width="3" height="3" rx="1" {...s(C.grey)} />
    <circle cx="7.5" cy="14" r=".9" {...s(C.yellow)} /><circle cx="16.5" cy="14" r=".9" {...s(C.yellow)} />
  </>,
  plane: <>
    <path d="M10 14 3 11l2-2 6 1 5-5a2 2 0 0 1 3 3l-5 5 1 6-2 2-3-7z" {...s(C.blue)} />
    <path d="M15.5 6.5l2 2" {...s()} />
  </>,
  home: <>
    <path d="M4.5 10.5 12 4.5l7.5 6v9a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z" {...s(C.cream)} />
    <path d="M2.8 11.6 12 3.8l9.2 7.8" {...s('none', { stroke: '#e0577f', strokeWidth: 1.9 })} />
    <rect x="10" y="14" width="4" height="6.5" rx=".6" {...s(C.rose)} />
    <rect x="6.3" y="12.3" width="2.6" height="2.6" rx=".4" {...s(C.blue)} />
    <rect x="15.1" y="12.3" width="2.6" height="2.6" rx=".4" {...s(C.blue)} />
  </>,
  shirt: <>
    <path d="M8 3 3 6l2 4.2 2-1V21h10V9.2l2 1L21 6l-5-3a4 4 0 0 1-8 0Z" {...s(C.blue)} />
    <path d="M10 13h4" {...s()} />
  </>,
  bag: <>
    <path d="M5 8h14l-1.2 12.5a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z" {...s(C.pink)} />
    <path d="M9 10.5V6.5a3 3 0 0 1 6 0v4" {...s()} />
    <path d="M9.5 15.5c1.5 1.3 3.5 1.3 5 0" {...s()} />
  </>,
  cart: <>
    <path d="M6.3 7h14l-2 8H8.2z" {...s(C.yellow)} />
    <path d="M2.5 4h2.6l3 11h10.4" {...s()} />
    <circle cx="9.5" cy="19" r="1.5" {...s(C.grey)} /><circle cx="17" cy="19" r="1.5" {...s(C.grey)} />
    <path d="M11 9.5v3m3.5-3v3" {...s()} />
  </>,
  game: <>
    <path d="M6.5 8h11a4.5 4.5 0 0 1 0 9c-1.6 0-2.6-1-3.5-2h-4c-.9 1-1.9 2-3.5 2a4.5 4.5 0 0 1 0-9z" {...s(C.lav)} />
    <path d="M7.5 11v3M6 12.5h3" {...s()} />
    <circle cx="15.8" cy="11.4" r="1" {...s(C.rose)} /><circle cx="17.8" cy="13.6" r="1" {...s(C.mint)} />
  </>,
  film: <>
    <rect x="3.5" y="5" width="17" height="14" rx="2" {...s(C.lav)} />
    <path d="m10.5 9.5 4.5 2.5-4.5 2.5z" {...s(C.rose)} />
    <path d="M3.5 8h2m-2 8h2m13-8h2m-2 8h2" {...s()} />
  </>,
  music: <>
    <path d="M9 18V5.5l11-2V16" {...s()} />
    <circle cx="6.5" cy="18" r="2.6" {...s(C.rose)} /><circle cx="17.5" cy="16" r="2.6" {...s(C.blue)} />
  </>,
  receipt: <>
    <path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" {...s(C.cream)} />
    <path d="M9 8h6M9 11.5h6M9 15h3" {...s()} />
    <circle cx="15" cy="15" r=".8" {...s(C.rose)} />
  </>,
  medical: <>
    <path d="M9 7V5.2A1.2 1.2 0 0 1 10.2 4h3.6A1.2 1.2 0 0 1 15 5.2V7" {...s()} />
    <rect x="3.5" y="7" width="17" height="12.5" rx="2" {...s(C.red)} />
    <path d="M12 10v6.5M8.8 13.2h6.4" {...s('none', { stroke: '#fff', strokeWidth: 2.4 })} />
  </>,
  pill: <>
    <path d="M10.5 20.5a5 5 0 0 1-7-7l3.5-3.5 7 7z" {...s(C.pink)} />
    <path d="M7 10l3.5-3.5a5 5 0 0 1 7 7L14 17z" {...s(C.white)} />
  </>,
  heart: <path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20Z" {...s(C.rose)} />,
  book: <>
    <path d="M12 6.5C10 5 6.5 4.4 3.5 5v13.5c3-.6 6.5 0 8.5 1.5z" {...s(C.cream)} />
    <path d="M12 6.5C14 5 17.5 4.4 20.5 5v13.5c-3-.6-6.5 0-8.5 1.5z" {...s(C.cream)} />
    <path d="M6 9h3.5M6 12h3.5M14.5 9H18" {...s()} />
    <path d="m13.5 17 5.3-6.3 1.6 1.4-5.3 6.3-2.1.6z" {...s(C.yellow)} />
  </>,
  gift: <>
    <rect x="4" y="10.5" width="16" height="10" rx="1" {...s(C.blue)} />
    <rect x="3" y="7.3" width="18" height="3.4" rx="1" {...s(C.rose)} />
    <path d="M12 7.3v13.2" {...s()} />
    <path d="M12 7.3S10.6 3.5 8.2 3.5a1.9 1.9 0 0 0 0 3.8M12 7.3s1.4-3.8 3.8-3.8a1.9 1.9 0 0 1 0 3.8" {...s()} />
    <path d="M9.6 14.2a1.2 1.2 0 0 1 2.4 0 1.2 1.2 0 0 1 2.4 0c0 1.4-2.4 2.6-2.4 2.6s-2.4-1.2-2.4-2.6Z" {...s(C.pink)} />
  </>,
  paw: <>
    <path d="M12 12.5c-3 0-5.2 3-5.2 5.1a2 2 0 0 0 2 2c1 0 2-.6 3.2-.6s2.2.6 3.2.6a2 2 0 0 0 2-2c0-2.1-2.2-5.1-5.2-5.1Z" {...s(C.peach)} />
    <circle cx="6.3" cy="9.8" r="1.6" {...s(C.peach)} /><circle cx="9.6" cy="6.2" r="1.6" {...s(C.peach)} />
    <circle cx="14.4" cy="6.2" r="1.6" {...s(C.peach)} /><circle cx="17.7" cy="9.8" r="1.6" {...s(C.peach)} />
  </>,
  baby: <>
    <circle cx="12" cy="13" r="7.5" {...s(C.peach)} />
    <path d="M12 5.5a2 2 0 0 1 2-2" {...s()} />
    <path d="M9 12h.01M15 12h.01" {...s('none', { strokeWidth: 2 })} />
    <circle cx="12" cy="16.2" r="1.5" {...s(C.blue)} />
  </>,
  phone: <>
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.2" {...s(C.grey)} />
    <rect x="8" y="5" width="8" height="12.5" rx=".6" {...s(C.blue)} />
    <path d="M9.5 7.5 13 11" {...s('none', { stroke: '#fff' })} />
    <path d="M11.3 19.4h1.4" {...s()} />
  </>,
  wifi: <>
    <path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.8 16a5 5 0 0 1 6.4 0" {...s()} />
    <circle cx="12" cy="19" r="1.3" {...s(C.rose)} />
  </>,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" {...s(C.yellow)} />,
  drop: <path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11Z" {...s(C.blue)} />,
  calendar: <>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2" {...s(C.cream)} />
    <path d="M3.5 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v3h-17z" {...s(C.blue)} />
    <path d="M8 3v4m8-4v4" {...s()} />
    <path d="M7.5 13.5h.01M12 13.5h.01M16.5 13.5h.01M7.5 17h.01M12 17h.01" {...s('none', { strokeWidth: 1.9 })} />
    <rect x="15" y="15.6" width="3" height="2.8" rx=".5" {...s(C.rose)} />
  </>,
  coins: <>
    <circle cx="9" cy="9.5" r="5.5" {...s(C.yellow)} />
    <circle cx="15" cy="14.5" r="5.5" {...s(C.yellow)} />
    <path d="M16.6 12.6c-.4-.6-1-.9-1.7-.9-1 0-1.6.5-1.6 1.2 0 1.7 3.4.9 3.4 2.7 0 .7-.7 1.3-1.8 1.3-.7 0-1.4-.3-1.8-.9M15 10.8v1m0 5.4v1" {...s()} />
  </>,
  stock: <>
    <rect x="3" y="4.5" width="18" height="15" rx="2" {...s(C.blue)} />
    <path d="m6 15.5 3.5-3.5 3 2.5 5-5.5" {...s('none', { stroke: '#e0577f', strokeWidth: 1.9 })} />
    <path d="M14.5 9h3v3" {...s('none', { stroke: '#e0577f', strokeWidth: 1.9 })} />
  </>,
  percent: <>
    <circle cx="12" cy="12" r="8.5" {...s(C.mint)} />
    <path d="m15.5 8.5-7 7" {...s()} /><circle cx="9" cy="9" r="1.2" {...s(C.white)} /><circle cx="15" cy="15" r="1.2" {...s(C.white)} />
  </>,
  star: <path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" {...s(C.yellow)} />,
  briefcase: <>
    <path d="M9 7.5V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5v2" {...s()} />
    <rect x="3" y="7.5" width="18" height="12.5" rx="2" {...s(C.brown)} />
    <path d="M3 13h18" {...s()} />
    <rect x="10.5" y="11.6" width="3" height="2.8" rx=".6" {...s(C.yellow)} />
  </>,
  tag: <>
    <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" {...s(C.mint)} />
    <circle cx="8" cy="8" r="1.5" {...s(C.white)} />
  </>,
  cash: <>
    <rect x="2.5" y="6.5" width="19" height="11" rx="1.6" {...s(C.mint)} />
    <circle cx="12" cy="12" r="3" {...s(C.cream)} />
    <path d="M6 10v.01M18 14v.01" {...s('none', { strokeWidth: 2 })} />
  </>,
  bank: <>
    <path d="M3 10 12 4l9 6z" {...s(C.rose)} />
    <path d="M5.5 10v8m4.3-8v8m4.4-8v8m4.3-8v8" {...s('none', { strokeWidth: 1.8 })} />
    <rect x="3" y="18" width="18" height="2.6" rx=".6" {...s(C.lav)} />
  </>,
  card: <>
    <rect x="2.5" y="5.5" width="19" height="13" rx="2" {...s(C.blue)} />
    <rect x="2.5" y="8.6" width="19" height="2.4" {...s(C.lav)} />
    <path d="M6 15h5" {...s()} />
    <circle cx="15.8" cy="15" r="1.4" {...s(C.rose)} /><circle cx="17.8" cy="15" r="1.4" {...s(C.yellow)} />
  </>,
  people: <>
    <circle cx="9" cy="7.5" r="3" {...s(C.peach)} />
    <path d="M3.5 20a5.5 5.5 0 0 1 11 0z" {...s(C.blue)} />
    <circle cx="16.5" cy="9" r="2.5" {...s(C.peach)} />
    <path d="M14 15.3a4.6 4.6 0 0 1 7 3.9v.8h-5" {...s(C.rose)} />
  </>,
  user: <>
    <circle cx="11" cy="8" r="4" {...s(C.peach)} />
    <path d="M3.5 21a7.5 7.5 0 0 1 15 0z" {...s(C.blue)} />
    <circle cx="18" cy="17" r="3.3" {...s(C.yellow)} />
    <path d="M18 15.4v3.2" {...s()} />
  </>,
  moneybag: <>
    <path d="M9 8.5C6 10.8 4.5 13.3 4.5 16a4.5 4.5 0 0 0 4.5 4.5h6a4.5 4.5 0 0 0 4.5-4.5c0-2.7-1.5-5.2-4.5-7.5z" {...s(C.cream)} />
    <path d="M9 8.5h6l1.6-4a.6.6 0 0 0-.6-.8H8a.6.6 0 0 0-.6.8z" {...s(C.brown)} />
    <path d="M13.7 12.6c-.4-.6-1-.9-1.7-.9-1 0-1.6.5-1.6 1.2 0 1.7 3.4.9 3.4 2.7 0 .7-.7 1.3-1.8 1.3-.7 0-1.4-.3-1.8-.9M12 10.8v1m0 5.4v1" {...s()} />
  </>,
  doc: <>
    <path d="M6 3h8l4 4v14H6z" {...s(C.cream)} />
    <path d="M14 3v4h4z" {...s(C.grey)} />
    <path d="M9 12h6M9 15.5h6M9 8.5h2.5" {...s()} />
  </>,
  wallet: <>
    <path d="M4 7.5V6.3A1.8 1.8 0 0 1 5.8 4.5H16v3" {...s(C.yellow)} />
    <rect x="3" y="7.5" width="18" height="12.5" rx="2" {...s(C.rose)} />
    <rect x="14" y="11.3" width="7" height="5" rx="1.4" {...s(C.cream)} />
    <circle cx="16.6" cy="13.8" r=".8" {...s(C.rose)} />
  </>,
  pie: <>
    <circle cx="12" cy="12" r="8.5" {...s(C.yellow)} />
    <path d="M12 12V3.5a8.5 8.5 0 0 1 8.5 8.5z" {...s(C.rose)} />
    <path d="M12 12h8.5a8.5 8.5 0 0 1-5.2 7.8z" {...s(C.mint)} />
    <circle cx="12" cy="12" r="3" {...s(C.white)} />
  </>,
  more: <>
    <rect x="3" y="5" width="18" height="14" rx="3" {...s(C.lav)} />
    <circle cx="8" cy="12" r="1.2" {...s(C.white)} /><circle cx="12" cy="12" r="1.2" {...s(C.white)} /><circle cx="16" cy="12" r="1.2" {...s(C.white)} />
  </>,
  repeat: <>
    <circle cx="12" cy="12" r="8.5" {...s(C.mint)} />
    <circle cx="12" cy="12" r="6" {...s(C.white)} />
    <path d="M12 8.5V12l2.5 1.8" {...s()} />
  </>,
  clock: <>
    <circle cx="12" cy="12" r="8.5" {...s(C.mint)} />
    <circle cx="12" cy="12" r="6" {...s(C.white)} />
    <path d="M12 8.5V12l2.5 1.8" {...s()} />
  </>,
  upload: <>
    <path d="M3.5 14v5a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5v-5z" {...s(C.blue)} />
    <path d="M12 15V4m0 0-4 4m4-4 4 4" {...s('none', { strokeWidth: 1.8 })} />
  </>,
  download: <>
    <path d="M3.5 14v5a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5v-5z" {...s(C.mint)} />
    <path d="M12 4v11m0 0-4-4m4 4 4-4" {...s('none', { strokeWidth: 1.8 })} />
  </>,
  gear: <>
    <path d="M19.4 12a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14.5 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z" {...s(C.lav)} />
    <circle cx="12" cy="12" r="3" {...s(C.yellow)} />
  </>,
  search: <>
    <circle cx="10.5" cy="10.5" r="6.5" {...s(C.blue)} />
    <path d="M8 8.5a3 3 0 0 1 2.5-1.5" {...s('none', { stroke: '#fff', strokeWidth: 1.6 })} />
    <path d="m15.5 15.5 5 5" {...s('none', { stroke: '#b3815a', strokeWidth: 3 })} />
  </>,
  eye: <>
    <path d="M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12z" {...s(C.white)} />
    <circle cx="12" cy="12" r="3.6" {...s(C.blue)} />
    <circle cx="12" cy="12" r="1.4" fill={P} />
  </>,
  eyeOff: <>
    <path d="M3 10.5c2.4 3 5.5 4.6 9 4.6s6.6-1.6 9-4.6" {...s('none', { strokeWidth: 2 })} />
    <path d="m6.5 14-1.3 2M12 15.4v2.4M17.5 14l1.3 2" {...s('none', { strokeWidth: 1.8 })} />
  </>,
  mail: <>
    <path d="M5 21v-4" {...s('none', { strokeWidth: 2 })} />
    <path d="M7.5 7h9a4 4 0 0 1 4 4v6h-17v-6a4 4 0 0 1 4-4Z" {...s(C.lav)} />
    <rect x="5.3" y="10.5" width="7" height="5" rx=".6" {...s(C.cream)} />
    <path d="m5.3 10.7 3.5 2.6 3.5-2.6" {...s()} />
    <path d="M15.5 13V3.5h3v2.2h-3" {...s(C.rose)} />
  </>,
  pencil: <>
    <path d="m4.5 19.5 1.2-4.5L15.8 4.9l3.3 3.3L9 18.3z" {...s(C.yellow)} />
    <path d="m15.8 4.9 1.3-1.3a1.5 1.5 0 0 1 2.1 0l1.2 1.2a1.5 1.5 0 0 1 0 2.1l-1.3 1.3z" {...s(C.rose)} />
    <path d="m4.5 19.5 1.2-4.5 3.3 3.3z" {...s(C.cream)} />
    <path d="m4.5 19.5.6-2.1 1.5 1.5z" fill={P} />
  </>,
  swap: <>
    <rect x="2.5" y="4" width="13" height="9" rx="1.6" {...s(C.blue)} />
    <rect x="8.5" y="11" width="13" height="9" rx="1.6" {...s(C.yellow)} />
    <path d="m18 4.5 2 2-2 2M4 19.5l-2-2 2-2" {...s('none', { stroke: '#4aa874', strokeWidth: 1.8 })} />
  </>,
  shield: <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z" {...s(C.mint)} />,
  scissors: <>
    <circle cx="6.5" cy="6.5" r="2.8" {...s(C.rose)} /><circle cx="6.5" cy="17.5" r="2.8" {...s(C.rose)} />
    <path d="M8.6 8.4 20 19.5M8.6 15.6 20 4.5" {...s('none', { strokeWidth: 1.8 })} />
  </>,
  sparkle: <>
    <path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8z" {...s(C.yellow)} />
    <path d="M18.5 14.5l.7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7z" {...s(C.pink)} />
  </>,
  gas: <>
    <path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16z" {...s(C.red)} />
    <rect x="6" y="5.5" width="6" height="4" rx=".6" {...s(C.white)} />
    <path d="M3 21h12M14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3" {...s()} />
  </>,
  dumbbell: <>
    <path d="M7.5 12h9" {...s('none', { strokeWidth: 2 })} />
    <rect x="4.5" y="7" width="3" height="10" rx="1" {...s(C.lav)} /><rect x="16.5" y="7" width="3" height="10" rx="1" {...s(C.lav)} />
    <rect x="2" y="9.5" width="2.5" height="5" rx=".8" {...s(C.rose)} /><rect x="19.5" y="9.5" width="2.5" height="5" rx=".8" {...s(C.rose)} />
  </>,
  ball: <>
    <circle cx="12" cy="12" r="8.5" {...s(C.cream)} />
    <path d="M12 7.5l3.3 2.4-1.2 3.9H9.9L8.7 9.9z" {...s(C.lav)} />
    <path d="M12 3.5v4m3.3 2.4 4.6-1.4m-5.8 5.3 2.4 4m-6.6-4-2.4 4m1.2-7.9-4.6-1.4" {...s()} />
  </>,
  wrench: <path d="M15 4a5 5 0 0 0-4.6 6.9L3 18.3 5.7 21l7.4-7.4A5 5 0 0 0 20 9l-3 3-3-3 3-3a5 5 0 0 0-2-2Z" {...s(C.grey)} />,
  layers: <>
    <path d="M3 16l9 5 9-5-9-5z" {...s(C.blue)} />
    <path d="M3 12l9 5 9-5-9-5z" {...s(C.mint)} />
    <path d="m12 3 9 5-9 5-9-5z" {...s(C.yellow)} />
  </>,
  list: <>
    <rect x="4" y="3" width="16" height="18" rx="2" {...s(C.cream)} />
    <path d="M10 8h6M10 12h6M10 16h6" {...s()} />
    <path d="M7.3 8h.01M7.3 12h.01M7.3 16h.01" {...s('none', { strokeWidth: 2, stroke: '#e0577f' })} />
  </>,
  face: <>
    <circle cx="12" cy="12" r="9" {...s(C.yellow)} />
    <path d="M7.5 9.2 9.6 10.4 7.5 11.6M16.5 9.2l-2.1 1.2 2.1 1.2" {...s()} />
    <path d="M7.6 14h8.8a4.4 4 0 0 1-8.8 0Z" {...s(C.white)} />
    <circle cx="6.8" cy="14" r="1" fill={C.pink} /><circle cx="17.2" cy="14" r="1" fill={C.pink} />
  </>,
};
// 外框寬一點、圓角大一點的「圖示」統一處理
const ALIAS = { split: 'people', key: 'shield', trash: 'receipt', arrowUp: 'upload', arrowDown: 'download' };

const FALLBACK_TINT = ['#f7b6cb', '#acd8f6', '#fadf8f', '#a6e0c6', '#cdc6ea'];

export function hasCute(name) { return !!(ART[name] || ART[ALIAS[name]]); }

export function CuteIcon({ name, path }) {
  const art = ART[name] ?? ART[ALIAS[name]];
  if (art) return <svg viewBox="0 0 24 24" aria-hidden="true">{art}</svg>;
  const tint = FALLBACK_TINT[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % FALLBACK_TINT.length];
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="14.5" cy="14.5" r="7.5" fill={tint} />
      <path d={path} {...s()} />
    </svg>
  );
}
