// M2 圖台：底圖、路線、點位、目前位置、導航連結
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { CaseFile, PointProps } from './types';

const escape = (s = '') =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface MapHooks {
  /** 定位狀態文字；kind 為 error 時以警示色顯示 */
  onLocate?: (text: string, kind: 'info' | 'error') => void;
  /** 跟隨狀態改變 */
  onFollow?: (on: boolean) => void;
}

const FOLLOW_MIN_ZOOM = 17;

export function createMap(element: HTMLElement, hooks: MapHooks = {}) {
  const map = L.map(element).setView([23.7, 121], 7);
  // 國土測繪中心臺灣通用電子地圖；正式使用前請確認使用條款
  L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', {
    maxZoom: 20,
    attribution: '內政部國土測繪中心',
  }).addTo(map);

  let dot: L.CircleMarker | undefined;
  let ring: L.Circle | undefined;
  let last: L.LatLng | undefined;
  let following = false;
  let error: { code: number } | undefined;

  const setFollowing = (on: boolean) => {
    if (following === on) return;
    following = on;
    hooks.onFollow?.(on);
  };
  const centerOnMe = () => {
    if (last) map.setView(last, Math.max(map.getZoom(), FOLLOW_MIN_ZOOM));
  };

  map.on('locationfound', (e: L.LocationEvent) => {
    error = undefined;
    last = e.latlng;
    if (!dot) {
      dot = L.circleMarker(e.latlng, {
        radius: 8, color: '#fff', weight: 2, fillColor: '#1a73e8', fillOpacity: 1,
      }).addTo(map);
      ring = L.circle(e.latlng, {
        radius: e.accuracy, color: '#1a73e8', weight: 1, fillOpacity: 0.12, interactive: false,
      }).addTo(map);
    } else {
      dot.setLatLng(e.latlng);
      ring!.setLatLng(e.latlng).setRadius(e.accuracy);
    }
    hooks.onLocate?.(`定位中，誤差約 ${Math.round(e.accuracy)} 公尺`, 'info');
    if (following) centerOnMe();
  });

  map.on('locationerror', (e: L.ErrorEvent) => {
    const code = (e as unknown as { code: number }).code;
    error = { code };
    const messages: Record<number, string> = {
      1: '定位權限被拒絕。請到瀏覽器或手機設定允許此網站使用位置，再重新整理。',
      2: '無法取得位置。請移到空曠處，並確認手機已開啟定位服務。',
      3: '定位逾時，仍在重試。請移到空曠處。',
    };
    hooks.onLocate?.(messages[code] ?? '定位失敗。', 'error');
    if (code === 1) setFollowing(false);
  });

  // 使用者手動拖曳地圖時停止跟隨
  map.on('dragstart', () => setFollowing(false));

  if (!('geolocation' in navigator) || !window.isSecureContext) {
    hooks.onLocate?.('此瀏覽器不支援定位，或網頁不是 HTTPS 連線。', 'error');
  } else {
    map.locate({ watch: true, enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  }

  let layer: L.GeoJSON | undefined;
  return {
    showCase(data: CaseFile) {
      layer?.remove();
      layer = L.geoJSON(data, {
        pointToLayer: (_f, latlng) => L.circleMarker(latlng, { radius: 10 }),
        onEachFeature: (feature, item) => {
          if (feature.geometry.type !== 'Point') return;
          const p = feature.properties as PointProps;
          const [lon, lat] = feature.geometry.coordinates;
          item.bindTooltip(escape(p.point_id), { permanent: true, direction: 'top' });
          item.bindPopup(
            `<b>${escape(p.point_id)} ${escape(p.name)}</b><br>${escape(p.type)}<br>` +
              `${escape(p.check_item)}<br>` +
              `<a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}">Google 地圖導航</a>`,
          );
          // TODO（M3）：在此加入「拍照／填說明」按鈕，呼叫 survey.ts
        },
      }).addTo(map);
      map.fitBounds(layer.getBounds(), { padding: [30, 30] });
    },
    /** 「定位到我」：第一次按下移到目前位置並開始跟隨，再按一次取消跟隨 */
    toggleFollow() {
      if (following) return setFollowing(false);
      if (error?.code === 1 || !('geolocation' in navigator) || !window.isSecureContext) {
        hooks.onLocate?.('尚無法定位，請先處理上方提示。', 'error');
        return;
      }
      setFollowing(true);
      if (last) centerOnMe();
      else hooks.onLocate?.('正在取得位置…', 'info');
    },
  };
}
