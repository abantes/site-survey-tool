// M2 圖台：底圖、路線、點位、目前位置、導航連結
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { CaseFile, PointProps } from './types';

const escape = (s = '') =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function createMap(element: HTMLElement) {
  const map = L.map(element).setView([23.7, 121], 7);
  // 國土測繪中心臺灣通用電子地圖；正式使用前請確認使用條款
  L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', {
    maxZoom: 20,
    attribution: '內政部國土測繪中心',
  }).addTo(map);

  let me: L.CircleMarker | undefined;
  map.on('locationfound', (e) => {
    me?.remove();
    me = L.circleMarker(e.latlng, { radius: 7, color: '#d32f2f', fillOpacity: 1 }).addTo(map);
  });
  map.locate({ watch: true, enableHighAccuracy: true });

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
  };
}
