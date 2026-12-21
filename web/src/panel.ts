// M3 點位面板：拍照、現況／問題／建議、標記完成。每次輸入自動存到手機。
import { el } from './dom';
import { addPhoto, countPhotos, deletePhoto, getNote, listPhotos, saveNote } from './survey';
import type { PointProps } from './types';

export interface PanelHooks {
  /** 此點位的照片或說明有變動 */
  onChange(pointId: string): void;
  /** 臨時點位：移動位置 */
  onMove?(pointId: string): void;
  /** 臨時點位：刪除（已經過確認） */
  onRemove?(pointId: string): void;
}

const SAVE_DELAY_MS = 500;
const RECORDER_KEY = 'recorder';


function field(label: string, control: HTMLElement): HTMLLabelElement {
  return el('label', { className: 'field' }, el('span', { textContent: label }), control);
}

export function createPanel(root: HTMLElement, hooks: PanelHooks) {
  let cur: { caseId: string; pointId: string } | undefined;
  let urls: string[] = [];
  let timer: number | undefined;
  let renderToken = 0;

  const title = el('h2');
  const closeBtn = el('button', { type: 'button', className: 'close', textContent: '✕', title: '關閉' });
  const foldBtn = el('button', { type: 'button', className: 'fold', textContent: '▾ 收合', title: '收合面板，露出地圖' });
  foldBtn.addEventListener('click', () => {
    const folded = root.classList.toggle('collapsed');
    foldBtn.textContent = folded ? '▴ 展開' : '▾ 收合';
  });
  const info = el('p', { className: 'info' });
  const moveBtn = el('button', { type: 'button', textContent: '📍 移動位置' });
  const removeBtn = el('button', { type: 'button', className: 'danger', textContent: '刪除此臨時點位' });
  const tempBar = el('div', { className: 'temp-actions', hidden: true }, moveBtn, removeBtn);
  const nav = el('a', { target: '_blank', rel: 'noopener', textContent: 'Google 地圖導航' });
  const warn = el('p', { className: 'warn', hidden: true, textContent: '⚠ 此點位尚無照片（每點至少需要 1 張）' });
  const count = el('span', { className: 'count' });
  const camera = el('input', { type: 'file', accept: 'image/*', hidden: true });
  camera.setAttribute('capture', 'environment');
  const camBtn = el('button', { type: 'button', className: 'cam', textContent: '📷 拍照' });
  const thumbs = el('div', { className: 'thumbs' });
  const description = el('textarea', { rows: 3 });
  const issue = el('textarea', { rows: 3 });
  const suggestion = el('textarea', { rows: 3 });
  const recorder = el('input', { type: 'text' });
  const done = el('input', { type: 'checkbox' });

  root.replaceChildren(
    el('div', { className: 'bar' }, title, foldBtn, closeBtn),
    info,
    tempBar,
    nav,
    warn,
    el('div', { className: 'photos-head' }, camBtn, count, camera),
    thumbs,
    field('現況', description),
    field('問題', issue),
    field('建議', suggestion),
    field('記錄人', recorder),
    el('label', { className: 'done' }, done, ' 標記完成'),
  );

  // 上次存檔（或剛開啟）時的欄位內容；沒有改動就不存檔，也就不會產生待上傳的紀錄
  let saved = '';
  const snapshot = () =>
    JSON.stringify([description.value, issue.value, suggestion.value, recorder.value.trim(), done.checked]);

  /** force：內容沒變也要存（例如剛拍照，要讓這個點位有一筆紀錄帶著記錄人） */
  async function flush(force = false) {
    window.clearTimeout(timer);
    timer = undefined;
    if (!cur) return;
    if (!force && snapshot() === saved) return;
    saved = snapshot();
    await saveNote({
      case_id: cur.caseId,
      point_id: cur.pointId,
      description: description.value,
      issue: issue.value,
      suggestion: suggestion.value,
      recorder: recorder.value.trim(),
      updated_at: '',
      done: done.checked,
    });
    localStorage.setItem(RECORDER_KEY, recorder.value.trim());
    hooks.onChange(cur.pointId);
  }
  const scheduleSave = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  };
  for (const control of [description, issue, suggestion, recorder]) {
    control.addEventListener('input', scheduleSave);
  }
  // 切換 App 或鎖定螢幕前立即存檔
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flush();
  });
  window.addEventListener('pagehide', () => void flush());

  done.addEventListener('change', async () => {
    if (!cur) return;
    if (done.checked && (await countPhotos(cur.caseId, cur.pointId)) === 0) {
      const ok = confirm('警告：此點位尚無照片（每點至少需要 1 張）。\n仍要標記為完成嗎？');
      if (!ok) {
        done.checked = false;
        return;
      }
    }
    await flush();
  });

  async function renderPhotos() {
    if (!cur) return;
    const token = ++renderToken;
    const { caseId, pointId } = cur;
    const photos = await listPhotos(caseId, pointId);
    if (token !== renderToken) return; // 已有較新的繪製
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
    count.textContent = `照片 ${photos.length} 張`;
    warn.hidden = photos.length > 0;
    thumbs.replaceChildren(
      ...photos.map((p) => {
        const url = URL.createObjectURL(p.blob);
        urls.push(url);
        const remove = el('button', { type: 'button', className: 'del', textContent: '刪除' });
        remove.addEventListener('click', async () => {
          const last = photos.length === 1;
          const message =
            (last
              ? '刪除後此點位將沒有照片' + (done.checked ? '，並取消「完成」標記' : '') + '。確定刪除？'
              : '確定刪除這張照片？') + (p.uploaded ? '\n（已上傳到雲端的檔案不會被刪除）' : '');
          if (!confirm(message)) return;
          await deletePhoto(p.photo_id);
          if (last && done.checked) {
            done.checked = false;
            await flush();
          }
          await renderPhotos();
          hooks.onChange(pointId);
        });
        const caption = p.accuracy != null ? `定位誤差約 ${Math.round(p.accuracy)} m` : '未取得定位';
        const sync = p.uploaded ? '✔ 已上傳' : '待上傳';
        return el(
          'figure',
          {},
          el('img', { src: url, alt: '現勘照片' }),
          el('figcaption', { textContent: caption }),
          el('figcaption', { className: p.uploaded ? 'synced' : 'unsynced', textContent: sync }),
          remove,
        );
      }),
    );
  }

  camBtn.addEventListener('click', () => camera.click());
  camera.addEventListener('change', async () => {
    const files = Array.from(camera.files ?? []);
    camera.value = '';
    if (!cur || files.length === 0) return;
    const { caseId, pointId } = cur;
    for (const file of files) {
      await addPhoto(caseId, pointId, file, () => void renderPhotos());
    }
    await flush(true); // 拍了照就建立這個點位的紀錄（含記錄人）
    await renderPhotos();
    hooks.onChange(pointId);
  });

  moveBtn.addEventListener('click', () => {
    if (cur) hooks.onMove?.(cur.pointId);
  });
  removeBtn.addEventListener('click', async () => {
    if (!cur) return;
    const { caseId, pointId } = cur;
    const photos = await countPhotos(caseId, pointId);
    const ok = confirm(
      `確定刪除臨時點位 ${pointId}？\n手機上這個點位的 ${photos} 張照片與說明會一併刪除，無法復原。\n（已上傳到雲端的檔案不會被刪除）`,
    );
    if (!ok) return;
    window.clearTimeout(timer);
    timer = undefined;
    cur = undefined; // 不要再把說明存回去
    hooks.onRemove?.(pointId);
  });

  closeBtn.addEventListener('click', () => void close());
  async function close() {
    await flush();
    root.hidden = true;
    cur = undefined;
  }

  return {
    async open(caseId: string, p: PointProps, lat: number, lon: number) {
      await flush(); // 先存好上一個點位
      cur = { caseId, pointId: p.point_id };
      title.textContent = `${p.point_id} ${p.name ?? ''}`.trim();
      info.textContent = [p.type, p.check_item].filter(Boolean).join('｜');
      tempBar.hidden = !p.temp;
      nav.href = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
      const note = await getNote(caseId, p.point_id);
      description.value = note?.description ?? '';
      issue.value = note?.issue ?? '';
      suggestion.value = note?.suggestion ?? '';
      recorder.value = note?.recorder ?? localStorage.getItem(RECORDER_KEY) ?? '';
      done.checked = note?.done ?? false;
      saved = snapshot();
      root.classList.remove('collapsed');
      foldBtn.textContent = '▾ 收合';
      root.hidden = false;
      await renderPhotos();
    },
    close,
    /** 收合或展開面板（移動位置時收合，露出地圖） */
    setFolded(folded: boolean) {
      root.classList.toggle('collapsed', folded);
      foldBtn.textContent = folded ? '▴ 展開' : '▾ 收合';
    },
    /** 上傳狀態改變後，重新顯示目前點位的照片 */
    reload: () => renderPhotos(),
  };
}
