"""假資料測試。執行：python desktop/tests/test_report.py（需要範本檔 reference/…docx）"""
import io
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))

from docx import Document  # noqa: E402
from openpyxl import load_workbook  # noqa: E402
from PIL import Image  # noqa: E402

import maptile  # noqa: E402
from coords import wgs84_to_twd97  # noqa: E402
from make_fake_backup import make  # noqa: E402
from report import build_docx, build_xlsx, load_backup, survey_date, tw_date  # noqa: E402

TEMPLATE = HERE.parent.parent / "reference" / "基本資料及現勘調查表_範本.docx"
ok = bad = 0


def check(name, cond):
    global ok, bad
    print(("通過 " if cond else "失敗 ") + name)
    ok, bad = ok + cond, bad + (not cond)


tmp = Path(tempfile.mkdtemp()) / "fake.zip"
make(tmp)
b = load_backup(tmp)
check("讀入 4 個點位", len(b.points) == 4)
check("P002 有 6 張照片、P001 有 3 張", [len(p.photos) for p in b.points[:3]] == [3, 6, 0])
check("沒有警告", b.warnings == [])
check("台灣時間 02:01Z → 同日", tw_date("2026-12-21T02:01:39.409Z") == "2026 年 12 月 21 日")
check("跨日換算 20:00Z → 隔天", tw_date("2026-12-20T20:00:00Z") == "2026 年 12 月 21 日")
from report import Photo  # noqa: E402
p1 = b.points[0]
check("調查日期＝最早照片拍攝日（台灣時間）", survey_date(p1) == "2026 年 12 月 21 日")
saved = p1.photos
p1.photos = [Photo("a", "2026-12-20T20:00:00Z", b""), Photo("b", "2026-12-25T00:00:00Z", b"")]
check("跨日換算且取最早一張", survey_date(p1) == "2026 年 12 月 21 日")
p1.photos = []
check("沒有照片時用紀錄修改日", survey_date(p1) == "2026 年 12 月 21 日")
p1.photos = saved
x, y = wgs84_to_twd97(121.5170, 25.0478)
check("TWD97 轉換（對照 pyproj：302166.23, 2771171.64）", abs(x - 302166.23) < 0.01 and abs(y - 2771171.64) < 0.01)

if TEMPLATE.exists():
    data, notes = build_docx(TEMPLATE, b, "lonlat", True, False)
    d = Document(io.BytesIO(data))
    check("只輸出有紀錄／照片的點位：P001(1頁)+P002(2頁)=3 張表", len(d.tables) == 3)
    t0 = d.tables[0]
    check("編號、座標、現況寫入", "P001" in t0.rows[0].cells[2].text and t0.rows[0].cells[4].text == "121.518000"
          and "人孔蓋完好" in t0.rows[2].cells[2].text)
    check("第 1 頁 3 張照片、第 4 格無照片", len(t0._tbl.xpath(".//w:drawing")) == 3)
    check("續頁有 2 張照片，現況註明接前頁", len(d.tables[2]._tbl.xpath(".//w:drawing")) == 2
          and "接前頁" in d.tables[2].rows[2].cells[2].text)
    check("調查人員與日期", any("調查人員：測試員" in p.text and "2026 年 12 月 21 日" in p.text for p in d.paragraphs))
    data2, _ = build_docx(TEMPLATE, b, "twd97", False, False)
    d2 = Document(io.BytesIO(data2))
    check("全部輸出且 TWD97 平面座標：P003 單頁共 5 張表", len(d2.tables) == 5 and d2.tables[0].rows[0].cells[4].text.startswith("30"))
    check("無底圖時註明", "無法取得底圖" in d.tables[0].rows[5].cells[2].text)
    # 底圖：假的圖磚來源，驗證拼圖與取不到時回傳 None
    tile = io.BytesIO()
    Image.new("RGB", (256, 256), (10, 120, 200)).save(tile, "PNG")
    png = maptile.render_map(121.5, 25.0, [(121.5002, 25.0001)], fetch=lambda u: tile.getvalue())
    im = Image.open(io.BytesIO(png))
    check("底圖尺寸正確且中心為紅點", im.size == (1800, 684) and im.getpixel((900, 342))[0] > 180)
    def boom(u): raise OSError("offline")
    check("斷網時底圖回傳 None", maptile.render_map(121.5, 25.0, fetch=boom) is None)
else:
    print("略過 Word 測試：找不到範本", TEMPLATE)

wb = load_workbook(io.BytesIO(build_xlsx(b)))
ws = wb.active
check("Excel 預設為平面座標欄位", ws["E1"].value == "座標X(TWD97)")
check("Excel 彙整 4 列資料＋標題", ws.max_row == 5 and ws["B2"].value == "P001" and ws["K3"].value == 6)
print(f"\n通過 {ok}／失敗 {bad}")
sys.exit(1 if bad else 0)
