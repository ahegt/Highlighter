# Highlighter

A local-first web highlighter: highlight text on any page, attach notes, organize with tags and folders, and export everything to Obsidian, Zotero, Paperpile, or any Markdown-friendly app. All data lives in your browser's IndexedDB, no accounts, no servers, no telemetry, nothing ever leaves your machine.

**Platform:** Brave / Chrome (Chromium, Manifest V3)    
**Stack:** TypeScript, WXT, Preact, Dexie (IndexedDB)    
**Exports:** Markdown/BibTeX/RIS 	  
**Storage:** 100% local, single database owned by the background service worker       

## Specifications
| Feature | Notes |
|---|---|
| Website highlighting | 5 Colors floating toolbar on selection or right-click context menu (last-used color) |
| Restore on reload | highlights are re-anchored on every page load using dual position/quote selectors, surviving content shifts and browser restarts |
| Per-highlight notes | Plain text |
| Notes | attach a note to any highlight, or write standalone page notes |
| Tags | organize highlights across pages; per-tag browser shows everything tagged with a topic at once |
| Nested folders | Tree with expand/collapse, move, rename, delete (re-parents) |
| Library tab | All saved pages, folder tree: per-folder/top-level Markdown & BibTeX export |
| Global search | Case-insensitive, across highlight text, notes, page notes, click-to-jump cross-page |
| Cross-page jump | Retry-based scroll+flash, opens page in new tab when needed |
| Export: Markdown | Clipboard copy, reading-order sorted with tags & colors embedded (`#tag`, `` `color:x` ``) |
| Export: BibTeX / RIS | File download with highlights embedded, import to Zotero/Paperpile |
| Backup / Restore | JSON export, restore merges and imports plain highlight lists |
| Auto-backup | On browser start and every 24h, overwrite-in-place (`backup/auto-*.json`) |
| Reference manager lite | `Source` record auto-captured per page (title/authors/DOI/date) feeds BibTeX/RIS |
| Highlight list importer | URL,text pairs records with quote anchors |

## Package layout
```
highlighter/
├── assets/
│   └── typescript.svg
├── components/
│   └──  counter.ts
├── entrypoints/
│    ├── background.ts        
│    ├── content.ts            
│    └── sidepanel              
│        ├── index.html
│        └── main.tsx
├── src/
│   ├── lib/
│   │   ├── db.ts            
│   │   ├── exporters.ts
│   │   └── messaging.ts     
│   └── types.ts            
├── public
│    └── icon/{.png}        
├── wxt.config.ts
├── package.json
└── pnpm-lock.yaml
```

## Verification checklist

1. Highlight → toolbar → paint → panel list → reload → `restored N/N`
2. Note on highlight and standalone page notes
3. Search hit → cross-page jump (same-tab scroll, new-tab path)
4. Export: Markdown clipboard paste-clean. `.bib` imports into Zotero with title/URL/date
5. ⭳ Backup → ⭱ Restore
6. Relaunch browser → auto-backup file written under `~/Downloads/backup/`

## Why local-first?
Most highlighters sync to a cloud and require an account. This one doesn't: your highlights, notes, and page metadata live in your browser profile's IndexedDB. That means:

**Total privacy**  
- No network requests, no telemetry, no data ever transmitted  
- Works offline, free forever, no subscriptions  
- Your data is portable: export/backup JSON anytime, in a documented format you own  
- The trade-off is stated honestly: each browser installation is its own data island (see Known limitations).

The trade-off is stated honestly: each browser installation is its own data island (see [Known limitations](#known-limitations)).

## How it works

Four cooperating pieces:

- A **content script** injected into every page detects text selection, wraps highlights in `<mark>` elements, and repaints saved highlights when the page loads.
- A **background service worker** owns the entire database (IndexedDB via Dexie): it is the only component that reads or writes data, and all other components talk to it through typed messages.
- A **side panel** (Preact) is the control center: four tabs for the current page, your Library, Tags, and Search.
- When you highlight text, the extension stores *two* independent anchors: a position (character offsets) and a quote (the exact text plus surrounding context). On reload it tries the fast position first, then falls back to searching for the quote: which is why highlights survive pages that shift their content between visits.

## Install

**Prerequisites:** Node.js 20+, pnpm, Brave or Chrome.

```bash
git clone https://github.com/ahegt/Highlighter/
cd highlighter
pnpm install
pnpm build
```

Then in your browser:

1. Open `brave://extensions` (or `chrome://extensions`)
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select the `.output/chrome-mv3` folder inside the project

> **⚠️ Removing the extension deletes its data.** Uninstalling wipes the extension's IndexedDB. Use the **⭳ Backup** button in the side panel *before* removing, updating, or moving anything: and **⭱ Restore** brings everything back.
>
> **Note on data identity:** for unpacked extensions, the browser derives an ID from the folder path. Loading the extension from a *different path* creates a *separate install with a separate database*. Always load from the same location, and move data with the backup JSON, not by re-pointing the path.

## Usage

- **Highlight:** select text → floating color toolbar appears → click a color. Or select text → right-click → *Highlight*. The right-click uses your last color.
- **Page tab:** the current page's highlights: click one to scroll to it on the page; recolor with the mini-dots; ✕ deletes (page + database); **+ note** annotates; **+** manages tags; color chips filter by color, tag chips filter by tag.
- **Page notes:** freeform notes about the page, listed under your highlights.
- **Library tab:** every page you've highlighted, in a nested folder tree. Create folders/subfolders, move pages via dropdown, rename (✎), delete (re-parents contents, never deletes pages).
- **Tags tab:** all tags with usage counts; click one to see every highlight carrying it across all pages.
- **Search tab:** substring search over all highlights and notes everywhere; results group by page and clicking one jumps to the highlight (opening the page in a new tab if needed).
- **Backup / Restore:** ⭳ writes a dated JSON backup to your Downloads folder (`backup/` subfolder); ⭱ restores a backup, the same button also imports plain highlight lists (a JSON array of `{url, text}` pairs; exact page text is matched on next visit and painted automatically).

## Exports

**Markdown** (⭳ → 📋 Copy Markdown, or per folder/tag) output shape:

```markdown
# Page title

- **Source:** https://example.com/article
- **Site:** example.com
- **Accessed:** 2026-12-03

## Highlights

> Chess is a board game for two players…

**Note:** check this claim against the textbook.

`color:yellow` · #history

---
(next page…)
```

**BibTeX / RIS** (⬇ buttons) one `@misc` entry per page, with your highlights embedded in the `annote` field:

```bibtex
@misc{wikipedia2026-12,
  title     = {Chess - Wikipedia},
  url       = {https://en.wikipedia.org/wiki/Chess},
  urldate   = {2026-12-03},
  organization = {en.wikipedia.org},
  annote    = {• Chess is a board game for two players\par • …}
}
```

Zotero: **File → Import**. Paperpile: **Settings → Import**. Metadata quality depends on what each page publishes (authors/DOI are captured when present; Zotero can enrich after import).

## Privacy & permissions

| Permission | Why |
|---|---|
| `<all_urls>` (host access) | Inject the highlighter into every site; restore saved highlights on load |
| `storage` / `unlimitedStorage` | IndexedDB for highlights, notes, tags, folders |
| `tabs` | Know the active tab for the panel; jump-to-highlight; open a page when you click a cross-page result |
| `contextMenus` | The right-click "Highlight" menu entry |
| `downloads` | Write backup files and export files |
| `sidePanel` | The side panel UI |
| `activeTab` / `scripting` | Highlight the tab you're interacting with |

**This extension makes no network requests.** No analytics, no sync, no fetch/XHR anywhere in the code. Everything highlights, notes, metadata stays in local IndexedDB, and backups are plain JSON files you control.

## Tech stack

- [WXT](https://wxt.dev): extension framework (build, dev server, manifest generation)
- [TypeScript](https://www.typescriptlang.org)
- [Preact](https://preactjs.com): side panel UI
- [Dexie](https://dexie.org): IndexedDB wrapper

## Development

```bash
pnpm dev      # dev build + auto-reloaded Chromium window (throwaway profile/data)
pnpm build    # production build → .output/chrome-mv3 (load this in your daily browser)
```

Notes for hacking on it:

- The background service worker is the **only** component that touches the database; content script and side panel communicate via the typed message contracts in `src/lib/messaging.ts`.
- `src/lib/exporters.ts` holds the pure Markdown/BibTeX/RIS serializers.
- Anchoring logic (position/quote selectors, restore pipeline) lives in the content script.
- The dev window (`pnpm dev`) has its **own IndexedDB** data there is disposable. Do real work in your normal browser's installation.
- Before shipping any change, run the regression checklist: highlight → reload → restored; tag/folder CRUD; search jump; Markdown + .bib export; backup → restore round-trip.

## Moving between browsers & machines
Your data lives in the IndexedDB of one specific extension install, in one specific browser profile, on one machine. Three identities decide where that is: the browser (Brave vs Chrome), the profile, and for unpacked installs the load path (the extension ID is derived from the folder you loaded it from). A different browser, profile, or path means a different database — nothing appears there automatically. This is the cost of having no cloud: no account exists to carry your data between contexts. The compensation is the backup format: it's a complete, merge-friendly snapshot, and migrating is two clicks.

**To migrate anywhere, the ritual is the same:**

- *On the old install:* ⭳ Backup, the JSON contains every table (highlights, notes, tags, folders, page sources). Move the file to USB, network drive, any channel you trust (note: the backup contains everything you've highlighted, so treat it like the private data it is)

- *On the new install:* load the extension, then ⭱ Restore, the restore merges by key and skips duplicates, so it can never overwrite one machine's work with another's, and restoring twice is harmless
Because every highlight stores its exact text (quote selectors) alongside its position, restored highlights re-anchor against the live page whenever you visit it, they are machine-independent by construction.

**Common cases covered by the same ritual:**

| Situation |	What happens | What to do |
|---|---|---|
| Different browser, same machine (Brave → Chrome) |	Separate installs, separate databases |	Backup in one, Restore in the other |
| Same browser, project moved/cloned to a new folder path |	New path ⇒ new extension ID ⇒ fresh empty database |	Backup before moving, Restore after loading from the new path |
| Different machine |	No connection whatsoever |	Backup → carry the JSON → Restore |
| Two machines used alternately |	No real-time sync (there is no server by design) |	End of day: ⭳ → carry/sync the file → next machine: ⭱; merging keeps both sides' work |

*The highlights created on machine B after the last backup exist only on machine B until the next backup travels*

## Known limitations

- Data is per-installation: highlights live in the specific browser profile that made them. Moving machines/browsers = backup JSON → restore.
- Heavily dynamic single-page apps (some social feeds, streaming sites) may not re-trigger restore; highlights are safe in the database and reappear on full page loads.
- Notes are plain text; formatting comes in a future version.
- Folder moves use a dropdown (drag & drop planned).
- Exported BibTeX carries only the metadata pages publish; gaps can be enriched in Zotero after import.

## License

see MIT [LICENSE](LICENSE).

## Acknowledgments

Built with [WXT](https://wxt.dev). Inspired by the feature set of existing highlighters such as Web Highlights — this project is an independent, fully local implementation.
