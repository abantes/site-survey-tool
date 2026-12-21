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


def check(name, cond, extra=""):
    global ok, bad
    print(("通過 " if cond else "失敗 ") + name + ("" if cond or not extra else "  " + extra))
    ok, bad = ok + cond, bad + (not cond)


tmp = Path(tempfile.mkdtemp()) / "fake.zip"
make(tmp)
b = load_backup(tmp)
check("讀入 4 個點位", len(b.points) == 4)
check("P002 有 6 張照片、P001 有 3 張", [len(p.photos) for p in b.points[:3]] == [3, 6, 0])
check("沒有警告", b.warnings == [])
check("讀入路線：1 條 LineString + MultiLineString 的 2 條 = 3 條", len(b.routes) == 3 and len(b.routes[0]) == 3, str(len(b.routes)))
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
    # 路線：沿 y 軸水平通過中心點上方約 100 px 處，應看到藍色線（外框白色）；沒有路線的圖不會有藍線
    mid = tile.getvalue()
    lat_up = 25.0 + 0.00025  # 約 +0.00025° ≈ 28 m，zoom 18 約 46 px
    def blue_at(png, x, y):
        r, g, bch = Image.open(io.BytesIO(png)).getpixel((x, y))[:3]
        return (r, g, bch) == (21, 101, 192)
    with_route = maptile.render_map(121.5, 25.0, [], [[(121.499, lat_up), (121.501, lat_up)]], fetch=lambda u: mid)
    without = maptile.render_map(121.5, 25.0, [], [], fetch=lambda u: mid)
    xs = [(x, y) for x in (900,) for y in range(250, 342) if blue_at(with_route, x, y)]
    check("底圖上有畫出路線（藍線）", len(xs) > 0 and not any(blue_at(without, 900, y) for y in range(250, 342)))
    # 路線資料有傳到底圖產生函式
    import report as report_mod
    seen = []
    real = report_mod.render_map
    report_mod.render_map = lambda lon, lat, others, routes=(), **kw: (seen.append(list(routes)) or None)
    build_docx(TEMPLATE, b, "twd97", True, True)
    report_mod.render_map = real
    check("產生 Word 時，每個輸出點位（2 個）的位置圖都帶入路線", len(seen) == 2 and all(len(r) == 3 for r in seen), str(len(seen)))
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
