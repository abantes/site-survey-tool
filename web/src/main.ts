import './style.css';
import { db } from './db';
import { createMap } from './map';
import { createPanel } from './panel';
import { recoverPhotos, stateOf, summarize, type PointState } from './survey';
import { countPending } from './upload';
import { createSyncDialog } from './upload-ui';
import { el } from './dom';
import { KmlError, parseKml } from './kml';
import type { CaseFile, PointProps } from './types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status');
const progress = $('progress');
const locStatus = $('loc-status');
const followBtn = $<HTMLButtonElement>('follow');
const syncBtn = $<HTMLButtonElement>('sync');
let current: CaseFile | undefined;

const panel = createPanel($('panel'), { onChange: () => void refresh() });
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
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) await load(await file.text(), file.name);
});
$('sample').addEventListener('click', async () => {
  await load(await (await fetch('./sample-case.geojson')).text());
});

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
