// KML 匯入：把 .kml 轉成與 schema/case.schema.json 相同的案件檔，後續功能不需知道來源格式。
// 規則：Point → 點位；LineString → 路線；其他圖形略過並計數。
// 點位名稱以 ^[A-Za-z]\d+ 開頭者，取該開頭為 point_id，其餘為 name；說明欄文字為 check_item。
// 若名稱只有編號（沒有其餘文字），說明欄依「；」拆成 名稱；類型；檢查項目（例如「大觀路；工作井」）。
// 無法取得 point_id 或編號重複時整份失敗，並列出有問題的點位。
import type { CaseFile } from './types';

export class KmlError extends Error {
  constructor(message: string, readonly problems: string[] = []) {
    super(message);
  }
}

export interface KmlResult {
  data: CaseFile;
  /** 略過的非點非線圖形（例如多邊形）數量 */
  ignored: number;
}

const ID_RE = /^([A-Za-z])(\d+)/;

function children(node: Element, localName: string): Element[] {
  return [...node.children].filter((c) => c.localName === localName);
}

function descendants(node: Element, localName: string): Element[] {
  return [...node.getElementsByTagNameNS('*', localName)];
}

/** 解析 "經度,緯度[,高度]" 以空白分隔的座標；任何一筆無效就回傳 undefined */
function parseCoords(raw: string): [number, number][] | undefined {
  const out: [number, number][] = [];
  for (const token of raw.trim().split(/\s+/).filter(Boolean)) {
    const [lon, lat] = token.split(',').map(Number);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return undefined;
    out.push([lon, lat]);
  }
  return out;
}

/** 說明欄可能含 HTML：換行標籤轉成換行，其餘只取文字 */
function plainText(html: string): string {
  const withBreaks = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n');
  const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

function textOf(node: Element, localName: string): string {
  return (children(node, localName)[0]?.textContent ?? '').trim();
}

/** 編號比較用的鍵：字母不分大小寫，數字去掉前導 0（A01 與 A1 視為同一個） */
function idKey(letter: string, digits: string): { letter: string; digits: string } {
  return { letter: letter.toUpperCase(), digits: digits.replace(/^0+(?=\d)/, '') };
}

function compareId(a: { letter: string; digits: string }, b: { letter: string; digits: string }): number {
  if (a.letter !== b.letter) return a.letter < b.letter ? -1 : 1;
  if (a.digits.length !== b.digits.length) return a.digits.length - b.digits.length;
  return a.digits < b.digits ? -1 : a.digits > b.digits ? 1 : 0;
}

export function parseKml(text: string, fileName: string): KmlResult {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  const root = xml.documentElement;
  if (xml.getElementsByTagName('parsererror').length || !root || root.localName !== 'kml') {
    throw new KmlError('不是有效的 KML 檔案');
  }

  const container = descendants(root, 'Document')[0] ?? root;
  const baseName = fileName.replace(/\.[^.]*$/, '').trim();
  const caseId = baseName || 'KML';
  const caseName = textOf(container, 'name') || baseName || caseId;

  type Item = { name: string; description: string; lon: number; lat: number; id: { letter: string; digits: string }; raw: string };
  const points: Item[] = [];
  const routes: [number, number][][] = [];
  const problems: string[] = [];
  let ignored = 0;

  for (const pm of descendants(root, 'Placemark')) {
    const name = textOf(pm, 'name');
    const label = name || '（無名稱）';
    const pointEls = descendants(pm, 'Point');
    const lineEls = descendants(pm, 'LineString');
    if (!pointEls.length && !lineEls.length) {
      ignored++;
      continue;
    }
    for (const line of lineEls) {
      const coords = parseCoords(textOf(line, 'coordinates'));
      if (!coords || coords.length < 2) problems.push(`路線「${label}」：座標無法解析或少於 2 點`);
      else routes.push(coords);
    }
    for (const pt of pointEls) {
      const coords = parseCoords(textOf(pt, 'coordinates'));
      if (!coords || coords.length !== 1) {
        problems.push(`點位「${label}」：座標無法解析`);
        continue;
      }
      const m = ID_RE.exec(name);
      if (!m) {
        problems.push(`點位「${label}」：無法取得編號（名稱需以一個英文字母加數字開頭，例如 A01）`);
        continue;
      }
      points.push({
        name: name.slice(m[0].length).replace(/^[\s\-_:：、.．－—]+/, '').trim(),
        description: plainText(textOf(pm, 'description')),
        lon: coords[0][0],
        lat: coords[0][1],
        id: idKey(m[1], m[2]),
        raw: m[0],
      });
    }
  }

  // 重複編號：同一組全部列出
  const groups = new Map<string, Item[]>();
  for (const p of points) {
    const k = `${p.id.letter}${p.id.digits}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  for (const [, g] of groups) {
    if (g.length > 1) problems.push(`編號重複：${g.map((p) => `「${p.raw}${p.name ? ' ' + p.name : ''}」`).join('、')}`);
  }
  if (!points.length && !problems.length) problems.push('檔案內沒有任何點位（Point）');
  if (problems.length) throw new KmlError(`KML 匯入失敗，共 ${problems.length} 個問題`, problems);

  points.sort((a, b) => compareId(a.id, b.id));
  const features: GeoJSON.Feature[] = points.map((p, i) => {
    const properties: Record<string, unknown> = { point_id: p.raw, seq: i + 1 };
    if (p.name) {
      // 名稱本身有文字：說明欄整段當 check_item
      properties.name = p.name;
      if (p.description) properties.check_item = p.description;
    } else if (p.description) {
      // 名稱只有編號：說明欄依「；」（或 ;）分成 名稱；類型；檢查項目（後面的部分都算檢查項目）
      const [name, type, ...rest] = p.description.split(/[；;]/).map((t) => t.trim());
      if (name) properties.name = name;
      if (type) properties.type = type;
      const check = rest.filter(Boolean).join('；');
      if (check) properties.check_item = check;
    }
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties };
  });
  for (const coords of routes) {
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });
  }
  return { data: { type: 'FeatureCollection', case_id: caseId, case_name: caseName, features }, ignored };
}
