import type { ColorKey, Highlight, Note, Tag, Source, Folder } from '../types';

export interface PageMeta {
  title: string;
  siteName?: string;
  authors?: string[];
  publishedAt?: string;
  doi?: string;
}

export interface CreateHighlightPayload {
  url: string;
  color: ColorKey;
  text: string;
  posSelector: { start: number; end: number };
  quoteSelector: { exact: string; prefix: string; suffix: string };
  pageMeta: PageMeta;
}

export type BackgroundMessage =
  | { type: 'createHighlight'; payload: CreateHighlightPayload }
  | { type: 'getHighlightsForUrl'; url: string }
  | { type: 'deleteHighlight'; id: string }
  | { type: 'updateHighlightColor'; id: string; color: ColorKey }
  | { type: 'updateHighlightNote'; id: string; note: string }
  | { type: 'getNotesForUrl'; url: string }
  | { type: 'createNote'; url: string; text: string }
  | { type: 'updateNote'; id: string; text: string }
  | { type: 'deleteNote'; id: string }
  | { type: 'exportBackup' }
  | { type: 'importBackup'; data: BackupData }
  | { type: 'getAllTags' }
  | { type: 'createTag'; name: string }
  | { type: 'deleteTag'; id: string }
  | { type: 'setTags'; kind: 'highlight' | 'note'; id: string; tagIds: string[] }
  | { type: 'getLibrary' }
  | { type: 'createFolder'; name: string; parentId: string | null }
  | { type: 'renameFolder'; id: string; name: string }
  | { type: 'deleteFolder'; id: string }
  | { type: 'moveSource'; url: string; folderId: string | null }
  | { type: 'getExportBundle'; url?: string; folderId?: string | '__root__'; tagId?: string }
  | { type: 'getTagOverview' };
  | { type: 'importHighlightList'; list: ImportListItem[] }


export type BackgroundReply =
  | { ok: true; id: string }
  | { ok: true; highlights: Highlight[] }
  | { ok: true; notes: Note[] }
  | { ok: true; tags: Tag[] }
  | { ok: true; sources: Source[]; folders: Folder[] }
  | { ok: true; data: unknown; exportedAt: number }
  | { ok: false; error: string }
  | { ok: true; highlights: Highlight[]; notes: Note[]; sources: Source[] };

export interface BackupData {
  version: number;
  highlights: Highlight[];
  notes: Note[];
  tags: Tag[];
  sources: Source[];
  folders: Folder[];
}

export interface ImportListItem {
  url: string;
  text: string;
  color?: string;
  note?: string;
}
