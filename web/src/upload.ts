// M4 上傳佇列：一次一筆，先說明後照片；失敗保留、可重傳；重複上傳由接收端以照片 ID 擋下。
// 接收網址與金鑰只存在這支手機的 localStorage，不寫進程式或版本庫。
import { db } from './db';
import { shrinkImage } from './survey';
import type { CaseFile, Note, Photo, PointProps } from './types';

const URL_KEY = 'uploadUrl';
const KEY_KEY = 'uploadKey';
const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_DELAYS_MS = [1000, 3000]; // 每筆最多重試 2 次（共 3 次嘗試）
const MAX_CONSECUTIVE_FAILURES = 3; // 連續失敗幾筆就暫停，避免收訊不良時空等
const RESHRINK_OVER_BYTES = 4 * 1024 * 1024; // 照片過大（例如縮圖未完成）上傳前再縮一次

export interface UploadSettings {
  url: string;
  key: string;
}

export const getSettings = (): UploadSettings => ({
  url: localStorage.getItem(URL_KEY) ?? '',
  key: localStorage.getItem(KEY_KEY) ?? '',
});

export function saveSettings(s: UploadSettings): void {
  localStorage.setItem(URL_KEY, s.url.trim());
  localStorage.setItem(KEY_KEY, s.key.trim());
}

export interface Pending {
  photos: number;
  notes: number;
}

/** 點位座標字串 "經度,緯度"（小數 6 位）；找不到點位時回傳空字串 */
export function pointPos(caseFile: CaseFile | undefined, pointId: string): string {
  const feature = caseFile?.features.find(
    (f) => f.geometry.type === 'Point' && (f.properties as PointProps | null)?.point_id === pointId,
  );
  if (!feature || feature.geometry.type !== 'Point') return '';
  const [lon, lat] = feature.geometry.coordinates;
  return `${lon.toFixed(6)},${lat.toFixed(6)}`;
}

/** 說明有修改，或點位座標與上次上傳的不同（例如移動了臨時點位、舊版上傳時還沒有座標）就需要上傳 */
export const needsUpload = (n: Note, pos = '') =>
  n.uploaded_version !== n.updated_at || (pos !== '' && n.uploaded_pos !== pos);

async function pendingNotes(): Promise<{ note: Note; pos: string }[]> {
  const cases = new Map((await db.cases.toArray()).map((c) => [c.case_id, c]));
  return (await db.notes.toArray())
    .map((note) => ({ note, pos: pointPos(cases.get(note.case_id), note.point_id) }))
    .filter(({ note, pos }) => needsUpload(note, pos));
}

export async function countPending(): Promise<Pending> {
  const photos = await db.photos.where('uploaded').equals(0).count();
  return { photos, notes: (await pendingNotes()).length };
}

export interface Failure {
  label: string;
  error: string;
}

export interface UploadState {
  running: boolean;
  total: number;
  done: number;
  failures: Failure[];
  /** 給人看的結果或提示 */
  message: string;
  /** 設定或金鑰錯誤等，需要使用者處理才能繼續 */
  fatal: boolean;
}

class UploadError extends Error {
  constructor(
    message: string,
    readonly fatal = false,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

function toBase64(blob: Blob): Promise<string> {
  return new Promise((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function send(settings: UploadSettings, body: Record<string, unknown>): Promise<void> {
  if (navigator.onLine === false) throw new UploadError('目前沒有網路連線', true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    // 使用 text/plain 避免瀏覽器先送 Apps Script 不支援的預檢請求
    response = await fetch(settings.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, key: settings.key }),
      signal: controller.signal,
    });
  } catch (error) {
    throw new UploadError(controller.signal.aborted ? '連線逾時' : `網路連線失敗（${(error as Error).message}）`);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new UploadError(`伺服器回應 ${response.status}`);
  let result: { ok?: boolean; error?: string; code?: string };
  try {
    result = await response.json();
  } catch {
    throw new UploadError('接收端回應格式不正確，請確認網址以 /exec 結尾且存取權為「所有人」', true);
  }
  if (!result.ok) throw new UploadError(result.error ?? '接收端回報失敗', result.code === 'BAD_KEY');
}

async function withRetry(task: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task();
    } catch (error) {
      const fatal = error instanceof UploadError && error.fatal;
      if (fatal || attempt >= RETRY_DELAYS_MS.length) throw error;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

function pointInfo(caseFile: CaseFile | undefined, pointId: string): Partial<PointProps> {
  const feature = caseFile?.features.find(
    (f) => f.geometry.type === 'Point' && (f.properties as PointProps | null)?.point_id === pointId,
  );
  return (feature?.properties as PointProps | undefined) ?? {};
}

export function createUploader(onState: (state: UploadState) => void) {
  let running = false;
  let stopRequested = false;

  async function run(): Promise<void> {
    if (running) return;
    const settings = getSettings();
    const state: UploadState = { running: true, total: 0, done: 0, failures: [], message: '', fatal: false };
    const emit = () => onState({ ...state, failures: [...state.failures] });
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(settings.url) || !settings.key) {
      state.running = false;
      state.fatal = true;
      state.message = '請先填寫接收網址（以 /exec 結尾）與金鑰。';
      return emit();
    }

    running = true;
    stopRequested = false;
    try {
      const notes = await pendingNotes();
      state.total = notes.length + (await db.photos.where('uploaded').equals(0).count());
      state.message = state.total ? '上傳中…' : '沒有需要上傳的資料。';
      emit();

      let consecutiveFailures = 0;
      const record = (label: string, error: unknown): 'stop' | 'next' => {
        const e = error as Error;
        state.failures.push({ label, error: e.message });
        consecutiveFailures += 1;
        if (error instanceof UploadError && error.fatal) {
          state.fatal = true;
          state.message = e.message;
          return 'stop';
        }
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          state.message = `連續失敗 ${MAX_CONSECUTIVE_FAILURES} 筆，已暫停。請確認網路後按「重試」。`;
          return 'stop';
        }
        return 'next';
      };

      const caseCache = new Map<string, CaseFile | undefined>();
      const caseOf = async (id: string) => {
        if (!caseCache.has(id)) caseCache.set(id, await db.cases.get(id));
        return caseCache.get(id);
      };

      // 1) 點位說明
      for (const { note, pos } of notes) {
        if (stopRequested) break;
        const caseFile = await caseOf(note.case_id);
        const info = pointInfo(caseFile, note.point_id);
        try {
          await withRetry(() =>
            send(settings, {
              type: 'note',
              case_id: note.case_id,
              case_name: caseFile?.case_name ?? '',
              point_id: note.point_id,
              seq: info.seq ?? '',
              name: info.name ?? '',
              point_type: info.type ?? '',
              lon: pos ? Number(pos.split(',')[0]) : '',
              lat: pos ? Number(pos.split(',')[1]) : '',
              description: note.description,
              issue: note.issue,
              suggestion: note.suggestion,
              recorder: note.recorder,
              done: note.done,
              updated_at: note.updated_at,
            }),
          );
          // 只記錄「這次送出的版本」；上傳期間若又被修改，仍會維持待上傳
          await db.notes.update([note.case_id, note.point_id], { uploaded_version: note.updated_at, uploaded_pos: pos });
          state.done += 1;
          consecutiveFailures = 0;
        } catch (error) {
          if (record(`${note.point_id} 說明`, error) === 'stop') break;
        }
        emit();
      }

      // 2) 照片：逐張，失敗的略過（本次不再重試），其餘繼續
      const skipped = new Set<string>();
      while (!stopRequested && !state.fatal && consecutiveFailures < MAX_CONSECUTIVE_FAILURES) {
        const photo: Photo | undefined = await db.photos
          .where('uploaded')
          .equals(0)
          .filter((p) => !!p.ready && !skipped.has(p.photo_id))
          .first();
        if (!photo) break;
        try {
          let blob = photo.blob;
          if (blob.size > RESHRINK_OVER_BYTES) blob = await shrinkImage(blob);
          const image = await toBase64(blob);
          const caseFile = await caseOf(photo.case_id);
          await withRetry(() =>
            send(settings, {
              type: 'photo',
              case_id: photo.case_id,
              case_name: caseFile?.case_name ?? '',
              point_id: photo.point_id,
              photo_id: photo.photo_id,
              taken_at: photo.taken_at,
              lat: photo.lat,
              lon: photo.lon,
              accuracy: photo.accuracy,
              image,
            }),
          );
          // 接收端回「重複」也算成功，所以回應遺失後重傳不會重複寫入
          await db.photos.update(photo.photo_id, { uploaded: 1, uploaded_at: new Date().toISOString() });
          state.done += 1;
          consecutiveFailures = 0;
        } catch (error) {
          skipped.add(photo.photo_id);
          if (record(`${photo.point_id} 照片 ${photo.photo_id.slice(0, 11)}`, error) === 'stop') {
            emit();
            break;
          }
        }
        emit();
      }

      if (!state.message || state.message === '上傳中…') {
        const left = await countPending();
        const processing = await db.photos.where('uploaded').equals(0).filter((p) => !p.ready).count();
        state.message = stopRequested
          ? `已停止，剩 ${left.photos} 張照片、${left.notes} 筆說明待上傳。`
          : left.photos + left.notes === 0
            ? `全部上傳完成（${state.done} 筆）。`
            : processing
              ? `${processing} 張照片還在處理，稍後再按「上傳」。`
              : `有 ${state.failures.length} 筆失敗，剩 ${left.photos} 張照片、${left.notes} 筆說明待上傳。`;
      }
    } finally {
      running = false;
      state.running = false;
      emit();
    }
  }

  return {
    run,
    stop: () => {
      stopRequested = true;
    },
    get running() {
      return running;
    },
  };
}
