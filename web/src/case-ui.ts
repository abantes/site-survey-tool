// 「案件」視窗：切換、關閉目前案件、刪除
import { deleteCase, listCases, type CaseInfo } from './cases';
import { el } from './dom';

export interface CaseHooks {
  getCurrentId(): string | undefined;
  /** 開啟指定案件 */
  onOpen(caseId: string): void;
  /** 關閉目前案件（地圖清空，資料保留） */
  onClose(): void;
  /** 案件已刪除 */
  onDeleted(caseId: string): void;
}

function summary(c: CaseInfo): string {
  const pending = c.pendingPhotos + c.pendingNotes;
  return `${c.points} 點，已完成 ${c.done}，照片 ${c.photos} 張` + (pending ? `，⚠ 待上傳 ${pending} 筆` : '，已全部上傳');
}

export function createCaseDialog(dialog: HTMLDialogElement, hooks: CaseHooks) {
  async function render() {
    const cases = await listCases();
    const current = hooks.getCurrentId();
    const close = el('button', { type: 'button', textContent: '關閉視窗' });
    close.onclick = () => dialog.close();
    const unload = el('button', { type: 'button', textContent: '關閉目前案件（地圖清空，資料保留）' });
    unload.hidden = !current;
    unload.onclick = () => {
      hooks.onClose();
      dialog.close();
    };
    const items = cases.map((c) => {
      const open = el('button', { type: 'button', textContent: c.caseId === current ? '目前案件' : '開啟' });
      open.disabled = c.caseId === current;
      open.onclick = () => {
        hooks.onOpen(c.caseId);
        dialog.close();
      };
      const remove = el('button', { type: 'button', className: 'danger', textContent: '刪除' });
      remove.onclick = async () => {
        const pending = c.pendingPhotos + c.pendingNotes;
        if (!confirm(`確定刪除案件「${c.name}」？\n手機上的 ${c.points} 個點位、${c.photos} 張照片與說明都會刪除，無法復原。\n（已上傳到雲端的檔案不會被刪除）`)) return;
        if (
          pending &&
          !confirm(`⚠ 此案件還有 ${c.pendingPhotos} 張照片、${c.pendingNotes} 筆說明尚未上傳。\n刪除後這些資料就永遠消失，也不會上傳。\n真的要刪除嗎？`)
        ) {
          return;
        }
        await deleteCase(c.caseId);
        hooks.onDeleted(c.caseId);
        await render();
      };
      return el(
        'li',
        { className: c.caseId === current ? 'current' : '' },
        el('strong', {}, c.name),
        el('div', { className: 'sub' }, `代碼：${c.caseId}`),
        el('div', { className: 'sub' + (c.pendingPhotos + c.pendingNotes ? ' warn' : '') }, summary(c)),
        open,
        remove,
      );
    });
    dialog.replaceChildren(
      el('h2', {}, '案件'),
      cases.length ? el('ul', { className: 'case-list' }, ...items) : el('p', {}, '手機上還沒有案件，請先匯入 KML。'),
      unload,
      close,
    );
  }
  return {
    async open() {
      await render();
      dialog.showModal();
    },
  };
}
