// Money+ 匯入：讀表格（CSV／Excel）、解析、產生交易。資料都是假的。
import { describe, expect, test } from 'bun:test';
import { analyzeMoneyPlus, findMoneyPlusHeader } from '../src/lib/moneyplus.js';
import { buildImport, catKey } from '../src/lib/cwimport.js';
import { excelSerialToText, readTable } from '../src/lib/sheetfile.js';
import { parseCSV } from '../src/lib/csv.js';

const CSV = [
  '匯出統計,,,,,,,,,',
  '項目,數值,,,,,,,,',
  '帳本,測試帳本,,,,,,,,',
  '紀錄筆數,4,,,,,,,,',
  '紀錄明細,,,,,,,,,',
  '日期,類別,金額,類型,帳戶,成員,貨幣,帳本,備註,轉入帳戶',
  '2026-01-03 12:30:15,飲食,120,支出,錢包,自己,TWD,測試帳本,午餐,',
  '2026-01-03 00:00:00,,500,轉帳,銀行A,,TWD,測試帳本,,錢包',
  '2026-01-02 09:00:00,薪水,30000,收入,銀行A,自己,TWD,測試帳本,,',
  '2026-01-01 00:00:00,飲食,80,支出,錢包,自己,TWD,測試帳本,早餐,',
  '',
].join('\r\n');

describe('Money+ 匯入', () => {
  test('找得到表頭、跳過最上面的統計', () => {
    const rows = parseCSV(CSV);
    expect(findMoneyPlusHeader(rows)).toBe(5);
    const p = analyzeMoneyPlus(rows);
    expect(p.format).toBe('moneyplus');
    expect(p.items).toHaveLength(4);
    expect(p.stats.transfers).toBe(1);
    expect(p.stats.from).toBe('2026-01-01');
    expect(p.accounts.map((a) => a.name).sort()).toEqual(['錢包', '銀行A'].sort());
    expect(p.categories.map((c) => c.key).sort()).toEqual([catKey('expense', '飲食', ''), catKey('income', '薪水', '')].sort());
  });

  test('轉帳一列就是一筆，時間保留', () => {
    const p = analyzeMoneyPlus(parseCSV(CSV));
    const t = p.items.find((x) => x.type === 'transfer');
    expect(t).toMatchObject({ from: '銀行A', to: '錢包', amount: 500, toAmount: 500, fee: 0 });
    const lunch = p.items.find((x) => x.note === '午餐');
    expect(new Date(lunch.at).getHours()).toBe(12);
    expect(new Date(lunch.at).getMinutes()).toBe(30);
  });

  test('產生的交易：來源標成 moneyplus_import、金額不換算', () => {
    const p = analyzeMoneyPlus(parseCSV(CSV));
    const accs = { 錢包: { id: 'w', name: '錢包', currency: 'TWD' }, 銀行A: { id: 'b', name: '銀行A', currency: 'TWD' } };
    const { txns, problems } = buildImport({
      items: p.items, accountOf: (n) => accs[n], categoryOf: (k) => (k.startsWith('expense') ? 'cat-food' : 'cat-pay'),
      advanceOf: () => null, friendsOwe: { id: 'f' }, feeCategoryId: 'fee', rateFor: () => null, source: 'moneyplus_import',
    });
    expect(problems).toEqual([]);
    expect(txns).toHaveLength(4);
    expect(txns.every((t) => t.source === 'moneyplus_import')).toBe(true);
    const xfer = txns.find((t) => t.type === 'transfer');
    expect(xfer).toMatchObject({ account_id: 'b', to_account_id: 'w', amount: 500, to_amount: 500 });
    const lunch = txns.find((t) => t.note === '午餐');
    expect(new Date(lunch.occurred_at).getHours()).toBe(12);
  });

  test('不是 Money+ 的檔案會說清楚', () => {
    expect(() => analyzeMoneyPlus(parseCSV('a,b\n1,2'))).toThrow('不像 Money+');
  });

  test('幣別跟帳戶對不起來的列不匯入', () => {
    const rows = parseCSV(CSV.replace('120,支出,錢包,自己,TWD', '120,支出,錢包,自己,JPY'));
    const p = analyzeMoneyPlus(rows);
    const accs = { 錢包: { id: 'w', name: '錢包', currency: 'TWD' }, 銀行A: { id: 'b', name: '銀行A', currency: 'TWD' } };
    const { txns, problems } = buildImport({ items: p.items, accountOf: (n) => accs[n], categoryOf: () => 'c', advanceOf: () => null, friendsOwe: { id: 'f' }, feeCategoryId: 'fee', rateFor: () => null, source: 'moneyplus_import' });
    expect(txns).toHaveLength(3);
    expect(problems[0]).toContain('JPY');
  });
});

// ---------- 自己做一個小 xlsx（zip） ----------
function crc32(buf) {
  let c; const t = [];
  for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  let crc = 0xffffffff;
  for (const b of buf) crc = t[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function makeZip(files, deflate) {
  const enc = new TextEncoder();
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text); const nm = enc.encode(name);
    const data = deflate ? Bun.deflateSync(raw) : raw;
    const lh = new Uint8Array(30 + nm.length); const dv = new DataView(lh.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(8, deflate ? 8 : 0, true); dv.setUint32(14, crc32(raw), true);
    dv.setUint32(18, data.length, true); dv.setUint32(22, raw.length, true); dv.setUint16(26, nm.length, true); lh.set(nm, 30);
    const ch = new Uint8Array(46 + nm.length); const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, deflate ? 8 : 0, true); cv.setUint32(16, crc32(raw), true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, raw.length, true); cv.setUint16(28, nm.length, true); cv.setUint32(42, offset, true); ch.set(nm, 46);
    locals.push(lh, data); centrals.push(ch); offset += lh.length + data.length;
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22); const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, centrals.length, true); ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const all = [...locals, ...centrals, end]; const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

describe('讀 Excel', () => {
  const strings = ['日期', '類別', '金額', '類型', '帳戶', '轉入帳戶', '飲食', '支出', '錢包', '早餐 &amp; 咖啡'];
  const sst = `<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`;
  const styles = '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="22"/></cellXfs></styleSheet>';
  const sheet = '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="G1" t="s"><v>5</v></c><c r="F1" t="inlineStr"><is><t>備註</t></is></c></row>'
    + '<row r="2"><c r="A2" s="1"><v>46025.5</v></c><c r="B2" t="s"><v>6</v></c><c r="C2"><v>85</v></c><c r="D2" t="s"><v>7</v></c><c r="E2" t="s"><v>8</v></c><c r="F2" t="s"><v>9</v></c></row>'
    + '</sheetData></worksheet>';
  for (const deflate of [false, true]) {
    test(deflate ? '壓縮過的 xlsx' : '沒壓縮的 xlsx', async () => {
      const zip = makeZip({ 'xl/sharedStrings.xml': sst, 'xl/styles.xml': styles, 'xl/worksheets/sheet1.xml': sheet }, deflate);
      const rows = await readTable(zip.buffer);
      expect(rows[0].slice(0, 5)).toEqual(['日期', '類別', '金額', '類型', '帳戶']);
      expect(rows[1][0]).toBe('2026-01-03 12:00:00');
      expect(rows[1][2]).toBe('85');
      expect(rows[1][5]).toBe('早餐 & 咖啡');
      const p = analyzeMoneyPlus(rows);
      expect(p.items[0]).toMatchObject({ type: 'expense', account: '錢包', amount: 85, main: '飲食', note: '早餐 & 咖啡' });
    });
  }
  test('Excel 日期序號', () => {
    expect(excelSerialToText(46023)).toBe('2026-01-01 00:00:00');
  });
  test('CSV 也走同一個入口', async () => {
    const rows = await readTable(new TextEncoder().encode(CSV).buffer);
    expect(findMoneyPlusHeader(rows)).toBe(5);
  });
});
