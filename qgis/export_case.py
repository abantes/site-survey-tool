"""在 QGIS 的 Python 主控台（編輯器）中執行，匯出現勘案件檔。

使用方式：修改下方設定 → 開啟專案 → 執行本檔。
圖層可為任何座標系統（例如 TWD97 EPSG:3826 或 WGS84 EPSG:4326），會自動轉成 WGS84。
"""
import json
from pathlib import Path

from qgis.core import QgsCoordinateReferenceSystem, QgsCoordinateTransform, QgsProject

# ---- 設定 ----
CASE_ID = "DEMO-001"
CASE_NAME = "示範案"
POINT_LAYER = "survey_points"   # 欄位：point_id, seq, name, type, check_item
ROUTE_LAYER = "survey_route"    # 線圖層；沒有路線請填 ""
OUTPUT = Path.home() / "Desktop" / f"{CASE_ID}.geojson"
# --------------

REQUIRED = ["point_id", "seq"]
OPTIONAL = ["name", "type", "check_item"]


def get_layer(name):
    layers = QgsProject.instance().mapLayersByName(name)
    if len(layers) != 1:
        raise ValueError(f"圖層「{name}」應恰好有 1 個，目前有 {len(layers)} 個")
    if not layers[0].crs().isValid():
        raise ValueError(f"圖層「{name}」沒有設定座標系統")
    return layers[0]


def to_wgs84(layer):
    target = QgsCoordinateReferenceSystem("EPSG:4326")
    return QgsCoordinateTransform(layer.crs(), target, QgsProject.instance())


def text(value):
    """QGIS 的空值可能是 None 或 NULL。"""
    return "" if value is None or str(value) == "NULL" else str(value).strip()


def lonlat(point, transform):
    p = transform.transform(point.x(), point.y())
    lon, lat = round(p.x(), 7), round(p.y(), 7)
    # 臺澎金馬大致範圍，超出多半是圖層座標系統設錯
    if not (116 <= lon <= 123 and 21 <= lat <= 27):
        raise ValueError(f"座標 ({lon}, {lat}) 不在臺灣範圍，請檢查圖層座標系統")
    return [lon, lat]


def point_features(layer):
    fields = [f.name() for f in layer.fields()]
    missing = [f for f in REQUIRED if f not in fields]
    if missing:
        raise ValueError(f"點位圖層缺少欄位：{missing}")
    transform, features, seen = to_wgs84(layer), [], set()
    for feature in layer.getFeatures():
        pid, seq = text(feature["point_id"]), text(feature["seq"])
        if not pid or not seq:
            raise ValueError(f"第 {feature.id()} 筆缺少 point_id 或 seq")
        if pid in seen:
            raise ValueError(f"point_id 重複：{pid}")
        seen.add(pid)
        geom = feature.geometry()
        if geom.isEmpty():
            raise ValueError(f"{pid} 沒有幾何位置")
        if geom.isMultipart():
            parts = geom.asMultiPoint()
            if len(parts) != 1:
                raise ValueError(f"{pid} 包含多個點")
            point = parts[0]
        else:
            point = geom.asPoint()
        props = {"point_id": pid, "seq": int(float(seq))}
        props.update({f: text(feature[f]) if f in fields else "" for f in OPTIONAL})
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": lonlat(point, transform)},
            "properties": props,
        })
    if not features:
        raise ValueError("點位圖層沒有任何資料")
    return sorted(features, key=lambda f: f["properties"]["seq"])


def route_features(layer):
    transform, features = to_wgs84(layer), []
    for feature in layer.getFeatures():
        geom = feature.geometry()
        if geom.isEmpty():
            continue
        lines = geom.asMultiPolyline() if geom.isMultipart() else [geom.asPolyline()]
        for line in lines:
            features.append({
                "type": "Feature",
                "geometry": {"type": "LineString",
                             "coordinates": [lonlat(p, transform) for p in line]},
                "properties": {},
            })
    return features


def main():
    features = point_features(get_layer(POINT_LAYER))
    count = len(features)
    if ROUTE_LAYER:
        features += route_features(get_layer(ROUTE_LAYER))
    data = {"type": "FeatureCollection", "case_id": CASE_ID,
            "case_name": CASE_NAME, "features": features}
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"完成：{count} 個點位，{len(features) - count} 段路線 → {OUTPUT}")


main()
