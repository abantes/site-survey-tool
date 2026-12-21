"""現勘報告產生：讀 App 的 ZIP 備份（survey.json + photos/），
依公司範本「基本資料及現勘調查表」每點位一頁，另出 Excel 彙整表。

用法：python desktop/report.py 備份.zip --template 範本.docx --out 輸出資料夾
"""
from __future__ import annotations

import argparse
import copy
import io
import json
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

from coords import wgs84_to_twd97
from maptile import render_map

TW = timezone(timedelta(hours=8))  # 台灣無日光節約時間
PHOTOS_PER_PAGE = 4


@dataclass
class Photo:
    photo_id: str
    taken_at: str
    data: bytes


@dataclass
class Point:
    point_id: str
    seq: int
    name: str
    kind: str
    lon: float
    lat: float
    address: str = ""
    description: str = ""
    issue: str = ""
    suggestion: str = ""
    recorder: str = ""
    updated_at: str = ""
    done: bool = False
    has_note: bool = False
    photos: list[Photo] = field(default_factory=list)


@dataclass
class Backup:
    case_id: str
    case_name: str
    points: list[Point]
    warnings: list[str]
    routes: list[list[tuple[float, float]]] = field(default_factory=list)


def load_backup(source) -> Backup:
    """source：ZIP 檔路徑或檔案物件。"""
    warnings: list[str] = []
    with zipfile.ZipFile(source) as z:
        survey = json.loads(z.read("survey.json").decode("utf-8"))
        case = survey["case"]
        points: dict[str, Point] = {}
        routes: list[list[tuple[float, float]]] = []
        for f in case["features"]:
            geom = f["geometry"]
            if geom["type"] == "LineString":
                routes.append([(float(c[0]), float(c[1])) for c in geom["coordinates"]])
                continue
            if geom["type"] == "MultiLineString":
                routes.extend([(float(c[0]), float(c[1])) for c in line] for line in geom["coordinates"])
                continue
            if geom["type"] != "Point":
                continue
            p = f["properties"]
            lon, lat = f["geometry"]["coordinates"][:2]
            points[p["point_id"]] = Point(
                point_id=p["point_id"],
                seq=int(p.get("seq", 0)),
                name=p.get("name", "") or "",
                kind=p.get("type", "") or "",
                lon=float(lon),
                lat=float(lat),
                address=p.get("address", "") or "",
            )
        for n in survey.get("notes", []):
            pt = points.get(n["point_id"])
            if not pt:
                warnings.append(f"紀錄的點位 {n['point_id']} 不在案件檔中，已略過")
                continue
            pt.description = n.get("description", "")
            pt.issue = n.get("issue", "")
            pt.suggestion = n.get("suggestion", "")
            pt.recorder = n.get("recorder", "")
            pt.updated_at = n.get("updated_at", "")
            pt.done = bool(n.get("done"))
            pt.has_note = True
        for ph in sorted(survey.get("photos", []), key=lambda x: x.get("taken_at", "")):
            pt = points.get(ph["point_id"])
            if not pt:
                warnings.append(f"照片 {ph['photo_id']} 的點位 {ph['point_id']} 不在案件檔中，已略過")
                continue
            try:
                data = z.read(f"photos/{ph['photo_id']}.jpg")
            except KeyError:
                warnings.append(f"找不到照片檔 {ph['photo_id']}.jpg")
                continue
            pt.photos.append(Photo(ph["photo_id"], ph.get("taken_at", ""), data))
    ordered = sorted(points.values(), key=lambda p: (p.seq, p.point_id))
    return Backup(case["case_id"], case.get("case_name", ""), ordered, warnings, routes)


def tw_date(iso: str) -> str:
    if not iso:
        return ""
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(TW)
    return f"{t.year} 年 {t.month} 月 {t.day} 日"


def survey_date(p: Point) -> str:
    """調查日期＝該點位最早一張照片的拍攝日（台灣時間）；沒有照片才用紀錄修改日。"""
    taken = sorted(ph.taken_at for ph in p.photos if ph.taken_at)
    return tw_date(taken[0] if taken else p.updated_at)


def coord_text(p: Point, mode: str) -> tuple[str, str]:
    if mode == "twd97":
        x, y = wgs84_to_twd97(p.lon, p.lat)
        return f"{x:.2f}", f"{y:.2f}"
    return f"{p.lon:.6f}", f"{p.lat:.6f}"  # TWD97 經緯度（與 WGS84 在此精度相同）


def fill_addresses(backup: Backup, only_recorded: bool = True, geocoder=None, progress=None, include_house: bool = True) -> list[str]:
    """用座標查地址，填進還沒有地址的點位（案件檔已有 address 的不覆蓋）。回傳警告清單。
    只查會輸出的點位，減少送到外部的座標數量。progress(i, total, point)：給介面顯示進度。"""
    from geocode import Geocoder

    geocoder = geocoder or Geocoder(include_house=include_house)
    todo = [p for p in backup.points if not p.address and (p.has_note or p.photos or not only_recorded)]
    for i, pt in enumerate(todo, 1):
        if progress:
            progress(i, len(todo), pt)
        pt.address = geocoder.address(pt.lon, pt.lat, pt.point_id)
    return geocoder.warnings


# ---------- Word ----------

def _set_text(cell, text: str) -> None:
    """換文字，保留第一個 run 的字型格式。"""
    paras = cell.paragraphs
    for extra in paras[1:]:
        extra._p.getparent().remove(extra._p)
    p = paras[0]
    runs = p.runs
    if runs:
        runs[0].text = text
        for r in runs[1:]:
            r._r.getparent().remove(r._r)
    else:
        p.add_run(text)


def _put_picture(cell, data: bytes, max_w_cm: float, max_h_cm: float) -> None:
    from docx.shared import Cm
    from PIL import Image

    w, h = Image.open(io.BytesIO(data)).size
    scale = min(max_w_cm / w, max_h_cm / h)
    paras = cell.paragraphs
    for extra in paras[1:]:
        extra._p.getparent().remove(extra._p)
    p = paras[0]
    for r in p.runs:
        r._r.getparent().remove(r._r)
    p.alignment = 1  # 置中
    p.add_run().add_picture(io.BytesIO(data), width=Cm(w * scale), height=Cm(h * scale))


def _fill_page(table, footer, pt: Point, coord_mode: str, map_png, photos: list[Photo],
               first_page: bool, first_photo_no: int) -> None:
    table.autofit = False  # 固定欄寬，各頁版面一致
    rows = table.rows
    x, y = coord_text(pt, coord_mode)
    label = f"{pt.point_id} {pt.name}".strip()
    _set_text(rows[0].cells[2], label)
    _set_text(rows[0].cells[4], x)
    _set_text(rows[0].cells[7], y)
    _set_text(rows[1].cells[2], pt.address)
    cont = "（接前頁）"
    _set_text(rows[2].cells[2], pt.description if first_page else cont)
    _set_text(rows[3].cells[2], pt.issue if first_page else cont)
    _set_text(rows[4].cells[2], pt.suggestion if first_page else cont)
    if map_png and first_page:
        _put_picture(rows[5].cells[2], map_png, 17.5, 6.4)
    else:
        _set_text(rows[5].cells[2], "（無法取得底圖，請自行貼上位置圖）" if first_page else cont)
    # 照片：(圖列, 說明列) 兩組，每組左右各一格
    slots = [(6, 7, 2), (6, 7, 5), (8, 9, 2), (8, 9, 5)]
    for i, (img_row, cap_row, col) in enumerate(slots):
        if i < len(photos):
            _put_picture(rows[img_row].cells[col], photos[i].data, 8.4, 4.4)
            _set_text(rows[cap_row].cells[col], f"照片 {first_photo_no + i}")
        else:
            _set_text(rows[img_row].cells[col], "（無照片）" if not (photos or first_photo_no > 1) and i == 0 else "")
            _set_text(rows[cap_row].cells[col], "")
    who = f"調查人員：{pt.recorder}"
    when = f"調查日期：{survey_date(pt) or '　　　年　　月　　日'}"
    _set_text_para(footer, f"{who}　　{when}")


def _set_text_para(p, text: str) -> None:
    if p.runs:
        p.runs[0].text = text
        for r in p.runs[1:]:
            r._r.getparent().remove(r._r)
    else:
        p.add_run(text)


def build_docx(template, backup: Backup, coord_mode: str = "twd97",
               only_recorded: bool = True, with_map: bool = True) -> tuple[bytes, list[str]]:
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    notes: list[str] = []
    doc = Document(template)
    body = doc.element.body
    elements = [e for e in body if not e.tag.endswith("}sectPr")]
    if len(elements) < 3:
        raise ValueError("範本格式不符：預期「標題、表格、調查人員」三個區塊")
    tmpl = [copy.deepcopy(e) for e in elements]
    for e in elements:
        body.remove(e)
    sect = body.find("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}sectPr")

    pts = [p for p in backup.points if (p.has_note or p.photos) or not only_recorded]
    if not pts:
        raise ValueError("沒有可輸出的點位（沒有紀錄也沒有照片）")
    first_doc_page = True
    all_lonlat = [(p.lon, p.lat) for p in backup.points]
    for pt in pts:
        map_png = None
        if with_map:
            map_png = render_map(pt.lon, pt.lat, [c for c in all_lonlat if c != (pt.lon, pt.lat)], backup.routes)
            if map_png is None:
                notes.append(f"{pt.point_id}：無法下載底圖，位置圖留空")
        chunks = [pt.photos[i:i + PHOTOS_PER_PAGE] for i in range(0, len(pt.photos), PHOTOS_PER_PAGE)] or [[]]
        for ci, chunk in enumerate(chunks):
            new = [copy.deepcopy(e) for e in tmpl]
            for e in new:
                sect.addprevious(e)
            title, table, footer = None, None, None
            for e in new:
                if e.tag.endswith("}tbl") and table is None:
                    table = Table(e, doc._body)
                elif e.tag.endswith("}p"):
                    if title is None:
                        title = Paragraph(e, doc._body)
                    else:
                        footer = Paragraph(e, doc._body)
            if not first_doc_page:
                title.paragraph_format.page_break_before = True
            first_doc_page = False
            _fill_page(table, footer, pt, coord_mode, map_png, chunk, ci == 0, ci * PHOTOS_PER_PAGE + 1)
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue(), notes


# ---------- Excel ----------

def build_xlsx(backup: Backup, coord_mode: str = "twd97") -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font

    wb = Workbook()
    ws = wb.active
    ws.title = "現勘彙整"
    xh, yh = ("座標X(經度)", "座標Y(緯度)") if coord_mode == "lonlat" else ("座標X(TWD97)", "座標Y(TWD97)")
    head = ["序號", "點位編號", "名稱", "類型", xh, yh, "地址", "現況", "問題", "建議",
            "照片張數", "記錄人", "調查日期", "已完成"]
    ws.append(head)
    for c in ws[1]:
        c.font = Font(bold=True)
    for p in backup.points:
        x, y = coord_text(p, coord_mode)
        ws.append([p.seq, p.point_id, p.name, p.kind, x, y, p.address, p.description, p.issue,
                   p.suggestion, len(p.photos), p.recorder, survey_date(p), "是" if p.done else "否"])
    for col, w in zip("ABCDEFGHIJKLMN", [6, 10, 14, 10, 14, 14, 20, 30, 30, 30, 8, 10, 16, 8]):
        ws.column_dimensions[col].width = w
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")
    ws.freeze_panes = "A2"
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser(description="產生現勘報告（Word）與彙整表（Excel）")
    ap.add_argument("backup", help="App 匯出的 ZIP 備份")
    ap.add_argument("--template", required=True, help="公司 Word 範本")
    ap.add_argument("--out", default=".", help="輸出資料夾")
    ap.add_argument("--coord", choices=["lonlat", "twd97"], default="twd97")
    ap.add_argument("--all", action="store_true", help="沒有紀錄的點位也輸出")
    ap.add_argument("--no-map", action="store_true", help="不下載底圖")
    ap.add_argument("--no-house", action="store_true", help="地址不帶門牌號")
    ap.add_argument("--geocode", action="store_true", help="用座標查地址（座標會送到國土測繪中心與 OpenStreetMap）")
    a = ap.parse_args()
    b = load_backup(a.backup)
    if a.geocode:
        b.warnings += fill_addresses(b, not a.all, include_house=not a.no_house)
    docx, notes = build_docx(a.template, b, a.coord, not a.all, not a.no_map)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{b.case_id}_現勘調查表.docx").write_bytes(docx)
    (out / f"{b.case_id}_現勘彙整.xlsx").write_bytes(build_xlsx(b, a.coord))
    for w in b.warnings + notes:
        print("注意：", w)
    print(f"完成：{out}")


if __name__ == "__main__":
    main()
