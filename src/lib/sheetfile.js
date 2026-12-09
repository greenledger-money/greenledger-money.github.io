// 把匯入的檔案讀成表格（二維陣列）：CSV（UTF-8，讀不懂再試 Big5）或 Excel .xlsx。
// .xlsx 是 zip 包 XML；用瀏覽器內建的 DecompressionStream 解壓，不用另外裝套件。
import { parseCSV } from './csv.js';

const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** 讀檔：回傳 rows（每列是字串陣列） */
export async function readTable(buf, { expect = '日期' } = {}) {
  const bytes = new Uint8Array(buf);
  if (isZip(bytes)) return readXlsx(bytes);
  let text = new TextDecoder('utf-8').decode(bytes);
  if (!text.includes(expect)) {
    try { const big5 = new TextDecoder('big5').decode(bytes); if (big5.includes(expect)) text = big5; } catch { /* 不支援 Big5 就算了 */ }
  }
  return parseCSV(text);
}

// ---------- zip ----------
async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([data]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** 讀 zip 目錄，回傳 { 檔名: 取內容的函式 } */
function unzip(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Excel 檔壞掉了（找不到 zip 目錄）');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    files[name] = async () => {
      const lNameLen = dv.getUint16(local + 26, true);
      const lExtraLen = dv.getUint16(local + 28, true);
      const start = local + 30 + lNameLen + lExtraLen;
      const raw = b.subarray(start, start + csize);
      const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
      if (!data) throw new Error('Excel 檔用了不支援的壓縮方式');
      return dec.decode(data);
    };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// ---------- xlsx ----------
const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const textOf = (xml) => unescapeXml([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** Excel 的日期序號 → 'YYYY-MM-DD HH:mm:ss' */
export function excelSerialToText(v) {
  const ms = Math.round((Number(v) - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

export async function readXlsx(bytes) {
  const files = unzip(bytes);
  const shared = [];
  if (files['xl/sharedStrings.xml']) {
    const xml = await files['xl/sharedStrings.xml']();
    for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));
  }
  // 日期格式的儲存格（numFmt 14–22 或自訂含 y/m/d 的格式）要轉成文字
  const dateStyles = new Set();
  if (files['xl/styles.xml']) {
    const xml = await files['xl/styles.xml']();
    const custom = {};
    for (const m of xml.matchAll(/<numFmt [^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) custom[m[1]] = m[2];
    const xfs = xml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? '';
    [...xfs.matchAll(/<xf [^>]*?numFmtId="(\d+)"/g)].forEach((m, i) => {
      const id = +m[1];
      if ((id >= 14 && id <= 22) || (custom[id] && /[yd]/i.test(custom[id]) && !/^\[/.test(custom[id]))) dateStyles.add(i);
    });
  }
  const sheetName = Object.keys(files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort()[0];
  if (!sheetName) throw new Error('Excel 檔裡沒有工作表');
  const xml = await files[sheetName]();
  const rows = [];
  for (const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1];
      const t = attrs.match(/t="(\w+)"/)?.[1];
      const s = attrs.match(/s="(\d+)"/)?.[1];
      const body = cm[2] ?? '';
      let v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      if (t === 's') v = shared[+v] ?? '';
      else if (t === 'inlineStr') v = textOf(body);
      else if (v != null) v = unescapeXml(v);
      if (v != null && t !== 's' && t !== 'inlineStr' && t !== 'str' && s != null && dateStyles.has(+s) && /^\d+(\.\d+)?$/.test(v)) v = excelSerialToText(v);
      const i = ref ? colIndex(ref) : row.length;
      while (row.length < i) row.push('');
      row[i] = v ?? '';
    }
    rows.push(row);
  }
  return rows;
}
