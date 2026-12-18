# AI 代理工作指示

## 開始前
依序閱讀 `README.md`、`docs/開發規劃.md`、`docs/交接事項.md`、`schema/case.schema.json`。

## 專案
污水管線現勘輔助工具（方式二）：QGIS 匯出案件檔；手機網頁圖台內建拍照表單；
經 Google Apps Script 上傳到個人 Google 帳號的雲端硬碟（照片）與試算表（紀錄）。
不使用 My Maps 與 Google 表單。

## 規則
- 介面、訊息與回覆使用繁體中文。
- 座標一律存 WGS84；QGIS 圖資可能是 TWD97（EPSG:3826）或 WGS84。
- 照片與紀錄先存手機（IndexedDB），只上傳到使用者自行設定的 Apps Script 網址。
- 金鑰與 `/exec` 網址不得寫進程式碼或提交版本庫。
- 測試只用假資料；案件檔與照片不得提交版本庫。
- 一次只做一個階段，先提計畫、經確認後實作，並附測試方法與實際結果。
- 無法自行驗證的項目（實體手機、Google 帳號、QGIS）要明確列出，請使用者測試，不得回報為已通過。

## 指令
在 `web/` 內執行：`npm ci`、`npm run dev`、`npm run build`（Node.js 22.12 以上）。
