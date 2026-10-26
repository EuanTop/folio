import { test, expect, vi } from 'vitest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ConnectorSessions } from '../server/connector.ts';
import {
  EXTENSION_ID,
  EXTENSION_ORIGIN,
  EXTENSION_PUBLIC_KEY,
  CONNECTOR_PROTOCOL,
} from '../core/extension-identity.ts';
import { discover, localEndpoint, savedSession } from '../server/legacy-extension-connection.ts';
import { appURL } from '../extension/connection.ts';
const origin = EXTENSION_ORIGIN,
  otherOrigin = 'chrome-extension://' + 'a'.repeat(32);
const consent = () => ({ instanceId: randomUUID(), nonce: 'a'.repeat(64), consent: true });
test('固定扩展身份、显式连接、散列持久化和撤销；没有旧连接迁移', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-app-session-'));
  try {
    await writeFile(
      path.join(dir, 'connector-clients.json'),
      JSON.stringify([{ token: 'obsolete' }]),
    );
    const sessions = new ConnectorSessions(dir);
    expect(await sessions.list()).toHaveLength(0);
    expect(() => sessions.issue(otherOrigin, consent())).toThrow('扩展');
    expect(() => sessions.issue(origin, { ...consent(), consent: false })).toThrow();
    const input = consent(),
      created = await sessions.issue(origin, input);
    expect(created.protocol).toBe(2);
    expect(await sessions.issue(origin, input)).toEqual(created);
    expect(await sessions.authorize(created.token, origin, '/api/library')).toBe(true);
    expect(await sessions.authorize(created.token, otherOrigin, '/api/library')).toBe(false);
    expect(await sessions.authorize(created.token, origin, '/api/session')).toBe(false);
    expect(await sessions.authorize('folio_ext_' + 'a'.repeat(64), origin, '/api/library')).toBe(
      false,
    );
    const file = await readFile(path.join(dir, 'extension-sessions.json'), 'utf8');
    expect(file).not.toContain(created.token);
    expect(JSON.stringify(await sessions.list())).not.toContain('hash');
    const restarted = new ConnectorSessions(dir);
    expect(await restarted.authorize(created.token, origin, '/api/library')).toBe(true);
    await restarted.revoke(created.clientId);
    expect(await restarted.authorize(created.token, origin, '/api/library')).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('重连替换本配置凭据，并发连接不影响其他浏览器配置', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-app-profiles-'));
  try {
    const sessions = new ConnectorSessions(dir),
      a = consent(),
      b = consent();
    const [first, other] = await Promise.all([
      sessions.issue(origin, a),
      sessions.issue(origin, b),
    ]);
    const replaced = await sessions.issue(origin, { ...a, nonce: 'b'.repeat(64) });
    expect(await sessions.list()).toHaveLength(2);
    expect(await sessions.authorize(first.token, origin, '/api/library')).toBe(false);
    expect(await sessions.authorize(replaced.token, origin, '/api/library')).toBe(true);
    expect(await sessions.authorize(other.token, origin, '/api/library')).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('固定 key 与扩展 ID 一致；入口路由完全指向扩展内部，拒绝旧凭据', () => {
  const hash = createHash('sha256')
    .update(Buffer.from(EXTENSION_PUBLIC_KEY, 'base64'))
    .digest('hex')
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
  expect(hash).toBe(EXTENSION_ID);
  expect(appURL((p) => origin + p, 'settings')).toBe(origin + '/app.html#/settings');
  expect(appURL((p) => origin + p, 'library')).not.toContain('http:');
  expect(savedSession({ token: 'old-connection', endpoint: 'http://localhost:4174' })).toBeNull();
  expect(() => localEndpoint('https://example.org')).toThrow();
});
test('发现只接受当前协议与当前 Folio 扩展身份，不兼容旧服务', async () => {
  const calls: string[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    return Response.json({
      name: 'folio',
      connectorProtocol: CONNECTOR_PROTOCOL,
      extensionId: EXTENSION_ID,
    });
  }) as unknown as typeof fetch;
  const found = await discover(
    ['https://evil.example', 'http://127.0.0.1.evil.example', 'http://127.0.0.1:4174'],
    fetcher,
  );
  expect(calls).toEqual(['http://127.0.0.1:4174/api/health']);
  expect(found?.endpoint).toBe('http://127.0.0.1:4174');
  const old = vi.fn(async () =>
    Response.json({ name: 'folio', connectorProtocol: 1 }),
  ) as unknown as typeof fetch;
  expect(await discover(['http://localhost:4174'], old)).toBeNull();
});
test('内置应用实际访问同一文献库、笔记与格式化，旧令牌和外部扩展被拒绝', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-app-api-'));
  vi.stubEnv('FOLIO_DATA_DIR', dir);
  try {
    const { default: app } = await import('../server/app.ts');
    const send = (
      route: string,
      body?: unknown,
      headers: Record<string, string> = {},
      method?: string,
    ) =>
      app.request('http://localhost/api' + route, {
        method: method || (body === undefined ? 'GET' : 'POST'),
        headers: { Host: 'localhost', 'Content-Type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const ext = { Origin: origin };
    expect((await send('/health', undefined, ext)).status).toBe(200);
    const backend = await (await send('/session')).json();
    expect(
      (
        await send('/connector/library', undefined, {
          ...ext,
          Authorization: 'Bearer ' + backend.token,
        })
      ).status,
    ).toBe(401);
    expect((await send('/connector/session', consent(), { Origin: otherOrigin })).status).toBe(403);
    expect((await send('/connector/session', consent())).status).toBe(400);
    const created = await (await send('/connector/session', consent(), ext)).json();
    const auth = { ...ext, Authorization: 'Bearer ' + created.token };
    const current = await (await send('/connector/current', undefined, auth)).json();
    expect(current.id).toBe(created.clientId);
    expect(current.token).toBeUndefined();
    const agent = await (await send('/agent/config', undefined, auth)).json();
    expect(agent.transport).toBe('stdio');
    expect(JSON.parse(agent.json).mcpServers.folio.env.FOLIO_DATA_DIR).toBe(dir);
    expect(JSON.stringify(agent)).not.toContain(created.token);
    expect(JSON.stringify(agent)).not.toContain(backend.token);
    // Extension GET requests can omit Origin; a valid v2 bearer still identifies the session.
    const noOrigin = { Authorization: 'Bearer ' + created.token };
    const currentWithoutOrigin = await send('/connector/current', undefined, noOrigin);
    expect(currentWithoutOrigin.status).toBe(200);
    expect((await currentWithoutOrigin.json()).id).toBe(created.clientId);
    expect((await send('/connector/library', undefined, noOrigin)).status).toBe(200);
    expect(
      (await send('/connector/current', undefined, { ...noOrigin, 'Sec-Fetch-Site': 'cross-site' }))
        .status,
    ).toBe(200);
    expect((await send('/session', undefined, noOrigin)).status).toBe(401);
    expect((await send('/connector/current')).status).toBe(401);
    expect((await send('/library', undefined, { Authorization: 'Bearer invalid' })).status).toBe(
      401,
    );
    expect(
      (await send('/connector/current', undefined, { ...noOrigin, Origin: 'http://localhost' }))
        .status,
    ).toBe(401);
    expect(
      (await send('/connector/current', undefined, { ...noOrigin, Origin: otherOrigin })).status,
    ).toBe(403);
    const added = await (
      await send(
        '/papers',
        {
          workspaceId: 'workspace-default',
          paper: { title: 'Embedded app fixture', type: 'book', year: 2024 },
        },
        auth,
      )
    ).json();
    const id = added.result.paper.id;
    expect(
      (
        await send(
          '/papers/' + id + '/notes',
          { markdown: '# Shared notes', expectedNotesUpdatedAt: '' },
          auth,
          'PATCH',
        )
      ).status,
    ).toBe(200);
    const library = await (await send('/library', undefined, auth)).json();
    expect(library.papers.find((p: any) => p.id === id).notes).toBe('# Shared notes');
    expect((await send('/format', { paperIds: [id], style: 'gbt2015' }, auth)).status).toBe(200);
    expect((await send('/session', undefined, auth)).status).toBe(401);
    expect((await send('/connector/pair', {}, auth)).status).toBe(404);
    expect((await send('/connector/claim', {}, auth)).status).toBe(404);
    expect(
      (await send('/connector/clients/' + created.clientId, undefined, auth, 'DELETE')).status,
    ).toBe(200);
    expect((await send('/library', undefined, auth)).status).toBe(401);
    expect((await send('/library', undefined, noOrigin)).status).toBe(401);
    expect((await send('/connector/current', undefined, noOrigin)).status).toBe(401);
  } finally {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});
