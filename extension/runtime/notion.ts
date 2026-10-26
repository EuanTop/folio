import { refreshNotionToken } from './auth.ts';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Library } from '../../core/model.ts';
import {
  checkSnapshot,
  type Snapshot,
  type SyncAdapter,
  type SyncConfig,
} from '../../core/sync-types.ts';
import { request, rich, textOf, RemoteError } from '../../server/sync/http.ts';
const uuid = (id: string) => {
  const match = id.replace(/-/g, '').match(/^[a-f\d]{32}$/i);
  if (!match) throw Error('请输入 Notion 页面的 UUID');
  return id;
};
export class NotionAdapter implements SyncAdapter {
  constructor(
    private config: SyncConfig['notion'],
    private saveTarget: (databaseId: string, dataSourceId: string) => Promise<void>,
    private saveCredentials: () => Promise<void> = async () => {},
  ) {}
  private async call(route: string, method = 'GET', body?: unknown): Promise<any> {
    await new Promise((r) => setTimeout(r, 350));
    const send = () =>
      request('https://api.notion.com/v1' + route, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          'Notion-Version': '2026-03-11',
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    try {
      return (await send()).json();
    } catch (e) {
      if (!(e instanceof RemoteError) || e.status !== 401 || !this.config.refreshToken) throw e;
      Object.assign(this.config, await refreshNotionToken(this.config));
      await this.saveCredentials();
      return (await send()).json();
    }
  }
  private async children(id: string) {
    let cursor: string | undefined;
    const rows: any[] = [];
    do {
      const page = await this.call(
        `/blocks/${uuid(id)}/children?page_size=100${cursor ? '&start_cursor=' + encodeURIComponent(cursor) : ''}`,
      );
      rows.push(...page.results);
      cursor = page.has_more ? page.next_cursor : undefined;
      if (rows.length > 50000) throw Error('Notion 子块超过当前同步上限');
    } while (cursor);
    return rows;
  }
  private async target() {
    if (this.config.dataSourceId) return uuid(this.config.dataSourceId);
    const parent = uuid(this.config.parentPageId);
    // Discover the managed database before creating, including after an ambiguous create response.
    const candidates = (await this.children(parent)).filter(
      (b) => b.type === 'child_database' && b.child_database.title === 'Folio',
    );
    if (candidates.length > 1) throw Error('此页面下有多个 Folio 数据库，请在设置中指定数据库 ID');
    let db: any;
    if (this.config.databaseId || candidates[0])
      db = await this.call('/databases/' + uuid(this.config.databaseId || candidates[0].id));
    else
      db = await this.call('/databases', 'POST', {
        parent: { type: 'page_id', page_id: parent },
        title: rich('Folio'),
        initial_data_source: {
          properties: {
            Name: { title: {} },
            'Folio ID': { rich_text: {} },
            Kind: { select: { options: [{ name: 'Paper' }, { name: 'Snapshot' }] } },
            Complete: { checkbox: {} },
            Hash: { rich_text: {} },
            Year: { number: {} },
            DOI: { rich_text: {} },
            Authors: { rich_text: {} },
            Memberships: { rich_text: {} },
            Citations: { number: {} },
            IF: { number: {} },
            JCR: { rich_text: {} },
            CAS: { rich_text: {} },
            'Metric sources': { rich_text: {} },
          },
        },
      });
    if (db.data_sources?.length !== 1) throw Error('Folio 数据库必须有一个数据源');
    this.config.databaseId = db.id;
    this.config.dataSourceId = db.data_sources[0].id;
    await this.saveTarget(db.id, this.config.dataSourceId);
    return this.config.dataSourceId;
  }
  private async query(filter: unknown, latest = false) {
    const source = await this.target();
    let cursor: string | undefined;
    const rows: any[] = [];
    do {
      const page = await this.call(`/data_sources/${source}/query`, 'POST', {
        filter,
        page_size: latest ? 1 : 100,
        ...(latest ? { sorts: [{ timestamp: 'created_time', direction: 'descending' }] } : {}),
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      rows.push(...page.results);
      cursor = !latest && page.has_more ? page.next_cursor : undefined;
      if (rows.length > 10000) throw Error('Notion 记录超过当前同步上限');
    } while (cursor);
    return rows;
  }
  async read() {
    const rows = await this.query(
      {
        and: [
          { property: 'Kind', select: { equals: 'Snapshot' } },
          { property: 'Complete', checkbox: { equals: true } },
        ],
      },
      true,
    );
    if (!rows.length) return null;
    const blocks = await this.children(rows[0].id);
    const raw = blocks
      .filter((b) => b.type === 'code')
      .map((b) => textOf(b.code.rich_text))
      .join('');
    const snapshot = checkSnapshot(JSON.parse(raw));
    if (textOf(rows[0].properties.Hash.rich_text) !== snapshot.hash)
      throw Error('Notion 快照哈希不匹配');
    return snapshot;
  }
  async write(snapshot: Snapshot, expectedHash: string | null) {
    const remote = await this.read();
    if ((remote?.hash ?? null) !== expectedHash) throw Error('Notion 远端已改变，请重新同步');
    const source = await this.target();
    const identity = 'snapshot:' + snapshot.hash;
    const found = await this.query({ property: 'Folio ID', rich_text: { equals: identity } });
    if (found.some((row) => row.properties.Complete.checkbox)) return;
    const raw = JSON.stringify(snapshot);
    if (raw.length > 10_000_000) throw Error('Notion 快照超过 10 MB，请拆分文献库或导出本地备份');
    // An incomplete snapshot is never considered recoverable. On retry create a fresh candidate.
    const blocks = Array.from({ length: Math.ceil(raw.length / 16000) }, (_, i) => ({
      object: 'block',
      type: 'code',
      code: { language: 'json', rich_text: rich(raw.slice(i * 16000, (i + 1) * 16000)) },
    }));
    const page = await this.call('/pages', 'POST', {
      parent: { type: 'data_source_id', data_source_id: source },
      properties: {
        Name: { title: rich('Library · ' + snapshot.createdAt) },
        'Folio ID': { rich_text: rich(identity) },
        Kind: { select: { name: 'Snapshot' } },
        Complete: { checkbox: false },
        Hash: { rich_text: rich(snapshot.hash) },
      },
      children: blocks.slice(0, 20),
    });
    for (let i = 20; i < blocks.length; i += 20)
      await this.call('/blocks/' + page.id + '/children', 'PATCH', {
        children: blocks.slice(i, i + 20),
      });
    if (((await this.read())?.hash ?? null) !== expectedHash)
      throw Error('上传期间远端已改变，未提交本次快照');
    await this.call('/pages/' + page.id, 'PATCH', { properties: { Complete: { checkbox: true } } });
    if ((await this.read())?.hash !== snapshot.hash) throw Error('Notion 回读校验失败');
  }
  async project(db: Library) {
    const source = await this.target();
    const rows = await this.query({ property: 'Kind', select: { equals: 'Paper' } });
    let written = 0;
    const warnings: string[] = [];
    for (const p of db.papers) {
      try {
        const membership = db.memberships
          .filter((m) => m.paperId === p.id)
          .map((m) => ({
            workspace: db.workspaces.find((w) => w.id === m.workspaceId)?.name,
            categories: m.categoryIds.map((id) => db.categories.find((c) => c.id === id)?.name),
          }));
        const properties = {
          Name: { title: rich(p.title) },
          'Folio ID': { rich_text: rich(p.id) },
          Kind: { select: { name: 'Paper' } },
          Year: { number: p.year },
          DOI: { rich_text: rich(p.doi) },
          Authors: {
            rich_text: rich(p.authors.map(authorName).join('; ')),
          },
          Memberships: { rich_text: rich(JSON.stringify(membership)) },
          Citations: { number: p.metrics.citations?.value ?? null },
          IF: { number: p.metrics.impactFactor?.value ?? null },
          JCR: { rich_text: rich(p.metrics.jcr?.value || '') },
          CAS: { rich_text: rich(p.metrics.cas?.value || '') },
          'Metric sources': { rich_text: rich(JSON.stringify(p.metrics)) },
        };
        const matches = rows.filter((row) => textOf(row.properties['Folio ID'].rich_text) === p.id);
        if (matches.length > 1) throw Error('远端存在重复 Folio ID，未覆盖');
        const hash = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(properties))));
        if (matches[0] && textOf(matches[0].properties.Hash.rich_text) === hash) continue;
        Object.assign(properties, { Hash: { rich_text: rich(hash) } });
        if (matches[0]) await this.call('/pages/' + matches[0].id, 'PATCH', { properties });
        else
          await this.call('/pages', 'POST', {
            parent: { type: 'data_source_id', data_source_id: source },
            properties,
            children: p.abstract
              ? [
                  {
                    object: 'block',
                    type: 'paragraph',
                    paragraph: { rich_text: rich(p.abstract.slice(0, 16000)) },
                  },
                ]
              : [],
          });
        written++;
      } catch (e) {
        warnings.push(`${p.title}: ${(e as Error).message}`);
      }
    }
    return { written, warnings };
  }
}
import { authorName } from '../../core/item-types.ts';
