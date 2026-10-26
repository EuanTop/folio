import { AUTH_LIFETIME_MS, authMessage } from '../../core/notion-auth-state.ts';

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
export const encode = (value: Uint8Array) =>
  btoa(String.fromCharCode(...value))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const decode = (value: string) =>
  Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export async function challengeFor(verifier: string) {
  return encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  );
}
export interface TokenEnv {
  NOTION_CLIENT_ID: string;
  NOTION_CLIENT_SECRET: string;
  PUBLIC_ORIGIN: string;
}
export class TokenError extends Error {
  constructor(
    public code: string,
    public detail?: {
      upstreamStatus: number;
      providerCode: string;
      responseType: string;
      codeRelated: boolean;
      clientRelated: boolean;
    },
  ) {
    super(authMessage(code));
  }
}
export async function tokens(env: TokenEnv, body: unknown) {
  let response: Response;
  try {
    response = await fetch('https://api.notion.com/v1/oauth/token', {
      method: 'POST',
      // Workers supports manual/follow, not the browser's "error" redirect mode.
      // Never follow a token-endpoint redirect with the application's credentials.
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
      headers: {
        Authorization: 'Basic ' + btoa(env.NOTION_CLIENT_ID + ':' + env.NOTION_CLIENT_SECRET),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new TokenError('exchange_interrupted');
  }
  const data = (await response.json().catch(() => null)) as any;
  if (!response.ok) {
    const candidate = data?.error || data?.code || '';
    const detail = {
      upstreamStatus: response.status,
      providerCode:
        typeof candidate === 'string' && /^[a-z_]{1,40}$/.test(candidate) ? candidate : 'unknown',
      responseType: response.headers.get('content-type')?.includes('json') ? 'json' : 'other',
      codeRelated: /\b(code|grant)\b/i.test(String(data?.message || data?.error_description || '')),
      clientRelated: /\bclient\b/i.test(String(data?.message || data?.error_description || '')),
    };
    if (data?.error === 'invalid_client' || data?.error === 'unauthorized_client')
      throw new TokenError('notion_client_invalid', detail);
    if (
      data?.error === 'invalid_grant' ||
      (data?.error === 'invalid_request' &&
        detail.codeRelated &&
        !detail.clientRelated &&
        (body as { grant_type?: string })?.grant_type === 'authorization_code')
    )
      throw new TokenError('notion_code_invalid', detail);
    throw new TokenError('notion_unavailable', detail);
  }
  if (typeof data?.access_token !== 'string' || !data.access_token)
    throw new TokenError('response_invalid');
  return {
    access_token: data.access_token,
    refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : '',
  };
}
type Flow = {
  challenge: string;
  createdAt: number;
  expiresAt: number;
  stage: 'waiting' | 'exchanging' | 'ready' | 'delivered' | 'failed';
  error?: string;
  detail?: TokenError['detail'];
  exchangeStartedAt?: number;
  sealed?: { iv: string; data: string };
};
export interface FlowState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    setAlarm(time: number): Promise<void>;
    deleteAll(): Promise<void>;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}
export interface FlowNamespace {
  getByName(name: string): { fetch(request: Request): Promise<Response> };
}

// Each authorization has one strongly-consistent coordinator. No polling through KV caches.
export class OAuthFlow {
  private boot: Promise<void>;
  constructor(
    private ctx: FlowState,
    private env: TokenEnv,
  ) {
    this.boot = ctx.blockConcurrencyWhile(async () => {
      const flow = await ctx.storage.get<Flow>('flow');
      if (flow?.stage === 'exchanging') {
        flow.stage = 'failed';
        flow.error = 'exchange_interrupted';
        delete flow.sealed;
        await ctx.storage.put('flow', flow);
      }
    });
  }
  private async save(flow: Flow) {
    await this.ctx.storage.put('flow', flow);
    await this.ctx.storage.setAlarm(flow.expiresAt);
  }
  private async key() {
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(this.env.NOTION_CLIENT_SECRET),
    );
    return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
  async fetch(request: Request): Promise<Response> {
    await this.boot;
    const route = new URL(request.url).pathname;
    const body = request.method === 'POST' ? ((await request.json()) as any) : {};
    let flow = await this.ctx.storage.get<Flow>('flow');
    if (route === '/init') {
      if (flow) return json({ code: 'flow_exists' }, 409);
      flow = {
        challenge: body.challenge,
        createdAt: Date.now(),
        expiresAt: Date.now() + AUTH_LIFETIME_MS,
        stage: 'waiting',
      };
      await this.save(flow);
      return json({ expiresAt: flow.expiresAt });
    }
    if (!flow) return json({ code: 'flow_missing', stage: 'failed', retryable: false }, 410);
    if (Date.now() >= flow.expiresAt) {
      await this.ctx.storage.deleteAll();
      return json({ code: 'auth_expired', stage: 'failed', retryable: false }, 410);
    }
    if (
      flow.stage === 'exchanging' &&
      Date.now() - (flow.exchangeStartedAt || flow.createdAt) > 30_000
    ) {
      flow.stage = 'failed';
      flow.error = 'exchange_interrupted';
      delete flow.sealed;
      await this.save(flow);
    }
    if (route === '/callback') {
      // Mark before the provider request. Duplicate callbacks cannot exchange a code twice.
      const shouldExchange = await this.ctx.blockConcurrencyWhile(async () => {
        const current = await this.ctx.storage.get<Flow>('flow');
        if (!current || current.stage !== 'waiting') return false;
        if (body.error || !body.code) {
          current.stage = 'failed';
          current.error = 'auth_cancelled';
          await this.save(current);
          return false;
        }
        current.stage = 'exchanging';
        current.exchangeStartedAt = Date.now();
        await this.save(current);
        return true;
      });
      if (shouldExchange) {
        try {
          const result = await tokens(this.env, {
            grant_type: 'authorization_code',
            code: body.code,
            redirect_uri: this.env.PUBLIC_ORIGIN + '/callback',
          });
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const cipher = await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv },
            await this.key(),
            new TextEncoder().encode(JSON.stringify(result)),
          );
          flow.stage = 'ready';
          flow.sealed = { iv: encode(iv), data: encode(new Uint8Array(cipher)) };
        } catch (e) {
          flow.stage = 'failed';
          flow.error = e instanceof TokenError ? e.code : 'exchange_interrupted';
          flow.detail = e instanceof TokenError ? e.detail : undefined;
          delete flow.sealed;
        }
        await this.save(flow);
      }
      flow = (await this.ctx.storage.get<Flow>('flow'))!;
      return json({
        stage: flow.stage,
        code: flow.error,
        detail: flow.detail,
        expiresAt: flow.expiresAt,
      });
    }
    if (route === '/status')
      return json({
        stage: flow.stage,
        code: flow.error,
        detail: flow.detail,
        expiresAt: flow.expiresAt,
      });
    if (
      !/^[A-Za-z0-9_-]{43,128}$/.test(body.verifier || '') ||
      (await challengeFor(body.verifier)) !== flow.challenge
    )
      return json({ code: 'invalid_verifier', stage: 'failed', retryable: false }, 400);
    if (flow.stage === 'failed')
      return json(
        { code: flow.error, detail: flow.detail, stage: 'failed', retryable: false },
        400,
      );
    if (route === '/ack') {
      if (flow.stage === 'ready' || flow.stage === 'delivered') {
        flow.stage = 'delivered';
        delete flow.sealed;
        flow.expiresAt = Math.min(flow.expiresAt, Date.now() + 60_000);
        await this.save(flow);
        return json({ status: 'acknowledged' });
      }
      return json({ code: 'flow_not_ready' }, 409);
    }
    if (route === '/exchange') {
      if (flow.stage === 'delivered')
        return json({ code: 'already_delivered', stage: 'failed', retryable: false }, 410);
      if (flow.stage !== 'ready' || !flow.sealed)
        return json({ status: 'pending', stage: flow.stage, expiresAt: flow.expiresAt }, 202);
      const raw = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: decode(flow.sealed.iv) },
        await this.key(),
        decode(flow.sealed.data),
      );
      // Same verifier may retry delivery until durable client acknowledgement; no second Notion POST.
      return json(JSON.parse(new TextDecoder().decode(raw)));
    }
    return json({ code: 'not_found' }, 404);
  }
}
