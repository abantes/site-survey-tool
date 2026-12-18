// M4 成果包匯出（階段 3 開發）
// ZIP 內容：survey.json（案件、照片屬性、說明）＋ photos/{photo_id}.jpg
import JSZip from 'jszip';
import { db } from './db';

export async function exportCase(caseId: string): Promise<Blob> {
  const survey = await db.cases.get(caseId);
  if (!survey) throw new Error(`找不到案件 ${caseId}`);
  const photos = await db.photos.filter((p) => p.case_id === caseId).toArray();
  const notes = await db.notes.filter((n) => n.case_id === caseId).toArray();
  const zip = new JSZip();
  zip.file(
    'survey.json',
    JSON.stringify({ case: survey, photos: photos.map(({ blob, ...rest }) => rest), notes }, null, 1),
  );
  for (const p of photos) zip.file(`photos/${p.photo_id}.jpg`, await p.blob.arrayBuffer());
  return zip.generateAsync({ type: 'blob' });
}
