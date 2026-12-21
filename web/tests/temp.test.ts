import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { addTempPoint, carryTempPoints, moveTempPoint, nextTempId, normalizeId, pointFeatures, removeTempPoint } from '../src/temp';
import type { CaseFile } from '../src/types';

const schema = JSON.parse(readFileSync(resolve(__dirname, '../../schema/case.schema.json'), 'utf-8'));
const validate = new Ajv2020({ strict: false }).compile(schema);

const point = (id: string, seq: number, lon = 121.5, lat = 25.0, extra = {}): GeoJSON.Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { point_id: id, seq, ...extra },
});
const base = (): CaseFile => ({
  type: 'FeatureCollection',
  case_id: 'C1',
  case_name: '案',
  features: [
    point('S001', 1),
    point('S002', 2),
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [[121.5, 25], [121.6, 25.1]] }, properties: {} },
  ],
});
const ids = (d: CaseFile) => pointFeatures(d).map((f) => f.properties.point_id);

describe('臨時點位編號', () => {
  it('T001 起算、依序遞增', () => {
    let d = base();
    expect(nextTempId(d)).toBe('T001');
    d = addTempPoint(d, { lat: 25, lon: 121.5 }).data;
    expect(nextTempId(d)).toBe('T002');
  });
  it('跳過已被使用的編號（含 T1、t001 這類寫法）', () => {
    const d = { ...base(), features: [...base().features, point('T1', 3), point('t002', 4)] };
    expect(nextTempId(d)).toBe('T003');
    expect(normalizeId('T001')).toBe(normalizeId('t1'));
  });
  it('刪除後的編號可再用，但不會撞到現有的', () => {
    let d = addTempPoint(addTempPoint(base(), { lat: 25, lon: 121.5 }).data, { lat: 25, lon: 121.5 }).data;
    d = removeTempPoint(d, 'T001');
    expect(nextTempId(d)).toBe('T001');
  });
});

describe('新增、移動、刪除', () => {
  it('新增：seq 接在最後、類型為臨時點位、名稱預設、座標為 [經度, 緯度]，輸出符合 schema', () => {
    const { data, point: p } = addTempPoint(base(), { lat: 25.123, lon: 121.456, name: '  ' });
    expect(p).toMatchObject({ point_id: 'T001', seq: 3, name: '臨時點位', type: '臨時點位', temp: true });
    const f = pointFeatures(data).find((x) => x.properties.point_id === 'T001')!;
    expect(f.geometry.coordinates).toEqual([121.456, 25.123]);
    expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
  });
  it('新增：名稱前後空白會去掉；不改動原案件', () => {
    const d = base();
    const r = addTempPoint(d, { lat: 25, lon: 121.5, name: ' 新人孔 ' });
    expect(r.point.name).toBe('新人孔');
    expect(d.features).toHaveLength(3);
  });
  it('移動：只改臨時點位的座標，其他點位不動', () => {
    const d = addTempPoint(base(), { lat: 25, lon: 121.5 }).data;
    const moved = moveTempPoint(d, 'T001', 25.5, 121.9);
    expect(pointFeatures(moved).find((f) => f.properties.point_id === 'T001')!.geometry.coordinates).toEqual([121.9, 25.5]);
    expect(pointFeatures(moved).find((f) => f.properties.point_id === 'S001')!.geometry.coordinates).toEqual([121.5, 25.0]);
  });
  it('移動：一般（KML）點位不能被移動', () => {
    const moved = moveTempPoint(base(), 'S001', 1, 2);
    expect(pointFeatures(moved)[0].geometry.coordinates).toEqual([121.5, 25.0]);
  });
  it('刪除：只刪臨時點位，路線與一般點位保留', () => {
    const d = addTempPoint(base(), { lat: 25, lon: 121.5 }).data;
    expect(ids(removeTempPoint(d, 'S001'))).toEqual(['S001', 'S002', 'T001']);
    const r = removeTempPoint(d, 'T001');
    expect(ids(r)).toEqual(['S001', 'S002']);
    expect(r.features.some((f) => f.geometry.type === 'LineString')).toBe(true);
  });
});

describe('重新匯入同一案件時保留臨時點位', () => {
  const withTemps = () => {
    let d = addTempPoint(base(), { lat: 25.1, lon: 121.6, name: '甲' }).data;
    d = addTempPoint(d, { lat: 25.2, lon: 121.7, name: '乙' }).data;
    return moveTempPoint(d, 'T002', 25.3, 121.8);
  };
  const fresh = (): CaseFile => ({ ...base(), features: [point('S001', 1), point('S002', 2), point('S003', 3)] });

  it('帶入舊的臨時點位（含移動後的座標），seq 接在新檔之後', () => {
    const r = carryTempPoints(withTemps(), fresh());
    expect(r.conflicts).toEqual([]);
    expect(r.carried).toBe(2);
    expect(ids(r.data)).toEqual(['S001', 'S002', 'S003', 'T001', 'T002']);
    expect(pointFeatures(r.data).map((f) => f.properties.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(pointFeatures(r.data)[4].geometry.coordinates).toEqual([121.8, 25.3]);
    expect(validate(r.data)).toBe(true);
  });
  it('新檔已有相同編號：回報衝突、不合併', () => {
    const f = fresh();
    f.features.push(point('t1', 4));
    const r = carryTempPoints(withTemps(), f);
    expect(r.conflicts).toEqual(['T001']);
    expect(r.carried).toBe(0);
    expect(ids(r.data)).not.toContain('T002');
  });
  it('舊案件沒有臨時點位或沒有舊案件：原樣回傳', () => {
    expect(carryTempPoints(undefined, fresh()).carried).toBe(0);
    expect(carryTempPoints(base(), fresh()).data).toEqual(fresh());
  });
});
