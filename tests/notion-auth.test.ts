import { test, expect, vi, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LibraryStore } from '../core/store.ts';
import { SyncEngine } from '../server/sync/engine.ts';
import { NotionConnection } from '../server/sync/notion-auth.ts';
vi.mock('../core/notion-oauth-config.ts', () => ({ NOTION_OAUTH_BROKER: '' }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
test('Notion 验证超时会结束请求并保留之前的连接，不记录新令牌', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'folio-notion-timeout-'));
  try {
    const engine = new SyncEngine(new LibraryStore(root));
    await engine.configure('notion', { token: 'previous-private-token', enabled: false });
    const controller = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        started();
        return new Promise((_resolve, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }),
        );
      }),
    );
    const connection = new NotionConnection(engine);
    const failed = expect(connection.call('/users/me')).rejects.toThrow('连接 Notion 超时');
    await waiting;
    controller.abort(new DOMException('deadline', 'TimeoutError'));
    await failed;
    expect((await engine.config()).notion.token).toBe('previous-private-token');
    expect(JSON.stringify(await engine.status())).not.toContain('private-token');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('Notion 网络故障明确报错，页面搜索失败不会被当作空页面列表', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'folio-notion-offline-'));
  try {
    const engine = new SyncEngine(new LibraryStore(root));
    await engine.configure('notion', { token: 'private-token', enabled: false });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(new NotionConnection(engine).pages()).rejects.toThrow('无法连接 Notion');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('Notion OAuth 校验 state、阻止重放并隐藏访问与刷新凭据', async () => {
  vi.stubEnv('FOLIO_NOTION_CLIENT_ID', 'test-client');
  vi.stubEnv('FOLIO_NOTION_CLIENT_SECRET', 'test-secret');
  const root = await mkdtemp(path.join(tmpdir(), 'folio-oauth-'));
  try {
    const engine = new SyncEngine(new LibraryStore(root));
    const connection = new NotionConnection(engine);
    const network = vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url.endsWith('/oauth/token')) {
        expect(init.headers).toMatchObject({
          Authorization: 'Basic ' + Buffer.from('test-client:test-secret').toString('base64'),
        });
        expect(JSON.parse(String(init.body)).redirect_uri).toContain('127.0.0.1');
        return Response.json({
          access_token: 'mock-access-private',
          refresh_token: 'mock-refresh-private',
        });
      }
      throw Error('unexpected request');
    });
    vi.stubGlobal('fetch', network);
    const start = await connection.begin();
    const url = new URL(start.url);
    expect(url.hostname).toBe('api.notion.com');
    expect(url.searchParams.get('client_id')).toBe('test-client');
    await expect(connection.finish('code', 'forged')).rejects.toThrow('不匹配');
    expect(network).not.toHaveBeenCalled();
    await connection.finish('code', url.searchParams.get('state')!);
    const cfg = await engine.config();
    expect(cfg.notion.token).toBe('mock-access-private');
    expect(JSON.stringify(await engine.status())).not.toContain('mock-access-private');
    expect(JSON.stringify(await engine.status())).not.toContain('mock-refresh-private');
    await expect(connection.finish('code', url.searchParams.get('state')!)).rejects.toThrow(
      '不匹配',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('没有项目 OAuth 凭据时明确不可用，不提供虚假授权 URL', async () => {
  vi.stubEnv('FOLIO_NOTION_CLIENT_ID', '');
  vi.stubEnv('FOLIO_NOTION_CLIENT_SECRET', '');
  const connection = new NotionConnection(
    new SyncEngine(new LibraryStore('/tmp/not-used-folio-auth')),
  );
  await expect(connection.begin()).rejects.toThrow('尚未配置');
});
