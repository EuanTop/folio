import { Cite } from '@citation-js/core';
import '@citation-js/plugin-ris';
import { exportBibTeX } from './bibtex.ts';
import { toCSL, type Paper } from './model.ts';
import { CSL_TYPES, BIBLIO_FIELDS, ITEM_TYPES, itemDefinition } from './item-types.ts';
const dateString = (value: any) => {
  const parts = value?.['date-parts']?.[0];
  return parts?.length
    ? parts.map((p: number, i: number) => (i ? String(p).padStart(2, '0') : String(p))).join('-')
    : '';
};
export function parseReferences(text: string, format?: string): Partial<Paper>[] {
  const cite = new Cite(text);
  return cite.data.map(paperFromCSL);
}
export function paperFromCSL(item: any): Partial<Paper> & { title: string } {
  const customType = item.custom?.folioItemType;
  const type = CSL_TYPES.includes(item.type) ? item.type : 'document';
  const definition =
    ITEM_TYPES.find((t) => t.id === customType) ||
    ITEM_TYPES.find((t) => t.csl === type && 'genre' in t && t.genre === item.genre) ||
    itemDefinition({ type });
  const creators = (values: any[]) =>
    values?.map((a) =>
      a.literal
        ? { literal: String(a.literal), family: '', given: '' }
        : {
            family: String(a.family || ''),
            given: String(a.given || ''),
            ...(a['dropping-particle'] && { 'dropping-particle': String(a['dropping-particle']) }),
            ...(a['non-dropping-particle'] && {
              'non-dropping-particle': String(a['non-dropping-particle']),
            }),
            ...(a.suffix && { suffix: String(a.suffix) }),
          },
    ) || [];
  const fields = Object.fromEntries(BIBLIO_FIELDS.map((f) => [f.key, String(item[f.csl] ?? '')]));
  return {
    title: String(item.title || '未命名文献'),
    type,
    itemType: definition.id,
    authors: creators(item.author),
    editors: creators(item.editor),
    translators: creators(item.translator),
    year: item.issued?.['date-parts']?.[0]?.[0] ?? null,
    issuedDate: dateString(item.issued),
    accessedDate: dateString(item.accessed),
    containerTitle: item['container-title'] || '',
    doi: item.DOI || '',
    url: item.URL || '',
    pages: String(item.page || ''),
    volume: String(item.volume || ''),
    issue: String(item.issue || ''),
    publisher: item.publisher || '',
    citekey: item['citation-key'] || '',
    language: item.language || 'en-US',
    recipient:
      item.recipient
        ?.map((a: any) => a.literal || [a.given, a.family].filter(Boolean).join(' '))
        .join('; ') || '',
    ...fields,
    abstract: String(item.abstract || ''),
    extraCSL: item,
  };
}
export function structuredExport(papers: Paper[], format: 'bibtex' | 'ris' | 'json') {
  if (format === 'bibtex') return exportBibTeX(papers);
  if (format === 'json') return JSON.stringify(papers.map(toCSL), null, 2);
  return new Cite(papers.map(toCSL)).format(format, { format: 'text' });
}
