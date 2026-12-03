import type { Highlight, Note, Source } from '../types';

export function formatDate(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/** site name or hostname, for Bibliography-ish contexts */
export function siteLabel(src: Source): string {
  return src.siteName ?? new URL(src.url).hostname.replace(/^www\./, '');
}

/* ---------------------------- MARKDOWN ---------------------------------- */

export function highlightsToMarkdown(
  source: Source,
  highlights: Array<Highlight & { tagNames?: string[] }>,
  notes: Note[],
): string {
  const lines: string[] = [];
  lines.push(`# ${source.title}`);
  lines.push('');
  lines.push(`- **Source:** ${source.url}`);
  lines.push(`- **Site:** ${siteLabel(source)}`);
  if (source.authors?.length) lines.push(`- **Authors:** ${source.authors.join(', ')}`);
  if (source.publishedAt) lines.push(`- **Published:** ${source.publishedAt}`);
  lines.push(`- **Accessed:** ${formatDate(source.savedAt)}`);
  lines.push('');
  lines.push('## Highlights');
  lines.push('');

  for (const hl of highlights) {
    // continuation-safe quoting
    const quoted = hl.text
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n>\n');
    lines.push(quoted);
    lines.push('');
    if (hl.note) {
      lines.push(`**Note:** ${hl.note}`);
      lines.push('');
    }
    const colorTag = `\`color:${hl.color}\``;
    const tags = (hl.tagNames ?? []).map((n) => `#${n.replace(/\s+/g, '-')}`).join(' ');
    const meta: string[] = [colorTag];
    if (tags) meta.push(tags);
    lines.push(meta.join(' · '));
    lines.push('');
  }

  if (notes.length) {
    lines.push('## Page notes');
    lines.push('');
    for (const n of notes) {
      lines.push(n.text);
      lines.push('');
    }
  }
  return lines.join('\n');
}

/** Attach tag NAMES to highlights before serializing (panel resolves ids) */
export function withTagNames(hl: Highlight, names: Map<string, string>): Highlight & { tagNames?: string[] } {
  return { ...hl, tagNames: hl.tagIds.map((id) => names.get(id)).filter(Boolean) as string[] };
}

/* ---------------------------- BIBTEX ------------------------------------ */

export function sourceToBibtex(src: Source, highlights: Highlight[]): string {
  // id: ascii-safe citation key
  const key =
    (src.authors?.[0]?.split(' ').pop() ?? siteLabel(src))
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') +
    String(src.savedAt).slice(-5);
  const fields: string[] = [];

  fields.push(`  title     = {${src.title}}`);
  fields.push(`  url       = {${src.url}}`);
  fields.push(`  author    = {${(src.authors ?? []).join(' and ')}}`);
  if (src.publishedAt) fields.push(`  year      = {${src.publishedAt.slice(0, 4)}}`);
  fields.push(`  urldate   = {${formatDate(src.savedAt)}}`);
  if (src.doi) fields.push(`  doi       = {${src.doi}}`);
  fields.push(`  organization = {${siteLabel(src)}}`);
  if (highlights.length) {
    const abstract = highlights.map((h) => `• ${h.text}`).join('\\par ');
    fields.push(`  annote    = {${abstract.replace(/[{}]/g, '')}}`);
  }

  return `@misc{${key},\n${fields.join(',\n')}\n}`;
}

/* ------------------------------ RIS -------------------------------------- */

export function sourceToRis(src: Source, highlights: Highlight[]): string {
  const lines: string[] = [];
  lines.push('TY  - ELEC'); // electronic source
  lines.push(`TI  - ${src.title}`);
  lines.push(`UR  - ${src.url}`);
  for (const a of src.authors ?? []) lines.push(`AU  - ${a}`);
  if (src.publishedAt) lines.push(`PY  - ${src.publishedAt.slice(0, 4)}`);
  lines.push(`DA  - ${formatDate(src.savedAt)}`);
  if (src.doi) lines.push(`DO  - ${src.doi}`);
  lines.push(`PB  - ${siteLabel(src)}`);
  if (highlights.length) {
    for (const h of highlights) lines.push(`N1  - highlight: ${h.text}`);
  }
  lines.push('ER  - ');
  return lines.join('\n');
}