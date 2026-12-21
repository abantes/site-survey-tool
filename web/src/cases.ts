// 手機上的案件管理：列出、刪除（資料都在 IndexedDB）
import { db } from './db';
import { needsUpload, pointPos } from './upload';
import type { PointProps } from './types';

export interface CaseInfo {
  caseId: string;
  name: string;
  points: number;
  done: number;
  photos: number;
  pendingPhotos: number;
  pendingNotes: number;
}

export async function listCases(): Promise<CaseInfo[]> {
  const cases = await db.cases.toArray();
  const photos = await db.photos.toArray();
  const notes = await db.notes.toArray();
  return cases
    .map((c) => {
      const ids = new Set(
        c.features.filter((f) => f.geometry.type === 'Point').map((f) => (f.properties as PointProps).point_id),
      );
      const myPhotos = photos.filter((p) => p.case_id === c.case_id);
      const myNotes = notes.filter((n) => n.case_id === c.case_id);
      return {
        caseId: c.case_id,
        name: c.case_name || c.case_id,
        points: ids.size,
        done: myNotes.filter((n) => n.done && ids.has(n.point_id)).length,
        photos: myPhotos.length,
        pendingPhotos: myPhotos.filter((p) => p.uploaded === 0).length,
        pendingNotes: myNotes.filter((n) => needsUpload(n, pointPos(c, n.point_id))).length,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}

/** 刪除案件在手機上的點位、照片與說明（雲端已上傳的不會被刪） */
export async function deleteCase(caseId: string): Promise<void> {
  await db.transaction('rw', db.cases, db.photos, db.notes, async () => {
    await db.photos.filter((p) => p.case_id === caseId).delete();
    await db.notes.filter((n) => n.case_id === caseId).delete();
    await db.cases.delete(caseId);
  });
}
