// 端對端加密前的可行性測試：這台裝置的 passkey 能不能用 PRF 產生固定的金鑰。
// 會建立一把只給測試用的 passkey（名稱「Mountney 加密測試」），不碰任何記帳資料。

const STORE = 'mountney.prfTest.credId';
const SALT = new TextEncoder().encode('mountney-prf-test-v1');

const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hex = (buf) => Array.from(new Uint8Array(buf).slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('');
const prfExt = () => ({ prf: { eval: { first: SALT } } });

async function readPrf(credId) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: rand(32), rpId: location.hostname, userVerification: 'required', timeout: 60000,
      allowCredentials: [{ type: 'public-key', id: credId }], extensions: prfExt(),
    },
  });
  return cred.getClientExtensionResults()?.prf?.results?.first ?? null;
}

/** 回傳一行一行的結果文字；ok＝可以用 PRF 做加密 */
export async function runPrfTest() {
  const lines = [];
  if (!window.PublicKeyCredential) return { ok: false, lines: ['這個瀏覽器不支援 passkey'] };
  let credId = null;
  try { const s = localStorage.getItem(STORE); if (s) credId = unb64u(s); } catch { /* 沒有就重建 */ }

  if (!credId) {
    const cred = await navigator.credentials.create({
      publicKey: {
        rp: { id: location.hostname, name: 'Mountney' },
        user: { id: rand(16), name: 'Mountney 加密測試', displayName: 'Mountney 加密測試' },
        challenge: rand(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        timeout: 60000,
        extensions: prfExt(),
      },
    });
    const prf = cred.getClientExtensionResults()?.prf;
    lines.push(`建立測試 passkey：完成（PRF ${prf?.enabled ? '支援' : prf ? '不支援' : '沒有回應'}）`);
    credId = new Uint8Array(cred.rawId);
    try { localStorage.setItem(STORE, b64u(credId)); } catch { /* 存不了下次再建 */ }
  } else {
    lines.push('使用之前建立的測試 passkey');
  }

  const a = await readPrf(credId);
  if (!a) return { ok: false, lines: [...lines, '第一次讀取：沒有拿到 PRF 金鑰 ✗'] };
  lines.push(`第一次讀取：拿到 ${a.byteLength * 8} 位元金鑰（${hex(a)}…）`);
  const b = await readPrf(credId);
  if (!b) return { ok: false, lines: [...lines, '第二次讀取：沒有拿到 ✗'] };
  const same = hex(a) === hex(b) && new Uint8Array(a).every((x, i) => x === new Uint8Array(b)[i]);
  lines.push(`第二次讀取：${same ? '跟第一次一樣 ✓' : '跟第一次不一樣 ✗'}`);
  return { ok: same && a.byteLength >= 32, lines };
}
