import { CONNECTOR_PROTOCOL, EXTENSION_ID } from '../core/extension-identity.ts';
export const SESSION_KEY = 'folioSessionV2';
export type FolioSession = {
  protocol: 2;
  extensionId: string;
  endpoint: string;
  token: string;
  clientId: string;
};
export class ConnectionError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}
export function localEndpoint(value: string) {
  const u = new URL(value);
  if (
    u.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(u.hostname) ||
    u.username ||
    u.password ||
    u.pathname !== '/' ||
    u.search ||
    u.hash
  )
    throw Error('Folio 后台服务不可用');
  return u.origin;
}
export function savedSession(value: unknown): FolioSession | null {
  const v = value as Partial<FolioSession> | null;
  if (
    !v ||
    v.protocol !== CONNECTOR_PROTOCOL ||
    v.extensionId !== EXTENSION_ID ||
    !v.token?.match(/^folio_app2_[a-f0-9]{64}$/) ||
    typeof v.clientId !== 'string' ||
    typeof v.endpoint !== 'string'
  )
    return null;
  try {
    return { ...v, endpoint: localEndpoint(v.endpoint) } as FolioSession;
  } catch {
    return null;
  }
}
export async function request(
  endpoint: string,
  route: string,
  token = '',
  body?: unknown,
  fetcher: typeof fetch = fetch,
) {
  const r = await fetcher(localEndpoint(endpoint) + '/api' + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  let data: any;
  try {
    data = await r.json();
  } catch {
    throw new ConnectionError('Folio 后台服务暂时不可用', r.status);
  }
  if (!r.ok)
    throw new ConnectionError(
      r.status === 401 ? '请在 Folio 中连接文献库' : data.error || '操作未完成',
      r.status,
    );
  return data;
}
export async function discover(candidates: string[], fetcher: typeof fetch = fetch) {
  const origins = [
    ...new Set(
      candidates.flatMap((v) => {
        try {
          return [localEndpoint(v)];
        } catch {
          return [];
        }
      }),
    ),
  ].slice(0, 4);
  const found = await Promise.all(
    origins.map(async (endpoint) => {
      try {
        const r = await fetcher(endpoint + '/api/health', { signal: AbortSignal.timeout(1500) }),
          d = await r.json();
        return r.ok &&
          d.name === 'folio' &&
          d.connectorProtocol === CONNECTOR_PROTOCOL &&
          d.extensionId === EXTENSION_ID
          ? { endpoint }
          : null;
      } catch {
        return null;
      }
    }),
  );
  return found.find(Boolean) || null;
}
export type AppRoute = 'library' | 'settings' | 'connect';
export function appURL(getURL: (p: string) => string, route: AppRoute = 'library') {
  return getURL('/app.html') + '#/' + route;
}
