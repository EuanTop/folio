import { afterEach, expect, test, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

vi.mock('../extension/runtime/platform.ts', () => ({
  extensionAPI: () => (globalThis as any).browser,
}));

const sampleImage =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aYQAAAAASUVORK5CYII=';

function sampleRecord(index: number) {
  const categories = ['Collection A'];
  if (index < 20) categories.push('Collection B');
  if (index < 10) categories.push('Collection C');
  return {
    csl: {
      type: 'article-journal',
      title: `Sample publication ${index}`,
      DOI: `10.1234/folio-fixture.${index}`,
    },
    categories,
    note: `Evidence for sample ${index}`,
    attachments:
      index < 38 ? [{ name: 'sample.png', mime: 'image/png', dataBase64: sampleImage }] : [],
  };
}
afterEach(() => vi.unstubAllGlobals());

test('批量文献在隔离库分批导入、回读和重试', async () => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { language: 'zh-CN' });
  const records = Array.from({ length: 450 }, (_, index) => sampleRecord(index));
  const { BrowserStore, attachment } = await import('../extension/runtime/store.ts');
  const { executeAgentRequest } = await import('../extension/runtime/agent-bridge.ts');
  const store = new BrowserStore();
  await store.initialize();
  const grant = { installationId: crypto.randomUUID(), workspaceId: 'batch-fixture' };
  await store.transaction((db) => {
    db.workspaces.push({
      id: grant.workspaceId,
      name: 'Batch fixture',
      color: 'blue',
      createdAt: '2026',
    });
  });
  const req = (method: string, params: Record<string, unknown>) => ({
    type: 'request',
    id: 'batch-test',
    method,
    params: { ...grant, ...params },
  });
  const batches: any[][] = [];
  let batch: any[] = [];
  for (const record of records) {
    const candidate = [...batch, record];
    const bytes = Buffer.byteLength(
      JSON.stringify(req('import_references', { records: candidate })),
    );
    if (batch.length && (candidate.length > 25 || bytes > 700_000)) {
      batches.push(batch);
      batch = [record];
    } else batch = candidate;
    expect(
      Buffer.byteLength(JSON.stringify(req('import_references', { records: batch }))),
    ).toBeLessThan(750_000);
  }
  if (batch.length) batches.push(batch);
  const totals = () => ({
    received: 0,
    created: 0,
    matched: 0,
    categoriesCreated: 0,
    categoryAssignmentsAdded: 0,
    notesAdded: 0,
    attachmentsAdded: 0,
    skippedConflict: 0,
  });
  async function run() {
    const counts = totals();
    for (const group of batches) {
      const result: any = await executeAgentRequest(
        store,
        grant,
        req('import_references', { records: group }),
        () => {},
      );
      for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] += result[key];
    }
    return counts;
  }
  const first = await run();
  expect(records).toHaveLength(450);
  expect(first).toEqual({
    received: 450,
    created: 450,
    matched: 0,
    categoriesCreated: 3,
    categoryAssignmentsAdded: 480,
    notesAdded: 450,
    attachmentsAdded: 38,
    skippedConflict: 0,
  });
  const beforeRetry = await store.read();
  const retry = await run();
  expect(retry).toEqual({
    received: 450,
    created: 0,
    matched: 450,
    categoriesCreated: 0,
    categoryAssignmentsAdded: 0,
    notesAdded: 0,
    attachmentsAdded: 0,
    skippedConflict: 0,
  });
  expect(await store.read()).toEqual(beforeRetry);

  const resultRows: any[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page: any = await executeAgentRequest(
      store,
      grant,
      req('inspect_workspace', {
        offset,
        limit: 100,
        revision: beforeRetry.revision,
        includeNotes: true,
        includeAttachments: true,
      }),
      () => {},
    );
    expect(page.total).toBe(450);
    resultRows.push(...page.records);
    offset = page.nextOffset;
  }
  const byTitle = new Map(resultRows.map((r) => [r.csl.title, r]));
  expect(byTitle.size).toBe(450);
  for (const source of records) {
    const stored: any = byTitle.get(source.csl.title);
    expect(stored).toBeDefined();
    expect(stored.csl.DOI).toBe(source.csl.DOI);
    expect(stored.notes).toContain(source.note.trim());
    expect(stored.categories.sort()).toEqual([...source.categories].sort());
    expect(stored.attachments).toHaveLength(source.attachments.length);
    for (const image of source.attachments) {
      const metadata = stored.attachments.find(
        (a: any) => a.name === image.name && a.mime === image.mime,
      );
      expect(metadata).toBeDefined();
      expect(stored.notes).toContain('](folio-attachment:' + metadata.id + ')');
      const bytes = await (await attachment(metadata.id)).arrayBuffer();
      expect(Buffer.from(bytes).equals(Buffer.from(image.dataBase64, 'base64'))).toBe(true);
    }
  }
}, 60_000);
