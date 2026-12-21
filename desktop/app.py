"""現勘報告介面。執行：streamlit run desktop/app.py"""
from pathlib import Path

import streamlit as st

import pandas as pd

from geocode import Geocoder
from report import build_docx, build_xlsx, fill_addresses, load_backup

DEFAULT_TEMPLATE = Path(__file__).resolve().parent.parent / "reference" / "基本資料及現勘調查表_範本.docx"

st.set_page_config(page_title="現勘報告產生", layout="centered")
st.title("現勘報告產生")
st.caption("讀取手機「上傳／備份」下載的 ZIP，依範本每點位一頁輸出 Word，並附 Excel 彙整表。資料只在本機處理。")

zip_file = st.file_uploader("1. 選擇備份 ZIP", type="zip")
tpl_file = st.file_uploader("2. Word 範本（不選則用 reference 資料夾內的範本）", type="docx")
coord = st.radio(
    "座標格式",
    ["twd97", "lonlat"],
    format_func=lambda v: "TWD97 平面座標（公尺）" if v == "twd97" else "TWD97 經緯度（小數 6 位）",
)
only_recorded = st.checkbox("只輸出有紀錄或照片的點位", value=True)
with_house = st.checkbox("地址帶入門牌號（來自最近的地圖物件，可能是路旁建築的門牌，請核對）", value=True)
with_map = st.checkbox("下載國土測繪底圖製作位置示意圖（需要網路）", value=True)

# ---- 地址：自動查詢後可在表格內修改 ----
if zip_file is not None:
    zkey = (zip_file.name, zip_file.size)
    if st.session_state.get("zip_key") != zkey:
        st.session_state.zip_key = zkey
        st.session_state.backup = load_backup(zip_file)
        st.session_state.addr = {p.point_id: p.address for p in st.session_state.backup.points}
        st.session_state.addr_ver = st.session_state.get("addr_ver", 0) + 1
        st.session_state.pop("out", None)
    backup = st.session_state.backup
    shown = [p for p in backup.points if (p.has_note or p.photos) or not only_recorded]
    st.subheader("3. 地址")
    st.caption(
        "按「自動查詢地址」會把這些點位的座標送到內政部國土測繪中心（縣市、區）與 OpenStreetMap（路名、門牌）。"
        "結果不一定正確，可以直接在表格內修改。查過的座標會存在本機快取，不會重複送出。"
    )
    if st.button("自動查詢地址", disabled=not shown):
        geo = Geocoder(include_house=with_house)
        bar = st.progress(0.0)
        todo = [p for p in shown if not st.session_state.addr.get(p.point_id)]
        for i, p in enumerate(todo, 1):
            bar.progress(i / max(len(todo), 1), text=f"查詢 {p.point_id}（{i}／{len(todo)}）")
            st.session_state.addr[p.point_id] = geo.address(p.lon, p.lat, p.point_id)
        bar.empty()
        st.session_state.geo_warnings = geo.warnings
        st.session_state.addr_ver += 1  # 換新的表格元件，才不會套用舊的編輯狀態
    for w in st.session_state.get("geo_warnings", []):
        st.warning(w)
    table = pd.DataFrame(
        [{"點位": p.point_id, "名稱": p.name, "地址": st.session_state.addr.get(p.point_id, "")} for p in shown]
    )
    edited = st.data_editor(table, hide_index=True, disabled=["點位", "名稱"], width="stretch", key=f"addr_table_{st.session_state.addr_ver}")
    for _, row in edited.iterrows():
        st.session_state.addr[row["點位"]] = (row["地址"] or "").strip()

if st.button("產生報告", type="primary", disabled=zip_file is None):
    template = tpl_file if tpl_file else DEFAULT_TEMPLATE
    if not tpl_file and not DEFAULT_TEMPLATE.exists():
        st.error("找不到範本，請上傳 Word 範本。")
        st.stop()
    try:
        backup = st.session_state.backup
        for p in backup.points:
            p.address = st.session_state.addr.get(p.point_id, p.address)
        with st.spinner("產生中（含下載底圖，可能需要一些時間）…"):
            docx, notes = build_docx(template, backup, coord, only_recorded, with_map)
            xlsx = build_xlsx(backup, coord)
    except Exception as e:  # 顯示原因，不要只丟例外
        st.error(f"產生失敗：{e}")
        st.stop()
    st.session_state["out"] = (backup.case_id, docx, xlsx, backup.warnings + notes)

if "out" in st.session_state:
    case_id, docx, xlsx, warns = st.session_state["out"]
    st.success("完成")
    for w in warns:
        st.warning(w)
    st.download_button("下載 Word 現勘調查表", docx, f"{case_id}_現勘調查表.docx",
                       "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    st.download_button("下載 Excel 彙整表", xlsx, f"{case_id}_現勘彙整.xlsx",
                       "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
