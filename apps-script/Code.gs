/**
 * 現勘照片接收程式（Google Apps Script）
 * 1. 在編輯器執行一次 setup()，從「執行記錄」複製金鑰。
 * 2. 部署 → 新增部署 → 網頁應用程式；執行身分「我」，存取權「所有人」。
 * 測試階段只能使用假資料：知道網址與金鑰的人都能寫入。
 */
const HEADERS = ['上傳時間', '照片ID', '點位編號', '拍攝時間', '緯度', '經度', '定位誤差m',
  '現況', '問題', '建議', '記錄人', '照片連結'];
const MAX_BASE64 = 8 * 1024 * 1024; // 約 6 MB 的照片

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('FOLDER_ID')) {
    props.setProperty('FOLDER_ID', DriveApp.createFolder('現勘照片_測試').getId());
  }
  if (!props.getProperty('SHEET_ID')) {
    const book = SpreadsheetApp.create('現勘紀錄_測試');
    book.getSheets()[0].appendRow(HEADERS);
    props.setProperty('SHEET_ID', book.getId());
  }
  if (!props.getProperty('KEY')) {
    props.setProperty('KEY', Utilities.getUuid());
  }
  console.log('金鑰：' + props.getProperty('KEY'));
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const key = props.getProperty('KEY');
    if (!key || data.key !== key) return reply({ ok: false, error: '金鑰錯誤' });
    if (!/^[\w-]{1,64}$/.test(data.photo_id || '')) return reply({ ok: false, error: '照片ID格式錯誤' });
    if (!data.point_id) return reply({ ok: false, error: '缺少點位編號' });
    if (!data.image || data.image.length > MAX_BASE64) return reply({ ok: false, error: '照片缺少或過大' });

    const lock = LockService.getScriptLock();
    lock.waitLock(30000); // 避免多人同時寫入
    try {
      const sheet = SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getSheets()[0];
      // 重傳同一張照片時不重複寫入
      const last = sheet.getLastRow();
      if (last > 1) {
        const ids = sheet.getRange(2, 2, last - 1, 1).getValues();
        if (ids.some((row) => row[0] === data.photo_id)) return reply({ ok: true, duplicate: true });
      }
      const blob = Utilities.newBlob(Utilities.base64Decode(data.image), 'image/jpeg',
        data.photo_id + '.jpg');
      const file = DriveApp.getFolderById(props.getProperty('FOLDER_ID')).createFile(blob);
      sheet.appendRow([new Date(), data.photo_id, safe(data.point_id), safe(data.taken_at),
        number(data.lat), number(data.lon), number(data.accuracy), safe(data.description),
        safe(data.issue), safe(data.suggestion), safe(data.recorder), file.getUrl()]);
      return reply({ ok: true });
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return reply({ ok: false, error: String(error.message || error) });
  }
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
