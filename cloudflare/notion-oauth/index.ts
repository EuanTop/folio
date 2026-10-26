// Folio OAuth broker: per-flow coordination, explicit outcomes, no document content.
import { EXTENSION_ORIGIN } from '../../core/extension-identity.ts';
import { authMessage } from '../../core/notion-auth-state.ts';
import { json, tokens, TokenError, type TokenEnv, type FlowNamespace } from './flow.ts';
export { OAuthFlow, challengeFor } from './flow.ts';
export interface BrokerEnv extends TokenEnv {
  AUTH_FLOWS: FlowNamespace;
  // Comma-separated store IDs; never a wildcard or a request-supplied value.
  ADDITIONAL_EXTENSION_IDS?: string;
}
function publicOrigin(env: BrokerEnv) {
  const url = new URL(env.PUBLIC_ORIGIN);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Not configured');
  return url.origin;
}
function ready(env: BrokerEnv) {
  try {
    return !!(
      publicOrigin(env) &&
      env.NOTION_CLIENT_ID &&
      env.NOTION_CLIENT_SECRET &&
      env.AUTH_FLOWS
    );
  } catch {
    return false;
  }
}
function ticket(value: string) {
  return /^[a-f0-9]{64}$/.test(value);
}
function flowRequest(env: BrokerEnv, id: string, route: string, body?: unknown) {
  return env.AUTH_FLOWS.getByName(id).fetch(
    new Request('https://flow.internal' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}
const phases: Record<string, string> = {
  waiting: '尚未收到 Notion 授权结果。请完成 Notion 页面中的授权。',
  exchanging: '已收到 Notion 回调，正在确认账号授权。',
  ready: 'Notion 授权已确认，等待 Folio 接收结果。请返回发起连接的 Folio 页面。',
  delivered: 'Folio 已保存授权。请返回 Folio 选择存储页面。',
};
const doneScript = `(()=>{const id=document.body.dataset.flow;if(!id)return;const started=Date.now();const p=document.getElementById('result');async function check(){try{const r=await fetch('/status?flow='+encodeURIComponent(id),{cache:'no-store'});const d=await r.json();p.textContent=d.message;if(d.stage==='failed'||d.stage==='delivered')return;}catch{p.textContent='暂时无法确认授权状态，请返回 Folio 查看连接结果。';}if(Date.now()-started<60000)setTimeout(check,1500);else p.textContent+=' 若 Folio 仍未继续，请查看 Folio 中的具体错误提示。';}check();})();`;
const handler = {
  async fetch(request: Request, env: BrokerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/metadata')
      return json({
        name: 'folio-notion-oauth',
        protocol: 1,
        handoffVersion: 2,
        ready: ready(env),
      });
    if (!ready(env)) return json({ code: 'notion_client_invalid', retryable: false }, 503);
    try {
      if (request.method === 'POST' && url.pathname === '/start') {
        const data = (await request.json()) as any;
        if (!/^[A-Za-z0-9_-]{43}$/.test(data.challenge || ''))
          return json({ code: 'invalid_challenge', retryable: false }, 400);
        const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
          v.toString(16).padStart(2, '0'),
        ).join('');
        const response = await flowRequest(env, id, '/init', { challenge: data.challenge });
        if (!response.ok) return response;
        const { expiresAt } = (await response.json()) as any;
        const auth = new URL('https://api.notion.com/v1/oauth/authorize');
        for (const [k, v] of Object.entries({
          client_id: env.NOTION_CLIENT_ID,
          redirect_uri: publicOrigin(env) + '/callback',
          response_type: 'code',
          owner: 'user',
          state: id,
        }))
          auth.searchParams.set(k, v);
        return json({ ticket: id, url: auth.href, expiresAt });
      }
      if (request.method === 'GET' && url.pathname === '/callback') {
        const id = url.searchParams.get('state') || '';
        if (ticket(id))
          await flowRequest(env, id, '/callback', {
            code: url.searchParams.get('code'),
            error: url.searchParams.get('error'),
          });
        return new Response(null, {
          status: 303,
          headers: {
            Location: publicOrigin(env) + '/done' + (ticket(id) ? '?flow=' + id : ''),
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
          },
        });
      }
      if (request.method === 'GET' && url.pathname === '/status') {
        const id = url.searchParams.get('flow') || '';
        const response = ticket(id)
          ? await flowRequest(env, id, '/status')
          : json({ stage: 'failed', code: 'flow_missing' }, 410);
        const data = (await response.json()) as any;
        return json(
          {
            stage: data.stage || 'failed',
            code: data.code,
            detail: data.detail,
            message:
              data.stage === 'failed'
                ? authMessage(data.code)
                : phases[data.stage] || authMessage('flow_missing'),
            expiresAt: data.expiresAt,
          },
          response.status,
        );
      }
      if (request.method === 'GET' && url.pathname === '/done.js')
        return new Response(doneScript, {
          headers: { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' },
        });
      if (request.method === 'GET' && url.pathname === '/done') {
        const id = url.searchParams.get('flow') || '';
        let message = '此授权页面已失效，请回到 Folio 重新连接 Notion。';
        if (ticket(id)) {
          const data = (await (await flowRequest(env, id, '/status')).json()) as any;
          message =
            data.stage === 'failed' ? authMessage(data.code) : phases[data.stage] || message;
        }
        return new Response(
          '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Folio 授权结果</title><style>body{font-family:system-ui;max-width:520px;margin:15vh auto;padding:24px;color:#182235}h1{font-size:24px}p{color:#64748b;line-height:1.7}</style><body data-flow="' +
            (ticket(id) ? id : '') +
            '"><h1>Folio · Notion 授权</h1><p id="result">' +
            message +
            '</p><p>此页面只负责账号授权；请在 Folio 中选择存储页面。</p><script src="/done.js" defer></script></body></html>',
          {
            headers: {
              'Content-Type': 'text/html;charset=utf-8',
              'Cache-Control': 'no-store',
              'Referrer-Policy': 'no-referrer',
              'Content-Security-Policy':
                "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
            },
          },
        );
      }
      if (request.method === 'POST' && ['/exchange', '/ack'].includes(url.pathname)) {
        const data = (await request.json()) as any;
        if (!ticket(data.ticket || ''))
          return json({ code: 'flow_missing', stage: 'failed', retryable: false }, 400);
        return flowRequest(env, data.ticket, url.pathname, { verifier: data.verifier });
      }
      if (request.method === 'POST' && url.pathname === '/refresh') {
        const data = (await request.json()) as any;
        if (
          typeof data.refresh_token !== 'string' ||
          !data.refresh_token ||
          data.refresh_token.length > 4096
        )
          return json({ code: 'response_invalid', retryable: false }, 400);
        return json(
          await tokens(env, { grant_type: 'refresh_token', refresh_token: data.refresh_token }),
        );
      }
      return json({ code: 'not_found' }, 404);
    } catch (e) {
      return json(
        {
          code: e instanceof TokenError ? e.code : 'exchange_interrupted',
          stage: 'failed',
          retryable: false,
        },
        400,
      );
    }
  },
};
export default {
  async fetch(request: Request, env: BrokerEnv): Promise<Response> {
    const origin = request.headers.get('Origin');
    const extensionOrigins = new Set([
      EXTENSION_ORIGIN,
      ...(env.ADDITIONAL_EXTENSION_IDS || '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => /^[a-p]{32}$/.test(id))
        .map((id) => 'chrome-extension://' + id),
    ]);
    const extensionAllowed = !!origin && extensionOrigins.has(origin);
    if (origin && !extensionAllowed && origin !== new URL(request.url).origin)
      return json({ error: 'Origin is not allowed' }, 403);
    const cors = new Headers();
    if (extensionAllowed) {
      cors.set('Access-Control-Allow-Origin', origin!);
      cors.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      cors.set('Access-Control-Allow-Headers', 'Content-Type');
      cors.set('Access-Control-Max-Age', '600');
      cors.set('Vary', 'Origin');
    }
    let response: Response;
    if (request.method === 'OPTIONS') {
      const method = request.headers.get('Access-Control-Request-Method') || '';
      const headers = (request.headers.get('Access-Control-Request-Headers') || '')
        .toLowerCase()
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      if (
        !extensionAllowed ||
        !['GET', 'POST'].includes(method) ||
        headers.some((h) => h !== 'content-type')
      )
        response = json({ error: 'Preflight is not allowed' }, 403);
      else response = new Response(null, { status: 204 });
    } else response = await handler.fetch(request, env);
    const headers = new Headers(response.headers);
    cors.forEach((value, key) => headers.set(key, value));
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
