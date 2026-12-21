/**
 * 現勘接收程式（Google Apps Script）
 * 1. 在編輯器執行一次 setup()，從「執行記錄」複製金鑰。已有舊版時，重新貼上程式後再執行一次 setup()。
 * 2. 部署 → 新增部署 → 網頁應用程式；執行身分「我」，存取權「所有人」。
 *    修改程式後要「管理部署作業 → 編輯 → 版本：新版本」才會生效，網址不變。
 *
 * 若在雲端硬碟刪除了試算表或照片資料夾（含丟進垃圾桶），上傳會回「請執行 setup()」；
 * 重新執行 setup() 會自動重建，網址與金鑰不變。舊資料不會自動搬移。
 * 測試階段只能使用假資料：知道網址與金鑰的人都能寫入。
 *
 * 收到兩種請求（JSON，欄位 type）：
 *   note  點位說明：以「案件代碼＋點位編號」更新同一列，較新的更新時間為準；座標有變動（移動臨時點位）時也覆蓋同一列。
 *   photo 照片：以照片 ID 去重，檔案放在「現勘照片_測試／案件代碼」資料夾。
 * 沒有 type 的請求視為 photo（相容舊的 upload-test 測試頁）。
 */
const SHEET_NOTES = '點位紀錄';
const SHEET_PHOTOS = '照片';
const LEGACY_NAME = '舊版測試資料';
const NOTE_HEADERS = ['案件代碼', '點位編號', '序號', '點位名稱', '類型', '現況', '問題', '建議',
  '記錄人', '完成', '更新時間(台灣)', '更新時間(UTC)', '上傳時間', '緯度', '經度'];
const NOTE_TEXT_COLUMNS = [1, 2, 11, 12]; // 設為純文字，避免 001 變成 1、時間被自動轉換
const PHOTO_HEADERS = ['照片ID', '案件代碼', '點位編號', '拍攝時間(台灣)', '拍攝時間(UTC)', '緯度',
  '經度', '定位誤差m', '照片連結', '上傳時間'];
const PHOTO_TEXT_COLUMNS = [1, 2, 3, 4, 5];
const MAX_BASE64 = 8 * 1024 * 1024; // 約 6 MB 的照片
const TIME_ZONE = 'Asia/Taipei';

function setup() {
  const props = PropertiesService.getScriptProperties();
  // 資料夾或試算表被刪除（或在垃圾桶）時，重新建立並更新記錄的 ID
  if (!props.getProperty('FOLDER_ID') || !folderUsable(props.getProperty('FOLDER_ID'))) {
    if (props.getProperty('FOLDER_ID')) console.log('照片資料夾已不存在或在垃圾桶，已重新建立');
    props.setProperty('FOLDER_ID', DriveApp.createFolder('現勘照片_測試').getId());
  }
  let book;
  if (props.getProperty('SHEET_ID') && fileUsable(props.getProperty('SHEET_ID'))) {
    book = SpreadsheetApp.openById(props.getProperty('SHEET_ID'));
  } else {
    if (props.getProperty('SHEET_ID')) console.log('試算表已不存在或在垃圾桶，已重新建立（舊資料不會自動搬移）');
    book = SpreadsheetApp.create('現勘紀錄_測試');
    props.setProperty('SHEET_ID', book.getId());
  }
  CacheService.getScriptCache().remove(STORAGE_CACHE);
  // 階段 0 的舊工作表（每張照片一列）改名保留，不刪除資料
  book.getSheets().forEach((sheet) => {
    const isLegacy = sheet.getLastRow() > 0 && String(sheet.getRange(1, 2).getValue()) === '照片ID' &&
      sheet.getName() !== SHEET_PHOTOS;
    if (isLegacy && !book.getSheetByName(LEGACY_NAME)) sheet.setName(LEGACY_NAME);
  });
  ensureColumns(ensureSheet(book, SHEET_NOTES, NOTE_HEADERS, NOTE_TEXT_COLUMNS), NOTE_HEADERS);
  ensureSheet(book, SHEET_PHOTOS, PHOTO_HEADERS, PHOTO_TEXT_COLUMNS);
  // 新建試算表附帶的空白預設工作表
  book.getSheets().forEach((sheet) => {
    const known = [SHEET_NOTES, SHEET_PHOTOS, LEGACY_NAME].indexOf(sheet.getName()) >= 0;
    if (!known && sheet.getLastRow() === 0 && book.getSheets().length > 1) book.deleteSheet(sheet);
  });
  if (!props.getProperty('KEY')) {
    props.setProperty('KEY', Utilities.getUuid());
  }
  console.log('金鑰：' + props.getProperty('KEY'));
}

const STORAGE_CACHE = 'storage_ok';

function fileUsable(id) {
  try { return !DriveApp.getFileById(id).isTrashed(); } catch (error) { return false; }
}

function folderUsable(id) {
  try { return !DriveApp.getFolderById(id).isTrashed(); } catch (error) { return false; }
}

/** 試算表或照片資料夾被刪除／丟進垃圾桶時回傳說明（正常回傳空字串）。結果快取 60 秒，避免每次上傳都查。 */
function storageProblem(props) {
  const bookId = props.getProperty('SHEET_ID');
  const folderId = props.getProperty('FOLDER_ID');
  if (!bookId || !folderId) return '尚未執行 setup()';
  const cache = CacheService.getScriptCache();
  if (cache.get(STORAGE_CACHE) === bookId + folderId) return '';
  const missing = [];
  if (!fileUsable(bookId)) missing.push('試算表「現勘紀錄_測試」');
  if (!folderUsable(folderId)) missing.push('照片資料夾「現勘照片_測試」');
  if (missing.length) return missing.join('與') + '已被刪除或在垃圾桶，請在 Apps Script 執行 setup() 重建';
  cache.put(STORAGE_CACHE, bookId + folderId, 60);
  return '';
}

/** 舊版試算表的「點位紀錄」少了後面新增的欄位時，補上標題（不動既有資料） */
function ensureColumns(sheet, headers) {
  const have = sheet.getLastColumn();
  if (have < headers.length) {
    sheet.getRange(1, have + 1, 1, headers.length - have).setValues([headers.slice(have)]);
  }
}

function ensureSheet(book, name, headers, textColumns) {
  let sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    textColumns.forEach((col) => sheet.getRange(1, col, sheet.getMaxRows(), 1).setNumberFormat('@'));
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const key = props.getProperty('KEY');
    if (!key || data.key !== key) return reply({ ok: false, code: 'BAD_KEY', error: '金鑰錯誤' });
    const problem = storageProblem(props);
    if (problem) return reply({ ok: false, code: 'STORAGE_MISSING', error: problem });
    if (!data.point_id) return reply({ ok: false, error: '缺少點位編號' });
    const type = data.type || 'photo';
    if (type !== 'note' && type !== 'photo') return reply({ ok: false, error: '未知的類型' });
    const caseId = cleanId(data.case_id) || 'TEST';

    const lock = LockService.getScriptLock();
    lock.waitLock(30000); // 避免多人同時寫入
    try {
      return reply(type === 'note' ? saveNote(props, caseId, data) : savePhoto(props, caseId, data));
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return reply({ ok: false, error: String(error.message || error) });
  }
}

function savePhoto(props, caseId, data) {
  if (!/^[\w-]{1,64}$/.test(data.photo_id || '')) return { ok: false, error: '照片ID格式錯誤' };
  if (!data.image || data.image.length > MAX_BASE64) return { ok: false, error: '照片缺少或過大' };
  const sheet = SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getSheetByName(SHEET_PHOTOS);
  if (!sheet) return { ok: false, error: '找不到「照片」工作表，請在 Apps Script 重新執行 setup()' };

  // 重傳同一張照片時不重複寫入
  const last = sheet.getLastRow();
  if (last > 1) {
    const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    if (ids.some((row) => String(row[0]) === data.photo_id)) return { ok: true, duplicate: true };
  }
  // 上次「檔案已建立、試算表尚未寫入」就中斷時，沿用該檔案，不再建第二份
  const folder = caseFolder(props, caseId);
  const name = data.photo_id + '.jpg';
  const existing = folder.getFilesByName(name);
  const file = existing.hasNext()
    ? existing.next()
    : folder.createFile(Utilities.newBlob(Utilities.base64Decode(data.image), 'image/jpeg', name));
  sheet.appendRow([data.photo_id, caseId, safe(data.point_id), taipei(data.taken_at), safe(data.taken_at),
    number(data.lat), number(data.lon), number(data.accuracy), file.getUrl(), taipei(new Date().toISOString())]);
  return { ok: true };
}

function saveNote(props, caseId, data) {
  const sheet = SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getSheetByName(SHEET_NOTES);
  if (!sheet) return { ok: false, error: '找不到「點位紀錄」工作表，請在 Apps Script 重新執行 setup()' };
  ensureColumns(sheet, NOTE_HEADERS); // 舊試算表自動補上「緯度」「經度」欄
  const updatedAt = String(data.updated_at || '');
  const lat = number(data.lat);
  const lon = number(data.lon);
  const row = [caseId, safe(data.point_id), number(data.seq), safe(data.name), safe(data.point_type),
    safe(data.description), safe(data.issue), safe(data.suggestion), safe(data.recorder),
    data.done ? '是' : '否', taipei(updatedAt), updatedAt, taipei(new Date().toISOString()), lat, lon];

  const last = sheet.getLastRow();
  if (last > 1) {
    const rows = sheet.getRange(2, 1, last - 1, NOTE_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === caseId && String(rows[i][1]) === String(data.point_id)) {
        const existing = asIso(rows[i][11]);
        // 較舊的版本不覆蓋，避免舊資料蓋掉新資料
        if (existing > updatedAt) return { ok: true, duplicate: true };
        // 版本相同時，只有「帶了座標且與現有不同」（例如移動了點位）才覆蓋同一列
        if (existing === updatedAt && !coordsChanged(rows[i], lat, lon)) return { ok: true, duplicate: true };
        sheet.getRange(i + 2, 1, 1, row.length).setValues([row]);
        return { ok: true };
      }
    }
  }
  sheet.appendRow(row);
  return { ok: true };
}

/** 傳來的座標與該列現有的座標不同（傳來的沒有座標時視為沒有變更） */
function coordsChanged(rowValues, lat, lon) {
  if (lat === '' || lon === '') return false;
  const same = (a, b) => a !== '' && Math.abs(Number(a) - b) < 1e-7;
  return !(same(rowValues[13], lat) && same(rowValues[14], lon));
}

function caseFolder(props, caseId) {
  const root = DriveApp.getFolderById(props.getProperty('FOLDER_ID'));
  const found = root.getFoldersByName(caseId);
  return found.hasNext() ? found.next() : root.createFolder(caseId);
}

/** 資料夾名稱只留中英文、數字、底線、連字號 */
function cleanId(value) {
  return String(value == null ? '' : value).replace(/[^\w\-一-鿿]/g, '_').slice(0, 64);
}

function taipei(iso) {
  const date = new Date(iso);
  return isNaN(date.getTime()) ? '' : Utilities.formatDate(date, TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
}

function asIso(value) {
  return value instanceof Date ? value.toISOString() : String(value);
}

/** 避免文字被試算表當成公式執行 */
function safe(value) {
  const text = String(value == null ? '' : value).slice(0, 2000);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function number(value) {
  return typeof value === 'number' && isFinite(value) ? value : '';
}

function reply(result) {
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}
