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
  }
}

export const db = new SurveyDB();
