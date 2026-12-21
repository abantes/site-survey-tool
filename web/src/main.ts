import './style.css';
import { db } from './db';
import { createMap } from './map';
import { createPanel } from './panel';
import { deletePointData, recoverPhotos, stateOf, summarize, type PointState } from './survey';
import { addTempPoint, carryTempPoints, moveTempPoint, pointFeatures, removeTempPoint } from './temp';
import { countPending } from './upload';
import { createSyncDialog } from './upload-ui';
import { el } from './dom';
import { createCaseDialog } from './case-ui';
import { KmlError, parseKml } from './kml';
import type { CaseFile, PointProps } from './types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status');
const progress = $('progress');
const locStatus = $('loc-status');
const followBtn = $<HTMLButtonElement>('follow');
const syncBtn = $<HTMLButtonElement>('sync');
let current: CaseFile | undefined;

const panel = createPanel($('panel'), {
  onChange: () => void refresh(),
  onMove: (pointId) => startMove(pointId),
  onRemove: (pointId) => void removeTemp(pointId),
});
const view = createMap($('map'), {
  onLocate(text, kind) {
    locStatus.textContent = text;
    locStatus.className = kind === 'error' ? 'error' : '';
  },
  onFollow(on) {
    followBtn.textContent = on ? '跟隨中（點一下取消）' : '定位到我';
    followBtn.classList.toggle('active', on);
  },
  onPointClick(p, lat, lon) {
    if (current) void panel.open(current.case_id, p, lat, lon);
  },
});
followBtn.addEventListener('click', () => view.toggleFollow());

const sync = createSyncDialog($<HTMLDialogElement>('sync-dialog'), {
  getCaseId: () => current?.case_id,
  getPointIds: () => pointIds(),
  onChange() {
    void refresh();
    void panel.reload();
  },
});
syncBtn.addEventListener('click', () => void sync.open());

const caseDialog = createCaseDialog($<HTMLDialogElement>('case-dialog'), {
  getCurrentId: () => current?.case_id,
  onOpen: (caseId) => {
    void db.cases.get(caseId).then((data) => {
      if (!data) return;
      localStorage.setItem('lastCase', caseId);
      show(data);
    });
  },
  onClose: () => closeCase(),
  onDeleted: (caseId) => {
    if (current?.case_id === caseId) closeCase();
    else void refresh();
  },
});
$('cases').addEventListener('click', () => void caseDialog.open());

/** 關閉目前案件：地圖清空、之後開啟 App 不再自動載入（資料保留在手機） */
function closeCase() {
  endPick();
  void panel.close();
  current = undefined;
  view.clearCase();
  status.textContent = '';
  progress.textContent = '';
  localStorage.removeItem('lastCase');
  void refresh();
}

function pointIds(): string[] {
  return (current?.features ?? [])
    .filter((f) => f.geometry.type === 'Point')
    .map((f) => (f.properties as PointProps).point_id);
}

/** 重新計算點位顏色與「已完成 X／總共 Y」 */
async function refresh() {
  const left = await countPending();
  const n = left.photos + left.notes;
  syncBtn.textContent = n ? `上傳／備份（待傳 ${n}）` : '上傳／備份';
  if (!current) return;
  const summary = await summarize(current.case_id);
  const states = new Map<string, PointState>();
  let total = 0;
  let done = 0;
  let noPhoto = 0;
  for (const f of current.features) {
    if (f.geometry.type !== 'Point') continue;
    const id = (f.properties as PointProps).point_id;
    const s = summary.get(id);
    states.set(id, stateOf(s));
    total += 1;
    if (s?.done) {
      done += 1;
      if (s.photos === 0) noPhoto += 1;
    }
  }
  view.setStates(states);
  progress.textContent = `已完成 ${done}／${total}` + (noPhoto ? `　⚠ ${noPhoto} 點完成但無照片` : '');
}

function show(data: CaseFile) {
  void panel.close();
  current = data;
  view.showCase(data);
  status.textContent = data.case_name;
  void refresh();
}

function showImportError(message: string, problems: string[]) {
  const dialog = $<HTMLDialogElement>('import-dialog');
  dialog.replaceChildren(
    el('h2', {}, '匯入失敗'),
    el('p', {}, message),
    el('ul', {}, ...problems.map((t) => el('li', {}, t))),
    el('button', { type: 'button', onclick: () => dialog.close() }, '關閉'),
  );
  dialog.showModal();
}

async function load(text: string, fileName = '') {
  try {
    let data: CaseFile;
    let note = '';
    if (/\.kml$/i.test(fileName)) {
      const result = parseKml(text, fileName);
      data = result.data;
      if (result.ignored) note = `（略過 ${result.ignored} 個非點位、非路線的圖形）`;
    } else {
      data = JSON.parse(text) as CaseFile;
      if (data.type !== 'FeatureCollection' || !data.case_id || !Array.isArray(data.features)) {
        throw new Error('不是案件檔格式');
      }
    }
    // 重新匯入同一案件時保留現場新增的臨時點位
    const merged = carryTempPoints(await db.cases.get(data.case_id), data);
    if (merged.conflicts.length) {
      throw new KmlError(
        '此案件已有現場新增的臨時點位，與新檔的編號相同，匯入已取消（原資料不變）',
        merged.conflicts.map((id) => `新檔已有編號 ${id}，請先把它改成其他編號再匯入`),
      );
    }
    data = merged.data;
    if (merged.carried) note += `（保留 ${merged.carried} 個臨時點位）`;
    await db.cases.put(data);
    localStorage.setItem('lastCase', data.case_id);
    show(data);
    if (note) status.textContent = `${data.case_name}${note}`;
  } catch (error) {
    if (error instanceof KmlError && error.problems.length) {
      status.textContent = '匯入失敗';
      showImportError(error.message, error.problems);
    } else {
      status.textContent = `匯入失敗：${(error as Error).message}`;
    }
  }
}

$<HTMLInputElement>('case-file').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // 清掉選取，之後再選同一個檔名（例如改過重新匯出的 KML）也會觸發匯入
  if (file) await load(await file.text(), file.name);
});
$('sample').addEventListener('click', async () => {
  await load(await (await fetch('./sample-case.geojson')).text());
});

// ---- 臨時點位 ----
const banner = $('pick-banner');
const tempDialog = $<HTMLDialogElement>('temp-dialog');

function endPick() {
  view.cancelPick();
  banner.hidden = true;
  banner.replaceChildren();
}

async function saveCase(next: CaseFile) {
  await db.cases.put(next);
  current = next;
  view.showCase(next, { fit: false });
  await refresh();
}

function whereText(loc: { lat: number; lon: number; accuracy?: number }, source: string): string {
  return `${source}（${loc.lat.toFixed(6)}, ${loc.lon.toFixed(6)}）` + (loc.accuracy ? `，定位誤差約 ${Math.round(loc.accuracy)} 公尺` : '');
}

/** 輸入名稱、確認位置後建立 */
function openCreateDialog(loc: { lat: number; lon: number; accuracy?: number }, source: string) {
  const name = el('input', { type: 'text', placeholder: '可留空，預設為「臨時點位」' });
  const create = el('button', { type: 'button', textContent: '建立' });
  const pick = el('button', { type: 'button', textContent: '改在地圖上點選' });
  const cancel = el('button', { type: 'button', textContent: '取消' });
  tempDialog.replaceChildren(
    el('h2', {}, '新增臨時點位'),
    el('p', { className: 'msg' }, whereText(loc, source)),
    el('label', {}, '名稱', name),
    create, pick, cancel,
  );
  cancel.onclick = () => tempDialog.close();
  pick.onclick = () => {
    tempDialog.close();
    startPlacing();
  };
  create.onclick = async () => {
    if (!current) return;
    const { data, point } = addTempPoint(current, { lat: loc.lat, lon: loc.lon, name: name.value });
    tempDialog.close();
    await saveCase(data);
    status.textContent = `已新增 ${point.point_id}`;
    void panel.open(data.case_id, point, loc.lat, loc.lon);
  };
  tempDialog.showModal();
}

/** 請使用者點地圖選位置 */
function startPlacing() {
  void panel.close();
  const cancel = el('button', { type: 'button', textContent: '取消' });
  cancel.onclick = endPick;
  banner.replaceChildren(el('span', {}, '請點選地圖上的臨時點位位置'), cancel);
  banner.hidden = false;
  view.startPick((lat, lon) => {
    endPick();
    openCreateDialog({ lat, lon }, '地圖上點選的位置');
  });
}

$('add-temp').addEventListener('click', () => {
  if (!current) {
    status.textContent = '請先匯入案件，再新增臨時點位';
    return;
  }
  const loc = view.getLocation();
  if (loc) openCreateDialog(loc, '目前位置');
  else startPlacing();
});

/** 移動臨時點位：點地圖即移到該處，可重複點選調整，按「完成」結束 */
function startMove(pointId: string) {
  if (!current) return;
  panel.setFolded(true); // 露出地圖
  const text = el('span', {}, `移動 ${pointId}：點選地圖上的新位置`);
  const useMe = el('button', { type: 'button', textContent: '用目前位置' });
  const finish = el('button', { type: 'button', textContent: '完成' });
  banner.replaceChildren(text, useMe, finish);
  banner.hidden = false;
  const apply = async (lat: number, lon: number) => {
    if (!current) return;
    await saveCase(moveTempPoint(current, pointId, lat, lon));
    text.textContent = `${pointId} 已移到（${lat.toFixed(6)}, ${lon.toFixed(6)}），可再點選調整`;
  };
  view.startPick((lat, lon) => void apply(lat, lon));
  useMe.onclick = () => {
    const loc = view.getLocation();
    if (loc) void apply(loc.lat, loc.lon);
    else text.textContent = '尚未取得定位，請改點選地圖';
  };
  finish.onclick = () => {
    endPick();
    const f = current && pointFeatures(current).find((x) => x.properties.point_id === pointId);
    if (current && f) {
      const [lon, lat] = f.geometry.coordinates;
      void panel.open(current.case_id, f.properties, lat, lon);
    }
  };
}

async function removeTemp(pointId: string) {
  if (!current) return;
  const caseId = current.case_id;
  await panel.close();
  await deletePointData(caseId, pointId);
  await saveCase(removeTempPoint(current, pointId));
  status.textContent = `已刪除臨時點位 ${pointId}`;
}

// 請瀏覽器盡量不要清除照片與紀錄
void navigator.storage?.persist?.();

// 上次處理到一半就被關閉的照片：標為可上傳
void recoverPhotos().then(() => refresh());

// 重新開啟時載回上次的案件
const lastId = localStorage.getItem('lastCase');
if (lastId) {
  db.cases.get(lastId).then((data) => {
    if (data) show(data);
  });
}
