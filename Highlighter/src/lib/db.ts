import Dexie from 'dexie';
import type { Highlight, Note, Tag, Source, Folder } from '../types';

export class HighlighterDB extends Dexie {
  highlights!: Dexie.Table<Highlight, string>;
  notes!: Dexie.Table<Note, string>;
  tags!: Dexie.Table<Tag, string>;
  sources!: Dexie.Table<Source, string>;
  folders!: Dexie.Table<Folder, string>;

  constructor() {
    super('highlighter');
    this.version(1).stores({
      // only indexed fields are listed here
      highlights: 'id, url, color, createdAt, *tagIds',
      notes: 'id, url, updatedAt',
      tags: 'id, &name',
      sources: 'url, folderId, savedAt',
      folders: 'id, parentId, order',
    });
  }
}

export const db = new HighlighterDB();