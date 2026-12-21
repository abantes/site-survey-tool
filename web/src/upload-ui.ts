// 「上傳與備份」視窗：設定接收網址與金鑰、開始上傳、看進度與失敗原因、匯出 ZIP 備份。
import { el } from './dom';
import { countPending, createUploader, getSettings, saveSettings, type UploadState } from './upload';

export interface SyncHooks {
  getCaseId(): string | undefined;
  getPointIds(): string[];
  /** 上傳或匯入資料後，通知主畫面更新 */
  onChange(): void;
}

export function createSyncDialog(dialog: HTMLDialogElement, hooks: SyncHooks) {
  const pending = el('p', { className: 'msg' });
  const url = el('input', { type: 'url', placeholder: 'https://script.google.com/macros/s/…/exec', autocomplete: 'off' });
  const key = el('input', { type: 'password', autocomplete: 'off' });
  const startBtn = el('button', { type: 'button', textContent: '開始上傳' });
  const stopBtn = el('button', { type: 'button', textContent: '停止', hidden: true });
  const bar = el('progress', { hidden: true, max: 1, value: 0 });
  const message = el('p', { className: 'msg' });
  const failures = el('ul');
  const backupBtn = el('button', { type: 'button', textContent: '匯出備份（ZIP）' });
  const backupMsg = el('p', { className: 'msg' });
  const closeBtn = el('button', { type: 'button', textContent: '關閉' });
  closeBtn.addEventListener('click', () => dialog.close());

  const uploader = createUploader((s: UploadState) => {
    startBtn.disabled = s.running;
    stopBtn.hidden = !s.running;
    startBtn.textContent = s.failures.length && !s.running ? '重試' : '開始上傳';
    bar.hidden = s.total === 0;
    bar.max = Math.max(s.total, 1);
    bar.value = s.done;
    message.className = s.fatal ? 'msg error' : 'msg';
    message.textContent = s.running ? `上傳中 ${s.done}／${s.total}…` : s.message;
    failures.replaceChildren(...s.failures.slice(-20).map((f) => el('li', { textContent: `${f.label}：${f.error}` })));
    void refreshPending();
    hooks.onChange();
  });

  async function refreshPending() {
    const p = await countPending();
    pending.textContent = `待上傳：${p.photos} 張照片、${p.notes} 筆說明`;
  }

  startBtn.addEventListener('click', () => {
    saveSettings({ url: url.value, key: key.value });
    void uploader.run();
  });
  stopBtn.addEventListener('click', () => uploader.stop());

  backupBtn.addEventListener('click', async () => {
    const caseId = hooks.getCaseId();
    if (!caseId) {
      backupMsg.textContent = '請先載入案件。';
      return;
    }
    backupBtn.disabled = true;
    backupMsg.textContent = '打包中…';
    try {
      const { exportCase } = await import('./export');
      const blob = await exportCase(caseId);
      const link = el('a', { href: URL.createObjectURL(blob), download: `${caseId}_備份_${new Date().toISOString().slice(0, 10)}.zip` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      backupMsg.textContent = `已下載（${(blob.size / 1024 / 1024).toFixed(1)} MB）。請確認檔案可以開啟。`;
    } catch (error) {
      backupMsg.textContent = `匯出失敗：${(error as Error).message}`;
    } finally {
      backupBtn.disabled = false;
    }
  });

  const sections: Node[] = [
    el('h2', { textContent: '上傳與備份' }),
    pending,
    el('h3', { textContent: '上傳設定（只存在這支手機）' }),
    el('label', {}, '接收網址（以 /exec 結尾）', url),
    el('label', {}, '金鑰', key),
    startBtn,
    stopBtn,
    bar,
    message,
    failures,
    el('h3', { textContent: '備份' }),
    el('p', { className: 'msg', textContent: '把目前案件的照片與說明打包成 ZIP 存到手機，當作保險。' }),
    backupBtn,
    backupMsg,
  ];

  if (new URLSearchParams(location.search).get('dev') === '1') {
    const count = el('input', { type: 'number', value: '100', min: '1', max: '500' });
    const fakeBtn = el('button', { type: 'button', textContent: '產生假照片' });
    const fakeMsg = el('p', { className: 'msg' });
    fakeBtn.addEventListener('click', async () => {
      const caseId = hooks.getCaseId();
      if (!caseId) {
        fakeMsg.textContent = '請先載入案件。';
        return;
      }
      fakeBtn.disabled = true;
      fakeMsg.textContent = '產生中…';
      try {
        const { addFakePhotos } = await import('./devtools');
        await addFakePhotos(caseId, hooks.getPointIds(), Number(count.value));
        fakeMsg.textContent = `已產生 ${count.value} 張假照片，平均分配到各點位。`;
        await refreshPending();
        hooks.onChange();
      } catch (error) {
        fakeMsg.textContent = `失敗：${(error as Error).message}`;
      } finally {
        fakeBtn.disabled = false;
      }
    });
    sections.push(
      el('h3', { textContent: '開發測試（?dev=1）' }),
      el('label', {}, '張數', count),
      fakeBtn,
      fakeMsg,
    );
  }
  sections.push(closeBtn);
  dialog.replaceChildren(...sections);

  return {
    async open() {
      const s = getSettings();
      url.value = s.url;
      key.value = s.key;
      backupMsg.textContent = '';
      await refreshPending();
      dialog.showModal();
    },
  };
}
