import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SyncConfig } from '../../core/sync-types.ts';
import type { SyncEngine } from './engine.ts';
import { request, textOf } from './http.ts';
import {
  notionBrokerURL,
  beginBrokerFlow,
  brokerRequest,
  brokerCredentials,
} from './notion-broker.ts';
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
export function notionOAuthSettings() {
  return {
    clientId: process.env.FOLIO_NOTION_CLIENT_ID || '',
    clientSecret: process.env.FOLIO_NOTION_CLIENT_SECRET || '',
    redirectUri:
      process.env.FOLIO_NOTION_REDIRECT_URI ||
      'http://127.0.0.1:4174/api/sync/notion/oauth/callback',
  };
}
export function oauthReady() {
  const s = notionOAuthSettings();
  return !!(notionBrokerURL() || (s.clientId && s.clientSecret));
}
async function exchange(body: unknown) {
  const s = notionOAuthSettings();
  if (!oauthReady()) throw Error('此构建尚未配置 Folio 的 Notion 授权应用');
  const result = await (
    await request('https://api.notion.com/v1/oauth/token', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(s.clientId + ':' + s.clientSecret).toString('base64'),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    })
  ).json();
  if (typeof result.access_token !== 'string') throw Error('Notion 未返回有效授权');
  return {
    token: result.access_token,
    refreshToken: typeof result.refresh_token === 'string' ? result.refresh_token : '',
  };
}
export async function refreshNotionToken(config: SyncConfig['notion']) {
  if (!config.refreshToken) throw Error('Notion 授权已过期，请重新连接');
  const broker = notionBrokerURL();
  if (broker)
    return brokerCredentials(
      await brokerRequest(broker, '/refresh', { refresh_token: config.refreshToken }),
    );
  return exchange({ grant_type: 'refresh_token', refresh_token: config.refreshToken });
}
export class NotionConnection {
  private pending = new Map<string, number>();
  private attempt: 'idle' | 'pending' | 'complete' | 'failed' = 'idle';
  private attemptStartedAt = 0;
  private remote: Awaited<ReturnType<typeof beginBrokerFlow>> | null = null;
  private checking: Promise<void> | null = null;
  constructor(private engine: SyncEngine) {}
  async info() {
    if (this.attempt === 'pending' && Date.now() - this.attemptStartedAt > 600000)
      this.attempt = 'failed';
    if (this.remote && this.attempt === 'pending') {
      if (!this.checking) {
        const flow = this.remote;
        this.checking = (async () => {
          try {
            const data = await brokerRequest(flow.origin, '/exchange', {
              ticket: flow.ticket,
              verifier: flow.verifier,
            });
            if (this.remote !== flow) return;
            if (data.status === 'pending') return;
            await this.engine.configure('notion', { ...brokerCredentials(data), enabled: false });
            this.attempt = 'complete';
            this.remote = null;
          } catch {
            if (this.remote === flow) {
              this.attempt = 'failed';
              this.remote = null;
            }
          }
        })().finally(() => {
          this.checking = null;
        });
      }
      await this.checking;
    }
    return { oauthReady: oauthReady(), attempt: this.attempt };
  }
  async begin() {
    if (!oauthReady())
      throw Error(
        'Folio 尚未配置 Notion 账号连接。需要项目方注册并发布授权服务，用户无需申请 Token。',
      );
    const broker = notionBrokerURL();
    if (broker) {
      this.remote = null;
      this.attempt = 'idle';
      const flow = await beginBrokerFlow(broker);
      this.remote = flow;
      this.attempt = 'pending';
      this.attemptStartedAt = Date.now();
      return { url: flow.url };
    }
    for (const [s, at] of this.pending) if (Date.now() - at > 600000) this.pending.delete(s);
    const state = randomBytes(32).toString('base64url');
    this.pending.set(state, Date.now());
    this.attempt = 'pending';
    this.attemptStartedAt = Date.now();
    const settings = notionOAuthSettings();
    const url = new URL('https://api.notion.com/v1/oauth/authorize');
    for (const [k, v] of Object.entries({
      owner: 'user',
      client_id: settings.clientId,
      redirect_uri: settings.redirectUri,
      response_type: 'code',
      state,
    }))
      url.searchParams.set(k, v);
    return { url: url.href };
  }
  async finish(code: string, state: string, error?: string) {
    const started = this.pending.get(state);
    this.pending.delete(state);
    if (!started || Date.now() - started > 600000)
      throw Error('授权会话已过期或不匹配，请从 Folio 重新连接');
    try {
      if (error) throw Error('你取消了 Notion 授权');
      if (!code) throw Error('授权缺少确认代码');
      const credentials = await exchange({
        grant_type: 'authorization_code',
        code,
        redirect_uri: notionOAuthSettings().redirectUri,
      });
      await this.engine.configure('notion', { ...credentials, enabled: false });
      this.attempt = 'complete';
    } catch (e) {
      this.attempt = 'failed';
      throw e;
    }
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
