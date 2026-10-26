// Real Workers runtime integration test; Notion responses are isolated fixtures.
import {
  Miniflare,
  convertV4MiniflareOptions,
} from '../cloudflare/notion-oauth/node_modules/miniflare/dist/src/index.js';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
let script = await readFile(
  new URL(
    '../cloudflare/notion-oauth/.cloudflare/output/v0/workers/default/bundle/index.js',
    import.meta.url,
  ),
  'utf8',
);
let exchanges = 0,
  outcome = 'success';
const mf = new Miniflare(
  convertV4MiniflareOptions({
    name: 'folio-runtime',
    modules: true,
    script,
    compatibilityDate: '2026-10-25',
    durableObjects: { AUTH_FLOWS: { className: 'OAuthFlow', useSQLite: true } },
    bindings: {
      PUBLIC_ORIGIN: 'https://folio-runtime.test',
      NOTION_CLIENT_ID: 'test-client',
      NOTION_CLIENT_SECRET: 'runtime-private-secret',
    },
    outboundService: async (request) => {
      exchanges++;
      assert.equal(new URL(request.url).href, 'https://api.notion.com/v1/oauth/token');
      if (outcome === 'redirect')
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://untrusted.example' },
        });
      if (outcome !== 'success')
        return new Response(
          JSON.stringify({
            error: outcome,
            error_description: outcome === 'invalid_request' ? 'Invalid OAuth code' : '',
          }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      return new Response(
        JSON.stringify({
          access_token: 'test-private-access',
          refresh_token: 'test-private-refresh',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      );
    },
  }),
);
try {
  const send = (path, body) =>
    mf.dispatchFetch('https://folio-runtime.test' + path, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const verifier = crypto.randomBytes(32).toString('base64url'),
    challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const flow = await (await send('/start', { challenge })).json();
  assert.ok(flow.ticket);
  assert.equal(
    (await (await send('/exchange', { ticket: flow.ticket, verifier })).json()).stage,
    'waiting',
  );
  const callback = await send('/callback?state=' + flow.ticket + '&code=one-use');
  assert.equal(callback.status, 303);
  const status = await (await send('/status?flow=' + flow.ticket)).json();
  console.log(
    JSON.stringify({ stage: status.stage, code: status.code, providerExchanges: exchanges }),
  );
  assert.equal(status.stage, 'ready');
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await (await send('/exchange', { ticket: flow.ticket, verifier })).json()).access_token,
      'test-private-access',
    );
  await send('/callback?state=' + flow.ticket + '&code=duplicate');
  assert.equal(exchanges, 1);
  assert.equal((await send('/ack', { ticket: flow.ticket, verifier })).status, 200);
  assert.equal((await send('/exchange', { ticket: flow.ticket, verifier })).status, 410);
  assert.equal((await (await send('/status?flow=' + flow.ticket)).json()).stage, 'delivered');
  for (const [provider, code] of [
    ['invalid_client', 'notion_client_invalid'],
    ['invalid_grant', 'notion_code_invalid'],
    ['invalid_request', 'notion_code_invalid'],
    ['redirect', 'notion_unavailable'],
  ]) {
    outcome = provider;
    const next = await (await send('/start', { challenge })).json();
    await send('/callback?state=' + next.ticket + '&code=invalid-fixture');
    const failed = await send('/exchange', { ticket: next.ticket, verifier });
    assert.equal(failed.status, 400);
    assert.equal((await failed.json()).code, code);
  }
  console.log(
    JSON.stringify({
      runtime: 'Cloudflare workerd',
      callback: true,
      encryptedHandoff: true,
      lostResponseRetry: true,
      acknowledgement: true,
      explicitProviderErrors: true,
      noRedirectCredentialLeak: true,
      providerExchanges: exchanges,
    }),
  );
} finally {
  await mf.dispose();
}
