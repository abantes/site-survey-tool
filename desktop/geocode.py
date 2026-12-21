"""由座標查地址（只在電腦端產生報告時使用）。

地址格式：縣市 + 區 + 路名 [+ 門牌號]，不含里。
- 縣市、區：內政部國土測繪中心「單點坐標回傳行政區」（官方資料，免金鑰）。
- 路名、門牌號：OpenStreetMap Nominatim（社群資料，不保證完整；通常沒有門牌）。
  依其使用政策：每秒最多 1 次請求、使用可識別的 User-Agent（不含個人資訊）。
任何一項查不到就略過；全部查不到回傳空字串，不讓報告失敗。
查過的結果存在本機快取檔，同一座標不重複送出。
門牌號碼來自「最近的一個地圖物件」，可能是路旁建築的門牌而不是該點位本身，使用前請核對。
"""
from __future__ import annotations

import json
import re
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Callable

NLSC_URL = "https://api.nlsc.gov.tw/other/TownVillagePointQuery/{lon}/{lat}"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse"
USER_AGENT = "site-survey-tool/1.0"
MIN_INTERVAL_S = 1.1  # Nominatim：每秒最多 1 次
DEFAULT_CACHE = Path(__file__).resolve().parent / "cache" / "geocode_cache.json"

HttpGet = Callable[[str, dict], str]


def _http_get(url: str, params: dict | None = None) -> str:
    import requests

    r = requests.get(url, params=params, timeout=10, headers={"User-Agent": USER_AGENT})
    r.raise_for_status()
    return r.text


def parse_nlsc(xml_text: str) -> tuple[str, str]:
    """回傳 (縣市, 區)；查不到回傳 ('', '')。"""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return "", ""
    return (root.findtext("ctyName") or "").strip(), (root.findtext("townName") or "").strip()


def parse_nominatim(json_text: str) -> dict:
    """回傳 {city, district, road, house}；沒有的欄位為空字串。"""
    try:
        data = json.loads(json_text)
    except ValueError:
        return {}
    addr = data.get("address") or {}
    if addr.get("country_code", "tw") != "tw":
        return {}
    city = addr.get("city") or addr.get("county") or addr.get("state") or ""
    # 區：台灣的 OSM 有時把里放在 suburb，區放在 town，所以不同欄位依序挑「…區／…鎮／…鄉／…市」結尾的
    district = ""
    for key in ("town", "city_district", "suburb", "borough", "municipality", "village"):
        value = addr.get(key, "")
        if value and re.search(r"[區鎮鄉市]$", value):
            district = value
            break
    road = addr.get("road") or addr.get("pedestrian") or addr.get("path") or addr.get("footway") or ""
    road = re.sub(r"\s*[（(][^）)]*[）)]\s*", "", road)  # 去掉「(大客車專用道)」這類括號註記
    house = addr.get("house_number", "") if road else ""
    return {"city": city, "district": district, "road": road, "house": house.strip()}


def format_house(house: str) -> str:
    house = house.strip()
    if not house:
        return ""
    return house if house.endswith("號") else (house + "號" if re.fullmatch(r"\d+(-\d+)?", house) else house)


def build_address(city: str, district: str, road: str, house: str) -> str:
    road_part = road + format_house(house) if road else ""
    return f"{city}{district}{road_part}"


class Geocoder:
    def __init__(
        self,
        include_house: bool = True,
        cache_path: Path | None = DEFAULT_CACHE,
        http_get: HttpGet = _http_get,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.include_house = include_house
        self.cache_path = cache_path
        self.http_get = http_get
        self.sleep = sleep
        self.clock = clock
        self._last_nominatim = None
        self.cache: dict[str, dict] = {}
        self.warnings: list[str] = []
        if cache_path and Path(cache_path).exists():
            try:
                self.cache = json.loads(Path(cache_path).read_text(encoding="utf-8"))
            except (OSError, ValueError):
                self.cache = {}

    @staticmethod
    def key(lon: float, lat: float) -> str:
        return f"{lon:.5f},{lat:.5f}"  # 約 1 公尺

    def _save(self) -> None:
        if not self.cache_path:
            return
        try:
            Path(self.cache_path).parent.mkdir(parents=True, exist_ok=True)
            Path(self.cache_path).write_text(json.dumps(self.cache, ensure_ascii=False, indent=1), encoding="utf-8")
        except OSError:
            pass  # 快取寫不進去不影響結果

    def _nominatim(self, lon: float, lat: float) -> dict:
        if self._last_nominatim is not None:
            wait = MIN_INTERVAL_S - (self.clock() - self._last_nominatim)
            if wait > 0:
                self.sleep(wait)
        try:
            text = self.http_get(
                NOMINATIM_URL,
                {"format": "jsonv2", "lat": f"{lat:.6f}", "lon": f"{lon:.6f}", "zoom": 18, "addressdetails": 1,
                 "accept-language": "zh-TW"},
            )
        finally:
            self._last_nominatim = self.clock()
        return parse_nominatim(text)

    def address(self, lon: float, lat: float, label: str = "") -> str:
        """回傳地址；查不到回傳空字串（原因記在 self.warnings）。"""
        k = self.key(lon, lat)
        tag = f"{label}：" if label else ""
        parts = self.cache.get(k)
        if not isinstance(parts, dict):
            parts = {"city": "", "district": "", "road": "", "house": ""}
            try:
                parts["city"], parts["district"] = parse_nlsc(
                    self.http_get(NLSC_URL.format(lon=f"{lon:.6f}", lat=f"{lat:.6f}"), {})
                )
            except Exception as e:  # noqa: BLE001  網路或服務錯誤都只記警告
                self.warnings.append(f"{tag}國土測繪中心查詢失敗（{type(e).__name__}）")
            try:
                osm = self._nominatim(lon, lat)
                parts["road"], parts["house"] = osm.get("road", ""), osm.get("house", "")
                parts["city"] = parts["city"] or osm.get("city", "")
                parts["district"] = parts["district"] or osm.get("district", "")
            except Exception as e:  # noqa: BLE001
                self.warnings.append(f"{tag}OpenStreetMap 查詢失敗（{type(e).__name__}）")
            if parts["city"] or parts["road"]:
                self.cache[k] = parts
                self._save()
        result = build_address(parts["city"], parts["district"], parts["road"],
                               parts["house"] if self.include_house else "")
        if not result:
            self.warnings.append(f"{tag}查不到地址，請手動填寫")
        return result
