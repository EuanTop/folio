import { beforeEach, afterEach, test, expect, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { ITEM_TYPES, normalizeItemType } from '../core/item-types.ts';
import { PaperSchema, STYLES } from '../core/model.ts';
import { formatBibliography as nativeFormat } from '../core/format.ts';
import { brokerEnvironment } from './helpers/notion-broker.ts';
vi.mock('../extension/runtime/platform.ts', () => ({
  extensionAPI: () => (globalThis as any).browser,
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  const queues = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    locks: {
      request(name: string, options: any, fn?: any) {
        const callback = fn || options;
        const task = (queues.get(name) || Promise.resolve())
          .catch(() => {})
          .then(() => callback({ name }));
        queues.set(name, task);
        return task;
      },
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw TypeError('offline');
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

test('插件完整授权闭环：真实协调器回调、保存授权、读取 Notion 页面并选定存储位置', async () => {
  const origin = 'https://folio-notion-oauth.euan-9b2.workers.dev';
  const { send } = brokerEnvironment(origin);
  const parent = crypto.randomUUID();
  let grants = 0;
  const page = {
    id: parent,
    properties: { title: { type: 'title', title: [{ plain_text: '研究文献' }] } },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: any, init: any = {}) => {
      const url = new URL(String(input));
      if (url.origin === origin)
        return send(url.pathname + url.search, init.body ? JSON.parse(init.body) : undefined);
      if (url.pathname === '/v1/oauth/token') {
        grants++;
        return Response.json({
          access_token: 'fixture-private-access',
          refresh_token: 'fixture-private-refresh',
        });
      }
      expect(init.headers.Authorization).toBe('Bearer fixture-private-access');
      if (url.pathname === '/v1/search') return Response.json({ results: [page], has_more: false });
      if (url.pathname === '/v1/pages/' + parent) return Response.json(page);
      throw Error('Unexpected fixture request');
    }),
  );
  const { runtimeAPI } = await import('../extension/runtime/api.ts');
  const call = async (route: string, body?: unknown) => {
    const r = await runtimeAPI(route, body);
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    return data;
  };
  const started = await call('/sync/notion/oauth/start', {});
  const id = new URL(started.url).searchParams.get('state');
  expect((await call('/sync/notion/connection')).stage).toBe('waiting');
  await send('/callback?state=' + id + '&code=valid-fixture-code');
  const [one, two] = await Promise.all([
    call('/sync/notion/connection'),
    call('/sync/notion/connection'),
  ]);
  expect(one.attempt).toBe('complete');
  expect(two.attempt).toBe('complete');
  const result = await call('/sync/notion/pages', {});
  expect(result.pages).toEqual([{ id: parent, name: '研究文献' }]);
  const selected = await call('/sync/notion/select-page', { pageId: parent });
  expect(selected.config.notion).toMatchObject({
    enabled: true,
    parentPageId: parent,
    parentPageName: '研究文献',
    hasToken: true,
  });
  expect(JSON.stringify(selected)).not.toContain('fixture-private');
  expect(grants).toBe(1);
});

test('换令牌的永久错误立即停止等待并持久显示，不再吞掉；瞬时错误最多自动重试三次', async () => {
  const { NotionConnection } = await import('../extension/runtime/auth.ts');
  const { SyncEngine } = await import('../extension/runtime/sync.ts');
  const { BrowserStore } = await import('../extension/runtime/store.ts');
  const store = new BrowserStore();
  await store.initialize();
  const engine = new SyncEngine(store),
    connection = new NotionConnection(engine);
  let calls = 0;
  let transient = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: any) => {
      const path = new URL(String(input)).pathname;
      if (path === '/metadata')
        return Response.json({ name: 'folio-notion-oauth', protocol: 1, ready: true });
      if (path === '/start')
        return Response.json({
          ticket: 'a'.repeat(64),
          url:
            'https://api.notion.com/v1/oauth/authorize?state=' +
            'a'.repeat(64) +
            '&redirect_uri=' +
            encodeURIComponent('https://folio-notion-oauth.euan-9b2.workers.dev/callback'),
        });
      calls++;
      if (transient) throw new DOMException('private provider message', 'TimeoutError');
      return Response.json(
        { code: 'notion_client_invalid', stage: 'failed', retryable: false },
        { status: 400 },
      );
    }),
  );
  await connection.begin();
  expect(await connection.info()).toMatchObject({
    attempt: 'failed',
    code: 'notion_client_invalid',
  });
  expect((await connection.info()).message).toContain('应用凭据');
  expect(calls).toBe(1);
  transient = true;
  calls = 0;
  await connection.begin();
  expect((await connection.info()).stage).toBe('retrying');
  expect((await connection.info()).stage).toBe('retrying');
  expect((await connection.info()).attempt).toBe('failed');
  await connection.info();
  expect(calls).toBe(3);
});

test('断网且没有本机服务：收藏、同库读取、笔记冲突与结构化导出', async () => {
  const { runtimeAPI } = await import('../extension/runtime/api.ts');
  const call = async (route: string, body?: unknown, method?: string) => {
    const response = await runtimeAPI(route, body, method);
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    return result;
  };
  const initial = await call('/library');
  expect(initial.papers.filter((p: any) => p.isDemo)).toHaveLength(5);
  const created = await call('/papers', {
    workspaceId: 'workspace-default',
    paper: { title: 'Offline reference', year: 2024 },
  });
  const id = created.result.paper.id;
  await call(
    '/papers/' + id + '/notes',
    { markdown: '# Persistent note', expectedNotesUpdatedAt: '' },
    'PATCH',
  );
  await expect(
    call(
      '/papers/' + id + '/notes',
      { markdown: 'Stale note', expectedNotesUpdatedAt: '' },
      'PATCH',
    ),
  ).rejects.toThrow('修改');
  const { BrowserStore } = await import('../extension/runtime/store.ts');
  expect((await new BrowserStore().read()).papers.find((p) => p.id === id)?.notes).toBe(
    '# Persistent note',
  );
  expect((await call('/export', { paperIds: [id], format: 'bibtex' })).content).toContain(
    'Offline reference',
  );
  expect((await call('/export', { paperIds: [id], format: 'json' })).content).toContain('2024');
  expect(fetch).not.toHaveBeenCalled();
});

test('IndexedDB 并发写入不丢记录，无效分类写入原子回滚', async () => {
  const { BrowserStore } = await import('../extension/runtime/store.ts');
  const { addPaper } = await import('../core/library-operations.ts');
  const a = new BrowserStore(),
    b = new BrowserStore();
  await a.initialize();
  await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      (i % 2 ? a : b).transaction((db) =>
        addPaper(db, { title: 'Paper ' + i }, 'workspace-default'),
      ),
    ),
  );
  const saved = await a.read();
  expect(saved.papers.filter((p) => !p.isDemo)).toHaveLength(12);
  await expect(
    b.transaction((db) => addPaper(db, { title: 'Invalid' }, 'workspace-default', ['missing'])),
  ).rejects.toThrow('分类');
  expect(await a.read()).toEqual(saved);
});

test('旧版待收藏仅在提交成功后清除，重复恢复不产生重复文献', async () => {
  const pending = [
    {
      workspaceId: 'legacy-space',
      categoryIds: ['legacy-category'],
      paper: { title: 'Pending reference' },
    },
  ];
  const storage: any = {
    pending,
    libraryCache: {
      workspaces: [{ id: 'legacy-space', name: '原工作空间' }],
      categories: [{ id: 'legacy-category', name: '原分类' }],
    },
  };
  vi.stubGlobal('browser', {
    runtime: { id: 'test' },
    storage: {
      local: {
        get: async () => structuredClone(storage),
        set: async (value: any) => Object.assign(storage, value),
      },
    },
  });
  const { migratePending } = await import('../extension/runtime/migration.ts');
  const { BrowserStore } = await import('../extension/runtime/store.ts');
  await migratePending();
  await migratePending();
  const db = await new BrowserStore().read();
  const paper = db.papers.find((p) => p.title === 'Pending reference')!;
  expect(db.papers.filter((p) => !p.isDemo)).toHaveLength(1);
  expect(db.memberships.find((m) => m.paperId === paper.id)?.categoryIds).toEqual([
    'legacy-category',
  ]);
  expect(storage.pending).toEqual([]);
  expect(storage.pendingMigrationBackup).toEqual(pending);
  storage.pending = [{ ...pending[0], paper: { title: '' } }];
  await expect(migratePending()).rejects.toThrow();
  expect(storage.pending).toHaveLength(1);
  expect(await new BrowserStore().read()).toEqual(db);
});

test('旧库文件夹导入保留稳定 ID、笔记、附件与已恢复收藏；内容冲突不覆盖', async () => {
  vi.stubGlobal('browser', { runtime: { id: 'test' } });
  const { importLegacyDirectory } = await import('../extension/runtime/migration.ts');
  const { BrowserStore, attachment } = await import('../extension/runtime/store.ts');
  const { addPaper } = await import('../core/library-operations.ts');
  const store = new BrowserStore();
  await store.initialize();
  const original = await store.read();
  const paper = addPaper(
    original,
    { title: 'Legacy paper', doi: '10.1234/legacy', notes: 'Original note' },
    'workspace-default',
  ).paper;
  const id = crypto.randomUUID();
  paper.attachments = [{ id, name: 'legacy.pdf', size: 4, mime: 'application/pdf' }];
  await store.transaction((db) =>
    addPaper(db, { title: 'Already recovered capture' }, 'workspace-default'),
  );
  await store.transaction((db) =>
    addPaper(db, { title: 'Legacy paper', doi: '10.1234/legacy' }, 'workspace-default'),
  );
  const file = (name: string, path: string, content: string) => {
    const result = new File([content], name);
    Object.defineProperty(result, 'webkitRelativePath', { value: path });
    return result;
  };
  const input = [
    file('library.json', 'old/library.json', JSON.stringify(original)),
    file(id, 'old/attachments/' + id, '%PDF'),
  ];
  const result = await importLegacyDirectory(input);
  expect(result.library.papers.filter((p) => !p.isDemo)).toHaveLength(2);
  expect(result.library.papers.find((p) => p.id === paper.id)?.notes).toBe('Original note');
  expect(await (await attachment(id)).text()).toBe('%PDF');
  expect(result.attachments).toBe(1);
  await store.transaction((db) => {
    db.papers.find((p) => p.id === paper.id)!.notes = 'Changed in browser';
  });
  const before = await store.read();
  await expect(importLegacyDirectory(input)).rejects.toThrow('内容不同');
  expect(await store.read()).toEqual(before);
  await expect(store.restore(original, [], 0)).rejects.toThrow('已改变');
  expect(await store.read()).toEqual(before);
});

test('Notion 授权状态跨实例恢复，完成后凭据不出现在连接状态和文献备份', async () => {
  const ticket = 'a'.repeat(64),
    origin = 'https://folio-notion-oauth.euan-9b2.workers.dev';
  const { NotionConnection } = await import('../extension/runtime/auth.ts');
  const { SyncEngine } = await import('../extension/runtime/sync.ts');
  const { BrowserStore, getValue } = await import('../extension/runtime/store.ts');
  const store = new BrowserStore();
  await store.initialize();
  let complete = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any) => {
      const route = new URL(String(url)).pathname;
      if (route === '/metadata')
        return Response.json({ name: 'folio-notion-oauth', protocol: 1, ready: true });
      if (route === '/start')
        return Response.json({
          ticket,
          url:
            'https://api.notion.com/v1/oauth/authorize?state=' +
            ticket +
            '&redirect_uri=' +
            encodeURIComponent(origin + '/callback'),
        });
      if (route === '/exchange')
        return Response.json(
          complete
            ? { access_token: 'private-token', refresh_token: 'private-refresh' }
            : { status: 'pending' },
        );
      throw Error('Unexpected request');
    }),
  );
  const engine = new SyncEngine(store);
  await new NotionConnection(engine).begin();
  const flow: any = await getValue('notion-oauth-pending', null);
  expect(flow.verifier.length).toBeGreaterThan(32);
  expect((await new NotionConnection(engine).info()).attempt).toBe('pending');
  complete = true;
  expect(await new NotionConnection(engine).info()).toMatchObject({
    oauthReady: true,
    attempt: 'complete',
  });
  expect((await engine.status()).config.notion.hasToken).toBe(true);
  expect(JSON.stringify(await engine.status())).not.toContain('private-');
  expect(JSON.stringify(await store.read())).not.toContain('private-');
  expect(await getValue('notion-oauth-pending', null)).toBeNull();
});

test('附件与元数据同一事务保存，恢复前备份不包含账号凭据', async () => {
  const { BrowserStore, saveAttachment, attachment, putValue, getValue } =
    await import('../extension/runtime/store.ts');
  const { addPaper } = await import('../core/library-operations.ts');
  const store = new BrowserStore();
  await store.initialize();
  const added = await store.transaction((db) =>
    addPaper(db, { title: 'PDF' }, 'workspace-default'),
  );
  const saved: any = await saveAttachment(
    added.result.paper.id,
    new File(['%PDF-offline'], 'paper.pdf', { type: 'application/pdf' }),
  );
  const file = saved.library.papers.find((p: any) => p.id === added.result.paper.id).attachments[0];
  expect(await (await attachment(file.id)).text()).toBe('%PDF-offline');
  await putValue('sync-config.json', { notion: { token: 'private-test-token' } });
  const backup = await store.read();
  await store.restore({
    ...backup,
    papers: backup.papers.map((p) => ({ ...p, title: p.title + ' restored' })),
  });
  expect(await getValue('before-restore', null)).toEqual(backup);
  expect(JSON.stringify(await store.read())).not.toContain('private-test-token');
  const current = await store.read();
  await expect(
    store.restore({
      ...backup,
      memberships: [{ paperId: 'missing', workspaceId: 'workspace-default', categoryIds: [] }],
    }),
  ).rejects.toThrow('归属');
  expect(await store.read()).toEqual(current);
});

test('Notion 读取失败不产生上传；中断任务在新实例重试后保留失败状态', async () => {
  const { BrowserStore, putValue } = await import('../extension/runtime/store.ts');
  const { SyncEngine } = await import('../extension/runtime/sync.ts');
  const store = new BrowserStore();
  await store.initialize();
  const engine = new SyncEngine(store);
  await engine.configure('notion', {
    enabled: true,
    token: 'private-token',
    dataSourceId: crypto.randomUUID(),
  });
  await putValue('sync-state.json', {
    base: { notion: 'previous' },
    jobs: [
      {
        id: 'interrupted',
        provider: 'notion',
        status: 'running',
        startedAt: '2026-10-26',
        warnings: [],
      },
    ],
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: any, init: any) => {
      expect(init.method).toBe('POST');
      expect(String(_url)).toContain('/query');
      return new Response('', { status: 403 });
    }),
  );
  const before = await store.read();
  await expect(new SyncEngine(store).run('notion')).rejects.toThrow('403');
  expect(await store.read()).toEqual(before);
  const status = await engine.status();
  expect(status.jobs.map((j) => j.status)).toEqual(['failed', 'failed']);
  expect(JSON.stringify(status)).not.toContain('private-token');
});

test('WASM 七种样式与原排版引擎一致，覆盖全部 37 种类型', async () => {
  const win = new Window();
  vi.stubGlobal('DOMParser', win.DOMParser);
  vi.stubGlobal('location', new URL('https://folio.test'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: any) => {
      const url = new URL(String(input));
      if (url.origin !== 'https://folio.test') throw Error('离线测试不允许外网请求');
      return new Response(
        await readFile(
          url.pathname === '/formatter.wasm'
            ? 'formatter/target/wasm32-unknown-unknown/release/folio_formatter.wasm'
            : 'public' + url.pathname,
        ),
      );
    }),
  );
  const { formatBibliography } = await import('../extension/runtime/format.ts');
  const papers = ITEM_TYPES.map((t) =>
    PaperSchema.parse({
      id: 'format-' + t.id,
      ...normalizeItemType({ itemType: t.id }),
      title: '排版测试 ' + t.id,
      authors: [{ family: 'Wang', given: 'Ming' }],
      year: 2024,
      number: 'TEST-001',
      publisher: 'Test',
      createdAt: '2026',
      updatedAt: '2026',
    }),
  );
  for (const style of STYLES) {
    const actual = await formatBibliography(papers, style.id);
    const expected = await nativeFormat(papers, style.id);
    expect(actual.entries).toHaveLength(37);
    expect(actual.text).toBe(expected.text);
    expect(actual.html).not.toContain('<script');
  }
  win.close();
}, 20000);

test.each([
  ['en-GB', 'My Library', 'Sample Workspace', '[Original source]'],
  ['zh-CN', '我的文献', '示例工作空间', '原始来源'],
])('new browser library follows %s', async (language, personalName, sampleName, noteLabel) => {
  vi.stubGlobal('navigator', { language });
  const { BrowserStore } = await import('../extension/runtime/store.ts');
  const store = new BrowserStore();
  await store.initialize();
  const library = await store.read();
  expect(library.workspaces.map(({ name }) => name)).toEqual([personalName, sampleName]);
  expect(library.papers[0].notes).toContain(noteLabel);
  await store.transaction((db) => {
    db.workspaces[0].name = 'Custom workspace';
  });
  await store.initialize();
  expect((await store.read()).workspaces[0].name).toBe('Custom workspace');
});
