// 與 ../../schema/case.schema.json 對應
export interface PointProps {
  point_id: string;
  seq: number;
  name?: string;
  type?: string;
  check_item?: string;
  /** 現場新增的臨時點位 */
  temp?: boolean;
}

export interface CaseFile {
  type: 'FeatureCollection';
  case_id: string;
  case_name: string;
  features: GeoJSON.Feature[];
}

export interface Photo {
  photo_id: string;
  case_id: string;
  point_id: string;
  taken_at: string;
  lat?: number;
  lon?: number;
  accuracy?: number;
  blob: Blob;
  /** 縮圖與定位是否已處理完（處理中的照片不上傳） */
  ready?: boolean;
  /** 0 待上傳、1 已上傳（有索引，可快速查待上傳筆數） */
  uploaded: 0 | 1;
  uploaded_at?: string;
}

export interface Note {
  case_id: string;
  point_id: string;
  description: string;
  issue: string;
  suggestion: string;
  recorder: string;
  updated_at: string;
  done: boolean;
  /** 最近一次成功上傳的 updated_at；與 updated_at 不同代表有修改待上傳 */
  uploaded_version?: string;
  /** 最近一次成功上傳時，點位座標（"經度,緯度"）；與目前座標不同代表要重傳（移動臨時點位後） */
  uploaded_pos?: string;
}
