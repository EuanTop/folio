import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import { toCSL, type Paper } from './model.ts';
import { articleNumber, citationKeyProblems, isWebReference } from './citation-export.ts';

type CitationName = { literal: string } | Omit<Paper['authors'][number], 'literal'>;
type BibTeXEntry = { type: string; properties: Record<string, string> };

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
  return creators.flatMap<CitationName>(({ literal, family, given, ...parts }) => {
    if (literal?.trim()) return [{ literal: texText(literal) }];
    if (family.trim() || given.trim()) {
      const prefix = [parts['dropping-particle'], parts['non-dropping-particle']]
        .filter(Boolean)
        .join(' ');
      return [
        {
          family: texText(family),
          given: texText(given),
          ...(prefix && { 'non-dropping-particle': texText(prefix) }),
          ...(parts.suffix && { suffix: texText(parts.suffix) }),
        },
      ];
    }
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
  if (!authors.length && isWebReference(paper)) {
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
  const problems = citationKeyProblems(papers);
  if (problems.length) throw Error(problems.join('\n'));
  const { format } = plugins.config.get('@bibtex');
  const previous = format.asciiOnly;
  format.asciiOnly = false;
  try {
    const entries = new Cite(papers.map(bibtexItem)).format('bibtex', {
      format: 'object',
    }) as unknown as BibTeXEntry[];
    return entries
      .map(({ type, properties }, index) => {
        const paper = papers[index]!;
        // Protect proper names at the start of titles as well as later words.
        if (properties.title) properties.title = '{' + properties.title + '}';
        if (isChinese(paper)) properties.language = 'chinese';
        if (paper.issuedDate) properties.date = paper.issuedDate;
        if (paper.accessedDate) properties.urldate = paper.accessedDate;
        const suppliedNumber = articleNumber(paper);
        const number = suppliedNumber ? texText(suppliedNumber) : properties.eid;
        if (number) {
          properties.eid = number;
          if (properties.pages === number) delete properties.pages;
        }
        if (/^\d+$/.test(paper.numberOfPages) && Number(paper.numberOfPages) > 0)
          properties.numpages = paper.numberOfPages;
        if (paper.type === 'paper-conference' && paper.publisher)
          properties.publisher = texText(paper.publisher);
        if (paper.type === 'thesis') {
          if (paper.publisher) properties.school = texText(paper.publisher);
          if (type !== 'phdthesis' && type !== 'mastersthesis') {
            // Classic BibTeX has no generic thesis entry. Override the default degree label.
            type = /博士|doctor|ph\.?\s*d/i.test(paper.genre) ? 'phdthesis' : 'mastersthesis';
            properties.type = texText(paper.genre || (isChinese(paper) ? '学位论文' : 'Thesis'));
          }
        }
        const howpublished = paper.extraCSL.howpublished;
        if (typeof howpublished === 'string' && howpublished.trim()) {
          if (/^https?:\/\//i.test(howpublished.trim())) {
            properties.url ||= encodeBibTeXURL(howpublished.trim());
            delete properties.howpublished;
          } else properties.howpublished = texText(howpublished);
        } else if (properties.url && properties.howpublished === properties.url) {
          delete properties.howpublished;
        }
        const fields = Object.entries(properties).map(
          ([field, value]) => `\t${field} = {${value}},\n`,
        );
        return `@${type}{${paper.citekey},\n${fields.join('')}}\n`;
      })
      .join('');
  } finally {
    format.asciiOnly = previous;
  }
}
