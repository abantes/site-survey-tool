// M3 現勘紀錄：照片與說明先存手機（IndexedDB），上傳由 upload.ts 負責。
import Dexie from 'dexie';
import { db } from './db';
import type { Note, Photo } from './types';

const MAX_EDGE = 2048;
const JPEG_QUALITY = 0.8;

export type PointState = 'empty' | 'started' | 'done';
export interface PointSummary {
  photos: number;
  started: boolean; // 有照片，或說明欄位有內容
  done: boolean;
}

/** photo_id 只含英數、底線、連字號，長度 ≤ 64（接收端限制） */
function newPhotoId(): string {
  const random = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `ph_${random}`;
}

/** 縮至長邊 2048px 並轉 JPEG；任何一步失敗就保留原檔，不能因此丟照片。 */
export async function shrinkImage(file: Blob): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', JPEG_QUALITY));
    return blob ?? file;
  } catch {
    return file;
  }
}

type Position = Partial<Pick<Photo, 'lat' | 'lon' | 'accuracy'>>;

function locate(): Promise<Position> {
  return new Promise((ok) => {
    if (!('geolocation' in navigator)) return ok({});
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => ok({}),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
    );
  });
}

/**
 * 先把原始照片存進 IndexedDB 並回傳，縮圖與定位在背景補上，
 * 避免處理過程中網頁被重新載入或定位逾時造成照片遺失。
 */
export async function addPhoto(
  caseId: string,
  pointId: string,
  file: Blob,
  onUpdate?: () => void,
): Promise<Photo> {
  const photo: Photo = {
    photo_id: newPhotoId(),
    case_id: caseId,
    point_id: pointId,
    taken_at: new Date().toISOString(),
    blob: file,
    ready: false, // 縮圖與定位處理完才會上傳
    uploaded: 0,
  };
  await db.photos.add(photo);
  void finishPhoto(photo.photo_id, file, onUpdate);
  return photo;
}

async function finishPhoto(photoId: string, original: Blob, onUpdate?: () => void) {
  try {
    const [blob, position] = await Promise.all([shrinkImage(original), locate()]);
    await db.photos.update(photoId, { blob, ...position, ready: true }); // 已被刪除時不會有任何作用
  } catch (error) {
    console.error('照片後處理失敗，保留原檔', error);
    await db.photos.update(photoId, { ready: true }).catch(() => undefined);
  }
  onUpdate?.();
}

/** 啟動時呼叫：上次處理到一半就被關閉的照片，保留原檔並標為可上傳，避免永遠卡住。 */
export async function recoverPhotos(): Promise<void> {
  await db.photos.where('uploaded').equals(0).filter((p) => !p.ready).modify({ ready: true });
}

export async function listPhotos(caseId: string, pointId: string): Promise<Photo[]> {
  const photos = await db.photos.where('[case_id+point_id]').equals([caseId, pointId]).toArray();
  return photos.sort((a, b) => a.taken_at.localeCompare(b.taken_at));
}

export function countPhotos(caseId: string, pointId: string): Promise<number> {
  return db.photos.where('[case_id+point_id]').equals([caseId, pointId]).count();
}

export function deletePhoto(photoId: string): Promise<void> {
  return db.photos.delete(photoId);
}

/** 刪除某點位在手機上的照片與說明（臨時點位刪除時用；雲端已上傳的不會被刪） */
export async function deletePointData(caseId: string, pointId: string): Promise<void> {
  await db.transaction('rw', db.photos, db.notes, async () => {
    await db.photos.where('[case_id+point_id]').equals([caseId, pointId]).delete();
    await db.notes.delete([caseId, pointId]);
  });
}

export function getNote(caseId: string, pointId: string): Promise<Note | undefined> {
  return db.notes.get([caseId, pointId]);
}

export async function saveNote(note: Note): Promise<void> {
  // 保留既有的 uploaded_version，才知道這次修改後需要重傳
  const old = await db.notes.get([note.case_id, note.point_id]);
  await db.notes.put({ ...old, ...note, updated_at: new Date().toISOString() });
}

/** 各點位的照片數與完成狀態。只讀索引鍵，不載入照片內容。 */
export async function summarize(caseId: string): Promise<Map<string, PointSummary>> {
  const summary = new Map<string, PointSummary>();
  const get = (pointId: string) => {
    let s = summary.get(pointId);
    if (!s) summary.set(pointId, (s = { photos: 0, started: false, done: false }));
    return s;
  };
  const keys = await db.photos
    .where('[case_id+point_id]')
    .between([caseId, Dexie.minKey], [caseId, Dexie.maxKey])
    .keys();
  for (const key of keys) {
    const s = get((key as unknown as [string, string])[1]);
    s.photos += 1;
    s.started = true;
  }
  for (const n of await db.notes.filter((x) => x.case_id === caseId).toArray()) {
    const s = get(n.point_id);
    if (n.description || n.issue || n.suggestion) s.started = true;
    if (n.done) s.done = true;
  }
  return summary;
}

export function stateOf(s?: PointSummary): PointState {
  if (s?.done) return 'done';
  return s?.started ? 'started' : 'empty';
}
