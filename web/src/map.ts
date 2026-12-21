// M2 圖台：底圖、路線、點位（依紀錄狀態著色）、目前位置
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { PointState } from './survey';
import type { CaseFile, PointProps } from './types';

const SNAP_PX = 36;

const STATE_COLOR: Record<PointState, string> = {
  empty: '#757575', // 未開始
  started: '#f57c00', // 已有照片或說明
  done: '#2e7d32', // 已完成
};

const escape = (s = '') =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface MapHooks {
  /** 定位狀態文字；kind 為 error 時以警示色顯示 */
  onLocate?: (text: string, kind: 'info' | 'error') => void;
  /** 跟隨狀態改變 */
  onFollow?: (on: boolean) => void;
  /** 點選點位 */
  onPointClick?: (p: PointProps, lat: number, lon: number) => void;
}

const FOLLOW_MIN_ZOOM = 17;

export function createMap(element: HTMLElement, hooks: MapHooks = {}) {
  const map = L.map(element).setView([23.7, 121], 7);
  // 手指點擊時常會輕微滑動；Leaflet 預設超過 3px 就當成拖曳而吃掉點擊，造成要點很多次。
  // clickTolerance 沒有列在 MapOptions 型別中，只能直接設定拖曳元件。
  (map.dragging as unknown as { _draggable?: { options: { clickTolerance: number } } })._draggable!.options.clickTolerance = 12;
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
        radius: 8, color: '#fff', weight: 2, fillColor: '#1a73e8', fillOpacity: 1, interactive: false,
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
  let markers = new Map<string, L.CircleMarker>();
  let points: { p: PointProps; lat: number; lon: number }[] = [];
  const selectPoint = (p: PointProps, lat: number, lon: number) => {
    // 下方面板會蓋住地圖下半部，先把點位移到畫面上方
    const y = map.latLngToContainerPoint([lat, lon]).y;
    map.panBy([0, y - map.getSize().y * 0.2], { animate: false });
    hooks.onPointClick?.(p, lat, lon);
  };
  // 手指很難剛好點在圓點上：點在點位附近（SNAP_PX 像素內）就選最近的那一個
  map.on('click', (e: L.LeafletMouseEvent) => {
    let best: (typeof points)[number] | undefined;
    let bestDistance = SNAP_PX;
    for (const item of points) {
      const distance = map.latLngToContainerPoint([item.lat, item.lon]).distanceTo(e.containerPoint);
      if (distance <= bestDistance) {
        best = item;
        bestDistance = distance;
      }
    }
    if (best) selectPoint(best.p, best.lat, best.lon);
  });
  const paint = (marker: L.CircleMarker, state: PointState) =>
    marker.setStyle({ color: '#fff', weight: 2, fillColor: STATE_COLOR[state], fillOpacity: 0.9 });
  return {
    showCase(data: CaseFile) {
      layer?.remove();
      markers = new Map();
      points = [];
      layer =L.geoJSON(data, {
        pointToLayer: (_f, latlng) => L.circleMarker(latlng, { radius: 14, bubblingMouseEvents: false }), // 直徑約 28px；點到圓點本身不再往地圖傳
        onEachFeature: (feature, item) => {
          if (feature.geometry.type !== 'Point') return;
          const p = feature.properties as PointProps;
          const [lon, lat] = feature.geometry.coordinates;
          item.bindTooltip(escape(p.point_id), { permanent: true, direction: 'top' });
          markers.set(p.point_id, item as L.CircleMarker);
          paint(item as L.CircleMarker, 'empty');
          points.push({ p, lat, lon });
          item.on('click', () => selectPoint(p, lat, lon));
        },
      }).addTo(map);
      // 路線常會穿過點位，點位要疊在路線上方才點得到
      markers.forEach((marker) => marker.bringToFront());
      map.fitBounds(layer.getBounds(), { padding: [30, 30] });
    },
    /** 依各點位狀態著色；沒有紀錄的點位視為 empty */
    setStates(states: Map<string, PointState>) {
      markers.forEach((marker, id) => paint(marker, states.get(id) ?? 'empty'));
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
