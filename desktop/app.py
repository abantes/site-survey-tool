"""現勘報告介面。執行：streamlit run desktop/app.py"""
from pathlib import Path

import streamlit as st

from report import build_docx, build_xlsx, load_backup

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
with_map = st.checkbox("下載國土測繪底圖製作位置示意圖（需要網路）", value=True)

if st.button("產生報告", type="primary", disabled=zip_file is None):
    template = tpl_file if tpl_file else DEFAULT_TEMPLATE
    if not tpl_file and not DEFAULT_TEMPLATE.exists():
        st.error("找不到範本，請上傳 Word 範本。")
        st.stop()
    try:
        backup = load_backup(zip_file)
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
