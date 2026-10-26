import { createHash, randomBytes } from 'node:crypto';
import { NOTION_OAUTH_BROKER } from '../../core/notion-oauth-config.ts';
export function notionBrokerURL() {
  const value = process.env.FOLIO_NOTION_OAUTH_BROKER ?? NOTION_OAUTH_BROKER;
  if (!value) return '';
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw Error('Folio Notion 授权服务配置无效');
  return url.origin;
}
export async function brokerRequest(origin: string, route: string, body?: unknown) {
  try {
    const response = await fetch(origin + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
    });
    const data = await response.json();
    if (!response.ok) throw Error('授权未完成，请从 Folio 重新连接 Notion');
    return data;
  } catch (e) {
    if ((e as Error).message === '授权未完成，请从 Folio 重新连接 Notion') throw e;
    throw Error('暂时无法连接 Folio 授权服务，请稍后重试');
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
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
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
  return { url: url.href, ticket: data.ticket, verifier, origin };
}
