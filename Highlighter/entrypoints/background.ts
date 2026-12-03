import { db } from '../src/lib/db';
import type { Source, Highlight } from '../src/types';
import type {
  CreateHighlightPayload,
  BackgroundReply,
} from '../src/lib/messaging';
import type { ImportListItem } from '../src/lib/messaging';

export default defineBackground(() => {
  browser.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('[highlighter] sidePanel setup failed', err));

  browser.runtime.onInstalled.addListener((details) => {
    console.log('[highlighter] installed:', details.reason);
  });

  browser.contextMenus.create({
    id: 'highlight-selection',
    title: 'Highlight "%s"',
    contexts: ['selection'],
  });

  browser.storage.local.get('lastColor').then((v) => {
    if (!('lastColor' in v)) browser.storage.local.set({ lastColor: 'yellow' });
  });

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== 'highlight-selection' || !tab?.id) return;
    const { lastColor } = (await browser.storage.local.get('lastColor')) as {
      lastColor: string;
    };
    browser.tabs.sendMessage(tab.id, {
      type: 'contextHighlight',
      color: lastColor,
    }).catch(() => { /* page not scriptable; ignore */ });
  });

    // ---- auto-backup on browser start (24h cadence) ----
  const AUTO_BACKUP_KEY = 'lastAutoBackupAt';
  const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

  browser.runtime.onStartup.addListener(() => {
    void maybeAutoBackup();
  });

  async function maybeAutoBackup(): Promise<void> {
    try {
      const stored = (await browser.storage.local.get(AUTO_BACKUP_KEY)) as {
        lastAutoBackupAt?: number;
      };
      const last = stored.lastAutoBackupAt ?? 0;
      if (Date.now() - last < AUTO_BACKUP_INTERVAL_MS) return; // fresh enough

      const data = await buildBackupData();
      if (!data) return;

      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const filename = `backup/auto-highlighter-${new Date()
        .toISOString()
        .slice(0, 10)}.json`;
      await browser.downloads.download({
        url,
        filename,
        saveAs: false,
        conflictAction: 'overwrite',
      });
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      await browser.storage.local.set({ lastAutoBackupAt: Date.now() });
      console.log('[highlighter] auto-backup written:', filename);
    } catch (err) {
      console.warn('[highlighter] auto-backup skipped:', err);
    }
  }

  // shared builder so exportBackup + auto-backup use one code path
  async function buildBackupData(): Promise<unknown | null> {
    try {
      const [highlights, notes, tags, sources, folders] = await Promise.all([
        db.highlights.toArray(),
        db.notes.toArray(),
        db.tags.toArray(),
        db.sources.toArray(),
        db.folders.toArray(),
      ]);
      return { version: 1, highlights, notes, tags, sources, folders };
    } catch {
      return null;
    }
  }

  browser.runtime.onMessage.addListener((msg: { type?: string }) => {
    switch (msg?.type) {
      case 'getLibrary':
        return getLibrary();
      case 'createFolder':
        return createFolder(
          msg as unknown as { name: string; parentId: string | null },
        );
      case 'renameFolder':
        return renameFolder(msg as unknown as { id: string; name: string });
      case 'deleteFolder':
        return deleteFolder((msg as unknown as { id: string }).id);
      case 'moveSource':
        return moveSource(
          msg as unknown as { url: string; folderId: string | null },
        );
      case 'createHighlight':
        return createHighlight((msg as never as { payload: CreateHighlightPayload }));
      case 'getHighlightsForUrl':
        return getHighlightsForUrl((msg as unknown as { url: string }).url);
      case 'deleteHighlight':
        return deleteHighlight((msg as unknown as { id: string }).id);
      case 'updateHighlightColor':
        return updateHighlightColor(
          (msg as unknown as { id: string; color: Highlight['color'] }),
        );
      case 'updateHighlightNote':
        return updateHighlightNote(
          msg as unknown as { id: string; note: string },
        );
      case 'getNotesForUrl':
        return getNotesForUrl((msg as unknown as { url: string }).url);
      case 'createNote':
        return createNote(msg as unknown as { url: string; text: string });
      case 'updateNote':
        return updateNote(msg as unknown as { id: string; text: string });
      case 'deleteNote':
        return deleteNote((msg as unknown as { id: string }).id);
      case 'importBackup':
        return importBackup(
          (msg as unknown as { data: import('../src/lib/messaging').BackupData }).data,
        );
      case 'importHighlightList':
        return importHighlightList(
          (msg as unknown as { list: { url: string; text: string }[] }).list,
        );
      case 'exportBackup':
        return exportBackup();
      case 'getAllTags':
        return getAllTags();
      case 'createTag':
        return createTag((msg as unknown as { name: string }).name);
      case 'deleteTag':
        return deleteTag((msg as unknown as { id: string }).id);
      case 'getTagOverview':
        return getTagOverview();      
      case 'setTags':
        return setTags(
          msg as unknown as {
            kind: 'highlight' | 'note';
            id: string;
            tagIds: string[];
          },
        );
      case 'getExportBundle':
        return getExportBundle(
          msg as unknown as { url?: string; folderId?: string; tagId?: string },
        );

    }
  });

  async function createHighlight(msg: {
    payload: CreateHighlightPayload;
  }): Promise<BackgroundReply> {
    try {
      const p = msg.payload;
      const url = normalizeUrl(p.url);
      const now = Date.now();

      const existingSource = await db.sources.get(url);
      if (!existingSource) {
        const source: Source = {
          url,
          title: p.pageMeta.title,
          siteName: p.pageMeta.siteName,
          authors: p.pageMeta.authors,
          publishedAt: p.pageMeta.publishedAt,
          doi: p.pageMeta.doi,
          folderId: null,
          savedAt: now,
        };
        await db.sources.put(source);
        console.log('[highlighter] new source saved:', source.title);
      }

      const highlight: Highlight = {
        id: crypto.randomUUID(),
        url,
        color: p.color,
        text: p.text,
        posSelector: p.posSelector,
        quoteSelector: p.quoteSelector,
        tagIds: [],
        createdAt: now,
        updatedAt: now,
      };
      browser.storage.local.set({ lastColor: p.color }).catch(() => {});
      await db.highlights.put(highlight);
      console.log('[highlighter] highlight saved:', highlight.text.slice(0, 40));

      // Notify side panel (it may be open) that data changed
      browser.runtime.sendMessage({ type: 'highlightsChanged', url }).catch(() => {
        /* panel closed — fine */
      });

      return { ok: true, id: highlight.id };
    } catch (err) {
      console.error('[highlighter] createHighlight failed', err);
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async function getHighlightsForUrl(rawUrl: string): Promise<BackgroundReply> {
    try {
      const url = normalizeUrl(rawUrl);
      const highlights = await db.highlights.where('url').equals(url).toArray();
      highlights.sort((a, b) => a.posSelector.start - b.posSelector.start);
      return { ok: true, highlights };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async function deleteHighlight(id: string): Promise<BackgroundReply> {
    try {
      await db.highlights.delete(id);
      browser.runtime.sendMessage({ type: 'highlightsChanged' }).catch(() => {});
      return { ok: true, id };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async function updateHighlightColor(msg: {
    id: string;
    color: Highlight['color'];
  }): Promise<BackgroundReply> {
    try {
      await db.highlights.update(msg.id, {
        color: msg.color,
        updatedAt: Date.now(),
      });
      browser.runtime.sendMessage({ type: 'highlightsChanged' }).catch(() => {});
      return { ok: true, id: msg.id };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  
  async function updateHighlightNote(msg: {
    id: string;
    note: string;
  }): Promise<BackgroundReply> {
    try {
      await db.highlights.update(msg.id, {
        note: msg.note,
        updatedAt: Date.now(),
      });
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: msg.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function getNotesForUrl(rawUrl: string): Promise<BackgroundReply> {
    try {
      const url = normalizeUrl(rawUrl);
      const notes = await db.notes.where('url').equals(url).toArray();
      notes.sort((a, b) => a.createdAt - b.createdAt);
      return { ok: true, notes };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function createNote(msg: {
    url: string;
    text: string;
  }): Promise<BackgroundReply> {
    try {
      const now = Date.now();
      const note = {
        id: crypto.randomUUID(),
        url: normalizeUrl(msg.url),
        text: msg.text,
        tagIds: [],
        createdAt: now,
        updatedAt: now,
      };
      await db.notes.put(note);
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: note.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function updateNote(msg: {
    id: string;
    text: string;
  }): Promise<BackgroundReply> {
    try {
      await db.notes.update(msg.id, { text: msg.text, updatedAt: Date.now() });
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: msg.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function deleteNote(id: string): Promise<BackgroundReply> {
    try {
      await db.notes.delete(id);
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  
  async function getTagOverview(): Promise<BackgroundReply> {
    try {
      const [highlights, notes, sources] = await Promise.all([
        db.highlights.toArray(),
        db.notes.toArray(),
        db.sources.toArray(),
      ]);
      return { ok: true, highlights, notes, sources };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function exportBackup(): Promise<
    { ok: true; data: unknown; exportedAt: number } | { ok: false; error: string }
  > {
    try {
      const [highlights, notes, tags, sources, folders] = await Promise.all([
        db.highlights.toArray(),
        db.notes.toArray(),
        db.tags.toArray(),
        db.sources.toArray(),
        db.folders.toArray(),
      ]);
      const data = { version: 1, highlights, notes, tags, sources, folders };
      console.log('[highlighter] backup prepared:', highlights.length, 'highlights');
      return { ok: true, data, exportedAt: Date.now() };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  
  async function importBackup(data: {
    version: number;
    highlights: import('../src/types').Highlight[];
    notes: import('../src/types').Note[];
    tags: import('../src/types').Tag[];
    sources: import('../src/types').Source[];
    folders: import('../src/types').Folder[];
  }): Promise<BackgroundReply> {
    try {
      if (!data || typeof data.version !== 'number')
        return { ok: false, error: 'Not a valid highlighter backup file' };
      await db.transaction(
        'rw',
        [db.highlights, db.notes, db.tags, db.sources, db.folders],
        async () => {
          await db.highlights.bulkPut(data.highlights ?? []);
          await db.notes.bulkPut(data.notes ?? []);
          await db.tags.bulkPut(data.tags ?? []);
          await db.sources.bulkPut(data.sources ?? []);
          await db.folders.bulkPut(data.folders ?? []);
        },
      );
      console.log(
        '[highlighter] import done:',
        data.highlights?.length ?? 0, 'highlights,',
        data.notes?.length ?? 0, 'notes',
      );
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: 'imported' };
    } catch (err) {
      console.error('[highlighter] import failed', err);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function getAllTags(): Promise<BackgroundReply> {
    try {
      const tags = await db.tags.toArray();
      tags.sort((a, b) => a.name.localeCompare(b.name));
      return { ok: true, tags };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function createTag(name: string): Promise<BackgroundReply> {
    try {
      const trimmed = name.trim();
      if (!trimmed) return { ok: false, error: 'Empty tag name' };
      const existing = await db.tags.where('name').equals(trimmed).first();
      if (existing) return { ok: true, id: existing.id };
      const tag = { id: crypto.randomUUID(), name: trimmed };
      await db.tags.put(tag);
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: tag.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function deleteTag(id: string): Promise<BackgroundReply> {
    try {
      // remove the tag id from every record that references it
      await db.transaction(
        'rw',
        [db.tags, db.highlights, db.notes],
        async () => {
          await db.tags.delete(id);
          await db.highlights
            .filter((h) => h.tagIds.includes(id))
            .modify((h) => {
              h.tagIds = h.tagIds.filter((t) => t !== id);
            });
          await db.notes
            .filter((n) => n.tagIds.includes(id))
            .modify((n) => {
              n.tagIds = n.tagIds.filter((t) => t !== id);
            });
        },
      );
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function setTags(msg: {
    kind: 'highlight' | 'note';
    id: string;
    tagIds: string[];
  }): Promise<BackgroundReply> {
    try {
      const table = msg.kind === 'highlight' ? db.highlights : db.notes;
      await table.update(msg.id, { tagIds: msg.tagIds, updatedAt: Date.now() });
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: msg.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  async function getLibrary(): Promise<BackgroundReply> {
    try {
      const [sources, folders] = await Promise.all([
        db.sources.toArray(),
        db.folders.toArray(),
      ]);
      folders.sort((a, b) => a.order - b.order);
      sources.sort((a, b) => b.savedAt - a.savedAt);
      return { ok: true, sources, folders };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function createFolder(msg: {
    name: string;
    parentId: string | null;
  }): Promise<BackgroundReply> {
    try {
      const name = msg.name.trim();
      if (!name) return { ok: false, error: 'Empty folder name' };
      const folder = {
        id: crypto.randomUUID(),
        parentId: msg.parentId,
        name,
        order: Date.now(),
      };
      await db.folders.put(folder);
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: folder.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function renameFolder(msg: {
    id: string;
    name: string;
  }): Promise<BackgroundReply> {
    try {
      await db.folders.update(msg.id, { name: msg.name.trim() });
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: msg.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function deleteFolder(id: string): Promise<BackgroundReply> {
    try {
      // Spec rule: deleting a folder NEVER deletes pages or sub-folders —
      // children (folders and sources) are re-parented to root (null).
      await db.transaction('rw', [db.folders, db.sources], async () => {
        await db.folders.delete(id);
        await db.folders.where('parentId').equals(id).modify({ parentId: null });
        await db.sources.where('folderId').equals(id).modify({ folderId: null });
      });
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function moveSource(msg: {
    url: string;
    folderId: string | null;
  }): Promise<BackgroundReply> {
    try {
      await db.sources.update(normalizeUrl(msg.url), { folderId: msg.folderId });
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, id: msg.url };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function importHighlightList(list: ImportListItem[]): Promise<
    | { ok: true; imported: number; skipped: number; failed: number }
    | { ok: false; error: string }
  > {
    try {
      if (!Array.isArray(list) || list.length === 0)
        return { ok: false, error: 'Empty or invalid highlight list' };

      const VALID_COLORS = ['yellow', 'green', 'blue', 'red', 'purple'];
      let imported = 0;
      let skipped = 0;
      let failed = 0;

      for (const item of list) {
        try {
          if (!item?.url || !item?.text) {
            failed++;
            console.warn('[highlighter] import: entry missing url/text');
            continue;
          }
          const url = normalizeUrl(item.url);
          const text = item.text.trim();
          if (!text) {
            failed++;
            continue;
          }

          // ---- duplicate protection: same url + same text already exists?
          const dupes = await db.highlights
            .where('url')
            .equals(url)
            .filter((h) => h.text === text)
            .count();
          if (dupes > 0) {
            skipped++;
            continue;
          }

          const color = VALID_COLORS.includes(item.color ?? '')
            ? (item.color as Highlight['color'])
            : 'yellow';
          const now = Date.now();

          const highlight: Highlight = {
            id: crypto.randomUUID(),
            url,
            color,
            text,
            // SYNTHETIC anchors: position zeros force the M2 quote-fallback;
            // quoteSelector.exact is all the restore pipeline needs.
            posSelector: { start: 0, end: 0 },
            quoteSelector: {
              exact: text,
              prefix: '',
              suffix: '',
            },
            note: item.note || undefined,
            tagIds: [],
            createdAt: now,
            updatedAt: now,
          };
          await db.highlights.put(highlight);

          // ensure a Source record exists for the page (title filled by
          // M1's auto-capture on next visit if absent)
          const existingSource = await db.sources.get(url);
          if (!existingSource) {
            await db.sources.put({
              url,
              title: url, // placeholder; refreshed on next page visit
              folderId: null,
              savedAt: now,
            });
          }

          imported++;
        } catch (err) {
          failed++;
          console.warn('[highlighter] import: entry failed:', item?.url, err);
        }
      }

      console.log(
        `[highlighter] list import done: ${imported} imported, ${skipped} skipped (dupes), ${failed} failed`,
      );
      browser.runtime.sendMessage({ type: 'dataChanged' }).catch(() => {});
      return { ok: true, imported, skipped, failed };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async function getExportBundle(msg: {
    url?: string;
    folderId?: string | null;
    tagId?: string;
  }): Promise<
    | { ok: true; sources: Source[]; highlights: Highlight[]; notes: Note[] }
    | { ok: false; error: string }
  > {
    try {
      let sources: Source[] = [];
      let highlights: Highlight[] = [];
      let notes: Note[] = [];

      if (msg.url) {
        // ---- single page ----
        const url = normalizeUrl(msg.url);
        const src = await db.sources.get(url);
        if (src) sources.push(src);
        highlights = await db.highlights.where('url').equals(url).toArray();
        notes = await db.notes.where('url').equals(url).toArray();
      } else if (msg.folderId !== undefined) {
        // ---- folder scope ('__root__' sentinel = top-level pages) ----
        const wantRoot = msg.folderId === '__root__';
        const all = await db.sources.toArray();
        sources = all.filter((s) =>
          wantRoot ? s.folderId == null : s.folderId === msg.folderId,
        );
        for (const s of sources) {
          highlights.push(
            ...(await db.highlights.where('url').equals(s.url).toArray()),
          );
        }
        const urls = new Set(sources.map((s) => s.url));
        const allNotes = await db.notes.toArray();
        notes = allNotes.filter((n) => urls.has(n.url));
      } else if (msg.tagId) {
        // ---- tag scope ----
        highlights = await db.highlights
          .filter((h) => h.tagIds.includes(msg.tagId!))
          .toArray();
        const urls = new Set(highlights.map((h) => h.url));
        sources = (await db.sources.toArray()).filter((s) => urls.has(s.url));
        const allNotes = await db.notes.toArray();
        notes = allNotes.filter((n) => urls.has(n.url));
      } else {
        // ---- everything ----
        sources = await db.sources.toArray();
        highlights = await db.highlights.toArray();
        notes = await db.notes.toArray();
      }

      return { ok: true, sources, highlights, notes };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  
  function normalizeUrl(raw: string): string {
    const u = new URL(raw);
    u.hash = '';
    return u.toString();
  }

});
