import type { SyncConfig } from '../../core/sync-types.ts';
import type { SyncEngine } from './sync.ts';
import { getValue, putValue } from './store.ts';
import { NOTION_OAUTH_BROKER } from '../../core/notion-oauth-config.ts';
import { request, textOf } from '../../server/sync/http.ts';
import { beginBrokerFlow, brokerRequest, brokerCredentials, BrokerError } from './broker.ts';
import { AUTH_LIFETIME_MS, authMessage } from '../../core/notion-auth-state.ts';
export async function refreshNotionToken(config: SyncConfig['notion']) {
  if (!config.refreshToken) throw Error('Notion 授权已过期，请重新连接');
  return brokerCredentials(
    await brokerRequest(NOTION_OAUTH_BROKER, '/refresh', { refresh_token: config.refreshToken }),
  );
}
export class NotionConnection {
  constructor(private engine: SyncEngine) {}
  async info() {
    return navigator.locks.request('folio-notion-auth', async () => {
      const flow = await getValue<any>('notion-oauth-pending', null);
      let attempt = await getValue('notion-oauth-attempt', 'idle');
      let progress = await getValue<any>('notion-oauth-progress', { stage: 'idle', message: '' });
      const fail = async (message: string, code: string) => {
        attempt = 'failed';
        progress = { ...progress, stage: 'failed', message, code };
        await putValue('notion-oauth-pending', null);
      };
      if (flow && attempt === 'pending') {
        const expiresAt = flow.expiresAt || flow.startedAt + AUTH_LIFETIME_MS;
        progress = { ...progress, startedAt: flow.startedAt, expiresAt };
        if (Date.now() >= expiresAt) await fail(authMessage('auth_expired'), 'auth_expired');
        else {
          try {
            const data = await brokerRequest(flow.origin, '/exchange', {
              ticket: flow.ticket,
              verifier: flow.verifier,
            });
            if (data.status === 'pending') {
              flow.failures = 0;
              await putValue('notion-oauth-pending', flow);
              progress = {
                ...progress,
                stage: data.stage || 'waiting',
                message:
                  data.stage === 'exchanging'
                    ? '已收到 Notion 回调，正在换取授权…'
                    : '等待你在 Notion 完成授权…',
              };
            } else {
              progress = {
                ...progress,
                stage: 'saving',
                message: 'Notion 已确认授权，正在保存连接…',
              };
              await putValue('notion-oauth-progress', progress);
              await this.engine.configure('notion', { ...brokerCredentials(data), enabled: false });
              attempt = 'complete';
              progress = {
                ...progress,
                stage: 'complete',
                message: '账号授权已保存，接下来选择存储页面。',
              };
              // Commit local completion before ack. A lost acknowledgement cannot discard credentials.
              await putValue('notion-oauth-attempt', attempt);
              await putValue('notion-oauth-progress', progress);
              await putValue('notion-oauth-pending', null);
              void brokerRequest(flow.origin, '/ack', {
                ticket: flow.ticket,
                verifier: flow.verifier,
              }).catch(() => {});
            }
          } catch (e) {
            const error = e as Error;
            if (e instanceof BrokerError && e.retryable && (flow.failures || 0) < 2) {
              flow.failures = (flow.failures || 0) + 1;
              await putValue('notion-oauth-pending', flow);
              progress = {
                ...progress,
                stage: 'retrying',
                message: `确认授权时连接暂时失败，正在自动重试（${flow.failures}/3）。`,
              };
            } else
              await fail(
                error.message,
                e instanceof BrokerError ? e.code || e.kind : 'response_invalid',
              );
          }
        }
        await putValue('notion-oauth-attempt', attempt);
        await putValue('notion-oauth-progress', progress);
      }
      return { oauthReady: true, attempt, ...progress };
    });
  }
  async begin() {
    return navigator.locks.request('folio-notion-auth', async () => {
      const flow = await beginBrokerFlow(NOTION_OAUTH_BROKER);
      const startedAt = Date.now();
      await putValue('notion-oauth-pending', { ...flow, startedAt, failures: 0 });
      await putValue('notion-oauth-progress', {
        stage: 'waiting',
        message: '等待你在 Notion 完成授权…',
        startedAt,
        expiresAt: flow.expiresAt,
      });
      await putValue('notion-oauth-attempt', 'pending');
      return { url: flow.url, expiresAt: flow.expiresAt };
    });
  }
  async cancel() {
    return navigator.locks.request('folio-notion-auth', async () => {
      await putValue('notion-oauth-pending', null);
      await putValue('notion-oauth-attempt', 'failed');
      await putValue('notion-oauth-progress', {
        stage: 'failed',
        message: authMessage('auth_cancelled'),
        code: 'auth_cancelled',
      });
      return { cancelled: true };
    });
  }
  async call(route: string, method = 'GET', body?: unknown, providedToken?: string): Promise<any> {
    const cfg = await this.engine.config();
    const token = providedToken || cfg.notion.token;
    if (!token) throw Error('请先连接 Notion');
    try {
      const response = await request('https://api.notion.com/v1' + route, {
        method,
        headers: {
          Authorization: 'Bearer ' + token,
          'Notion-Version': '2026-03-11',
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(12_000),
      });
      return await response.json();
    } catch (e) {
      if (['TimeoutError', 'AbortError'].includes((e as Error).name))
        throw Error('连接 Notion 超时，请检查本机网络或代理后重试');
      if (e instanceof TypeError) throw Error('无法连接 Notion，请检查本机网络或代理后重试');
      throw e;
    }
  }
  async pages(query = '', cursor?: string) {
    const data = await this.call('/search', 'POST', {
      query,
      filter: { value: 'page', property: 'object' },
      page_size: 30,
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    return {
      pages: data.results
        .filter((p: any) => !p.in_trash)
        .map((p: any) => ({
          id: p.id,
          name:
            textOf(
              (Object.values(p.properties || {}).find((v: any) => v.type === 'title') as any)
                ?.title,
            ) || '未命名页面',
          url: p.url,
        })),
      cursor: data.has_more ? data.next_cursor : null,
    };
  }
  async select(id: string) {
    if (!/^[a-f\d-]{32,36}$/i.test(id)) throw Error('无效页面');
    const page = await this.call('/pages/' + id);
    const name =
      textOf(
        (Object.values(page.properties || {}).find((v: any) => v.type === 'title') as any)?.title,
      ) || '未命名页面';
    return this.engine.configure('notion', {
      parentPageId: page.id,
      parentPageName: name,
      databaseId: '',
      dataSourceId: '',
      enabled: true,
    });
  }
}
