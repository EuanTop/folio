import {
  CSL_TYPES,
  ITEM_TYPE_IDS,
  BIBLIO_FIELDS,
  itemDefinition,
  authorName,
} from './item-types.ts';
import { z } from 'zod';
import { JournalReportSchema } from './journal-metrics.ts';

export const AuthorSchema = z.object({
  family: z.string().default(''),
  given: z.string().default(''),
  literal: z.string().optional(),
  'dropping-particle': z.string().optional(),
  'non-dropping-particle': z.string().optional(),
  suffix: z.string().optional(),
});
const MetricSchema = z.object({
  value: z.number().nonnegative(),
  source: z.string().min(1),
  year: z.number().int().optional(),
  updatedAt: z.string(),
  provider: z.enum(['easyscholar', 'local']).optional(),
  category: z.string().optional(),
});
const QuartileSchema = z.object({
  value: z.enum(['Q1', 'Q2', 'Q3', 'Q4', '1区', '2区', '3区', '4区']),
  source: z.string().min(1),
  year: z.number().int(),
  updatedAt: z.string(),
  provider: z.enum(['easyscholar', 'local']).optional(),
  category: z.string().optional(),
});
export const PaperSchema = z.object({
  id: z.string(),
  title: z.string().trim().min(1).max(3000),
  type: z.enum(CSL_TYPES).default('article'),
  itemType: z.enum(ITEM_TYPE_IDS).optional(),
  isDemo: z.boolean().default(false),
  editors: z.array(AuthorSchema).default([]),
  translators: z.array(AuthorSchema).default([]),
  issuedDate: z
    .string()
    .regex(/^$|^\d{4}(?:-\d{2}(?:-\d{2})?)?$/)
    .default(''),
  accessedDate: z
    .string()
    .regex(/^$|^\d{4}(?:-\d{2}(?:-\d{2})?)?$/)
    .default(''),
  recipient: z.string().default(''),
  extraCSL: z.record(z.string(), z.unknown()).default({}),
  publisherPlace: z.string().default(''),
  edition: z.string().default(''),
  isbn: z.string().default(''),
  issn: z.string().default(''),
  number: z.string().default(''),
  genre: z.string().default(''),
  version: z.string().default(''),
  archive: z.string().default(''),
  archiveLocation: z.string().default(''),
  eventTitle: z.string().default(''),
  eventPlace: z.string().default(''),
  jurisdiction: z.string().default(''),
  authority: z.string().default(''),
  medium: z.string().default(''),
  scale: z.string().default(''),
  section: z.string().default(''),
  numberOfPages: z.string().default(''),
  collectionTitle: z.string().default(''),
  collectionNumber: z.string().default(''),
  status: z.string().default(''),
  authors: z.array(AuthorSchema).default([]),
  year: z.number().int().min(1000).max(2200).nullable().default(null),
  containerTitle: z.string().default(''),
  doi: z.string().default(''),
  arxivId: z.string().default(''),
  url: z
    .string()
    .refine((v) => !v || /^https?:\/\//i.test(v), '链接需以 https:// 或 http:// 开头')
    .default(''),
  abstract: z.string().default(''),
  volume: z.string().default(''),
  issue: z.string().default(''),
  pages: z.string().default(''),
  publisher: z.string().default(''),
  language: z.string().default('en-US'),
  citekey: z.string().default(''),
  notes: z.string().max(2_000_000).default(''),
  notesUpdatedAt: z.string().default(''),
  metadataCorrections: z
    .array(
      z.object({
        at: z.string(),
        source: z.object({ url: z.string(), note: z.string() }),
        fields: z.array(z.object({ key: z.string(), before: z.unknown(), after: z.unknown() })),
      }),
    )
    .optional(),
  citationLookup: z
    .object({
      state: z.enum(['pending', 'failed', 'unavailable', 'available']),
      message: z.string().default(''),
      attemptedAt: z.string(),
    })
    .optional(),
  journalMetrics: JournalReportSchema.optional(),
  journalLookup: z
    .object({
      state: z.enum(['pending', 'failed', 'unavailable', 'available', 'unconfigured']),
      message: z.string(),
      attemptedAt: z.string(),
    })
    .optional(),
  metrics: z
    .object({
      citations: MetricSchema.nullable().default(null),
      impactFactor: MetricSchema.nullable().default(null),
      jcr: QuartileSchema.nullable().default(null),
      cas: QuartileSchema.nullable().default(null),
    })
    .default({ citations: null, impactFactor: null, jcr: null, cas: null }),
  attachments: z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        size: z.number(),
        mime: z.string(),
        sha256: z.string().optional(),
      }),
    )
    .default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Paper = z.infer<typeof PaperSchema>;
export type Author = z.infer<typeof AuthorSchema>;
export interface Workspace {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  isDemo?: boolean;
}
export interface Category {
  id: string;
  workspaceId: string;
  name: string;
}
export interface Membership {
  workspaceId: string;
  paperId: string;
  categoryIds: string[];
}
export interface Library {
  schemaVersion: 1;
  revision: number;
  workspaces: Workspace[];
  categories: Category[];
  papers: Paper[];
  memberships: Membership[];
}
export const LibrarySchema = z.object({
  schemaVersion: z.literal(1),
  revision: z.number().int().nonnegative(),
  workspaces: z.array(
    z.object({
      id: z.string(),
      name: z.string().min(1),
      color: z.string(),
      createdAt: z.string(),
      isDemo: z.boolean().optional(),
    }),
  ),
  categories: z.array(
    z.object({ id: z.string(), workspaceId: z.string(), name: z.string().min(1) }),
  ),
  papers: z.array(PaperSchema),
  memberships: z.array(
    z.object({ workspaceId: z.string(), paperId: z.string(), categoryIds: z.array(z.string()) }),
  ),
});
export const STYLES = [
  {
    id: 'gbt2015',
    label: 'GB/T 7714-2015',
    file: 'china-national-standard-gb-t-7714-2015-numeric',
    locale: 'zh-CN',
  },
  {
    id: 'gbt2025',
    label: 'GB/T 7714-2025',
    file: 'china-national-standard-gb-t-7714-2025-numeric',
    locale: 'zh-CN',
  },
  { id: 'acm', label: 'ACM', file: 'association-for-computing-machinery', locale: 'en-US' },
  { id: 'ieee', label: 'IEEE', file: 'ieee', locale: 'en-US' },
  { id: 'apa', label: 'APA 7', file: 'apa', locale: 'en-US' },
  { id: 'chicago', label: 'Chicago', file: 'chicago-author-date', locale: 'en-US' },
  { id: 'harvard', label: 'Harvard', file: 'harvard-cite-them-right', locale: 'en-US' },
  { id: 'mla', label: 'MLA', file: 'modern-language-association', locale: 'en-US' },
] as const;
export function filterPapers(
  library: Library,
  workspaceId: string,
  selected: string[],
  query = '',
): Paper[] {
  const needle = query.toLocaleLowerCase().trim();
  const ids = new Set(
    library.memberships
      .filter(
        (m) =>
          m.workspaceId === workspaceId &&
          (m.categoryIds.length
            ? m.categoryIds.some((id) => selected.includes(id))
            : selected.includes('uncategorized')),
      )
      .map((m) => m.paperId),
  );
  return library.papers.filter(
    (p) =>
      ids.has(p.id) &&
      (!needle ||
        [p.title, p.containerTitle, p.doi, p.citekey, ...p.authors.map(authorName)]
          .join(' ')
          .toLocaleLowerCase()
          .includes(needle)),
  );
}
export function toCSL(p: Paper) {
  const definition = itemDefinition(p);
  const extra = Object.fromEntries(BIBLIO_FIELDS.map((f) => [f.csl, p[f.key]]));
  const item = {
    ...p.extraCSL,
    ...extra,
    id: p.id,
    type: p.type,
    title: p.title,
    author: p.authors.map(({ literal, ...name }) => (literal ? { literal } : name)),
    editor: p.editors.map(({ literal, ...name }) => (literal ? { literal } : name)),
    translator: p.translators.map(({ literal, ...name }) => (literal ? { literal } : name)),
    issued: p.issuedDate
      ? { 'date-parts': [p.issuedDate.split('-').map(Number)] }
      : p.year
        ? { 'date-parts': [[p.year]] }
        : undefined,
    accessed: p.accessedDate
      ? { 'date-parts': [p.accessedDate.split('-').map(Number)] }
      : undefined,
    recipient: p.recipient ? [{ literal: p.recipient }] : undefined,
    genre: p.genre || ('genre' in definition ? definition.genre : ''),
    custom: { ...((p.extraCSL.custom as object) || {}), folioItemType: definition.id },
    'container-title': p.containerTitle,
    DOI: normalizeDOI(p.doi),
    URL: p.url,
    volume: p.volume,
    issue: p.issue,
    page: p.pages,
    publisher: p.publisher,
    language: p.language,
    'citation-key': p.citekey,
    abstract: p.abstract,
  };
  return Object.fromEntries(
    Object.entries(item).filter(
      ([, value]) =>
        value !== '' && value !== undefined && (!Array.isArray(value) || value.length > 0),
    ),
  );
}
export function normalizeDOI(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .toLowerCase();
}
