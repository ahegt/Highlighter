/* ============================================================================
 * entrypoints/sidepanel/main.tsx — COMPLETE FILE (v1)
 * Full side panel: Page / Library / Tags / Search tabs, exports, backup.
 * Replace your entire main.tsx with this. Delete old main.ts if present.
 *
 * Requires already in place:
 *   - src/lib/exporters.ts (M5)
 *   - messaging.ts with getExportBundle, getTagOverview, etc.
 *   - index.html <style> blocks from M2–M5
 * ==========================================================================*/

import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  ColorKey,
  Folder,
  Highlight,
  Note,
  Source,
  Tag,
} from '../../src/types';
import {
  highlightsToMarkdown,
  sourceToBibtex,
  sourceToRis,
} from '../../src/lib/exporters';

const COLORS: ColorKey[] = ['yellow', 'green', 'blue', 'red', 'purple'];

/* ==========================================================================
 * MODULE-LEVEL HELPERS
 * ======================================================================== */

async function send<T>(msg: unknown): Promise<T | undefined> {
  try {
    return (await browser.runtime.sendMessage(msg)) as T;
  } catch (err) {
    console.warn('[panel] send failed', err);
    return undefined;
  }
}

async function activeTab(): Promise<browser.Tabs.Tab | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Jump to a highlight: scroll if its page is active, else open new tab. */
async function jumpToHighlight(url: string, id: string) {
  const tab = await activeTab();
  if (!tab?.id) return;
  const norm = (u?: string) => (u ? u.split('#')[0] : '');
  if (norm(tab.url) === norm(url)) {
    browser.tabs.sendMessage(tab.id, { type: 'scrollToHighlight', id }).catch(() => {});
  } else {
    const newTab = await browser.tabs.create({ url, active: true });
    if (newTab?.id != null && newTab.id !== tab.id) {
      const listener = (tabId: number, info: { status?: string }) => {
        if (tabId === newTab.id && info.status === 'complete') {
          browser.tabs.onUpdated.removeListener(listener);
          setTimeout(() => {
            browser.tabs
              .sendMessage(newTab.id!, { type: 'scrollToHighlight', id })
              .catch(() => {});
          }, 400);
        }
      };
      browser.tabs.onUpdated.addListener(listener);
    }
  }
}

/* ------------------------- export helpers ------------------------------- */

async function exportBundle(scope: {
  url?: string;
  folderId?: string | '__root__';
  tagId?: string;
}): Promise<{
  ok: boolean;
  sources: Source[];
  highlights: Highlight[];
  notes: Note[];
}> {
  const reply = await send<{
    ok: boolean;
    sources?: Source[];
    highlights?: Highlight[];
    notes?: Note[];
    error?: string;
  }>({ type: 'getExportBundle', ...scope });
  if (!reply?.ok) return { ok: false, sources: [], highlights: [], notes: [] };
  return {
    ok: true,
    sources: reply.sources ?? [],
    highlights: reply.highlights ?? [],
    notes: reply.notes ?? [],
  };
}

function tagNamesFor(tags: Tag[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of tags) m.set(t.id, t.name);
  return m;
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Multi-source serialization: one concatenated .bib/.ris */
function serialize(
  kind: 'md' | 'bib' | 'ris',
  sources: Source[],
  highlights: Highlight[],
  notes: Note[],
  tags: Tag[],
): string {
  const names = tagNamesFor(tags);

  if (kind === 'bib' || kind === 'ris') {
    const out: string[] = [];
    for (const s of sources) {
      const hs = highlights
        .filter((h) => h.url === s.url)
        .sort((a, b) => a.posSelector.start - b.posSelector.start)
        .map((h) => ({
          ...h,
          tagNames: h.tagIds.map((id) => names.get(id)).filter(Boolean) as string[],
        }));
      out.push(kind === 'bib' ? sourceToBibtex(s, hs) : sourceToRis(s, hs));
      if (kind === 'ris') out.push(''); // RIS records separated by blank line
    }
    return out.join('\n');
  }

  // Markdown: one doc per source, separated by rules; notes filtered per url
  const docs: string[] = [];
  for (const s of sources) {
    docs.push(
      highlightsToMarkdown(
        s,
        highlights
          .filter((h) => h.url === s.url)
          .sort((a, b) => a.posSelector.start - b.posSelector.start),
        notes.filter((n) => n.url === s.url),
      ),
    );
  }
  return docs.join('\n\n---\n\n');
}

/** safe filename stem from title/url */
function stemFor(s: Source): string {
  const t = (s.title || s.url).replace(/[^a-zA-Z0-9 _-]/g, '').trim();
  return t.slice(0, 60) || 'highlighter-export';
}

/** bold the matched part of a search hit */
function highlightSnippet(text: string, needle: string) {
  const i = text.toLowerCase().indexOf(needle);
  if (i === -1) return text;
  return (
    <>
      {text.slice(0, i)}
      <b className="hit">{text.slice(i, i + needle.length)}</b>
      {text.slice(i + needle.length)}
    </>
  );
}

/* ==========================================================================
 * PAGE VIEW
 * ======================================================================== */

interface TagTarget {
  kind: 'highlight' | 'note';
  id: string;
  current: string[];
}

function PageView({
  onBackup,
  onRestore,
}: {
  onBackup: () => void;
  onRestore: (f: File) => void;
}) {
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [editingHl, setEditingHl] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState('');
  const [tagTarget, setTagTarget] = useState<TagTarget | null>(null);
  const [newTagName, setNewTagName] = useState('');
  const [filterTag, setFilterTag] = useState<string | null>(null);
  const [colorFilter, setColorFilter] = useState<string | null>(null);

  async function refresh() {
    const tab = await activeTab();
    const url = tab?.url ?? null;
    setPageUrl(url);
    if (!url || !/^https?:/.test(url)) {
      setHighlights([]);
      setNotes([]);
      return;
    }
    const [hlReply, noteReply, tagReply] = await Promise.all([
      send<{ ok: boolean; highlights?: Highlight[] }>({ type: 'getHighlightsForUrl', url }),
      send<{ ok: boolean; notes?: Note[] }>({ type: 'getNotesForUrl', url }),
      send<{ ok: boolean; tags?: Tag[] }>({ type: 'getAllTags' }),
    ]);
    setHighlights(hlReply?.ok && hlReply.highlights ? hlReply.highlights : []);
    setNotes(noteReply?.ok && noteReply.notes ? noteReply.notes : []);
    setTags(tagReply?.ok && tagReply.tags ? tagReply.tags : []);
  }

  useEffect(() => {
    void refresh();
    const listener = (msg: { type?: string }) => {
      if (msg?.type === 'dataChanged' || msg?.type === 'highlightsChanged') void refresh();
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  }, []);

  const tagById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const visibleHighlights = useMemo(() => {
    let hs = filterTag ? highlights.filter((h) => h.tagIds.includes(filterTag)) : highlights;
    if (colorFilter) hs = hs.filter((h) => h.color === colorFilter);
    return hs;
  }, [highlights, filterTag, colorFilter]);

  const visibleNotes = useMemo(
    () => (filterTag ? notes.filter((n) => n.tagIds.includes(filterTag)) : notes),
    [notes, filterTag],
  );

  /* ---------- highlight actions ---------- */

  async function onDelete(hl: Highlight) {
    await send({ type: 'deleteHighlight', id: hl.id });
    const tab = await activeTab();
    if (tab?.id != null)
      browser.tabs.sendMessage(tab.id, { type: 'removeHighlightDom', id: hl.id });
  }

  async function onRecolor(hl: Highlight, color: ColorKey) {
    await send({ type: 'updateHighlightColor', id: hl.id, color });
    const tab = await activeTab();
    if (tab?.id != null)
      browser.tabs.sendMessage(tab.id, { type: 'recolorHighlight', id: hl.id, color });
  }

  async function onJump(hl: Highlight) {
    if (pageUrl) void jumpToHighlight(pageUrl, hl.id);
  }

  async function onSaveHighlightNote(hl: Highlight) {
    await send({ type: 'updateHighlightNote', id: hl.id, note: editingNoteText });
    setEditingHl(null);
    setEditingNoteText('');
  }

  /* ---------- page-note actions ---------- */

  async function onAddNote() {
    if (!pageUrl || !noteDraft.trim()) return;
    await send({ type: 'createNote', url: pageUrl, text: noteDraft.trim() });
    setNoteDraft('');
  }

  async function onSaveNote(n: Note) {
    if (!editingNoteText.trim()) return;
    await send({ type: 'updateNote', id: n.id, text: editingNoteText.trim() });
    setEditingHl(null);
    setEditingNoteText('');
  }

  async function onDeleteNote(n: Note) {
    await send({ type: 'deleteNote', id: n.id });
  }

  /* ---------- tag actions ---------- */

  async function toggleTagOnTarget(tagId: string) {
    if (!tagTarget) return;
    const next = tagTarget.current.includes(tagId)
      ? tagTarget.current.filter((t) => t !== tagId)
      : [...tagTarget.current, tagId];
    setTagTarget({ ...tagTarget, current: next });
    await send({ type: 'setTags', kind: tagTarget.kind, id: tagTarget.id, tagIds: next });
  }

  async function onCreateTag() {
    if (!newTagName.trim()) return;
    const reply = await send<{ ok: boolean; id?: string }>({
      type: 'createTag',
      name: newTagName.trim(),
    });
    if (reply?.ok && reply.id) {
      if (tagTarget) await toggleTagOnTarget(reply.id);
      setNewTagName('');
    }
  }

  async function onDeleteTag(t: Tag) {
    if (!confirm(`Delete tag "${t.name}"? It will be removed from all items.`)) return;
    await send({ type: 'deleteTag', id: t.id });
    if (filterTag === t.id) setFilterTag(null);
  }

  /* ---------- exports ---------- */

  async function onExportMarkdown(url: string) {
    const b = await exportBundle({ url });
    if (!b.ok || b.sources.length === 0) return alert('Nothing to export for this page.');
    const md = serialize('md', b.sources, b.highlights, b.notes, tags);
    await navigator.clipboard.writeText(md);
    alert('Markdown copied to clipboard ✓');
  }

  async function onExportBib(url: string, ris: boolean) {
    const b = await exportBundle({ url });
    if (!b.ok || b.sources.length === 0) return alert('Nothing to export for this page.');
    const txt = ris
      ? serialize('ris', b.sources, b.highlights, b.notes, tags)
      : serialize('bib', b.sources, b.highlights, b.notes, tags);
    const s = b.sources[0];
    downloadText(`${stemFor(s)}.${ris ? 'ris' : 'bib'}`, txt);
  }

  /* ---------- render ---------- */

  if (!pageUrl || !/^https?:/.test(pageUrl))
    return <p className="muted">Open a website to see its highlights and notes.</p>;

  return (
    <>
      <header>
        <h1>Highlights</h1>
        <span className="count">{visibleHighlights.length}</span>
        <button className="backup" onClick={onBackup}>⭳ Backup</button>
        <label className="backup" style={{ cursor: 'pointer' }}
              title="Restore from a backup JSON or import a highlight list">
          ⭱ Restore
          <input
            type="file"
            accept="application/json,.json"
            style="display:none"
            onChange={(e) => {
              const el = e.target as HTMLInputElement;
              const f = el.files?.[0];
              if (f) onRestore(f);
              el.value = '';
            }}
          />
        </label>
      </header>

      <div className="export-row">
        <button className="backup" onClick={() => void onExportMarkdown(pageUrl)}>
          📋 Copy Markdown
        </button>
        <button className="backup" onClick={() => void onExportBib(pageUrl, false)}>
          ⬇ .bib
        </button>
        <button className="backup" onClick={() => void onExportBib(pageUrl, true)}>
          ⬇ .ris
        </button>
      </div>

      {tags.length > 0 && (
        <div className="tag-filter">
          <button
            className={`chip${filterTag === null ? ' chip-on' : ''}`}
            onClick={() => setFilterTag(null)}
          >
            All
          </button>
          {tags.map((t) => (
            <button
              key={t.id}
              className={`chip${filterTag === t.id ? ' chip-on' : ''}`}
              title="Double-click to delete this tag everywhere"
              onClick={() => setFilterTag(filterTag === t.id ? null : t.id)}
              onDblClick={() => void onDeleteTag(t)}
            >
              #{t.name}
            </button>
          ))}
        </div>
      )}

      <div className="color-filter">
        <button
          className={`dot dot-lg${colorFilter === null ? ' dot-lg-on' : ''}`}
          style={{ background: '#999' }}
          title="All colors"
          onClick={() => setColorFilter(null)}
        />
        {COLORS.map((c) => (
          <button
            key={c}
            className={`dot dot-lg dot-${c}${colorFilter === c ? ' dot-lg-on' : ''}`}
            title={`Only ${c}`}
            onClick={() => setColorFilter(colorFilter === c ? null : c)}
          />
        ))}
      </div>

      {visibleHighlights.length === 0 && (
        <p className="muted">
          {filterTag
            ? 'No highlights with this tag here.'
            : 'No highlights yet — select text and pick a color.'}
        </p>
      )}

      <ul className="list">
        {visibleHighlights.map((hl) => (
          <li key={hl.id}>
            <div className="row">
              <button className={`dot dot-${hl.color}`} onClick={() => void onJump(hl)} />
              <blockquote onClick={() => void onJump(hl)}>{hl.text}</blockquote>
            </div>

            <div className="item-tags">
              {hl.tagIds.map((tid) => (
                <span key={tid} className="chip chip-static">
                  #{tagById.get(tid)?.name ?? '?'}
                </span>
              ))}
              <button
                className="chip-add"
                onClick={() =>
                  setTagTarget(
                    tagTarget?.id === hl.id
                      ? null
                      : { kind: 'highlight', id: hl.id, current: hl.tagIds },
                  )
                }
              >
                +
              </button>
            </div>

            {tagTarget?.id === hl.id && (
              <div className="tag-picker">
                {tags.map((t) => (
                  <button
                    key={t.id}
                    className={`chip${tagTarget.current.includes(t.id) ? ' chip-on' : ''}`}
                    onClick={() => void toggleTagOnTarget(t.id)}
                  >
                    #{t.name}
                  </button>
                ))}
                <input
                  placeholder="new tag…"
                  value={newTagName}
                  onInput={(e) => setNewTagName((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if ((e as KeyboardEvent).key === 'Enter') void onCreateTag();
                  }}
                />
                <button className="chip-add" onClick={() => setTagTarget(null)}>
                  done
                </button>
              </div>
            )}

            {hl.note && editingHl !== hl.id && (
              <p
                className="note-display"
                onClick={() => {
                  setEditingHl(hl.id);
                  setEditingNoteText(hl.note ?? '');
                }}
              >
                📝 {hl.note}
              </p>
            )}

            {editingHl === hl.id ? (
              <div className="note-edit">
                <textarea
                  value={editingNoteText}
                  placeholder="Note for this highlight…"
                  onInput={(e) => setEditingNoteText((e.target as HTMLTextAreaElement).value)}
                />
                <div className="note-edit-actions">
                  <button className="save" onClick={() => void onSaveHighlightNote(hl)}>
                    Save
                  </button>
                  <button
                    className="cancel"
                    onClick={() => {
                      setEditingHl(null);
                      setEditingNoteText('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : !hl.note ? (
              <button
                className="add-note"
                onClick={() => {
                  setEditingHl(hl.id);
                  setEditingNoteText('');
                }}
              >
                + note
              </button>
            ) : null}

            <div className="actions">
              {COLORS.map((c) => (
                <button
                  key={c}
                  className={`mini mini-${c}${c === hl.color ? ' active' : ''}`}
                  title={`Recolor to ${c}`}
                  onClick={() => void onRecolor(hl, c)}
                />
              ))}
              <button className="del" title="Delete" onClick={() => void onDelete(hl)}>
                ✕
              </button>
            </div>
          </li>
        ))}
      </ul>

      <h2>Page notes</h2>
      <div className="new-note">
        <textarea
          value={noteDraft}
          placeholder="Write a standalone note about this page…"
          onInput={(e) => setNoteDraft((e.target as HTMLTextAreaElement).value)}
        />
        <button className="save" disabled={!noteDraft.trim()} onClick={() => void onAddNote()}>
          Add note
        </button>
      </div>

      {visibleNotes.map((n) => (
        <div className="page-note" key={n.id}>
          {editingHl === `note-${n.id}` ? (
            <div className="note-edit">
              <textarea
                autoFocus
                value={editingNoteText}
                onInput={(e) => setEditingNoteText((e.target as HTMLTextAreaElement).value)}
              />
              <div className="note-edit-actions">
                <button className="save" onClick={() => void onSaveNote(n)}>Save</button>
                <button
                  className="cancel"
                  onClick={() => {
                    setEditingHl(null);
                    setEditingNoteText('');
                  }}
                >
                  Cancel
                </button>
                <button className="del" onClick={() => void onDeleteNote(n)}>Delete</button>
              </div>
            </div>
          ) : (
            <>
              <p
                className="note-body"
                onClick={() => {
                  setEditingHl(`note-${n.id}`);
                  setEditingNoteText(n.text);
                }}
              >
                {n.text}
              </p>
              <div className="item-tags">
                {n.tagIds.map((tid) => (
                  <span key={tid} className="chip chip-static">
                    #{tagById.get(tid)?.name ?? '?'}
                  </span>
                ))}
                <button
                  className="chip-add"
                  onClick={() =>
                    setTagTarget(
                      tagTarget?.id === n.id
                        ? null
                        : { kind: 'note', id: n.id, current: n.tagIds },
                    )
                  }
                >
                  +
                </button>
              </div>
              <button className="del note-del" title="Delete note" onClick={() => void onDeleteNote(n)}>
                ✕
              </button>
            </>
          )}
        </div>
      ))}
    </>
  );
}

/* ==========================================================================
 * LIBRARY VIEW (folders + saved pages)
 * ======================================================================== */

interface FolderNodeProps {
  f: Folder;
  childrenOf: Map<string, Folder[]>;
  sources: Source[];
  flatFolders: Array<{ f: Folder; depth: number }>;
  expanded: Set<string>;
  toggleExpand: (id: string) => void;
  subDraft: { parent: string; text: string } | null;
  setSubDraft: (d: { parent: string; text: string } | null) => void;
  renamingId: string | null;
  setRenamingId: (id: string | null) => void;
  renameText: string;
  setRenameText: (t: string) => void;
  onCreateSubfolder: (parentId: string, name: string) => void;
  onDeleteFolder: (f: Folder) => void;
  onMove: (src: Source, folderId: string | null) => void;
  onExportMd: (folderId: string) => void;
  onExportBib: (folderId: string) => void;
}

function FolderNode(p: FolderNodeProps) {
  const kids = p.childrenOf.get(p.f.id) ?? [];
  const pages = p.sources.filter((s) => s.folderId === p.f.id);
  const isOpen = p.expanded.has(p.f.id);
  const renaming = p.renamingId === p.f.id;

  const renameInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming) renameInputRef.current?.focus();
  }, [renaming]);

  return (
    <div className="folder-node">
      <div className="folder-row">
        <button className="twisty" onClick={() => p.toggleExpand(p.f.id)}>
          {isOpen ? '▾' : '▸'}
        </button>
        {renaming ? (
          <input
            ref={renameInputRef}
            className="rename-inline-input"
            value={p.renameText}
            onInput={(e) => p.setRenameText((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              const ke = e as KeyboardEvent;
              if (ke.key === 'Enter') {
                const name = p.renameText.trim();
                if (name)
                  void send({ type: 'renameFolder', id: p.f.id, name }).then(() =>
                    p.setRenamingId(null),
                  );
              } else if (ke.key === 'Escape') {
                p.setRenamingId(null);
              }
            }}
          />
        ) : (
          <span className="folder-name">
            📁 {p.f.name} ({kids.length + pages.length})
          </span>
        )}
        {!renaming && (
          <button
            className="fold-act"
            title="Rename folder"
            onClick={() => {
              p.setRenamingId(p.f.id);
              p.setRenameText(p.f.name);
            }}
          >
            ✎
          </button>
        )}
        <button
          className="fold-act"
          title="Copy folder as Markdown"
          onClick={() => p.onExportMd(p.f.id)}
        >
          📋
        </button>
        <button
          className="fold-act"
          title="Export folder as BibTeX"
          onClick={() => p.onExportBib(p.f.id)}
        >
          ⬇
        </button>
        <button className="del" title="Delete folder" onClick={() => p.onDeleteFolder(p.f)}>
          ✕
        </button>
      </div>

      {isOpen && (
        <div className="folder-children">
          {pages.map((s) => (
            <div className="source-row" key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer" className="source-title">
                {s.title}
                <span className="source-host">{new URL(s.url).hostname}</span>
              </a>
              <select
                className="move-select"
                value={s.folderId ?? ''}
                onChange={(e) => p.onMove(s, (e.target as HTMLSelectElement).value || null)}
              >
                <option value="">— top level —</option>
                {p.flatFolders.map(({ f: ff, depth }) => (
                  <option key={ff.id} value={ff.id}>
                    {' '.repeat(depth * 2)}📁 {ff.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {kids.map((k) => (
            <FolderNode key={k.id} {...p} f={k} />
          ))}
          <div className="new-folder-inline">
            <input
              placeholder="new subfolder…"
              value={p.subDraft?.parent === p.f.id ? p.subDraft.text : ''}
              onInput={(e) =>
                p.setSubDraft({ parent: p.f.id, text: (e.target as HTMLInputElement).value })
              }
              onKeyDown={(e) => {
                if ((e as KeyboardEvent).key === 'Enter') {
                  const name = p.subDraft?.text.trim();
                  if (name) p.onCreateSubfolder(p.f.id, name);
                }
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function LibraryView() {
  const [sources, setSources] = useState<Source[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [newFolderName, setNewFolderName] = useState('');
  const [subDraft, setSubDraft] = useState<{ parent: string; text: string } | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  async function refresh() {
    const [libReply, tagReply] = await Promise.all([
      send<{ ok: boolean; sources?: Source[]; folders?: Folder[] }>({ type: 'getLibrary' }),
      send<{ ok: boolean; tags?: Tag[] }>({ type: 'getAllTags' }),
    ]);
    if (libReply?.ok && libReply.sources && libReply.folders) {
      setSources(libReply.sources);
      setFolders(libReply.folders);
    }
    setTags(tagReply?.ok && tagReply.tags ? tagReply.tags : []);
  }

  useEffect(() => {
    void refresh();
    const listener = (msg: { type?: string }) => {
      if (msg?.type === 'dataChanged' || msg?.type === 'highlightsChanged') void refresh();
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  }, []);

  const childrenOf = useMemo(() => {
    const m = new Map<string, Folder[]>();
    for (const f of folders) {
      const key = f.parentId ?? '__root__';
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(f);
    }
    return m;
  }, [folders]);

  const roots = childrenOf.get('__root__') ?? [];
  const rootSources = sources.filter((s) => s.folderId == null);

  const flatFolders = useMemo(() => {
    const out: Array<{ f: Folder; depth: number }> = [];
    const walk = (parent: string | null, depth: number) => {
      for (const f of childrenOf.get(parent ?? '__root__') ?? []) {
        out.push({ f, depth });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [childrenOf]);

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function onCreateSubfolder(parentId: string, name: string) {
    await send({ type: 'createFolder', name, parentId });
    setSubDraft(null);
    setExpanded((prev) => new Set(prev).add(parentId));
  }

  async function onDeleteFolder(f: Folder) {
    if (
      !confirm(
        `Delete folder "${f.name}"? Pages and sub-folders move to the top level — nothing is deleted.`,
      )
    )
      return;
    await send({ type: 'deleteFolder', id: f.id });
  }

  async function onMove(src: Source, folderId: string | null) {
    await send({ type: 'moveSource', url: src.url, folderId });
  }

  async function onCreateRootFolder() {
    if (!newFolderName.trim()) return;
    await send({ type: 'createFolder', name: newFolderName.trim(), parentId: null });
    setNewFolderName('');
  }

  /* ---------- folder exports ---------- */

  async function exportFolderMd(folderId: string | '__root__') {
    const b = await exportBundle({ folderId });
    if (!b.ok || b.sources.length === 0) return alert('Nothing to export here yet.');
    const md = serialize('md', b.sources, b.highlights, b.notes, tags);
    await navigator.clipboard.writeText(md);
    alert('Markdown copied ✓');
  }

  async function exportFolderBib(folderId: string | '__root__') {
    const b = await exportBundle({ folderId });
    if (!b.ok || b.sources.length === 0) return alert('Nothing to export here yet.');
    const name = folderId === '__root__' ? 'top-level' : folderId.slice(0, 6);
    downloadText(`folder-${name}.bib`, serialize('bib', b.sources, b.highlights, b.notes, tags));
  }

  const nodeProps = {
    childrenOf,
    sources,
    flatFolders,
    expanded,
    toggleExpand,
    subDraft,
    setSubDraft,
    renamingId,
    setRenamingId,
    renameText,
    setRenameText,
    onCreateSubfolder: (pid: string, n: string) => void onCreateSubfolder(pid, n),
    onDeleteFolder: (f: Folder) => void onDeleteFolder(f),
    onMove: (s: Source, fid: string | null) => void onMove(s, fid),
    onExportMd: (fid: string) => void exportFolderMd(fid),
    onExportBib: (fid: string) => void exportFolderBib(fid),
  };

  return (
    <>
      <header>
        <h1>Library</h1>
        <span className="count">{sources.length} pages</span>
      </header>

      <div className="new-folder">
        <input
          placeholder="New folder…"
          value={newFolderName}
          onInput={(e) => setNewFolderName((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if ((e as KeyboardEvent).key === 'Enter') void onCreateRootFolder();
          }}
        />
      </div>

      {sources.length === 0 && (
        <p className="muted">
          Pages appear here automatically once you highlight something on them.
        </p>
      )}

      {roots.map((f) => (
        <FolderNode key={f.id} f={f} {...nodeProps} />
      ))}

      <div className="toplevel-head">
        <h2 className="loose">Top level pages</h2>
        <button
          className="fold-act"
          title="Copy all top-level pages as Markdown"
          onClick={() => void exportFolderMd('__root__')}
        >
          📋
        </button>
        <button
          className="fold-act"
          title="Export all top-level pages as BibTeX"
          onClick={() => void exportFolderBib('__root__')}
        >
          ⬇
        </button>
      </div>
      {rootSources.map((s) => (
        <div className="source-row" key={s.url}>
          <a href={s.url} target="_blank" rel="noreferrer" className="source-title">
            {s.title}
            <span className="source-host">{new URL(s.url).hostname}</span>
          </a>
          <select
            className="move-select"
            value={s.folderId ?? ''}
            onChange={(e) => void onMove(s, (e.target as HTMLSelectElement).value || null)}
          >
            <option value="">— top level —</option>
            {flatFolders.map(({ f: ff, depth }) => (
              <option key={ff.id} value={ff.id}>
                {' '.repeat(depth * 2)}📁 {ff.name}
              </option>
            ))}
          </select>
        </div>
      ))}
    </>
  );
}

/* ==========================================================================
 * TAG VIEW (cross-page tag browser + per-tag export)
 * ======================================================================== */

function TagView() {
  const [tags, setTags] = useState<Tag[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [activeTag, setActiveTag] = useState<string | null>(null);

  async function refresh() {
    const [tagReply, overview] = await Promise.all([
      send<{ ok: boolean; tags?: Tag[] }>({ type: 'getAllTags' }),
      send<{
        ok: boolean;
        highlights?: Highlight[];
        notes?: Note[];
        sources?: Source[];
      }>({ type: 'getTagOverview' }),
    ]);
    setTags(tagReply?.ok && tagReply.tags ? tagReply.tags : []);
    setHighlights(overview?.ok && overview.highlights ? overview.highlights : []);
    setNotes(overview?.ok && overview.notes ? overview.notes : []);
    setSources(overview?.ok && overview.sources ? overview.sources : []);
  }

  useEffect(() => {
    void refresh();
    const listener = (msg: { type?: string }) => {
      if (msg?.type === 'dataChanged' || msg?.type === 'highlightsChanged') void refresh();
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  }, []);

  const tagById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const sourceByUrl = useMemo(() => {
    const m = new Map<string, Source>();
    for (const s of sources) m.set(s.url, s);
    return m;
  }, [sources]);

  const tagCounts = useMemo(() => {
    const m = new Map<string, number>();
    const bump = (ids: string[]) => {
      for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
    };
    for (const h of highlights) bump(h.tagIds);
    for (const n of notes) bump(n.tagIds);
    return m;
  }, [highlights, notes]);

  const pageGroups = useMemo(() => {
    if (!activeTag) return [];
    type Item = { kind: 'highlight'; hl: Highlight } | { kind: 'note'; n: Note };
    const groups = new Map<string, { url: string; title: string; items: Item[] }>();
    const push = (url: string, item: Item) => {
      if (!groups.has(url)) {
        const src = sourceByUrl.get(url);
        groups.set(url, { url, title: src?.title ?? url, items: [] });
      }
      groups.get(url)!.items.push(item);
    };
    for (const h of highlights)
      if (h.tagIds.includes(activeTag)) push(h.url, { kind: 'highlight', hl: h });
    for (const n of notes)
      if (n.tagIds.includes(activeTag)) push(n.url, { kind: 'note', n });
    return [...groups.values()];
  }, [activeTag, highlights, notes, sourceByUrl]);

  async function onExportTag(kind: 'md' | 'bib' | 'ris') {
    if (!activeTag) return;
    const b = await exportBundle({ tagId: activeTag });
    if (!b.ok || b.sources.length === 0) return alert('Nothing tagged yet.');
    const txt = serialize(kind, b.sources, b.highlights, b.notes, tags);
    if (kind === 'md') {
      await navigator.clipboard.writeText(txt);
      alert('Markdown copied ✓');
    } else {
      const tagName = tagById.get(activeTag)?.name ?? 'tag';
      downloadText(`tag-${tagName}.${kind}`, txt);
    }
  }

  return (
    <>
      <header>
        <h1>Tags</h1>
        <span className="count">{tags.length}</span>
      </header>

      {tags.length === 0 && (
        <p className="muted">No tags yet — tag highlights from the Page tab ("+" button).</p>
      )}

      <div className="tag-cloud">
        {tags.map((t) => (
          <button
            key={t.id}
            className={`chip${activeTag === t.id ? ' chip-on' : ''}`}
            onClick={() => setActiveTag(activeTag === t.id ? null : t.id)}
          >
            #{t.name} <span className="chip-count">{tagCounts.get(t.id) ?? 0}</span>
          </button>
        ))}
      </div>

      {activeTag && pageGroups.length === 0 && (
        <p className="muted">Nothing carries this tag yet.</p>
      )}

      {activeTag && pageGroups.length > 0 && (
        <>
          <p className="result-summary">
            {tagCounts.get(activeTag) ?? 0} item(s) tagged #
            {tagById.get(activeTag)?.name} across {pageGroups.length} page(s):
          </p>
          <div className="export-row">
            <button className="backup" onClick={() => void onExportTag('md')}>📋 Markdown</button>
            <button className="backup" onClick={() => void onExportTag('bib')}>⬇ .bib</button>
            <button className="backup" onClick={() => void onExportTag('ris')}>⬇ .ris</button>
          </div>
        </>
      )}

      {activeTag &&
        pageGroups.map((g) => (
          <div className="tag-page-group" key={g.url}>
            <div className="tag-page-title">
              <a href={g.url} target="_blank" rel="noreferrer" title={g.url}>
                {g.title}
              </a>
            </div>
            {g.items.map((item) =>
              item.kind === 'highlight' ? (
                <div
                  className="tag-item tag-clickable"
                  key={item.hl.id}
                  onClick={() => void jumpToHighlight(item.hl.url, item.hl.id)}
                >
                  <span className={`dot dot-${item.hl.color}`} />
                  <span className="tag-item-text">
                    {item.hl.text}
                    {item.hl.note && (
                      <span className="tag-item-note">📝 {item.hl.note}</span>
                    )}
                  </span>
                </div>
              ) : (
                <div className="tag-item" key={item.n.id}>
                  <span className="dot dot-purple" style={{ opacity: 0.5 }} />
                  <span className="tag-item-text">
                    <em>{item.n.text}</em>
                    <span className="tag-item-kind">page note</span>
                  </span>
                </div>
              ),
            )}
          </div>
        ))}
    </>
  );
}

/* ==========================================================================
 * SEARCH VIEW
 * ======================================================================== */

function SearchView() {
  const [q, setQ] = useState('');
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [sources, setSources] = useState<Source[]>([]);

  async function refresh() {
    const overview = await send<{
      ok: boolean;
      highlights?: Highlight[];
      notes?: Note[];
      sources?: Source[];
    }>({ type: 'getTagOverview' });
    setHighlights(overview?.ok && overview.highlights ? overview.highlights : []);
    setNotes(overview?.ok && overview.notes ? overview.notes : []);
    setSources(overview?.ok && overview.sources ? overview.sources : []);
  }

  useEffect(() => {
    void refresh();
    const listener = (msg: { type?: string }) => {
      if (msg?.type === 'dataChanged' || msg?.type === 'highlightsChanged') void refresh();
    };
    browser.runtime.onMessage.addListener(listener);
    return () => browser.runtime.onMessage.removeListener(listener);
  }, []);

  const sourceByUrl = useMemo(() => {
    const m = new Map<string, Source>();
    for (const s of sources) m.set(s.url, s);
    return m;
  }, [sources]);

  const needle = q.trim().toLowerCase();

  type Item = { kind: 'highlight'; hl: Highlight } | { kind: 'note'; n: Note };

  const results = useMemo(() => {
    if (!needle) return [];
    const groups = new Map<string, { url: string; title: string; items: Item[] }>();
    const push = (url: string, item: Item) => {
      if (!groups.has(url)) {
        const src = sourceByUrl.get(url);
        groups.set(url, { url, title: src?.title ?? url, items: [] });
      }
      groups.get(url)!.items.push(item);
    };
    for (const h of highlights)
      if (
        h.text.toLowerCase().includes(needle) ||
        (h.note ?? '').toLowerCase().includes(needle)
      )
        push(h.url, { kind: 'highlight', hl: h });
    for (const n of notes)
      if (n.text.toLowerCase().includes(needle)) push(n.url, { kind: 'note', n });
    return [...groups.values()];
  }, [needle, highlights, notes, sourceByUrl]);

  const resultCount = results.reduce((acc, g) => acc + g.items.length, 0);

  return (
    <>
      <header>
        <h1>Search</h1>
        <span className="count">{needle ? resultCount : ''}</span>
      </header>

      <input
        className="search-input"
        placeholder="Search all highlights and notes…"
        value={q}
        onInput={(e) => setQ((e.target as HTMLInputElement).value)}
        autoFocus
      />

      {!needle && (
        <p className="muted">
          Type to search every highlight and page note, on every saved page.
        </p>
      )}
      {needle && results.length === 0 && <p className="muted">No matches for "{q}".</p>}

      {results.map((g) => (
        <div className="tag-page-group" key={g.url}>
          <div className="tag-page-title">
            <a href={g.url} target="_blank" rel="noreferrer" title={g.url}>
              {g.title}
            </a>
          </div>
          {g.items.map((item) =>
            item.kind === 'highlight' ? (
              <div
                className="tag-item tag-clickable"
                key={item.hl.id}
                onClick={() => void jumpToHighlight(item.hl.url, item.hl.id)}
              >
                <span className={`dot dot-${item.hl.color}`} />
                <span className="tag-item-text">
                  {highlightSnippet(item.hl.text, needle)}
                  {item.hl.note && (
                    <span className="tag-item-note">
                      📝 {highlightSnippet(item.hl.note, needle)}
                    </span>
                  )}
                </span>
              </div>
            ) : (
              <div className="tag-item" key={item.n.id}>
                <span className="dot dot-purple" style={{ opacity: 0.5 }} />
                <span className="tag-item-text">
                  <em>{highlightSnippet(item.n.text, needle)}</em>
                  <span className="tag-item-kind">page note</span>
                </span>
              </div>
            ),
          )}
        </div>
      ))}
    </>
  );
}

/* ==========================================================================
 * APP SHELL (tabs + backup/restore)
 * ======================================================================== */

function App() {
  const [view, setView] = useState<'page' | 'library' | 'tags' | 'search'>('page');

  async function onBackup() {
    const reply = await send<{ ok: boolean; data?: unknown; exportedAt?: number }>({
      type: 'exportBackup',
    });
    if (!reply?.ok || !reply.data) return alert('Backup failed — see service worker console.');
    const blob = new Blob([JSON.stringify(reply.data, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const filename = `backup/highlighter-backup-${new Date(reply.exportedAt as number)
      .toISOString()
      .slice(0, 10)}.json`;
    await browser.downloads.download({ url, filename, saveAs: false });
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function onRestore(file: File) {
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      alert('Could not read that file — is it a highlighter JSON export?');
      return;
    }

    // shape detection: array → highlight list; object with version → backup
    if (Array.isArray(data)) {
      const list = data as Array<{ url?: string; text?: string }>;
      const badEntries = list.filter((e) => !e?.url || !e?.text).length;
      const go =
        badEntries === 0 ||
        confirm(
          `${badEntries} entrie(s) missing url/text will be ignored. Import the rest?`,
        );
      if (!go) return;
      const reply = await send<{
        ok: boolean;
        imported?: number;
        skipped?: number;
        failed?: number;
        error?: string;
      }>({ type: 'importHighlightList', list });
      alert(
        reply?.ok
          ? `Imported ${reply.imported}, skipped ${reply.skipped} duplicates, ${reply.failed} failed. Visit the pages to see highlights repaint.`
          : `Import failed: ${reply?.error}`,
      );
    } else {
      const reply = await send<{ ok: boolean; error?: string }>({
        type: 'importBackup',
        data,
      });
      alert(reply?.ok ? 'Restored ✓' : `Restore failed: ${reply?.error}`);
    }
  }

  
  return (
    <>
      <nav className="tabs">
        <button className={view === 'page' ? 'tab tab-on' : 'tab'} onClick={() => setView('page')}>
          Page
        </button>
        <button
          className={view === 'library' ? 'tab tab-on' : 'tab'}
          onClick={() => setView('library')}
        >
          Library
        </button>
        <button className={view === 'tags' ? 'tab tab-on' : 'tab'} onClick={() => setView('tags')}>
          Tags
        </button>
        <button
          className={view === 'search' ? 'tab tab-on' : 'tab'}
          onClick={() => setView('search')}
        >
          Search
        </button>
      </nav>
      {view === 'page' ? (
        <PageView onBackup={() => void onBackup()} onRestore={(f) => void onRestore(f)} />
      ) : view === 'library' ? (
        <LibraryView />
      ) : view === 'tags' ? (
        <TagView />
      ) : (
        <SearchView />
      )}
    </>
  );
}

render(<App />, document.getElementById('root')!);
