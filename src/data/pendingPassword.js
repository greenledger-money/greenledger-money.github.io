// 剛輸入的登入密碼，只放在記憶體裡幾分鐘：登入後拿來解開（或第一次設定）加密鑰匙，不寫進任何儲存空間。
let held = null;   // { password, at }
const TTL = 5 * 60 * 1000;

export function holdPassword(password) { held = password ? { password, at: Date.now() } : null; }
export function peekPassword() {
  if (held && Date.now() - held.at > TTL) held = null;
  return held?.password ?? null;
}
export function dropPassword() { held = null; }
