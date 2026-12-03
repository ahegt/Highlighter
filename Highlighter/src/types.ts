export type ColorKey = 'yellow' | 'green' | 'blue' | 'red' | 'purple';

export interface Highlight {
  id: string; // crypto.randomUUID()
  url: string; // page URL, hash stripped — indexed
  color: ColorKey;
  text: string; // denormalized for search/export
  posSelector: { start: number; end: number };
  quoteSelector: { exact: string; prefix: string; suffix: string };
  note?: string;
  tagIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface Note {
  id: string;
  url: string; // indexed
  text: string;
  tagIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface Tag {
  id: string;
  name: string; // unique
}

export interface Source {
  // "saved page" — auto-created on first highlight; feeds BibTeX/RIS export
  url: string; // primary key
  title: string; // og:title / <title>
  siteName?: string;
  authors?: string[];
  publishedAt?: string;
  doi?: string;
  folderId: string | null;
  savedAt: number;
}

export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  order: number;
}
