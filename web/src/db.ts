import Dexie, { type Table } from 'dexie';
import type { CaseFile, Note, Photo } from './types';

class SurveyDB extends Dexie {
  cases!: Table<CaseFile, string>;
  photos!: Table<Photo, string>;
  notes!: Table<Note, [string, string]>;

  constructor() {
    super('site-survey');
    this.version(1).stores({
      cases: 'case_id',
      photos: 'photo_id, [case_id+point_id]',
      notes: '[case_id+point_id]',
    });
    // v2：照片加上「uploaded」索引。階段 2 已存的照片視為待上傳、處理完成。
    this.version(2)
      .stores({
        cases: 'case_id',
        photos: 'photo_id, [case_id+point_id], uploaded',
        notes: '[case_id+point_id]',
      })
      .upgrade((tx) =>
        tx.table('photos').toCollection().modify((p: Partial<Photo>) => {
          p.uploaded = 0;
          p.ready = true;
        }),
      );
  }
}

export const db = new SurveyDB();
