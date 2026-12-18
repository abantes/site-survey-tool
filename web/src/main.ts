import './style.css';
import { db } from './db';
import { createMap } from './map';
import type { CaseFile } from './types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status');
const locStatus = $('loc-status');
const followBtn = $<HTMLButtonElement>('follow');
const view = createMap($('map'), {
  onLocate(text, kind) {
    locStatus.textContent = text;
    locStatus.className = kind === 'error' ? 'error' : '';
  },
  onFollow(on) {
    followBtn.textContent = on ? '跟隨中（點一下取消）' : '定位到我';
    followBtn.classList.toggle('active', on);
  },
});
followBtn.addEventListener('click', () => view.toggleFollow());

async function load(text: string) {
  try {
    const data = JSON.parse(text) as CaseFile;
    if (data.type !== 'FeatureCollection' || !data.case_id || !Array.isArray(data.features)) {
      throw new Error('不是案件檔格式');
    }
    view.showCase(data);
    await db.cases.put(data);
    localStorage.setItem('lastCase', data.case_id);
    status.textContent = data.case_name;
  } catch (error) {
    status.textContent = `匯入失敗：${(error as Error).message}`;
  }
}

$<HTMLInputElement>('case-file').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) await load(await file.text());
});
$('sample').addEventListener('click', async () => {
  await load(await (await fetch('./sample-case.geojson')).text());
});

// 重新開啟時載回上次的案件
const lastId = localStorage.getItem('lastCase');
if (lastId) {
  db.cases.get(lastId).then((data) => {
    if (data) {
      view.showCase(data);
      status.textContent = data.case_name;
    }
  });
}
