"""調查位置示意圖：下載國土測繪底圖圖磚，拼成一張圖並標出點位與路線。
取不到圖磚（沒有網路、被擋）時回傳 None，由報告改放說明文字。"""
from __future__ import annotations

import io
import math
from typing import Callable, Iterable

TILE_URL = "https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}"
TILE = 256


def _world_px(lon: float, lat: float, z: int) -> tuple[float, float]:
    n = TILE * 2**z
    x = (lon + 180) / 360 * n
    s = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
    return x, y


def _http_get(url: str) -> bytes:
    import requests

    r = requests.get(url, timeout=10, headers={"User-Agent": "site-survey-tool-report"})
    r.raise_for_status()
    return r.content


def render_map(
    lon: float,
    lat: float,
    others: Iterable[tuple[float, float]] = (),
    routes: Iterable[Iterable[tuple[float, float]]] = (),
    zoom: int = 18,
    size: tuple[int, int] = (1800, 684),
    fetch: Callable[[str], bytes] = _http_get,
) -> bytes | None:
    from PIL import Image, ImageDraw

    w, h = size
    cx, cy = _world_px(lon, lat, zoom)
    left, top = cx - w / 2, cy - h / 2
    img = Image.new("RGB", size, (235, 235, 235))
    got = 0
    for tx in range(int(left // TILE), int((left + w) // TILE) + 1):
        for ty in range(int(top // TILE), int((top + h) // TILE) + 1):
            try:
                tile = Image.open(io.BytesIO(fetch(TILE_URL.format(z=zoom, x=tx, y=ty)))).convert("RGB")
            except Exception:
                continue
            img.paste(tile, (round(tx * TILE - left), round(ty * TILE - top)))
            got += 1
    if got == 0:
        return None
    d = ImageDraw.Draw(img)
    # 路線畫在點位下方：先畫白色外框再畫藍線，在各種底圖上都看得清楚
    for route in routes:
        xy = []
        for rlon, rlat in route:
            rx, ry = _world_px(rlon, rlat, zoom)
            xy.append((rx - left, ry - top))
        if len(xy) >= 2:
            d.line(xy, fill=(255, 255, 255), width=11, joint="curve")
            d.line(xy, fill=(21, 101, 192), width=6, joint="curve")
    for olon, olat in others:
        ox, oy = _world_px(olon, olat, zoom)
        px, py = ox - left, oy - top
        if 0 <= px < w and 0 <= py < h:
            d.ellipse((px - 9, py - 9, px + 9, py + 9), fill=(117, 117, 117), outline="white", width=3)
    r = 16
    d.ellipse((w / 2 - r, h / 2 - r, w / 2 + r, h / 2 + r), fill=(211, 47, 47), outline="white", width=4)
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()
