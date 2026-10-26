import { XMLParser } from 'fast-xml-parser';
import { normalizeDOI, type Paper } from '../core/model.ts';
import { ITEM_TYPES, type ItemType } from '../core/item-types.ts';
const crossrefTypes: Record<string, ItemType> = {
  'journal-article': 'journalArticle',
  'proceedings-article': 'conferencePaper',
  book: 'book',
  monograph: 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  'book-chapter': 'bookSection',
  'book-part': 'bookSection',
  'book-section': 'bookSection',
  'book-track': 'bookSection',
  'reference-entry': 'encyclopediaArticle',
  dissertation: 'thesis',
  report: 'report',
  standard: 'standard',
  dataset: 'dataset',
  'posted-content': 'preprint',
  component: 'document',
  peer_review: 'document',
};
export function crossrefMetadata(p: any, doi: string): Partial<Paper> & { title: string } {
  const date =
    p.published?.['date-parts'] ??
    p['published-print']?.['date-parts'] ??
    p['published-online']?.['date-parts'] ??
    p.issued?.['date-parts'];
  const itemType = crossrefTypes[p.type] || 'document';
  const definition = ITEM_TYPES.find((t) => t.id === itemType)!;
  const creators = (people: any[] = []) =>
    people.map((a) =>
      a.name && !a.family
        ? { literal: String(a.name), family: '', given: '' }
        : { family: String(a.family || ''), given: String(a.given || '') },
    );
  return {
    title: p.title?.[0] || doi,
    authors: creators(p.author),
    editors: creators(p.editor),
    year: date?.[0]?.[0] ?? null,
    issuedDate:
      date?.[0]
        ?.map((v: number, i: number) => (i ? String(v).padStart(2, '0') : String(v)))
        .join('-') || '',
    itemType,
    type: definition.csl,
    doi,
    url: p.URL || 'https://doi.org/' + doi,
    containerTitle: p['container-title']?.[0] || '',
    volume: String(p.volume || ''),
    issue: String(p.issue || ''),
    pages: String(p.page || ''),
    publisher: p.publisher || '',
    publisherPlace: p['publisher-location'] || '',
    isbn: p.ISBN?.[0] || '',
    issn: p.ISSN?.[0] || '',
    number: String(p['report-number']?.[0] || p['article-number'] || ''),
    eventTitle: p.event?.name || '',
    eventPlace: p.event?.location || '',
    language: p.language || 'en-US',
  };
}
async function get(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Folio/0.1 (open-source local reference manager)', ...headers },
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) throw new Error(`元数据服务返回 ${response.status}，可以改为手动添加`);
  return response;
}
export async function resolveMetadata(
  identifier: string,
): Promise<Partial<Paper> & { title: string }> {
  const value = identifier.trim();
  const arxiv = value.match(
    /(?:arxiv\.org\/(?:abs|pdf)\/|arxiv:)?(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/i,
  );
  if (arxiv) {
    const xml = await (await get('https://export.arxiv.org/api/query?id_list=' + arxiv[1])).text();
    const entry = new XMLParser({ ignoreAttributes: false }).parse(xml).feed?.entry;
    if (!entry?.title || entry.id?.includes('/errors')) throw new Error('未找到这个 arXiv 编号');
    const authors = (Array.isArray(entry.author) ? entry.author : [entry.author])
      .filter(Boolean)
      .map((a: any) => {
        const n = String(a.name).trim().split(/\s+/);
        return { family: n.pop() || '', given: n.join(' ') };
      });
    return {
      title: entry.title.replace(/\s+/g, ' ').trim(),
      authors,
      year: Number(String(entry.published).slice(0, 4)) || null,
      type: 'article',
      itemType: 'preprint',
      issuedDate: String(entry.published).slice(0, 10),
      arxivId: arxiv[1],
      url: 'https://arxiv.org/abs/' + arxiv[1],
      abstract: String(entry.summary || '').trim(),
      containerTitle: 'arXiv',
    };
  }
  const doi = normalizeDOI(value);
  if (!/^10\.\d{4,9}\/\S+$/i.test(doi)) throw new Error('请输入 DOI、arXiv 编号或对应链接');
  const p = (await (await get('https://api.crossref.org/works/' + encodeURIComponent(doi))).json())
    .message;
  return crossrefMetadata(p, doi);
}
export function bibliographicTitleMatches(left: string, right: unknown) {
  if (typeof right !== 'string') return false;
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  const a = normalize(left),
    b = normalize(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const grams = (s: string) =>
    new Set(Array.from({ length: Math.max(0, s.length - 2) }, (_, i) => s.slice(i, i + 3)));
  const aa = grams(a),
    bb = grams(b);
  return (
    aa.size > 0 &&
    bb.size > 0 &&
    (2 * [...aa].filter((g) => bb.has(g)).length) / (aa.size + bb.size) >= 0.8
  );
}
export async function fetchCitations(paper: Paper) {
  const now = new Date().toISOString();
  const failures: string[] = [];
  const candidates: {
    source: string;
    url: string;
    headers?: Record<string, string>;
    extract: (data: any) => unknown;
  }[] = [];
  const openAlex = (id: string) => {
    const u = new URL('https://api.openalex.org/works/' + id);
    if (process.env.OPENALEX_API_KEY) u.searchParams.set('api_key', process.env.OPENALEX_API_KEY);
    return u.href;
  };
  const headers: Record<string, string> = process.env.SEMANTIC_SCHOLAR_API_KEY
    ? { 'x-api-key': process.env.SEMANTIC_SCHOLAR_API_KEY }
    : {};
  if (paper.doi)
    candidates.push({
      source: 'OpenAlex',
      url: openAlex('https://doi.org/' + paper.doi),
      extract: (d) => d.cited_by_count,
    });
  if (paper.arxivId)
    candidates.push({
      source: 'OpenAlex',
      url: openAlex('https://doi.org/10.48550/arxiv.' + paper.arxivId),
      extract: (d) => d.cited_by_count,
    });
  if (paper.doi || paper.arxivId)
    candidates.push({
      source: 'Semantic Scholar',
      url:
        'https://api.semanticscholar.org/graph/v1/paper/' +
        (paper.doi ? 'DOI:' + paper.doi : 'arXiv:' + paper.arxivId) +
        '?fields=citationCount,title',
      headers,
      extract: (d) => d.citationCount,
    });
  if (paper.doi)
    candidates.push({
      source: 'Crossref（注册文献被引）',
      url: 'https://api.crossref.org/works/' + encodeURIComponent(paper.doi),
      extract: (d) => d.message?.['is-referenced-by-count'],
    });
  if (!candidates.length) throw Error('缺少 DOI 或 arXiv 编号，请先补充文献标识符');
  for (const candidate of candidates) {
    try {
      const data = await (await get(candidate.url, candidate.headers)).json();
      if (
        !bibliographicTitleMatches(
          paper.title,
          data.title || data.display_name || data.message?.title?.[0],
        )
      ) {
        failures.push(candidate.source + ': 返回记录与文献标题不匹配，未采用被引数据');
        continue;
      }
      const value = candidate.extract(data);
      if (typeof value === 'number' && Number.isInteger(value) && value >= 0)
        return { value, source: candidate.source, updatedAt: now };
      failures.push(candidate.source + ': 无被引数据');
    } catch (e) {
      const status = (e as Error).message.match(/返回 (\d+)/)?.[1];
      failures.push(
        candidate.source +
          ': ' +
          (status === '429'
            ? '限流，请稍后重试'
            : status === '404'
              ? '未收录'
              : status === '401' || status === '403'
                ? '需要有效访问凭据'
                : status
                  ? '服务返回 ' + status
                  : '暂时连接失败'),
      );
    }
  }
  throw Error(failures.join('；'));
}
