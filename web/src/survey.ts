// M3 現勘紀錄（階段 2 開發）。拍照與定位做法可參考 public/stage0/index.html
import { db } from './db';
import type { Photo } from './types';

/** 先存照片，定位取得後再更新，避免定位逾時造成照片遺失。 */
export async function addPhoto(caseId: string, pointId: string, file: Blob): Promise<Photo> {
  const photo: Photo = {
    photo_id: `${pointId}_${Date.now()}`,
    case_id: caseId,
    point_id: pointId,
    taken_at: new Date().toISOString(),
    blob: file,
  };
  await db.photos.add(photo);
  // TODO：縮圖至長邊 2048px、取得定位後 db.photos.update(...)
  return photo;
}
