// 開發測試用（網址加 ?dev=1 才會載入）：產生假照片，方便實測大量上傳。
import { db } from './db';

export async function addFakePhotos(caseId: string, pointIds: string[], count: number): Promise<void> {
  if (pointIds.length === 0) throw new Error('案件沒有點位');
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 1200;
  const g = canvas.getContext('2d')!;
  for (let i = 0; i < count; i++) {
    g.fillStyle = `hsl(${(i * 37) % 360} 60% 70%)`;
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (let k = 0; k < 400; k++) {
      // 隨機色塊讓 JPEG 不會被壓得太小，大小接近實拍
      g.fillStyle = `hsl(${Math.random() * 360} 70% 50%)`;
      g.fillRect(Math.random() * 1600, Math.random() * 1200, 60 + Math.random() * 120, 60 + Math.random() * 120);
    }
    g.fillStyle = '#000';
    g.font = '120px sans-serif';
    g.fillText(`假照片 ${i + 1}`, 80, 200);
    const blob = await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((b) => (b ? ok(b) : fail(new Error('產生假照片失敗'))), 'image/jpeg', 0.8),
    );
    await db.photos.add({
      photo_id: `ph_fake_${crypto.randomUUID()}`,
      case_id: caseId,
      point_id: pointIds[i % pointIds.length],
      taken_at: new Date(Date.now() + i).toISOString(),
      lat: 25.0478,
      lon: 121.517,
      accuracy: 10,
      blob,
      ready: true,
      uploaded: 0,
    });
  }
}
