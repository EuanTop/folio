import type { Paper } from './model.ts';

const keyPattern = /^[\p{L}\p{M}\p{N}_.:+/-]+$/u;
export const citationKeyIdentity = (key: string) => key.normalize('NFC').toLowerCase();

export function citationKeyProblems(papers: Paper[]) {
  const seen = new Map<string, Paper>();
  const problems: string[] = [];
  for (const paper of papers) {
    if (!keyPattern.test(paper.citekey)) {
      problems.push(`Invalid or missing BibTeX key: “${paper.citekey}” (${paper.title})`);
      continue;
    }
    const key = citationKeyIdentity(paper.citekey);
    const previous = seen.get(key);
    if (previous)
      problems.push(
        `Conflicting BibTeX keys: “${previous.citekey}” (${previous.title}) and “${paper.citekey}” (${paper.title})`,
      );
    else seen.set(key, paper);
  }
  return problems;
}

export const isWebReference = (paper: Paper) =>
  ['webpage', 'post-weblog', 'post'].includes(paper.type);

export function articleNumber(paper: Paper) {
  if (!['article', 'article-journal', 'article-magazine', 'article-newspaper'].includes(paper.type))
    return '';
  const extra = paper.extraCSL['article-number'];
  return (
    typeof extra === 'string' || typeof extra === 'number' ? String(extra) : paper.number
  ).trim();
}

export function bibliographyWarnings(papers: Paper[]) {
  return papers.flatMap((paper) => {
    const fields: string[] = [];
    if (
      !paper.authors.some((author) =>
        [author.literal, author.family, author.given].some((value) => value?.trim()),
      )
    )
      fields.push('author');
    if (!paper.issuedDate && !paper.year) fields.push('publication date');
    if (isWebReference(paper) && paper.url && !paper.accessedDate) fields.push('access date');
    if (paper.type === 'thesis' && !paper.publisher) fields.push('degree-granting institution');
    return fields.length
      ? [{ id: paper.id, citekey: paper.citekey, title: paper.title, fields }]
      : [];
  });
}
