// 用 passkey 的 PRF 功能拿到「只有這把 passkey＋Face ID 才算得出來」的 32 bytes，拿來包資料鑰匙。
// 這把 passkey 跟登入用的分開（名稱「Mountney 資料鑰匙」）。

import { b64u, randomBytes, unb64, unb64u } from './e2ee.js';

export const prfSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential;

/** 建立新的 passkey 並取得 PRF 輸出；回傳 { credId, prf }，這台不支援 PRF 時丟錯 */
export async function createPrfCredential({ email, prfSalt }) {
  const salt = unb64(prfSalt);
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { id: location.hostname, name: 'Mountney' },
      user: { id: randomBytes(16), name: `${email ?? 'Mountney'}（資料鑰匙）`, displayName: 'Mountney 資料鑰匙' },
      challenge: randomBytes(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      timeout: 120000,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const credId = b64u(new Uint8Array(cred.rawId));
  const ext = cred.getClientExtensionResults()?.prf;
  if (ext?.results?.first) return { credId, prf: new Uint8Array(ext.results.first) };
  if (ext && ext.enabled === false) throw new Error('這台裝置的 passkey 不支援 PRF');
  // Safari 建立時不給結果，要再讀一次
  const got = await getPrf({ credIds: [credId], prfSalt });
  return { credId, prf: got.prf };
}

/** 用已經建立的 passkey 拿 PRF 輸出；credIds 空的話讓使用者自己選 */
export async function getPrf({ credIds = [], prfSalt }) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32), rpId: location.hostname, userVerification: 'required', timeout: 120000,
      allowCredentials: credIds.map((id) => ({ type: 'public-key', id: unb64u(id) })),
      extensions: { prf: { eval: { first: unb64(prfSalt) } } },
    },
  });
  const out = cred.getClientExtensionResults()?.prf?.results?.first;
  if (!out) throw new Error('這台裝置的 passkey 不支援 PRF');
  return { credId: b64u(new Uint8Array(cred.rawId)), prf: new Uint8Array(out) };
}
