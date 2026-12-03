export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',

  main() {
    console.log('[highlighter] content script loaded:', location.hostname);

    const COLORS = ['yellow', 'green', 'blue', 'red', 'purple'] as const;
    type Color = (typeof COLORS)[number];

    /* ================= styles ================= */
    const style = document.createElement('style');
    style.textContent = `
      .hl { cursor: pointer; border-radius: 2px; padding: 0 1px; background: transparent; }
      .hl-yellow  { background-color: rgba(255, 213, 79, 0.55); }
      .hl-green   { background-color: rgba(129, 199, 132, 0.55); }
      .hl-blue    { background-color: rgba(100, 181, 246, 0.55); }
      .hl-red     { background-color: rgba(239, 154, 154, 0.55); }
      .hl-purple  { background-color: rgba(186, 140, 245, 0.55); }
      .hl-lost { outline: 1px dashed #bbb; }
      #hl-toolbar {
        position: absolute; z-index: 2147483647;
        display: flex; gap: 6px; padding: 6px 8px;
        background: #1e1e2e; border-radius: 8px;
        box-shadow: 0 4px 14px rgba(0,0,0,0.35);
      }
      #hl-toolbar button {
        width: 22px; height: 22px; border-radius: 50%;
        border: 2px solid transparent; cursor: pointer; padding: 0;
      }
      #hl-toolbar button:hover { border-color: #fff; }
      #hl-toolbar .sw-yellow  { background: #ffd54f; }
      #hl-toolbar .sw-green   { background: #81c784; }
      #hl-toolbar .sw-blue    { background: #64b5f6; }
      #hl-toolbar .sw-red     { background: #ef9a9a; }
      #hl-toolbar .sw-purple  { background: #ba8cf5; }
    `;
    document.documentElement.appendChild(style);

    /* ================= toolbar ================= */
    const toolbar = document.createElement('div');
    toolbar.id = 'hl-toolbar';
    for (const c of COLORS) {
      const b = document.createElement('button');
      b.className = `sw-${c}`;
      b.title = `Highlight (${c})`;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => void onColorPick(c));
      toolbar.appendChild(b);
    }
    toolbar.style.display = 'none';
    
    document.documentElement.appendChild(toolbar);

    let pendingRange: Range | null = null;

    document.addEventListener('mouseup', () => {
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return hide();
        const range = sel.getRangeAt(0);
        if (!isValidSelection(range)) return hide();
        pendingRange = range.cloneRange();
        const rect = range.getBoundingClientRect();
        toolbar.style.display = 'flex';
        toolbar.style.left = `${rect.left + window.scrollX}px`;
        toolbar.style.top = `${rect.top + window.scrollY - 40}px`;
      }, 10);
    });
    
    document.addEventListener('mousedown', (e) => {
      if (!toolbar.contains(e.target as Node)) hide();
    });
   
    window.addEventListener('scroll', hide, { passive: true });

    function hide() {
      toolbar.style.display = 'none';
      pendingRange = null;
    }

    /* ---------- side-panel commands (M3.1) ---------- */
    browser.runtime.onMessage.addListener((msg: { type?: string; id?: string; color?: Color }) => {
      if (msg?.type === 'scrollToHighlight' && msg.id) {
        const el = document.querySelector(`mark[data-hl-id="${msg.id}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el?.animate(
          [
            { outline: '2px solid #6d4aff', outlineOffset: '2px' },
            { outline: '2px solid transparent', outlineOffset: '2px' },
          ],
          { duration: 1200 },
        );
      }

      if (msg?.type === 'recolorHighlight' && msg.id && msg.color) {
        const el = document.querySelector(`mark[data-hl-id="${msg.id}"]`);
        if (el) el.className = `hl hl-${msg.color}`;   
      }

      if (msg?.type === 'contextHighlight' && msg.color) {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (!isValidSelection(range)) return;
        void onColorPick(msg.color as Color, range);
      }

      if (msg?.type === 'setColorPreference' && msg.color) {
      }

      if (msg?.type === 'removeHighlightDom' && msg.id) {
        document
          .querySelectorAll(`mark[data-hl-id="${msg.id}"]`)
          .forEach((mark) => unwrapMark(mark as HTMLElement));
      }
    });

    function isValidSelection(range: Range): boolean {
      let node: Node | null = range.startContainer;
      while (node) {
        if (node instanceof Element) {
          const tag = node.tagName;
          if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return false;
          if ((node as HTMLElement).isContentEditable) return false;
          if (node.id === 'hl-toolbar') return false;
        }
        node = node.parentNode;
      }
      return range.toString().trim().length > 0;
    }

    function unwrapMark(mark: HTMLElement) {
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize(); // merge adjacent text nodes back together
    }

    /* ================= new-highlight pipeline (M1) ================= */
    async function onColorPick(color: Color, preset?: Range) {
      const range = preset ?? pendingRange;
      const text = range?.toString().trim();
      if (!range || !text) return;

      const start = globalOffset(range.startContainer, range.startOffset);
      const end = start + text.length;
      const posSelector = { start, end };
      const quoteSelector = buildQuoteSelector(start, end);

      const hlId = crypto.randomUUID();
      wrapRange(range, hlId, color);

      try {
        const reply = (await browser.runtime.sendMessage({
          type: 'createHighlight',
          payload: {
            url: location.href,
            color,
            text,
            posSelector,
            quoteSelector,
            pageMeta: extractPageMeta(),
          },
        })) as { ok: boolean; id?: string; error?: string };
        if (reply?.ok) console.log('[highlighter] saved:', reply.id);
        else console.error('[highlighter] save failed:', reply?.error);
      } catch (err) {
        console.error('[highlighter] messaging failed', err);
      }
      hide();
      window.getSelection()?.removeAllRanges();
    }

    /* ======================================================================
     * M2: RESTORE PIPELINE — runs on every page load
     * ====================================================================*/
    void restoreHighlights();

    async function restoreHighlights() {
      let highlights: Array<{
        id: string;
        color: Color;
        text: string;
        posSelector: { start: number; end: number };
        quoteSelector: { exact: string; prefix: string; suffix: string };
      }> = [];

      try {
        const reply = (await browser.runtime.sendMessage({
          type: 'getHighlightsForUrl',
          url: location.href,
        })) as { ok: boolean; highlights?: typeof highlights; error?: string };
        if (!reply?.ok || !reply.highlights) {
          console.warn('[highlighter] could not load highlights:', reply?.error);
          return;
        }
        highlights = reply.highlights;
      } catch (err) {
        console.warn('[highlighter] restore messaging failed', err);
        return;
      }

      if (highlights.length === 0) return;
      console.log(`[highlighter] restoring ${highlights.length} highlights`);

      // Resolve each highlight to a global-text [start, end] anchor,
      // using posSelector first, quoteSelector as fallback.
      const anchored: Array<{ start: number; end: number; hl: typeof highlights[number] }> = [];
      let lost = 0;

      const full = fullText();

      for (const hl of highlights) {
        let start = -1;
        let end = -1;

        // Strategy 1: position selector + sanity check against quote
        if (
          hl.posSelector &&
          full.slice(hl.posSelector.start, hl.posSelector.end).startsWith(
            hl.quoteSelector.exact.slice(0, Math.min(40, hl.quoteSelector.exact.length)),
          )
        ) {
          start = hl.posSelector.start;
          end = start + hl.quoteSelector.exact.length;
        }

        // Strategy 2: quote search (prefix + exact) anywhere in the document
        if (start === -1 && hl.quoteSelector.exact) {
          const idx = findQuote(full, hl.quoteSelector);
          if (idx !== -1) {
            start = idx;
            end = idx + hl.quoteSelector.exact.length;
            console.log('[highlighter] re-anchored via quote:', hl.id);
          }
        }

        if (start === -1) {
          lost++;
          console.warn('[highlighter] LOST highlight (could not re-anchor):', hl.id);
          continue;
        }
        anchored.push({ start, end, hl });
      }

      // Wrap in DESCENDING order of start offset: each wrap mutates the DOM
      // (splits text nodes), but mutations at higher offsets never disturb
      // the offsets of highlights that begin earlier.
      anchored.sort((a, b) => b.start - a.start);
      for (const { start, end, hl } of anchored) {
        const range = rangeFromGlobalOffsets(start, end);
        if (range) wrapRange(range, hl.id, hl.color);
      }

      if (lost > 0) {
        console.warn(
          `[highlighter] ${lost}/${highlights.length} highlights could not be restored ` +
          `(page content changed?) — they remain in the database, unharmed.`,
        );
      }
      console.log(
        `[highlighter] restored ${anchored.length}/${highlights.length}`,
      );
    }

    /** Locate quote: prefer a position preceded by the recorded prefix. */
    function findQuote(
      full: string,
      q: { exact: string; prefix: string; suffix: string },
    ): number {
      const exact = q.exact;
      if (!exact) return -1;

      // Try prefix-anchored occurrence first
      if (q.prefix) {
        const probe = q.prefix + exact;
        const i = full.indexOf(probe);
        if (i !== -1) return i + q.prefix.length;
      }
      // First plain occurrence of the exact text
      const j = full.indexOf(exact);
      if (j !== -1) return j;
      // Suffix as last resort
      if (q.suffix) {
        const probe = exact + q.suffix;
        const k = full.indexOf(probe);
        if (k !== -1) return k;
      }
      return -1;
    }

    /** Build a DOM Range from two global text offsets. */
    function rangeFromGlobalOffsets(start: number, end: number): Range | null {
      const range = document.createRange();
      let offset = 0;
      let started = false;

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const len = node.nodeValue?.length ?? 0;
        if (len === 0) continue;

        if (!started && offset + len >= start) {
          try {
            range.setStart(node, start - offset);
          } catch {
            return null;
          }
          started = true;
        }
        if (offset + len >= end) {
          try {
            range.setEnd(node, end - offset);
          } catch {
            return null;
          }
          return range;
        }
        offset += len;
      }
      return null; // end offset beyond document
    }

    /* ================= shared helpers ================= */

    function globalOffset(node: Node, offset: number): number {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const child = node.childNodes[offset];
        node = child ?? node;
        offset = 0;
      }
      let total = 0;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let current: Node | null;
      while ((current = walker.nextNode())) {
        if (current === node) return total + offset;
        total += current.nodeValue?.length ?? 0;
      }
      return total + offset;
    }

  /** Wrap the DOM covered by `range` in <mark> elements carrying hlId+color. */
    function wrapRange(range: Range, hlId: string, color: Color) {
      const root =
        range.commonAncestorContainer.nodeType === Node.TEXT_NODE
          ? range.commonAncestorContainer.parentNode!
          : range.commonAncestorContainer;

      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const targets: Text[] = [];
      let n: Node | null;
      while ((n = walker.nextNode())) {
        const t = n as Text;
        if (
          range.intersectsNode(t) &&
          t.nodeValue?.trim() &&
          !(t.parentElement as HTMLElement | null)?.classList.contains('hl')
        ) {
          targets.push(t);
        }
      }

      const startNode = range.startContainer;
      const endNode = range.endContainer;

      for (const t of targets) {
        const value = t.nodeValue!;
        const s = t === startNode ? range.startOffset : 0;
        const e = t === endNode ? range.endOffset : value.length;
        if (e <= s) continue;

        // split the text node so the mark isolates exactly the selected run
        const mid = t.splitText(s);
        if (mid.nodeValue!.length > e - s) mid.splitText(e - s);

        const mark = document.createElement('mark');
        mark.dataset.hlId = hlId;
        mark.className = `hl hl-${color}`;
        mark.appendChild(document.createTextNode(mid.nodeValue!));
        mid.parentNode?.replaceChild(mark, mid);
      }
    }

    function buildQuoteSelector(start: number, end: number) {
      const all = fullText();
      return {
        exact: all.slice(start, end),
        prefix: all.slice(Math.max(0, start - 20), start),
        suffix: all.slice(end, end + 20),
      };
    }

    function fullText(): string {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let out = '';
      let n: Node | null;
      while ((n = walker.nextNode())) out += n.nodeValue ?? '';
      return out;
    }

    function extractPageMeta(): PageMeta {
      const meta = (sel: string) =>
        document.querySelector(sel)?.getAttribute('content') ?? undefined;
      return {
        title:
          meta('meta[property="og:title"]') ?? document.title ?? location.hostname,
        siteName: meta('meta[property="og:site_name"]'),
        authors: meta('meta[name="author"]') ? [meta('meta[name="author"]')!] : undefined,
        publishedAt: meta('meta[property="article:published_time"]'),
        doi: meta('meta[name="citation_doi"]'),
      };
    }
  },
});
