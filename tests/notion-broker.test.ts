import { brokerEnvironment } from './helpers/notion-broker.ts';
import { test, expect, vi, afterEach } from 'vitest';
import broker, {
  challengeFor,
  type BrokerEnv,
  OAuthFlow,
} from '../cloudflare/notion-oauth/index.ts';
import type { FlowState } from '../cloudflare/notion-oauth/flow.ts';
import { EXTENSION_ORIGIN } from '../core/extension-identity.ts';
const origin = 'https://folio-auth.example';
test('商店扩展 ID 必须由维护者显式配置，仍拒绝通配符和相似来源', async () => {
  const { env } = brokerEnvironment();
  const storeOrigin = 'chrome-extension://' + 'a'.repeat(32);
  const check = (source: string) =>
    broker.fetch(new Request(origin + '/metadata', { headers: { Origin: source } }), env);
  expect((await check(storeOrigin)).status).toBe(403);
  env.ADDITIONAL_EXTENSION_IDS = 'a'.repeat(32) + ',*,https://untrusted.example';
  const accepted = await check(storeOrigin);
  expect(accepted.status).toBe(200);
  expect(accepted.headers.get('Access-Control-Allow-Origin')).toBe(storeOrigin);
  const preflight = await broker.fetch(
    new Request(origin + '/start', {
      method: 'OPTIONS',
      headers: {
        Origin: storeOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    }),
    env,
  );
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(storeOrigin);
  expect((await check('https://untrusted.example')).status).toBe(403);
  expect((await check(storeOrigin + '.evil')).status).toBe(403);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
test('浏览器 OPTIONS、成功与失败响应只允许固定扩展来源', async () => {
  const { env, send } = brokerEnvironment();
  const preflight = await broker.fetch(
    new Request(origin + '/start', {
      method: 'OPTIONS',
      headers: {
        Origin: EXTENSION_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    }),
    env,
  );
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-origin')).toBe(EXTENSION_ORIGIN);
  const failed = await send('/start', { challenge: 'bad' });
  expect(failed.status).toBe(400);
  expect(failed.headers.get('access-control-allow-origin')).toBe(EXTENSION_ORIGIN);
  expect(
    (await send('/start', { challenge: 'a'.repeat(43) }, { Origin: 'https://untrusted.example' }))
      .status,
  ).toBe(403);
});
test('完整回调到本地确认：加密暂存、校验、丢失响应重试、确认清除；不重复换令牌', async () => {
  const { env, send, maps } = brokerEnvironment();
  const network = vi.fn(async () =>
    Response.json({ access_token: 'private-access', refresh_token: 'private-refresh' }),
  );
  vi.stubGlobal('fetch', network);
  const verifier = 'v'.repeat(43);
  const flow = await (await send('/start', { challenge: await challengeFor(verifier) })).json();
  expect(new URL(flow.url).searchParams.get('redirect_uri')).toBe(origin + '/callback');
  expect((await (await send('/exchange', { ticket: flow.ticket, verifier })).json()).stage).toBe(
    'waiting',
  );
  const callback = await send('/callback?state=' + flow.ticket + '&code=one-use');
  expect(callback.status).toBe(303);
  expect(callback.headers.get('location')).toBe(origin + '/done?flow=' + flow.ticket);
  expect(JSON.stringify([...maps.get(flow.ticket)!.values()])).not.toContain('private-access');
  const html = await (await send('/done?flow=' + flow.ticket)).text();
  expect(html).toContain('等待 Folio 接收');
  expect(html).not.toContain('private-access');
  expect(html).not.toContain('one-use');
  expect((await send('/exchange', { ticket: flow.ticket, verifier: 'x'.repeat(43) })).status).toBe(
    400,
  );
  for (let i = 0; i < 2; i++)
    expect(
      (await (await send('/exchange', { ticket: flow.ticket, verifier })).json()).access_token,
    ).toBe('private-access');
  await send('/callback?state=' + flow.ticket + '&code=duplicate');
  expect(network).toHaveBeenCalledTimes(1);
  expect((await send('/ack', { ticket: flow.ticket, verifier })).status).toBe(200);
  expect((await send('/exchange', { ticket: flow.ticket, verifier })).status).toBe(410);
  expect(JSON.stringify([...maps.get(flow.ticket)!.values()])).not.toContain('sealed');
  expect((await (await send('/status?flow=' + flow.ticket)).json()).stage).toBe('delivered');
  expect((await (await send('/metadata')).json()).ready).toBe(true);
  env.NOTION_CLIENT_SECRET = '';
  expect((await (await send('/metadata')).json()).ready).toBe(false);
});
test.each([
  ['invalid_client', 'notion_client_invalid', '应用凭据'],
  ['invalid_grant', 'notion_code_invalid', '授权码'],
  ['invalid_request', 'notion_code_invalid', '授权码'],
] as const)('Notion %s 在回调页和插件中均显示终态，不再假等待', async (provider, code, message) => {
  const { send } = brokerEnvironment();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        {
          error: provider,
          error_description:
            provider === 'invalid_request'
              ? 'OAuth code is invalid; must-not-leak'
              : 'must-not-leak',
        },
        { status: 400 },
      ),
    ),
  );
  const verifier = 'v'.repeat(43),
    flow = await (await send('/start', { challenge: await challengeFor(verifier) })).json();
  await send('/callback?state=' + flow.ticket + '&code=invalid');
  const response = await send('/exchange', { ticket: flow.ticket, verifier });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code, retryable: false, stage: 'failed' });
  const html = await (await send('/done?flow=' + flow.ticket)).text();
  expect(html).toContain(message);
  expect(html).not.toContain('must-not-leak');
});
test('取消、过期和对象在交换中重启，均有明确且持久的失败结果', async () => {
  const { send, maps, instances } = brokerEnvironment();
  const verifier = 'v'.repeat(43);
  const start = async () =>
    (await send('/start', { challenge: await challengeFor(verifier) })).json();
  const denied = await start();
  await send('/callback?state=' + denied.ticket + '&error=access_denied');
  expect((await (await send('/exchange', { ticket: denied.ticket, verifier })).json()).code).toBe(
    'auth_cancelled',
  );
  const interrupted = await start();
  const record = maps.get(interrupted.ticket)!.get('flow') as any;
  record.stage = 'exchanging';
  maps.get(interrupted.ticket)!.set('flow', record);
  instances.delete(interrupted.ticket);
  expect(
    (await (await send('/exchange', { ticket: interrupted.ticket, verifier })).json()).code,
  ).toBe('exchange_interrupted');
  const expired = await start();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 601000);
  expect((await send('/exchange', { ticket: expired.ticket, verifier })).status).toBe(410);
  expect((await send('/callback?state=forged&code=bad')).headers.get('location')).toBe(
    origin + '/done',
  );
});
test('并发回调只提交一次 Notion 令牌交换，轮询能看到 exchanging 阶段', async () => {
  const { send } = brokerEnvironment();
  let done: (r: Response) => void = () => {};
  const upstream = new Promise<Response>((r) => {
    done = r;
  });
  const network = vi.fn(() => upstream);
  vi.stubGlobal('fetch', network);
  const verifier = 'v'.repeat(43),
    flow = await (await send('/start', { challenge: await challengeFor(verifier) })).json();
  const first = send('/callback?state=' + flow.ticket + '&code=one-use');
  await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(1));
  expect((await (await send('/exchange', { ticket: flow.ticket, verifier })).json()).stage).toBe(
    'exchanging',
  );
  const second = await send('/callback?state=' + flow.ticket + '&code=duplicate');
  expect(second.status).toBe(303);
  done(Response.json({ access_token: 'private-access' }));
  await first;
  expect(network).toHaveBeenCalledTimes(1);
});
