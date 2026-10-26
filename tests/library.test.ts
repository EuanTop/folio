import { test, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LibraryStore, addPaper } from '../core/store.ts';
import { filterPapers, PaperSchema } from '../core/model.ts';
let directory: string;
let store: LibraryStore;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'folio-test-'));
  store = new LibraryStore(directory);
  await store.initialize();
  await store.transaction((db) => {
    db.workspaces.push({ id: 'other', name: 'Other', color: 'blue', createdAt: '2026-10-25' });
    db.categories.push(
      { id: 'a', workspaceId: 'workspace-default', name: 'A' },
      { id: 'b', workspaceId: 'workspace-default', name: 'B' },
      { id: 'c', workspaceId: 'other', name: 'C' },
    );
  });
});
afterEach(() => rm(directory, { recursive: true, force: true }));
test('DOI 去重、分类并集与跨空间归属', async () => {
  const first = await store.transaction((db) =>
    addPaper(db, { title: 'Test', doi: 'https://doi.org/10.1234/TEST' }, 'workspace-default', [
      'a',
    ]),
  );
  const second = await store.transaction((db) =>
    addPaper(db, { title: 'Test 2', doi: '10.1234/test' }, 'workspace-default', ['b']),
  );
  await store.transaction((db) =>
    addPaper(db, { title: 'Test', doi: '10.1234/test' }, 'other', []),
  );
  const db = await store.read();
  expect(db.papers).toHaveLength(1);
  expect(second.result.duplicate).toBe(true);
  expect(second.result.paper.citekey).toBe(first.result.paper.citekey);
  expect(filterPapers(db, 'workspace-default', ['a', 'b'])).toHaveLength(1);
  expect(filterPapers(db, 'other', ['uncategorized'])).toHaveLength(1);
  expect(filterPapers(db, 'workspace-default', ['uncategorized'])).toHaveLength(0);
});
test('非法跨空间分类会完整回滚', async () => {
  const prior = await store.read();
  await expect(
    store.transaction((db) => addPaper(db, { title: 'Invalid' }, 'workspace-default', ['c'])),
  ).rejects.toThrow('分类不属于');
  expect(await store.read()).toEqual(prior);
});
test('删除最后一个分类后保留论文并归入未分类', async () => {
  await store.transaction((db) => addPaper(db, { title: 'Keep me' }, 'workspace-default', ['a']));
  await store.transaction((db) => {
    db.categories = db.categories.filter((c) => c.id !== 'a');
    db.memberships.forEach((m) => (m.categoryIds = m.categoryIds.filter((c) => c !== 'a')));
  });
  expect(filterPapers(await store.read(), 'workspace-default', ['uncategorized'])).toHaveLength(1);
});
test('并发 CLI/网页写入不丢记录', async () => {
  await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      new LibraryStore(directory).transaction((db) =>
        addPaper(db, { title: 'Paper ' + i }, 'workspace-default', []),
      ),
    ),
  );
  expect((await store.read()).papers).toHaveLength(12);
  expect((await store.read()).revision).toBe(14);
});
test('未知指标为 null；分区必须有来源和年度', () => {
  const paper = { id: 'test', title: 'T', createdAt: '2026', updatedAt: '2026' };
  expect(PaperSchema.parse(paper).metrics.citations).toBeNull();
  expect(() =>
    PaperSchema.parse({
      ...paper,
      metrics: { jcr: { value: 'Q1', source: 'JCR', updatedAt: '2026' } },
    }),
  ).toThrow();
});
