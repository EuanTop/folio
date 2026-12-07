import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import { toCSL, type Paper } from './model.ts';

type CitationName = { literal: string } | { family: string; given: string };
type BibTeXEntry = { type: string; label: string; properties: Record<string, string> };

const webTypes = new Set(['webpage', 'post-weblog', 'post']);
const siteNames = new Map([
  ['shanghaitype.org', '上海活字'],
  ['blog.justfont.com', 'justfont'],
  ['handbook.glyphsapp.com', 'Glyphs Handbook'],
  ['help.fontlab.com', 'FontLab'],
]);
const textFields = [
  'title',
  'container-title',
  'publisher',
  'publisher-place',
  'collection-title',
  'collection-number',
  'chapter-number',
  'edition',
  'genre',
  'annote',
  'note',
  'number',
  'issue',
  'volume',
  'page',
  'ISBN',
  'ISSN',
];

const texCommands: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\textbraceleft{}',
  '}': '\\textbraceright{}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

function texText(value: string) {
  // Citation.js skips its TeX escaping when Unicode output is enabled.
  return value.replace(/[\\{}~^&%$#_]/g, (character) => texCommands[character] ?? '\\' + character);
}

function encodeBibTeXURL(value: string) {
  const encoded = URL.canParse(value)
    ? new URL(value).href
    : encodeURI(value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')).replace(/%25(?=[\da-f]{2})/gi, '%');
  return encoded.replace(/[{}\\]|%(?![\da-f]{2})/gi, (character) => encodeURIComponent(character));
}

function siteAuthor(paper: Paper) {
  const hostname = URL.canParse(paper.url) ? new URL(paper.url).hostname.replace(/^www\./, '') : '';
  return (
    paper.publisher.trim() || paper.containerTitle.trim() || siteNames.get(hostname) || hostname
  );
}

function bibtexCreators(creators: Paper['authors']) {
  return creators.flatMap<CitationName>(({ literal, family, given }) => {
    if (literal?.trim()) return [{ literal: texText(literal) }];
    if (family.trim() || given.trim()) return [{ family: texText(family), given: texText(given) }];
    return [];
  });
}

function bibtexItem(paper: Paper) {
  const item: Record<string, unknown> = toCSL(paper);
  for (const field of textFields) {
    const value = item[field];
    if (typeof value === 'string') item[field] = texText(value);
  }
  const authors = bibtexCreators(paper.authors);
  if (!authors.length && webTypes.has(paper.type)) {
    const site = siteAuthor(paper);
    if (site) authors.push({ literal: texText(site) });
  }
  if (authors.length) item.author = authors;
  else delete item.author;
  const editors = bibtexCreators(paper.editors);
  if (editors.length) item.editor = editors;
  else delete item.editor;
  if (paper.url) item.URL = encodeBibTeXURL(paper.url);
  return item;
}

function isChinese(paper: Paper) {
  if (/^(zh|zho|chi|cmn|yue|chinese)(?:$|[-_])/i.test(paper.language)) return true;
  return (
    /\p{Script=Han}/u.test(paper.title) &&
    !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(paper.title) &&
    !/^(ja|jpn|japanese|ko|kor|korean)(?:$|[-_])/i.test(paper.language)
  );
}

export function exportBibTeX(papers: Paper[]) {
  const { format } = plugins.config.get('@bibtex');
  const previous = format.asciiOnly;
  format.asciiOnly = false;
  try {
    const entries = new Cite(papers.map(bibtexItem)).format('bibtex', {
      format: 'object',
    }) as unknown as BibTeXEntry[];
    return entries
      .map(({ type, label, properties }, index) => {
        const paper = papers[index]!;
        if (isChinese(paper)) properties.language = 'chinese';
        const howpublished = paper.extraCSL.howpublished;
        if (typeof howpublished === 'string' && howpublished.trim()) {
          properties.howpublished = /^https?:\/\//i.test(howpublished)
            ? '\\url{' + encodeBibTeXURL(howpublished) + '}'
            : texText(howpublished);
        } else if (properties.url && properties.howpublished === properties.url) {
          properties.howpublished = '\\url{' + properties.url + '}';
        }
        const fields = Object.entries(properties).map(
          ([field, value]) => `\t${field} = {${value}},\n`,
        );
        // Folio generates valid keys with hyphens that Citation.js may replace.
        const key = /^[\p{L}\p{M}\p{N}_.:+/-]+$/u.test(paper.citekey) ? paper.citekey : label;
        return `@${type}{${key},\n${fields.join('')}}\n`;
      })
      .join('');
  } finally {
    format.asciiOnly = previous;
  }
}
