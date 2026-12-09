# Mountney

取代 CWMoney 的記帳網頁 app（PWA）。iPhone 用 Safari 打開網址、按「加入主畫面」就能當 app 用，Android 用 Chrome 安裝。

網址：https://greenledger-money.github.io

- **前端**：React 19，用 Bun 打包，GitHub Pages 部署
- **資料庫與登入**：Supabase（Postgres＋Auth），Email 註冊，可以綁定 Passkey（Face ID）
- **股價、匯率**：Supabase Edge Function `market-data`，由 pg_cron 排程呼叫（台股、美股盤中每 10 分鐘）
- **備份**：每天資料庫快照，再推一份到私人 GitHub repo

## 功能

- **記帳**：支出／收入／轉帳、範本、計算機、存好再記一筆、轉帳手續費、例外（不算進一般收支，設定裡可以整個關掉）
- **退款**：連在原支出上，可部分退、退到別的帳戶；報表裡原分類的花費會扣掉
- **隱藏餘額**：首頁、錢包的眼睛按鈕
- **分類**：1–3 層，資料庫觸發器保證規則
- **分帳**：自己的部分記支出，其餘轉進「應收款」
- **平攤 N 個月**：帳戶照扣一筆，統計拆成每月一筆
- **固定收支**：照週期產生待確認，可以分帳
- **訂閱**：每月扣款或一次付好幾個月，算每月總額、到期提醒
- **外幣**：外幣帳戶、台幣卡刷外幣（含海外手續費）、自動帶匯率
- **股票**：FIFO 成本、交割日自動扣款、已實現損益算進月收支、即時看板（今日漲跌、未實現）
- **報表**：分類報表、收支趨勢、淨資產走勢、預算、存錢目標、應收款、年度回顧
- **iPhone 捷徑記帳**：捷徑把資料送進 `inbox_add`，對得到分類直接記，對不到進待確認
- **刷卡自動記帳**：Apple Pay（捷徑「交易」自動化）、網購驗證碼簡訊（只送末四碼和金額）、銀行消費彙整 Email（查帳機器人）送進 `inbox_add_card`，全部進待確認；同一筆合併，分類用同店家上次的分類或銀行消費類別對應
- **券商成交自動入帳**：另一個查帳機器人解析對帳單後送進 `inbox_add_trades`
- **離線記帳**：沒網路先存在手機，恢復連線自動上傳
- **匯入**：CWMoney CSV、券商成交 CSV、秒記帳
- **其他**：匯出 CSV、隱藏帳戶、深色模式、試用模式（不用註冊，資料存在瀏覽器）

### 比 CW 好的地方

| CW 的問題 | 這裡的做法 |
|---|---|
| 分類只有兩層 | 1–3 層（`check_category_tree()`） |
| 沒有外幣 | 外幣帳戶、自動匯率（`src/lib/fx.js`） |
| 分帳一定有一邊錯 | 「應收款」帳戶（`buildSplit()`） |
| 股票只能手動記損益 | 成交、FIFO、交割、每日股價（`src/lib/stocks.js`） |
| 對帳有說不出原因的差額 | 餘額不存，每次從「期初＋所有交易」重算（`computeBalances()`） |

---

## 部署步驟

### 1. Supabase

1. 到 [supabase.com](https://supabase.com) 建專案（免費方案即可，區域選東京或新加坡）。
2. **SQL Editor** 執行 `supabase/migrations/20261124000000_init.sql`。這個檔案已經包含後面所有 migration，新專案只跑它就好。
3. **Authentication › URL Configuration**：Site URL 和 Redirect URLs 都填 app 的網址（例如 `https://你的帳號.github.io/`）。
4. **Authentication › Passkeys**：打開，Relying Party ID 填 `你的帳號.github.io`（不加 https 和路徑；之後改了舊的 passkey 會失效）。
5. **Project Settings › API Keys**：記下 `publishable key`（`sb_publishable_…`，前端用）和 `secret key`（`sb_secret_…`，只放 GitHub Secrets）。

### 2. 股價排程

1. 部署 Edge Function（兩個都要關掉 JWT 驗證，改用 vault 裡的暗號檢查）：
   ```bash
   supabase functions deploy market-data --no-verify-jwt
   supabase functions deploy backup --no-verify-jwt
   ```
2. 把 `supabase/cron/market_cron.sql`、`backup_cron.sql` 裡的專案網址換成自己的，依序在 SQL Editor 執行（先跑 market_cron，它會建暗號）。
3. 第一次手動抓一次：`select public.call_market_data('history');`，結果在 `net._http_response`。

### 3. 備份

照 [`docs/backup.md`](docs/backup.md) 設定私人 repo 和 token。

### 4. GitHub

1. **Settings › Secrets and variables › Actions**
   - Variables：`SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY`、`APP_NAME`（選填）
   - Secrets：`SUPABASE_SECRET_KEY`
2. **Settings › Pages** › Source 選 **GitHub Actions**。
3. push 到 `main`，「部署到 GitHub Pages」會跑測試、打包、產生 `config.js`、部署。publishable key 欄位如果放成 secret key，部署會直接失敗。
4. 「每日更新股價與匯率」這個 workflow 是備用（GitHub 的排程常常延遲）。要補抓歷史匯率時手動跑，`fx_from` 填起始日。

### 5. 手機

1. 打開網址 → 註冊 → 點驗證信 → 登入。
2. iPhone：分享 › 加入主畫面（從主畫面打開要再登入一次）。Android：Chrome 選單 › 安裝。
3. 設定 › 綁定 Passkey。
4. 要從 CW 搬家：更多 › 從 CWMoney 匯入。

> 沒設定 Supabase 網址會自動變成試用模式：資料存在瀏覽器，附範例資料。

---

## 程式結構

```
supabase/
  migrations/   init.sql 是完整結構；其他照日期是增量
  cron/         股價、備份排程（只在正式 Supabase 跑）
  functions/    market-data、backup 兩個 Edge Function
  tests/        資料庫測試、還原演練
src/
  lib/          純計算，不碰畫面和網路，都有測試
    ledger.js        餘額、月收支、淨資產、分帳、外幣、平攤
    categories.js    分類樹
    stocks.js        FIFO、市值、已實現損益、今日漲跌
    recurring.js     固定收支日期、分帳金額
    subscriptions.js 訂閱狀態、每月金額、到期
    budget.js / review.js / goals.js / friends.js / backup.js / backupFile.js
    fx.js / dates.js / money.js / calc.js / csv.js / cwimport.js / defaults.js
  data/
    supabase.js   正式模式的讀寫
    local.js      試用模式（localStorage，模擬資料庫規則）
    outbox.js     離線佇列
    relations.js  刪除時誰會被擋住、誰會一起刪
  store.jsx     資料中心：載入、算出餘額／持股／淨資產、所有寫入動作
  ui/           記帳表單（EntrySheet）、圖表、清單、選擇器
  pages/        每個畫面一個檔案
scripts/        build、dev、update-market-data、backup-crypto、backup-restore
docs/backup.md  備份與還原
tests/          bun test
```

**資料流**：畫面用 `useLedger()` 拿到 `data`（算好的餘額、持股、淨資產…）和 `actions`（saveTxn、saveTrade…）。寫入成功後更新本地資料，`data` 自動重算。

**建議閱讀順序**：`init.sql` → `tests/logic.test.js` → `src/lib/ledger.js` → `src/store.jsx` → `src/ui/EntrySheet.jsx`。

### 重要的設計

- **權限在資料庫**：每張個人資料表開 RLS，只能讀寫 `user_id = 自己`；外鍵用 `(id, user_id)` 兩欄一起對。
- **餘額不存**：期初＋所有交易即時加總，改了以前的帳，今天的餘額自動正確。未來日期的交易不算進目前餘額。
- **同一筆不能確認兩次**：交易的 `pending_item_id` 是 unique。
- **股票交割**：成交後產生「交割戶 → 證券戶」轉帳，日期是交割日。
- **已實現損益**：賣出後在交割日記成本轉帳，再在交割戶記一筆獲利或虧損，每次開 app 重算（`realizedTxnPlan()`）。
- **外部呼叫**：`inbox_add`、`inbox_add_trades` 用記帳碼驗證，資料庫只存 sha256。

---

## 本機開發

需要 [Bun](https://bun.sh)。

```bash
bun install
bun run dev        # http://localhost:5173
bun run test       # 前端測試（CI 是 UTC，日期相關的要再用 TZ=UTC 跑一次）
bun run build      # 打包到 dist/（正式版）和 dist-demo/（單一 HTML 試用版）
```

資料庫測試需要 Postgres 15 以上（會模擬 Supabase 的 auth）：

```bash
PGHOST=localhost PGUSER=postgres bun run test:db
PGHOST=localhost PGUSER=postgres bash supabase/tests/restore_drill.sh   # 還原演練
```

本機要連 Supabase：改 `public/config.js` 的 `supabaseUrl`、`supabasePublishableKey`，並把 `http://localhost:5173` 加進 Redirect URLs。

---

## 之後可能做

- 股息自動送進記帳
- 開放給別人用之前：升級 Supabase Pro（免費方案沒有官方備份、閒置 7 天會暫停）
