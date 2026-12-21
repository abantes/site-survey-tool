"""座標轉換：WGS84 經緯度 → TWD97 TM2（EPSG:3826，中央經線 121°）。

TWD97 採 GRS80 橢球；與 WGS84 的差異在公尺等級以下，
因此「TWD97 經緯度」與 WGS84 經緯度在報告精度（小數 6 位）內視為相同。
"""
from math import cos, radians, sin, sqrt, tan

_A = 6378137.0
_F = 1 / 298.257222101
_K0 = 0.9999
_LON0 = radians(121.0)
_FE = 250000.0


def wgs84_to_twd97(lon: float, lat: float) -> tuple[float, float]:
    """回傳 (X 東距, Y 北距)，單位公尺。"""
    e2 = 2 * _F - _F**2
    ep2 = e2 / (1 - e2)
    phi = radians(lat)
    lam = radians(lon)
    n = _A / sqrt(1 - e2 * sin(phi) ** 2)
    t = tan(phi) ** 2
    c = ep2 * cos(phi) ** 2
    a = (lam - _LON0) * cos(phi)
    e4, e6 = e2**2, e2**3
    m = _A * (
        (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
        - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * sin(2 * phi)
        + (15 * e4 / 256 + 45 * e6 / 1024) * sin(4 * phi)
        - (35 * e6 / 3072) * sin(6 * phi)
    )
    x = _FE + _K0 * n * (
        a + (1 - t + c) * a**3 / 6 + (5 - 18 * t + t**2 + 72 * c - 58 * ep2) * a**5 / 120
    )
    y = _K0 * (
        m
        + n * tan(phi) * (
            a**2 / 2
            + (5 - t + 9 * c + 4 * c**2) * a**4 / 24
            + (61 - 58 * t + t**2 + 600 * c - 330 * ep2) * a**6 / 720
        )
    )
    return x, y
