// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { KmlError, parseKml } from '../src/kml';

const read = (name: string) => readFileSync(resolve(__dirname, '../test-data', name), 'utf-8');
const schema = JSON.parse(readFileSync(resolve(__dirname, '../../schema/case.schema.json'), 'utf-8'));
const validate = new Ajv2020({ strict: false }).compile(schema);

function failure(name: string): KmlError {
  try {
    parseKml(read(name), name);
  } catch (e) {
    expect(e).toBeInstanceOf(KmlError);
    return e as KmlError;
  }
  throw new Error(`預期 ${name} 匯入失敗，但成功了`);
}

describe('KML 匯入：正常檔', () => {
  const { data, ignored } = parseKml(read('ok.kml'), 'A113-01 測試.kml');
  const points = data.features.filter((f) => f.geometry.type === 'Point');
  const props = (i: number) => points[i].properties as Record<string, unknown>;

  it('輸出符合 schema/case.schema.json', () => {
    expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
  });
  it('案件代碼取自檔名、案件名稱取自文件名稱', () => {
    expect(data.case_id).toBe('A113-01 測試');
    expect(data.case_name).toBe('測試案（假資料）');
  });
  it('4 個點位、1 條路線，多邊形被略過並計數', () => {
    expect(points).toHaveLength(4);
    expect(data.features.filter((f) => f.geometry.type === 'LineString')).toHaveLength(1);
    expect(ignored).toBe(1);
  });
  it('seq 依字母再依數字排序（A5、S1、S2、S10）', () => {
    expect(points.map((p) => (p.properties as Record<string, unknown>).point_id)).toEqual(['A5', 's1', 'S002', 'S010']);
    expect(points.map((p) => (p.properties as Record<string, unknown>).seq)).toEqual([1, 2, 3, 4]);
  });
  it('名稱拆成 point_id 與 name，去掉分隔符號', () => {
    expect(props(0)).toMatchObject({ point_id: 'A5', name: '推進井' });
    expect(props(1)).toMatchObject({ point_id: 's1', name: '第一點' });
    expect(props(2).name).toBe('第二點說明'); // 名稱只有編號 → 用說明欄當 name
    expect(props(3)).toMatchObject({ point_id: 'S010', name: '路口人孔' });
  });
  it('說明欄去除 HTML 標籤，換行標籤轉換行', () => {
    expect(props(3).check_item).toBe('檢查\n人孔蓋位置\n&周邊空間');
    expect(props(2).check_item).toBeUndefined(); // 已當作 name，不重複放入 check_item
    expect(props(1).check_item).toBeUndefined();
  });
  it('座標為 [經度, 緯度]，高度被丟掉', () => {
    expect(points[2].geometry).toEqual({ type: 'Point', coordinates: [121.518, 25.048] });
    const line = data.features.find((f) => f.geometry.type === 'LineString')!.geometry as GeoJSON.LineString;
    expect(line.coordinates).toEqual([[121.517, 25.0478], [121.518, 25.048], [121.52, 25.05]]);
  });
});

describe('KML 匯入：沒有路線', () => {
  it('可匯入，且符合 schema；沒有文件名稱時案件名稱用檔名', () => {
    const { data } = parseKml(read('no-route.kml'), 'no-route.kml');
    expect(validate(data)).toBe(true);
    expect(data.features).toHaveLength(1);
    expect(data.case_name).toBe('no-route');
  });
});

describe('KML 匯入：失敗並列出問題', () => {
  it('編號重複（A01 與 A1、大小寫不同都算重複）', () => {
    const e = failure('dup.kml');
    expect(e.problems).toHaveLength(2);
    expect(e.problems[0]).toContain('S001 甲');
    expect(e.problems[0]).toContain('S1 乙');
    expect(e.problems[1]).toContain('a02');
    expect(e.problems[1]).toContain('A2');
  });
  it('無法取得編號：中文開頭、無名稱、數字在前、兩個字母', () => {
    const e = failure('no-id.kml');
    expect(e.problems).toHaveLength(4);
    expect(e.problems.join('\n')).toContain('大觀路人孔');
    expect(e.problems.join('\n')).toContain('（無名稱）');
    expect(e.problems.join('\n')).toContain('12A');
    expect(e.problems.join('\n')).toContain('AB1');
  });
  it('座標無法解析、超出範圍、路線少於 2 點', () => {
    const e = failure('bad-coords.kml');
    expect(e.problems).toHaveLength(3);
  });
  it('只有路線、沒有點位', () => {
    expect(failure('empty.kml').problems[0]).toContain('沒有任何點位');
  });
  it('格式錯誤的 XML 與非 KML 內容', () => {
    expect(failure('broken.kml').message).toContain('不是有效的 KML');
    expect(failure('not-kml.kml').message).toContain('不是有效的 KML');
  });
});

describe('KML 匯入：說明欄用「；」拆成 名稱；類型；檢查項目', () => {
  const { data } = parseKml(read('split.kml'), 'split.kml');
  const props = (i: number) => data.features[i].properties as Record<string, unknown>;
  it('輸出符合 schema', () => {
    expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
  });
  it('「大觀路；工作井」→ name 大觀路、type 工作井', () => {
    expect(props(0)).toMatchObject({ point_id: 'S001', name: '大觀路', type: '工作井' });
    expect(props(0).check_item).toBeUndefined();
  });
  it('半形分號、前後空白、第三段以後為檢查項目', () => {
    expect(props(1)).toMatchObject({ name: '國際路', type: '人孔', check_item: '檢查周邊；注意交通' });
  });
  it('只有一段：只有 name，沒有 type', () => {
    expect(props(2)).toMatchObject({ name: '只有路名' });
    expect(props(2).type).toBeUndefined();
  });
  it('類型留空：只有 name 與 check_item', () => {
    expect(props(3)).toMatchObject({ name: '路名', check_item: '僅檢查項目' });
    expect(props(3).type).toBeUndefined();
  });
  it('名稱本身有文字時，說明欄不拆分，整段當 check_item', () => {
    expect(props(4)).toMatchObject({ name: '有名稱', check_item: '甲；乙' });
    expect(props(4).type).toBeUndefined();
  });
  it('沒有說明：只有 point_id', () => {
    expect(Object.keys(props(5)).sort()).toEqual(['point_id', 'seq']);
  });
});
