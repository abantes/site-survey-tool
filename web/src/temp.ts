// 臨時點位：現場新增 KML 沒有的點位。資料處理都在這裡（純函式，不碰畫面與資料庫）。
import type { CaseFile, PointProps } from './types';

export const TEMP_TYPE = '臨時點位';
const DEFAULT_NAME = '臨時點位';

type PointFeature = GeoJSON.Feature<GeoJSON.Point, PointProps>;

const isPoint = (f: GeoJSON.Feature): f is PointFeature => f.geometry.type === 'Point';

/** 編號比較用：大小寫不分，字母後的數字去掉前導 0（T1 與 T001 視為同一個） */
export function normalizeId(id: string): string {
  return id.toUpperCase().replace(/^([A-Z])0*(\d+)$/, '$1$2');
}

export function pointFeatures(data: CaseFile): PointFeature[] {
  return data.features.filter(isPoint);
}

/** 下一個沒被使用的臨時點位編號：T001、T002… */
export function nextTempId(data: CaseFile): string {
  const used = new Set(pointFeatures(data).map((f) => normalizeId(f.properties.point_id)));
  let n = 1;
  while (used.has(`T${n}`)) n++;
  return `T${String(n).padStart(3, '0')}`;
}

export function addTempPoint(
  data: CaseFile,
  where: { lat: number; lon: number; name?: string },
): { data: CaseFile; point: PointProps } {
  const seq = Math.max(0, ...pointFeatures(data).map((f) => f.properties.seq)) + 1;
  const point: PointProps & { temp: true } = {
    point_id: nextTempId(data),
    seq,
    name: where.name?.trim() || DEFAULT_NAME,
    type: TEMP_TYPE,
    temp: true,
  };
  const feature: GeoJSON.Feature = {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [where.lon, where.lat] },
    properties: point,
  };
  return { data: { ...data, features: [...data.features, feature] }, point };
}

export function moveTempPoint(data: CaseFile, pointId: string, lat: number, lon: number): CaseFile {
  return {
    ...data,
    features: data.features.map((f) =>
      isPoint(f) && f.properties.point_id === pointId && f.properties.temp
        ? { ...f, geometry: { type: 'Point' as const, coordinates: [lon, lat] } }
        : f,
    ),
  };
}

export function removeTempPoint(data: CaseFile, pointId: string): CaseFile {
  return {
    ...data,
    features: data.features.filter((f) => !(isPoint(f) && f.properties.point_id === pointId && f.properties.temp)),
  };
}

/**
 * 重新匯入同一案件（相同 case_id）時，把舊案件的臨時點位帶到新案件。
 * 新檔若已用了相同編號，回傳 conflicts（呼叫端應中止匯入，避免照片與紀錄對到錯的點位）。
 */
export function carryTempPoints(
  old: CaseFile | undefined,
  fresh: CaseFile,
): { data: CaseFile; conflicts: string[]; carried: number } {
  const temps = old ? pointFeatures(old).filter((f) => f.properties.temp) : [];
  if (!temps.length) return { data: fresh, conflicts: [], carried: 0 };
  const taken = new Set(pointFeatures(fresh).map((f) => normalizeId(f.properties.point_id)));
  const conflicts = temps.map((f) => f.properties.point_id).filter((id) => taken.has(normalizeId(id)));
  if (conflicts.length) return { data: fresh, conflicts, carried: 0 };
  const base = Math.max(0, ...pointFeatures(fresh).map((f) => f.properties.seq));
  const carried = temps.map((f, i) => ({ ...f, properties: { ...f.properties, seq: base + i + 1 } }));
  return { data: { ...fresh, features: [...fresh.features, ...carried] }, conflicts: [], carried: carried.length };
}
