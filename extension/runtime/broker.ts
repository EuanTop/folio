function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
export async function brokerRequest(origin: string, route: string, body?: unknown) {
  if ((await permission(origin)) === false)
    throw new BrokerError(
      'Folio 缺少授权服务的站点访问权限。请在扩展详情中允许访问 ' +
        new URL(origin).hostname +
        '；也可直接点击“连接 Notion”，在浏览器权限提示中允许访问。',
      'permission',
    );
  try {
    const response = await fetch(origin + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(12_000),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (data?.code && AUTH_MESSAGES[data.code])
        throw new BrokerError(authMessage(data.code), 'authorization', data.code, false);
      if (response.status >= 500 || response.status === 429)
        throw new BrokerError(
          `授权服务暂时不可用（HTTP ${response.status}），请稍后重试。`,
          'server',
        );
      throw new BrokerError(
        `授权未完成（HTTP ${response.status}），请从 Folio 重新连接 Notion。`,
        'authorization',
      );
    }
    if (!data) {
      throw new BrokerError('授权服务返回了非预期页面，可能被网络代理或安全验证拦截。', 'response');
    }
    return data;
  } catch (e) {
    if (e instanceof BrokerError) throw e;
    if (['TimeoutError', 'AbortError'].includes((e as Error).name))
      throw new BrokerError('访问授权服务超时，请检查当前浏览器的网络或代理后重试。', 'timeout');
    throw new BrokerError(
      '插件无法访问授权服务。请点击“检查连接”，确认站点权限及当前浏览器的网络。',
      'network',
    );
  }
}
export async function brokerDiagnostics(origin: string) {
  const started = Date.now();
  try {
    const data = await brokerRequest(origin, '/metadata');
    if (data.name !== 'folio-notion-oauth' || data.protocol !== 1)
      return {
        state: 'response',
        message: '收到的不是 Folio 授权服务响应，请检查代理是否返回了其他页面。',
        elapsedMs: Date.now() - started,
      };
    return {
      state: data.ready ? 'ready' : 'configuration',
      message: data.ready
        ? '插件已成功访问授权服务，可以重新点击“连接 Notion”。'
        : '服务在线，但项目授权配置未就绪。',
      elapsedMs: Date.now() - started,
    };
  } catch (e) {
    return {
      state: e instanceof BrokerError ? e.kind : 'network',
      message: (e as Error).message,
      elapsedMs: Date.now() - started,
    };
  }
}
export function brokerCredentials(data: any) {
  if (typeof data.access_token !== 'string' || !data.access_token)
    throw Error('Notion 未返回有效授权');
  return {
    token: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
  };
}
export async function beginBrokerFlow(origin: string) {
  const metadata = await brokerRequest(origin, '/metadata');
  if (metadata.name !== 'folio-notion-oauth' || metadata.protocol !== 1 || !metadata.ready)
    throw Error('Folio 的 Notion 账号连接尚未开通，需要项目方完成一次性配置');
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  );
  const data = await brokerRequest(origin, '/start', { challenge });
  if (!/^[a-f0-9]{64}$/.test(data.ticket || '')) throw Error('Notion 授权请求无效');
  const url = new URL(data.url);
  if (
    url.origin !== 'https://api.notion.com' ||
    url.pathname !== '/v1/oauth/authorize' ||
    url.searchParams.get('state') !== data.ticket ||
    url.searchParams.get('redirect_uri') !== origin + '/callback'
  )
    throw Error('Notion 授权地址无效');
  return {
    url: url.href,
    ticket: data.ticket,
    verifier,
    origin,
    expiresAt:
      typeof data.expiresAt === 'number'
        ? Math.min(data.expiresAt, Date.now() + AUTH_LIFETIME_MS)
        : Date.now() + AUTH_LIFETIME_MS,
  };
}
import { extensionAPI } from './platform.ts';
import { NOTION_OAUTH_BROKER } from '../../core/notion-oauth-config.ts';
import { AUTH_MESSAGES, AUTH_LIFETIME_MS, authMessage } from '../../core/notion-auth-state.ts';
// Invoke directly in the click handler: even an awaited permission check first
// can lose the browser's user gesture. Granted hosts do not prompt again.
export function requestNotionPermissions(): Promise<void> {
  const browser = extensionAPI();
  if (!browser?.permissions?.request)
    return Promise.reject(new BrokerError('请在 Folio 扩展页面中连接 Notion。', 'permission'));
  return browser.permissions
    .request({ origins: [NOTION_OAUTH_BROKER + '/*', 'https://api.notion.com/*'] })
    .then((granted) => {
      if (!granted)
        throw new BrokerError(
          '未允许站点访问，连接尚未开始。点击“连接 Notion”可再次授权。',
          'permission',
        );
    })
    .catch((e) => {
      if (e instanceof BrokerError) throw e;
      throw new BrokerError(
        '浏览器未能开启站点访问。请在扩展详情中允许 Folio 访问 Notion 和授权服务后重新连接。',
        'permission',
      );
    });
}
type Failure = 'permission' | 'timeout' | 'network' | 'server' | 'response' | 'authorization';
export class BrokerError extends Error {
  constructor(
    message: string,
    public kind: Failure,
    public code = '',
    public retryable = kind === 'network' || kind === 'timeout' || kind === 'server',
  ) {
    super(message);
  }
}
async function permission(origin: string) {
  const browser = extensionAPI();
  if (!browser?.permissions?.contains) return null;
  return browser.permissions.contains({ origins: [origin + '/*'] });
}
