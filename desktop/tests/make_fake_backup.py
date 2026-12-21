"""產生假資料 ZIP 備份（格式同 App 的 export.ts），僅供測試。"""
import io
import json
import random
import sys
import zipfile

from PIL import Image, ImageDraw


def fake_jpeg(w, h, seed):
    rnd = random.Random(seed)
    im = Image.new("RGB", (w, h), (rnd.randint(60, 200),) * 3)
    d = ImageDraw.Draw(im)
    for _ in range(8):
        d.rectangle([rnd.randint(0, w // 2), rnd.randint(0, h // 2), rnd.randint(w // 2, w), rnd.randint(h // 2, h)],
                    fill=tuple(rnd.randint(0, 255) for _ in range(3)))
    b = io.BytesIO()
    im.save(b, "JPEG", quality=80)
    return b.getvalue()


def make(path, photo_counts=(3, 6, 0)):
    feats = []
    for i, n in enumerate(photo_counts, 1):
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [121.5170 + i * 0.001, 25.0478]},
                      "properties": {"point_id": f"P{i:03d}", "seq": i, "name": f"測試點{i}", "type": "人孔"}})
    feats.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": [[121.5170, 25.0478], [121.5200, 25.0478], [121.5230, 25.0478]]}, "properties": {}})
    feats.append({"type": "Feature", "geometry": {"type": "MultiLineString", "coordinates": [[[121.5, 25.0], [121.51, 25.01]], [[121.52, 25.02], [121.53, 25.03]]]}, "properties": {}})
    feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [121.53, 25.05]},
                  "properties": {"point_id": "P999", "seq": 99, "name": "未紀錄點"}})
    photos, notes, files = [], [], {}
    for i, n in enumerate(photo_counts, 1):
        pid = f"P{i:03d}"
        if i < 3:
            notes.append({"case_id": "DEMO", "point_id": pid, "description": f"現況說明{i}：人孔蓋完好，周邊可停放機具。",
                          "issue": f"問題{i}：道路狹窄", "suggestion": f"建議{i}：夜間施工", "recorder": "測試員",
                          "updated_at": "2026-12-21T02:01:39.409Z", "done": True})
        for k in range(n):
            ph = f"ph_fake_{i}_{k}"
            w, h = (1600, 1200) if k % 2 == 0 else (1200, 1600)
            files[f"photos/{ph}.jpg"] = fake_jpeg(w, h, i * 10 + k)
            photos.append({"photo_id": ph, "case_id": "DEMO", "point_id": pid,
                           "taken_at": f"2026-12-21T02:0{k}:00.000Z", "uploaded": 1})
    survey = {"case": {"type": "FeatureCollection", "case_id": "DEMO", "case_name": "示範案（假資料）", "features": feats},
              "photos": photos, "notes": notes}
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("survey.json", json.dumps(survey, ensure_ascii=False))
        for k, v in files.items():
            z.writestr(k, v)


if __name__ == "__main__":
    make(sys.argv[1])
