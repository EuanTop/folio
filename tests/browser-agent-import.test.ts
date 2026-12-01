import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

vi.mock('../extension/runtime/platform.ts', () => ({
  extensionAPI: () => (globalThis as any).browser,
}));

const pngBase64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aYQAAAAASUVORK5CYII=';
const installationId = '9a17894a-a902-4861-b485-c27d6bcce102';
const workspaceId = 'test-workspace';
const grant = { installationId, workspaceId };
const record = {
  csl: {
    id: 'source-1',
    type: 'article-journal',
    title: 'Evidence fixture',
    DOI: '10.1234/fixture',
    author: [{ family: 'Author', given: 'A' }],
    issued: { 'date-parts': [[2025]] },
    language: 'en-US',
  },
  categories: ['学位论文', 'Paper 1'],
  note: '论点：样例主张。\n原文：Example evidence.\n定位：PDF p. 3.',
  attachments: [{ name: 'figure.png', mime: 'image/png', dataBase64: pngBase64 }],
};
const request = (method: string, params: Record<string, unknown>) => ({
  type: 'request',
  id: 'test-request',
  method,
  params: { ...grant, ...params },
});

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { language: 'zh-CN' });
});
afterEach(() => vi.unstubAllGlobals());

async function fixture() {
  const { BrowserStore, attachment } = await import('../extension/runtime/store.ts');
  const { executeAgentRequest } = await import('../extension/runtime/agent-bridge.ts');
  const store = new BrowserStore();
  await store.initialize();
  await store.transaction((db) => {
    db.workspaces.push(
      { id: workspaceId, name: 'Isolated test', color: 'blue', createdAt: '2026' },
      { id: 'other-workspace', name: 'Other', color: 'blue', createdAt: '2026' },
    );
  });
  return { store, attachment, executeAgentRequest };
}

test('隔离 IndexedDB 导入元数据、多个分类、原文笔记和图片；重试不重复', async () => {
  const { store, attachment, executeAgentRequest } = await fixture();
  const input = request('import_references', { records: [record] });
  const first = await executeAgentRequest(store, grant, input, () => {});
  expect(first).toMatchObject({
    received: 1,
    created: 1,
    categoriesCreated: 2,
    notesAdded: 1,
    attachmentsAdded: 1,
    skippedConflict: 0,
  });
  const page: any = await executeAgentRequest(
    store,
    grant,
    request('inspect_workspace', { includeNotes: true, includeAttachments: true }),
    () => {},
  );
  expect(page.workspace).toEqual({ id: workspaceId, name: 'Isolated test' });
  expect(page.total).toBe(1);
  expect(page.records[0]).toMatchObject({
    csl: { title: 'Evidence fixture', DOI: '10.1234/fixture', language: 'en-US' },
    categories: expect.arrayContaining(['学位论文', 'Paper 1']),
    notes: expect.stringContaining(record.note),
  });
  expect(page.records[0].attachments).toHaveLength(1);
  const saved = page.records[0].attachments[0];
  expect(page.records[0].notes).toContain('](folio-attachment:' + saved.id + ')');
  const savedBytes = Buffer.from(await (await attachment(saved.id)).arrayBuffer());
  expect(savedBytes.equals(Buffer.from(pngBase64, 'base64'))).toBe(true);

  const retry = await executeAgentRequest(store, grant, input, () => {});
  expect(retry).toMatchObject({
    created: 0,
    matched: 1,
    categoriesCreated: 0,
    notesAdded: 0,
    attachmentsAdded: 0,
    skippedConflict: 0,
  });
  const second: any = await executeAgentRequest(
    store,
    grant,
    request('inspect_workspace', { includeNotes: true, includeAttachments: true }),
    () => {},
  );
  expect(second.records).toEqual(page.records);
  expect(second.revision).toBe(page.revision);
  const metadataOnly: any = await executeAgentRequest(
    store,
    grant,
    request('inspect_workspace', {}),
    () => {},
  );
  expect(metadataOnly.records[0]).not.toHaveProperty('notes');
  expect(metadataOnly.records[0]).not.toHaveProperty('attachments');
  const supplemental = {
    ...record,
    csl: { ...record.csl, DOI: 'https://doi.org/10.1234/FIXTURE' },
    categories: ['Paper 2'],
    note: '另一条具体论点：Second claim, PDF p. 4.',
    attachments: [],
  };
  const changed = await executeAgentRequest(
    store, grant, request('import_references', { records: [supplemental] }), () => {},
  );
  expect(changed).toMatchObject({ created: 0, matched: 1, categoryAssignmentsAdded: 1, notesAdded: 1 });
  const merged: any = await executeAgentRequest(
    store, grant, request('inspect_workspace', { includeNotes: true, includeAttachments: true }), () => {},
  );
  expect(merged.records).toHaveLength(1);
  expect(merged.records[0].notes).toContain(record.note);
  expect(merged.records[0].notes).toContain(supplemental.note);
  expect(merged.records[0].attachments).toHaveLength(1);
  expect(merged.records[0].categories).toEqual(expect.arrayContaining(['学位论文', 'Paper 1', 'Paper 2']));
  await expect(
    executeAgentRequest(store, grant, request('inspect_workspace', { revision: page.revision }), () => {}),
  ).rejects.toThrow(/changed/i);
});

test('同时重试同一批次只创建一次文献、笔记与附件', async () => {
  const { store, executeAgentRequest } = await fixture();
  const input = request('import_references', { records: [record] });
  const results: any[] = await Promise.all([
    executeAgentRequest(store, grant, input, () => {}),
    executeAgentRequest(store, grant, input, () => {}),
  ]);
  expect(results.reduce((n, r) => n + r.created, 0)).toBe(1);
  expect(results.reduce((n, r) => n + r.matched, 0)).toBe(1);
  expect(results.reduce((n, r) => n + r.notesAdded, 0)).toBe(1);
  expect(results.reduce((n, r) => n + r.attachmentsAdded, 0)).toBe(1);
});

test('后台原生端口只有获准时连接，撤销后拒绝继续写入', async () => {
  const { store } = await fixture();
  const { createAgentBridge } = await import('../extension/runtime/agent-bridge.ts');
  let granted = false;
  let onMessage: ((message: unknown) => void) | undefined;
  let onDisconnect: (() => void) | undefined;
  const sent: any[] = [];
  const values: Record<string, unknown> = {};
  const port = {
    postMessage: vi.fn((message) => sent.push(message)),
    onMessage: { addListener: (fn: (message: unknown) => void) => { onMessage = fn; } },
    onDisconnect: { addListener: (fn: () => void) => { onDisconnect = fn; } },
    disconnect: vi.fn(() => onDisconnect?.()),
  };
  const connectNative = vi.fn(() => port);
  vi.stubGlobal('browser', {
    runtime: { connectNative },
    permissions: { contains: vi.fn(async () => granted) },
    storage: { local: {
      get: vi.fn(async (key: string) => ({ [key]: values[key] })),
      set: vi.fn(async (value: Record<string, unknown>) => Object.assign(values, value)),
    } },
  });
  const bridge = createAgentBridge(store);
  await expect(bridge.configure({ workspaceId, enabled: true })).rejects.toThrow(/permission/i);
  expect(connectNative).not.toHaveBeenCalled();
  granted = true;
  const status = await bridge.configure({ workspaceId, enabled: true });
  expect(status.connected).toBe(true);
  expect(connectNative).toHaveBeenCalledWith('org.euantop.folio_agent');
  expect(sent[0]).toMatchObject({ type: 'hello', workspaceId, installationId: status.installationId });
  onMessage?.({
    type: 'request', id: 'port-1', method: 'import_references',
    params: { workspaceId, installationId: status.installationId, records: [record] },
  });
  await vi.waitFor(() => expect(sent.find((m) => m.id === 'port-1')?.result).toMatchObject({ created: 1 }));
  await bridge.permissionRemoved();
  expect((await bridge.status()).enabled).toBe(false);
  expect(port.disconnect).toHaveBeenCalledOnce();
  const before = await store.read();
  onMessage?.({
    type: 'request', id: 'port-2', method: 'import_references',
    params: { workspaceId, installationId: status.installationId, records: [{ ...record, csl: { title: 'Unauthorized' } }] },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(await store.read()).toEqual(before);
  expect(sent.some((m) => m.id === 'port-2')).toBe(false);
});

test('权限已保存但接口尚未出现时提示重载，接口恢复后复用同一授权', async () => {
  const { store } = await fixture();
  const { createAgentBridge } = await import('../extension/runtime/agent-bridge.ts');
  const values: Record<string, unknown> = {};
  const runtime: any = {};
  vi.stubGlobal('chrome', undefined);
  vi.stubGlobal('browser', {
    runtime,
    permissions: { contains: vi.fn(async () => true) },
    storage: { local: {
      get: vi.fn(async (key: string) => ({ [key]: values[key] })),
      set: vi.fn(async (value: Record<string, unknown>) => Object.assign(values, value)),
    } },
  });
  const bridge = createAgentBridge(store);
  const pending = await bridge.configure({ workspaceId, enabled: true });
  expect(pending).toMatchObject({ enabled: true, connected: false, needsReload: true });
  const port = {
    postMessage: vi.fn(),
    onMessage: { addListener: vi.fn() },
    onDisconnect: { addListener: vi.fn() },
    disconnect: vi.fn(),
  };
  runtime.connectNative = vi.fn(() => port);
  await bridge.resume();
  expect(await bridge.status()).toMatchObject({
    enabled: true, connected: true, needsReload: false, installationId: pending.installationId,
  });
  expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({
    type: 'hello', workspaceId, installationId: pending.installationId,
  }));
  await bridge.permissionRemoved();
});

test('越权、无效批次、恶意图片和撤销中的导入不写入任何数据', async () => {
  const { store, executeAgentRequest } = await fixture();
  const before = await store.read();
  const badRequests = [
    request('import_references', { installationId: crypto.randomUUID(), records: [record] }),
    request('import_references', { workspaceId: 'other-workspace', records: [record] }),
    request('import_references', { records: [] }),
    request('import_references', { records: Array.from({ length: 26 }, () => record) }),
    request('import_references', {
      records: [record, { ...record, csl: { title: '' } }],
    }),
    request('import_references', {
      records: [{ ...record, attachments: [{ name: 'fake.png', mime: 'image/png', dataBase64: 'QUJDRA==' }] }],
    }),
    request('import_references', {
      records: [{ ...record, attachments: Array.from({ length: 11 }, () => record.attachments[0]) }],
    }),
    request('import_references', { records: [{ ...record, note: 'x'.repeat(750_001) }] }),
    request('inspect_workspace', { limit: 101 }),
  ];
  for (const bad of badRequests) {
    await expect(executeAgentRequest(store, grant, bad, () => {})).rejects.toThrow();
    expect(await store.read()).toEqual(before);
  }
  let checks = 0;
  await expect(
    executeAgentRequest(store, grant, request('import_references', { records: [record] }), () => {
      if (++checks > 1) throw Error('Agent access revoked');
    }),
  ).rejects.toThrow('revoked');
  expect(await store.read()).toEqual(before);
});

test('已存在于未授权空间的文献不会被修改、附加笔记或加入当前空间', async () => {
  const { store, executeAgentRequest } = await fixture();
  const { addPaper } = await import('../core/library-operations.ts');
  const existing = await store.transaction((db) =>
    addPaper(db, { title: 'Evidence fixture', doi: '10.1234/fixture', notes: 'Original' }, 'other-workspace'),
  );
  const before = await store.read();
  const result = await executeAgentRequest(
    store,
    grant,
    request('import_references', { records: [record] }),
    () => {},
  );
  expect(result).toMatchObject({ created: 0, skippedConflict: 1, notesAdded: 0, attachmentsAdded: 0 });
  const after = await store.read();
  expect(after.papers.find((p) => p.id === existing.result.paper.id)?.notes).toBe('Original');
  expect(after.memberships).toEqual(before.memberships);
  expect(after.categories).toEqual(before.categories);
  expect(after.papers).toEqual(before.papers);
});
