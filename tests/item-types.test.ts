import { test, expect, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ITEM_TYPES, authorName, normalizeItemType } from '../core/item-types.ts';
import {
  loadDemoWorkspace,
  realLibrary,
  restoreRealLibrary,
  DEMO_WORKSPACE_ID,
} from '../core/demo.ts';
import { LibrarySchema, PaperSchema, STYLES, filterPapers, toCSL } from '../core/model.ts';
import { LibraryStore, addPaper, validateRelations } from '../core/store.ts';
import { libraryHash } from '../core/sync-types.ts';
import { formatBibliography } from '../core/format.ts';
import { parseReferences, structuredExport } from '../core/import-export.ts';
import { crossrefMetadata } from '../server/metadata.ts';
import { extractReference } from '../extension/extract.ts';
const example = (locale: 'zh' | 'en' = 'zh') => {
  const db = LibrarySchema.parse({
    schemaVersion: 1,
    revision: 0,
    workspaces: [],
    papers: [],
    categories: [],
    memberships: [],
  });
  loadDemoWorkspace(db, false, locale);
  return db;
};
afterEach(() => vi.unstubAllGlobals());
// Type coverage belongs to isolated fixtures, not the user-facing sample library.
const typeFixtures = () =>
  ITEM_TYPES.map((type) =>
    PaperSchema.parse({
      id: 'fixture-' + type.id,
      ...normalizeItemType({ itemType: type.id }),
      title: 'Internal formatting fixture: ' + type.id,
      authors: [{ family: 'Fixture' }],
      year: 2024,
      number: 'TEST-001',
      publisher: 'Test publisher',
      createdAt: '2026',
      updatedAt: '2026',
    }),
  );
test('37 种独立图标；示例仅含深度学习文献，分类并集去重和未分类', () => {
  const db = example();
  validateRelations(db);
  expect(ITEM_TYPES).toHaveLength(37);
  expect(new Set(ITEM_TYPES.map((t) => t.icon)).size).toBe(37);
  expect(db.papers.map((p) => p.title)).toEqual([
    'Deep learning',
    'Attention is All you Need',
    'LoRA: Low-Rank Adaptation of Large Language Models',
    'Deep Learning',
    'Deep Feedforward Networks',
  ]);
  expect(db.categories.map((c) => c.name)).toEqual(['深度学习基础', 'Transformer', '参数高效微调']);
  for (const p of db.papers) {
    expect(p.isDemo).toBe(true);
    expect(p.title).not.toContain('【示例】');
    expect(p.url).toMatch(/^https?:/);
    expect(p.notes).toContain('原始来源');
    expect(p.citekey).toBeTruthy();

    for (const metric of Object.values(p.metrics))
      if (metric) {
        expect(metric.source).toBeTruthy();
        expect(metric.updatedAt).toBeTruthy();
      }
    expect(p.notes).toContain('\n\n');
  }
  expect(filterPapers(db, DEMO_WORKSPACE_ID, ['demo-category-0', 'demo-category-2'])).toHaveLength(
    5,
  );
  db.memberships[0].categoryIds = [];
  expect(filterPapers(db, DEMO_WORKSPACE_ID, ['uncategorized'])).toHaveLength(1);
});
test('示例载入幂等、隔离去重、重置不改真实文献笔记和指标', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'folio-demo-'));
  try {
    const store = new LibraryStore(directory);
    await store.initialize();
    const personal = await store.transaction((db) =>
      addPaper(
        db,
        {
          title: 'Personal fixture',
          doi: '10.1234/personal',
          notes: 'Private note',
          metrics: {
            citations: { value: 3, source: 'test fixture', updatedAt: '2026-10-25' },
            impactFactor: null,
            jcr: null,
            cas: null,
          },
        },
        'workspace-default',
      ),
    );
    await store.transaction((db) => loadDemoWorkspace(db));
    await store.transaction((db) => loadDemoWorkspace(db));
    const before = await store.read();
    expect(before.papers).toHaveLength(6);
    const inserted = await store.transaction((db) =>
      addPaper(
        db,
        { title: 'Sample duplicate-domain check', doi: '10.1234/personal' },
        DEMO_WORKSPACE_ID,
      ),
    );
    expect(inserted.result.duplicate).toBe(false);
    await store.transaction((db) => {
      db.papers.find((p) => p.isDemo)!.notes = 'Sample edit';
      loadDemoWorkspace(db, true);
    });
    const after = await store.read();
    expect(after.papers).toHaveLength(6);
    expect(after.papers.find((p) => p.id === personal.result.paper.id)).toEqual(
      personal.result.paper,
    );
    expect(libraryHash(realLibrary(after))).toBe(libraryHash(realLibrary(before)));
    await expect(
      store.transaction((db) => {
        db.memberships.push({
          paperId: personal.result.paper.id,
          workspaceId: DEMO_WORKSPACE_ID,
          categoryIds: [],
        });
      }),
    ).rejects.toThrow('示例与真实');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test('同步过滤示例，示例编辑不触发同步变化，拉取保留本机示例', () => {
  const db = example();
  db.workspaces.unshift({ id: 'real', name: 'Real', color: 'blue', createdAt: '2026' });
  addPaper(db, { title: 'Personal fixture' }, 'real');
  const personal = realLibrary(db);
  const hash = libraryHash(personal);
  db.papers.find((p) => p.isDemo)!.notes = 'Different demo note';
  expect(libraryHash(realLibrary(db))).toBe(hash);
  const remote = structuredClone(personal);
  remote.papers[0].title = 'Remote change';
  restoreRealLibrary(db, remote);
  validateRelations(db);
  expect(db.papers.filter((p) => p.isDemo)).toHaveLength(5);
  expect(db.papers.find((p) => !p.isDemo)!.title).toBe('Remote change');
  expect(JSON.stringify(realLibrary(db))).not.toContain('demo-paper-');
});
test.each(STYLES)('37 种文献全部通过 $label 排版', async ({ id }) => {
  const result = await formatBibliography(typeFixtures(), id);
  expect(result.entries).toHaveLength(37);
  expect(result.entries.every((e) => e.text.length > 10)).toBe(true);
  if (id === 'gbt2015')
    for (const marker of ['J', 'C', 'M', 'D', 'R', 'P', 'S'])
      expect(result.text).toMatch(new RegExp('\\[' + marker + '(?:/OL)?\\]'));
});
test('全部 CSL-JSON 类型往返；机构作者、版次、角色、日期和未建模字段保留', () => {
  const papers = typeFixtures();
  const entries = parseReferences(structuredExport(papers, 'json'));
  expect(entries.map((p) => p.itemType)).toEqual(papers.map((p) => p.itemType));
  const item = {
    id: 'test',
    type: 'chapter',
    title: 'Chapter fixture',
    author: [{ literal: 'Example Institute' }],
    editor: [{ family: 'Smith', given: 'A' }],
    translator: [{ family: 'Lee' }],
    issued: { 'date-parts': [[2020, 2, 3]] },
    accessed: { 'date-parts': [[2026, 10, 25]] },
    ISBN: '978-0-00-000000-0',
    edition: '2',
    'publisher-place': 'Test city',
    'original-title': 'Preserved title',
    'container-title': 'Book fixture',
  };
  const imported = PaperSchema.parse({
    ...parseReferences(JSON.stringify([item]))[0],
    id: 'new',
    createdAt: '2026',
    updatedAt: '2026',
  });
  const output = toCSL(imported);
  expect(output.author).toEqual(item.author);
  expect(output.editor).toEqual(item.editor);
  expect(output.edition).toBe('2');
  expect(output['original-title']).toBe('Preserved title');
  expect(output.issued).toEqual(item.issued);
  expect(authorName(imported.authors[0])).toBe('Example Institute');
  const cleared = toCSL({ ...imported, edition: '', year: null, issuedDate: '', accessedDate: '' });
  expect(cleared.edition).toBeUndefined();
  expect(cleared.issued).toBeUndefined();
  expect(cleared.accessed).toBeUndefined();
});
test('Crossref 章节和数据集保留类型与机构作者', () => {
  const p = crossrefMetadata(
    {
      type: 'book-chapter',
      title: ['Chapter'],
      author: [{ name: 'Test Institute' }],
      ISBN: ['test-isbn'],
      published: { 'date-parts': [[2021, 3, 4]] },
    },
    '10.1234/test',
  );
  expect(p.itemType).toBe('bookSection');
  expect(p.type).toBe('chapter');
  expect(p.authors?.[0].literal).toBe('Test Institute');
  expect(p.issuedDate).toBe('2021-03-04');
  expect(p.isbn).toBe('test-isbn');
  expect(crossrefMetadata({ type: 'dataset' }, '10.1234/test').type).toBe('dataset');
});
test('网页收藏识别 JSON-LD 数据集、软件、图书和普通网页，不用网页标题覆盖作品标题', () => {
  let data: any = {};
  vi.stubGlobal('document', {
    title: 'Wrapper page title',
    querySelector: () => null,
    querySelectorAll: (selector: string) =>
      selector.startsWith('script') ? [{ textContent: JSON.stringify(data) }] : [],
  });
  vi.stubGlobal('location', { href: 'https://example.org/capture-fixture' });
  for (const [schema, itemType] of [
    ['Dataset', 'dataset'],
    ['SoftwareSourceCode', 'computerProgram'],
    ['Book', 'book'],
    ['WebPage', 'webpage'],
  ]) {
    data = {
      '@graph': [
        { '@type': 'WebPage', name: 'Wrapper' },
        {
          '@type': schema,
          name: 'Actual work',
          author: { '@type': 'Organization', name: 'Test Institute' },
          datePublished: '2024-4-2',
          version: '1.2',
          isbn: 'test-isbn',
        },
      ],
    };
    const p = extractReference();
    expect(p.itemType).toBe(itemType);
    expect(p.title).toBe('Actual work');
    expect(p.authors[0].literal).toBe('Test Institute');
    expect(p.issuedDate).toBe('2024-04-02');
  }
  // NeurIPS publishes journal-style citation tags on conference proceedings pages.
  data = { '@type': 'ScholarlyArticle', name: 'Attention is All you Need' };
  vi.stubGlobal('location', {
    href: 'https://papers.nips.cc/paper/7181-attention-is-all-you-need',
  });
  expect(extractReference().itemType).toBe('conferencePaper');
});

test('English and Chinese samples preserve the same sources, keys, and group memberships', () => {
  const zh = example('zh');
  const en = example('en');
  validateRelations(en);
  expect(en.workspaces[0].name).toBe('Sample Workspace');
  expect(en.categories.map((category) => category.name)).toEqual([
    'Deep Learning Foundations',
    'Transformer',
    'Parameter-Efficient Fine-Tuning',
  ]);
  expect(en.memberships).toEqual(zh.memberships);
  for (const [index, paper] of en.papers.entries()) {
    expect(paper.notes).toContain('[Original source]');
    expect(paper.notes).toContain(paper.url);
    expect(paper.title).toBe(zh.papers[index].title);
    expect(paper.citekey).toBe(zh.papers[index].citekey);
  }
});
