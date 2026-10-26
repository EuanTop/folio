import { test, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('../extension/runtime/platform.ts', () => ({
  extensionAPI: () => (globalThis as any).browser,
}));
const origin = 'https://folio-auth.example';
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('browser', { runtime: { id: 'test' } });
});
afterEach(() => vi.unstubAllGlobals());
test('浏览器权限被收回时不发请求，提示精确站点且不要求用户提供 Token', async () => {
  vi.stubGlobal('browser', {
    runtime: { id: 'test' },
    permissions: { contains: vi.fn(async () => false) },
  });
  vi.stubGlobal('fetch', vi.fn());
  const { brokerDiagnostics } = await import('../extension/runtime/broker.ts');
  const result = await brokerDiagnostics(origin);
  expect(result.state).toBe('permission');
  expect(result.message).toContain('folio-auth.example');
  expect(fetch).not.toHaveBeenCalled();
});
test.each([
  [
    'timeout',
    () => {
      throw new DOMException('sensitive endpoint', 'TimeoutError');
    },
  ],
  [
    'network',
    () => {
      throw TypeError('sensitive endpoint');
    },
  ],
  ['response', () => new Response('<html>intercepted</html>')],
  ['server', () => new Response('private upstream response', { status: 503 })],
  ['authorization', () => new Response('private upstream response', { status: 400 })],
] as const)('浏览器连接诊断区分 %s，不泄露原始异常或响应', async (kind, reply) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => reply()),
  );
  const { brokerDiagnostics } = await import('../extension/runtime/broker.ts');
  const result = await brokerDiagnostics(origin);
  expect(result.state).toBe(kind);
  expect(result.message).not.toContain('sensitive');
  expect(result.message).not.toContain('private');
});
test('插件内检查返回 ready，且请求不携带浏览器 Cookie', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ name: 'folio-notion-oauth', protocol: 1, ready: true })),
  );
  const { brokerDiagnostics } = await import('../extension/runtime/broker.ts');
  expect((await brokerDiagnostics(origin)).state).toBe('ready');
  expect(fetch).toHaveBeenCalledWith(
    origin + '/metadata',
    expect.objectContaining({ credentials: 'omit' }),
  );
});
test('连接直接请求两个必要站点，保留点击手势，不先异步检查权限', async () => {
  const request = vi.fn(async () => true);
  const contains = vi.fn(async () => false);
  vi.stubGlobal('browser', { permissions: { request, contains } });
  const { requestNotionPermissions } = await import('../extension/runtime/broker.ts');
  const permission = requestNotionPermissions();
  // This assertion intentionally precedes await: deferring request loses the gesture.
  expect(request).toHaveBeenCalledWith({
    origins: ['https://folio-notion-oauth.euan-9b2.workers.dev/*', 'https://api.notion.com/*'],
  });
  expect(contains).not.toHaveBeenCalled();
  await expect(permission).resolves.toBeUndefined();
});
test.each([false, 'browser-error'])(
  '拒绝或无法请求权限时明确终止，且不发网络请求：%s',
  async (outcome) => {
    vi.stubGlobal('browser', {
      permissions: {
        request: vi.fn(async () => {
          if (outcome === 'browser-error') throw Error('private browser details');
          return false;
        }),
      },
    });
    vi.stubGlobal('fetch', vi.fn());
    const { requestNotionPermissions } = await import('../extension/runtime/broker.ts');
    await expect(requestNotionPermissions()).rejects.toMatchObject({
      kind: 'permission',
      retryable: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  },
);
