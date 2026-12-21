# 污水管線現勘輔助工具

手機網頁圖台（PWA）＋ QGIS 匯出腳本。照片與紀錄經 Google Apps Script 上傳到 Google 雲端硬碟與試算表（方式二）。完整規劃見 `docs/開發規劃.md`，交接狀態見 `docs/交接事項.md`。

## 目前內容

| 位置 | 內容 | 狀態 |
| --- | --- | --- |
| `web/public/stage0/` | 定位、拍照、儲存測試頁 | 可測試 |
| `web/public/upload-test/` | 拍照、填寫、上傳測試頁 | 需在您的帳號與手機實測 |
| `apps-script/Code.gs` | 接收程式 | 只用模擬環境測過 |
| `web/src/map.ts`、`main.ts` | 圖台：匯入案件檔、顯示點位與路線 | 基本版 |
| `qgis/export_case.py` | 案件檔匯出 | 需在您的 QGIS 實測 |
| `web/src/survey.ts`、`panel.ts` | 點位面板：拍照、現況／問題／建議、標記完成 | Android 實測通過 |
| `web/src/upload.ts`、`upload-ui.ts`、`export.ts` | 上傳佇列、上傳與備份視窗、ZIP 備份 | Android 實測通過（100 張、斷網補傳） |
| `desktop/` | 電腦端報告：讀 ZIP 備份，依公司範本輸出 Word（每點一頁）與 Excel 彙整表 | 假資料測過；需在您的 Word 與電腦實測 |

## 上傳測試

1. 用個人 Google 帳號開啟 script.google.com，新增專案，貼上 `apps-script/Code.gs` 並儲存。
2. 選函式 `setup` 按「執行」並授權。若出現「未經驗證的應用程式」，因為是您自己的程式，可按「進階」繼續。
3. 從「執行記錄」複製金鑰。
4. 部署 → 新增部署 → 網頁應用程式；執行身分「我」，存取權「所有人」。複製 `/exec` 結尾的網址。
5. 依下節部署網頁，手機開啟 `/upload-test/index.html`，輸入網址與金鑰後拍照上傳。
6. 到雲端硬碟確認 `現勘照片_測試` 與 `現勘紀錄_測試`。

金鑰不可寫進程式或提交到 GitHub。測試只用假資料。

## 圖台上傳（階段 3）

1. 把新版 `apps-script/Code.gs` 貼到 Apps Script 專案並儲存，**重新執行一次 `setup`**（會新增「點位紀錄」「照片」兩張工作表，舊資料改名為「舊版測試資料」，金鑰不變）。
2. 部署 → 管理部署作業 → 編輯（鉛筆）→ 版本選「新版本」→ 部署。網址不變。
3. 手機開啟圖台 → 「上傳／備份」→ 填接收網址與金鑰（只存在該手機）→ 「開始上傳」。
4. 失敗的項目會列出原因，按「重試」；已上傳的不會重送。
5. 「匯出備份（ZIP）」可把目前案件的照片與說明存到手機。
6. 大量上傳實測：用瀏覽器開圖台網址後加 `?dev=1`，在「上傳／備份」視窗最下方可產生假照片。

## 電腦端報告（階段 4）

1. 安裝（只需一次）：`python -m venv .venv`、`.venv\Scripts\activate`、`pip install -r requirements.txt`。
2. 把公司範本放在 `reference/基本資料及現勘調查表_範本.docx`（此資料夾不進版本庫）。
3. 手機「上傳／備份」下載 ZIP 備份，複製到電腦。
4. 雙擊專案資料夾的 `start_report.bat`（第一次會自動建立環境並安裝套件，需要網路），或在終端機執行 `streamlit run desktop/app.py`。瀏覽器會開啟，在瀏覽器選 ZIP、按「產生報告」，下載 Word 與 Excel。
   - 或用指令列：`python desktop/report.py 備份.zip --template reference/基本資料及現勘調查表_範本.docx --out 輸出資料夾`
5. 位置示意圖會下載國土測繪底圖（需要網路）；失敗時該欄留白，請自行貼圖。
6. 座標預設為 TWD97 平面座標（公尺），調查日期取該點位最早一張照片的拍攝日（台灣時間）。
7. 地址欄：案件檔的點位若有 `address` 屬性就會帶入，否則留空。
8. 測試（假資料）：`python desktop/tests/test_report.py`。

## 本機執行

需要 Node.js 22.12 以上的 LTS 版本。用 VS Code 開啟本資料夾，在終端機執行：

```powershell
cd web
npm ci
npm run dev
```

瀏覽器開啟終端機顯示的網址；測試頁在網址後加 `/stage0/index.html`。

## 部署到 GitHub Pages（手機測試）

1. 建立 GitHub 儲存庫，把本資料夾推送到 `main` 分支。
2. 儲存庫 Settings → Pages → Source 選「GitHub Actions」。
3. Actions 頁籤的 deploy-pages 完成後，用手機開啟網址，再加上 `/upload-test/index.html`。

注意：Pages 網站是公開的。免費帳號通常需要公開儲存庫。**只放程式與假資料**，實際案件檔不可提交。

## KML 匯入（主要的案件來源）

在 Google 地圖（My Maps）或 Google Earth 規劃好點位與路線，匯出 `.kml`（不支援 `.kmz`），傳到手機後在圖台用「匯入案件檔」選取。

| KML 內容 | 轉成 |
| --- | --- |
| Point | 點位 |
| LineString | 路線 |
| 其他圖形（多邊形等） | 略過，匯入後會提示略過幾個 |

- 點位名稱需以「一個英文字母加數字」開頭，例如 `S001`、`A5 人孔`。開頭是 `point_id`，後面的文字是 `name`。
- 說明欄文字（去掉 HTML）的用法：
  - 名稱只有編號（例如 `S001`）時，說明欄依「；」（或半形 `;`）拆成「名稱；類型；檢查項目」。例如 `大觀路；工作井` → `name` 大觀路、`type` 工作井；只寫 `大觀路` 就只有 `name`；第三段以後都算檢查項目；某段留空就略過（`路名；；檢查項目`）。
  - 名稱本身有文字（例如 `S001 人孔`）時，說明欄不拆分，整段當 `check_item`。
- `seq` 依 `point_id` 排序（先字母、再數字大小）。
- `case_id` 取檔名（去掉 `.kml`），請每個案子用不同的檔名；`case_name` 取 KML 的文件名稱。
- 無法取得編號、編號重複（`A01` 與 `A1`、`a01` 與 `A01` 都算重複）、座標無法解析、沒有任何點位時，整份匯入失敗，並列出有問題的點位。
- 測試：`cd web`、`npm test`（假 KML 在 `web/test-data/`）。

## QGIS 匯出（備用）

1. 點位圖層命名 `survey_points`，欄位 `point_id`（文字）、`seq`（整數）、`name`、`type`、`check_item`。
2. 路線圖層命名 `survey_route`（沒有路線時把 `ROUTE_LAYER` 設為 `""`）。
3. 各圖層的座標系統要設定正確；TWD97（EPSG:3826）與 WGS84（EPSG:4326）可混用。
4. QGIS → 外掛 → Python 主控台 → 開啟 `export_case.py`，修改案件代碼與名稱後執行。

## 第 0 階段檢查表（Android、iPhone 各做一次）

- [ ] 定位成功，誤差可接受
- [ ] 拍照上傳成功，記錄秒數與手機型號
- [ ] 試算表有紀錄，照片連結可開啟
- [ ] 關閉網路時顯示失敗，恢復後可重傳且不重複
- [ ] 加到主畫面後，以上項目重測一次

## 後續開發順序

1. 圖台點位彈窗加拍照與說明面板，照片先存手機。
2. 上傳佇列 `web/src/upload.ts`：逐張上傳、失敗重傳。
3. 測 100 張照片。
4. ~~`desktop/` 讀備份與照片，套 Word 範本輸出~~（已建立，待實測）。

## 給 AI 程式助手的指示

請先讀本檔與 `schema/case.schema.json`。介面與訊息用繁體中文；座標一律 WGS84；
照片與紀錄先存手機，只上傳到使用者自行設定的 Apps Script 網址；金鑰不得寫進程式碼；
一次只完成一個階段並附測試方法。
