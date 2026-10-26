// Self-contained: browser.scripting serializes this function into the active page.
export function extractReference() {
  const meta = (name: string) =>
    document
      .querySelector<HTMLMetaElement>(`meta[name="${name}"],meta[property="${name}"]`)
      ?.content?.trim() || '';
  const mappings: Record<string, [string, string]> = {
    ScholarlyArticle: ['journalArticle', 'article-journal'],
    MedicalScholarlyArticle: ['journalArticle', 'article-journal'],
    TechArticle: ['report', 'report'],
    Article: ['journalArticle', 'article-journal'],
    NewsArticle: ['newspaperArticle', 'article-newspaper'],
    Book: ['book', 'book'],
    Chapter: ['bookSection', 'chapter'],
    Thesis: ['thesis', 'thesis'],
    Report: ['report', 'report'],
    Dataset: ['dataset', 'dataset'],
    SoftwareApplication: ['computerProgram', 'software'],
    SoftwareSourceCode: ['computerProgram', 'software'],
    WebPage: ['webpage', 'webpage'],
    BlogPosting: ['blogPost', 'post-weblog'],
    DiscussionForumPosting: ['forumPost', 'post'],
    Patent: ['patent', 'patent'],
    Movie: ['film', 'motion_picture'],
    VideoObject: ['videoRecording', 'motion_picture'],
    AudioObject: ['audioRecording', 'song'],
    PodcastEpisode: ['podcast', 'broadcast'],
    Map: ['map', 'map'],
    VisualArtwork: ['artwork', 'graphic'],
  };
  let structured: any = null;
  let schemaType = '';
  for (const element of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(element.textContent || '{}');
      const objects = Array.isArray(data) ? data : data['@graph'] || [data];
      for (const object of objects) {
        const types = Array.isArray(object['@type']) ? object['@type'] : [object['@type']];
        const type = types.find((t: string) => mappings[t]);
        if (type && (!structured || schemaType === 'WebPage')) {
          structured = object;
          schemaType = type;
        }
      }
    } catch {
      /* malformed metadata must not prevent basic capture */
    }
  }
  const p = structured || {};
  const list = (v: any) => (Array.isArray(v) ? v : v ? [v] : []);
  const creator = (value: any) => {
    if (typeof value === 'object') {
      if (list(value['@type']).includes('Organization'))
        return { literal: String(value.name || ''), family: '', given: '' };
      if (value.familyName)
        return { family: String(value.familyName), given: String(value.givenName || '') };
      value = value.name || '';
    }
    const name = String(value).trim();
    if (name.includes(',')) {
      const [family, ...given] = name.split(',');
      return { family: (family || '').trim(), given: given.join(',').trim() };
    }
    const words = name.split(/\s+/);
    return { family: words.pop() || '', given: words.join(' ') };
  };
  const citationAuthors = [
    ...document.querySelectorAll<HTMLMetaElement>('meta[name="citation_author"]'),
  ].map((m) => m.content);
  const date = String(
    meta('citation_publication_date') ||
      meta('citation_date') ||
      p.datePublished ||
      meta('DC.date') ||
      meta('article:published_time'),
  );
  const arxivId = location.href.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/)?.[1] || '';
  const identifier = list(p.identifier).find((v: any) =>
    typeof v === 'string' ? /10\.\d{4,9}\//.test(v) : /doi/i.test(String(v.propertyID)),
  );
  const doi =
    meta('citation_doi') ||
    meta('DC.Identifier.DOI') ||
    meta('prism.doi') ||
    (typeof identifier === 'string' ? identifier : identifier?.value) ||
    '';
  let [itemType, type] = mappings[schemaType] || ['webpage', 'webpage'];
  if (arxivId) [itemType, type] = ['preprint', 'article'];
  else if (
    meta('citation_conference_title') ||
    ['papers.nips.cc', 'proceedings.neurips.cc'].includes(new URL(location.href).hostname)
  )
    [itemType, type] = ['conferencePaper', 'paper-conference'];
  else if (meta('citation_journal_title')) [itemType, type] = ['journalArticle', 'article-journal'];
  else if (meta('citation_dissertation_institution')) [itemType, type] = ['thesis', 'thesis'];
  else if (meta('citation_book_title') && meta('citation_inbook_title'))
    [itemType, type] = ['bookSection', 'chapter'];
  else if (meta('citation_isbn') && !structured) [itemType, type] = ['book', 'book'];
  else if (/\.pdf(?:$|[?#])/i.test(location.href) && !structured)
    [itemType, type] = ['document', 'document'];
  const published = date.match(/^(\d{4})(?:[-/](\d{1,2}))?(?:[-/](\d{1,2}))?/);
  return {
    title:
      meta('citation_title') ||
      meta('DC.title') ||
      meta('dc.Title') ||
      p.headline ||
      p.name ||
      meta('og:title') ||
      document.title,
    itemType,
    type,
    doi: String(doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, ''),
    arxivId,
    authors: (citationAuthors.length ? citationAuthors : list(p.author || p.creator)).map(creator),
    editors: list(p.editor).map(creator),
    year: Number(published?.[1]) || null,
    issuedDate: published
      ? published
          .slice(1)
          .filter(Boolean)
          .map((s, i) => (i ? s.padStart(2, '0') : s))
          .join('-')
      : '',
    accessedDate: new Date().toISOString().slice(0, 10),
    containerTitle:
      meta('citation_journal_title') ||
      meta('citation_conference_title') ||
      meta('citation_book_title') ||
      meta('prism.publicationName') ||
      p.isPartOf?.name ||
      '',
    publisher:
      meta('citation_publisher') ||
      meta('citation_dissertation_institution') ||
      p.publisher?.name ||
      (typeof p.publisher === 'string' ? p.publisher : ''),
    isbn: meta('citation_isbn') || p.isbn || '',
    issn: meta('citation_issn') || p.isPartOf?.issn || '',
    edition: String(p.bookEdition || ''),
    version: String(p.softwareVersion || p.version || ''),
    pages:
      [meta('citation_firstpage'), meta('citation_lastpage')].filter(Boolean).join('-') ||
      String(p.pagination || ''),
    volume: meta('citation_volume') || String(p.isPartOf?.volumeNumber || ''),
    issue: meta('citation_issue') || String(p.isPartOf?.issueNumber || ''),
    url: location.href,
    abstract: meta('description') || meta('og:description') || p.description || '',
  };
}
