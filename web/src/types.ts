// 與 ../../schema/case.schema.json 對應
export interface PointProps {
  point_id: string;
  seq: number;
  name?: string;
  type?: string;
  check_item?: string;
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
}
