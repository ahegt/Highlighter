# Highlighter

**Platform:** Brave / Chrome (Chromium, Manifest V3)
**Stack:** TypeScript + WXT + Preact + Dexie (IndexedDB)
**Storage:** 100% local, single database owned by the background service worker
**Load:** Unpacked, Personal use
**Privacy:** Capture and annotate locally; Reference management via export.
**Exports:** Markdown/BibTeX/RIS

## Specification
| Feature | Notes |
|---|---|
| Website highlighting | 5 Colors floating toolbar on selection, also via right-click context menu (last-used color) |
| Restore on reload | Dual-selector anchoring (position + quote) |
| Per-highlight notes | Plain text |
| Standalone page notes | Separate `notes` table |
| Tags | Chips, picker, per-tag counts, cross-page Tag Browser tab, filter bar |
| Nested folders | Tree with expand/collapse, move, rename, delete (re-parents) |
| Library tab | All saved pages + folder tree + per-folder/top-level Markdown & BibTeX export |
| Global search | Case-insensitive, across highlight text + notes + page notes, click-to-jump cross-page |
| Cross-page jump | Retry-based scroll+flash, opens page in new tab when needed |
| Export: Markdown | Clipboard copy, reading-order sorted with tags & colors embedded (`#tag`, `` `color:x` ``) |
| Export: BibTeX / RIS | File download with highlights embedded, import to Zotero/Paperpile |
| Backup / Restore | JSON export, restore merges and imports plain highlight lists |
| Auto-backup | On browser start, 24h cadence, `backup/auto-*.json`, overwrite-in-place |
| Reference manager lite | `Source` record auto-captured per page (title/authors/DOI/date) feeds BibTeX/RIS |
| Highlight list importer | URL+text pairs mint records with synthetic quote anchors |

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
3. Search hit → cross-page jump (same-tab scroll + new-tab path)
4. Export: Markdown clipboard paste-clean. `.bib` imports into Zotero with title/URL/date
5. ⭳ Backup → ⭱ Restore
6. Relaunch browser → auto-backup file written under `~/Downloads/backup/`

