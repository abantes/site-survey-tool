"""地址查詢測試：只用假的網路回應（內容取自公開地標的實際回應），不會連到外部。
執行：python desktop/tests/test_geocode.py"""
import json
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import geocode  # noqa: E402
from geocode import Geocoder, build_address, format_house, parse_nlsc, parse_nominatim  # noqa: E402
from report import Backup, Point, fill_addresses  # noqa: E402

ok = bad = 0


def check(name, cond, extra=""):
    global ok, bad
    print(("通過 " if cond else "失敗 ") + name + ("" if cond or not extra else "  " + extra))
    ok, bad = ok + bool(cond), bad + (not cond)


NLSC_TAOYUAN = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<townVillageItem><ctyCode>H</ctyCode><ctyName>桃園市</ctyName><townCode>H01</townCode><townName>桃園區</townName>
<sectName>桃園段武陵小段</sectName><villageName>武陵里</villageName></townVillageItem>"""
NLSC_TAIPEI = NLSC_TAOYUAN.replace("桃園市", "臺北市").replace("桃園區", "中正區")
OSM_TAOYUAN = json.dumps({"address": {"road": "延平路", "hamlet": "草店尾", "suburb": "建國里", "town": "桃園區", "city": "桃園市", "country_code": "tw"}})
OSM_TAIPEI_HOUSE = json.dumps({"address": {"house_number": "3", "road": "北平西路", "neighbourhood": "黎明里", "suburb": "中正區", "city": "臺北市", "country_code": "tw"}})
OSM_NO_ROAD = json.dumps({"address": {"suburb": "武陵里", "town": "桃園區", "city": "桃園市", "country_code": "tw"}})
OSM_ABROAD = json.dumps({"address": {"road": "Main St", "city": "Tokyo", "country_code": "jp"}})

# ---- 解析 ----
check("國土測繪中心：取縣市與區", parse_nlsc(NLSC_TAOYUAN) == ("桃園市", "桃園區"))
check("國土測繪中心：無效內容回空", parse_nlsc("<<壞掉") == ("", "") and parse_nlsc("<a/>") == ("", ""))
r = parse_nominatim(OSM_TAOYUAN)
check("Nominatim：suburb 是里時，區取 town（不含里）", r["district"] == "桃園區" and r["road"] == "延平路" and r["house"] == "", str(r))
r = parse_nominatim(OSM_TAIPEI_HOUSE)
check("Nominatim：suburb 是區時取 suburb；有門牌", r["district"] == "中正區" and r["house"] == "3")
check("Nominatim：沒有路名時不帶門牌", parse_nominatim(json.dumps({"address": {"house_number": "5", "city": "桃園市", "country_code": "tw"}}))["house"] == "")
check("Nominatim：台灣以外的結果忽略", parse_nominatim(OSM_ABROAD) == {})
check("Nominatim：壞掉的內容回空", parse_nominatim("not json") == {})

OSM_BUSLANE = json.dumps({"address": {"house_number": "3", "road": "公園路 (大客車專用道)", "suburb": "中正區", "city": "臺北市", "country_code": "tw"}})
check("路名的括號註記（如 (大客車專用道)）會去掉", parse_nominatim(OSM_BUSLANE)["road"] == "公園路")

# ---- 組地址 ----
check("門牌純數字補「號」", format_house("3") == "3號" and format_house("12-1") == "12-1號" and format_house("3號") == "3號" and format_house("") == "")
check("完整地址：縣市+區+路名+門牌", build_address("臺北市", "中正區", "北平西路", "3") == "臺北市中正區北平西路3號")
check("沒有門牌：只到路名", build_address("桃園市", "桃園區", "延平路", "") == "桃園市桃園區延平路")
check("沒有路名：只到區", build_address("桃園市", "桃園區", "", "") == "桃園市桃園區")
check("地址不含里", "里" not in build_address("桃園市", "桃園區", "延平路", ""))


# ---- Geocoder（假網路）----
class FakeNet:
    def __init__(self, nlsc=NLSC_TAOYUAN, osm=OSM_TAOYUAN, nlsc_fail=False, osm_fail=False):
        self.calls = []
        self.nlsc, self.osm, self.nlsc_fail, self.osm_fail = nlsc, osm, nlsc_fail, osm_fail

    def __call__(self, url, params):
        self.calls.append((url, dict(params or {})))
        if "nlsc.gov.tw" in url:
            if self.nlsc_fail:
                raise OSError("down")
            return self.nlsc
        if self.osm_fail:
            raise OSError("down")
        return self.osm


def geo(net, cache=None, t=None, include_house=True):
    clock = t or [0.0]
    sleeps = []
    g = Geocoder(include_house=include_house, cache_path=cache, http_get=net, sleep=lambda s: (sleeps.append(s), clock.__setitem__(0, clock[0] + s)), clock=lambda: clock[0])
    return g, sleeps


net = FakeNet()
g, _ = geo(net)
check("兩個服務都成功：縣市區（官方）+ 路名", g.address(121.3, 25.0) == "桃園市桃園區延平路" and not g.warnings)
check("Nominatim 以 zh-TW、zoom 18 查詢", any(p.get("accept-language") == "zh-TW" and p.get("zoom") == 18 for u, p in net.calls if "nominatim" in u))

net = FakeNet(nlsc=NLSC_TAIPEI, osm=OSM_TAIPEI_HOUSE)
check("有門牌就帶出來", geo(net)[0].address(121.5, 25.0) == "臺北市中正區北平西路3號")

net = FakeNet(nlsc=NLSC_TAIPEI, osm=OSM_TAIPEI_HOUSE)
check("可關閉門牌：只到路名", geo(net, include_house=False)[0].address(121.5, 25.0) == "臺北市中正區北平西路")
tmp_h = Path(tempfile.mkdtemp()) / "h.json"
geo(FakeNet(nlsc=NLSC_TAIPEI, osm=OSM_TAIPEI_HOUSE), cache=tmp_h)[0].address(121.5, 25.0)
net_h = FakeNet()
check("快取保留門牌，切換選項不用重查", geo(net_h, cache=tmp_h, include_house=False)[0].address(121.5, 25.0) == "臺北市中正區北平西路"
      and geo(net_h, cache=tmp_h, include_house=True)[0].address(121.5, 25.0) == "臺北市中正區北平西路3號" and net_h.calls == [])

net = FakeNet(nlsc_fail=True)
g, _ = geo(net)
check("國土測繪中心失敗：改用 Nominatim 的縣市與區，並記警告", g.address(121.3, 25.0) == "桃園市桃園區延平路" and len(g.warnings) == 1 and "國土測繪中心" in g.warnings[0], str(g.warnings))

net = FakeNet(osm_fail=True)
g, _ = geo(net)
check("Nominatim 失敗：只有縣市區，並記警告", g.address(121.3, 25.0, "S001") == "桃園市桃園區" and "S001" in g.warnings[0] and "OpenStreetMap" in g.warnings[0], str(g.warnings))

net = FakeNet(nlsc_fail=True, osm_fail=True)
g, _ = geo(net)
check("兩個都失敗：回空字串、不丟例外、提示手動填寫", g.address(121.3, 25.0) == "" and any("手動" in w for w in g.warnings))

net = FakeNet(osm=OSM_NO_ROAD)
check("查不到路名：只到區", geo(net)[0].address(121.3, 25.0) == "桃園市桃園區")

# ---- 快取 ----
tmp = Path(tempfile.mkdtemp()) / "c" / "cache.json"
net = FakeNet()
g, _ = geo(net, cache=tmp)
g.address(121.31234, 24.98765)
n = len(net.calls)
g.address(121.31234, 24.98765)
check("同一座標第二次不再連線", len(net.calls) == n)
g.address(121.312344, 24.987654)
check("差不到 1 公尺的座標視為同一點", len(net.calls) == n)
net2 = FakeNet()
g2, _ = geo(net2, cache=tmp)
check("快取存檔，重新啟動後仍有效", g2.address(121.31234, 24.98765) == "桃園市桃園區延平路" and net2.calls == [])
net3 = FakeNet(nlsc_fail=True, osm_fail=True)
tmp3 = Path(tempfile.mkdtemp()) / "cache.json"
g3, _ = geo(net3, cache=tmp3)
g3.address(121.0, 25.0)
check("查失敗的結果不快取", not tmp3.exists() or json.loads(tmp3.read_text(encoding="utf-8")) == {})
bad_cache = Path(tempfile.mkdtemp()) / "cache.json"
bad_cache.write_text("壞掉", encoding="utf-8")
check("快取檔壞掉時忽略、照常查詢", geo(FakeNet(), cache=bad_cache)[0].address(121.3, 25.0) == "桃園市桃園區延平路")

# ---- 使用政策：每秒最多 1 次、不連續打 ----
net = FakeNet()
t = [100.0]
g, sleeps = geo(net, t=t)
g.address(121.30, 25.00)
g.address(121.31, 25.01)
g.address(121.32, 25.02)
check("連續查詢之間至少間隔 1 秒（Nominatim 政策）", len(sleeps) == 2 and all(s >= 1.0 for s in sleeps), str(sleeps))
net = FakeNet()
t = [0.0]
g, sleeps = geo(net, t=t)
g.address(121.30, 25.00)
t[0] += 5
g.address(121.31, 25.01)
check("已經等過夠久就不再多等", sleeps == [])
check("User-Agent 為通用名稱（不含個人資訊）", geocode.USER_AGENT == "site-survey-tool/1.0")

# ---- 報告整合 ----
def pt(i, note=False, addr=""):
    return Point(f"S{i:03d}", i, f"點{i}", "", 121.3 + i * 0.001, 25.0, address=addr, has_note=note)


b = Backup("C", "案", [pt(1, True), pt(2, False), pt(3, True, "已有地址"), pt(4, True)], [])
net = FakeNet()
g, _ = geo(net)
fill_addresses(b, True, g)
check("只查有紀錄的點位（S002 沒有紀錄不查）", b.points[1].address == "" and b.points[0].address and b.points[3].address)
check("案件檔已有的地址不覆蓋", b.points[2].address == "已有地址")
nom_calls = [c for c in net.calls if "nominatim" in c[0]]
check("只送出 2 個點位的座標到 Nominatim", len(nom_calls) == 2, str(len(nom_calls)))
b2 = Backup("C", "案", [pt(1, True), pt(2, False)], [])
fill_addresses(b2, False, geo(FakeNet())[0])
check("不限制只輸出有紀錄時，全部都查", all(p.address for p in b2.points))

print(f"\n通過 {ok}／失敗 {bad}")
sys.exit(1 if bad else 0)
