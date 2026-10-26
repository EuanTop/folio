import { test, expect, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LibraryStore, addPaper } from '../core/store.ts';
import { SyncEngine } from '../server/sync/engine.ts';
const parent = randomUUID(),
  database = randomUUID(),
  source = randomUUID();
test('Notion 最新 API：独立数据库、快照提交、幂等和用户正文保留', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'folio-notion-'));
  const pages: any[] = [];
  let databases = 0;
  let patches = 0;
  const children = new Map<string, any[]>();
  children.set(parent, []);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      expect(init.headers).toMatchObject({
        'Notion-Version': '2026-03-11',
        Authorization: 'Bearer test-notion-token',
      });
      const route = new URL(url).pathname;
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : {};
      let result: any;
      if (route === '/v1/databases' && method === 'POST') {
        databases++;
        expect(body.initial_data_source.properties.Name).toEqual({ title: {} });
        children
          .get(parent)!
          .push({ id: database, type: 'child_database', child_database: { title: 'Folio' } });
        result = { id: database, data_sources: [{ id: source }] };
      } else if (route === '/v1/databases/' + database)
        result = { id: database, data_sources: [{ id: source }] };
      else if (route === '/v1/data_sources/' + source + '/query') {
        const match = (p: any, f: any): boolean =>
          f.and
            ? f.and.every((x: any) => match(p, x))
            : f.select
              ? p.properties[f.property]?.select?.name === f.select.equals
              : f.checkbox
                ? p.properties[f.property]?.checkbox === f.checkbox.equals
                : f.rich_text
                  ? p.properties[f.property]?.rich_text.map((x: any) => x.text.content).join('') ===
                    f.rich_text.equals
                  : true;
        result = {
          results: pages
            .filter((p) => match(p, body.filter))
            .slice()
            .reverse()
            .slice(0, body.page_size),
          has_more: false,
        };
      } else if (route === '/v1/pages' && method === 'POST') {
        expect(body.parent).toEqual({ type: 'data_source_id', data_source_id: source });
        result = { id: randomUUID(), properties: body.properties };
        pages.push(result);
        children.set(result.id, body.children || []);
      } else if (route.startsWith('/v1/pages/') && method === 'PATCH') {
        patches++;
        result = pages.find((p) => p.id === route.split('/').at(-1));
        Object.assign(result.properties, body.properties);
      } else if (route.startsWith('/v1/blocks/') && route.endsWith('/children')) {
        const id = route.split('/')[3];
        if (method === 'PATCH') children.get(id)!.push(...body.children);
        result = { results: children.get(id) || [], has_more: false };
      } else throw Error('Unexpected Notion contract ' + method + ' ' + route);
      return Response.json(result);
    }),
  );
  try {
    const store = new LibraryStore(directory);
    await store.initialize();
    await store.transaction((db) =>
      addPaper(
        db,
        { title: 'Notion test', year: 2024, abstract: 'Original abstract' },
        'workspace-default',
      ),
    );
    const engine = new SyncEngine(store);
    await engine.configure('notion', {
      enabled: true,
      token: 'test-notion-token',
      parentPageId: parent,
    });
    const first = await engine.run('notion');
    expect(first.job.status).toBe('done');
    expect(first.job.warnings).toEqual([]);
    expect(databases).toBe(1);
    expect(pages).toHaveLength(2);
    const paperPage = pages.find((p) => p.properties.Kind.select.name === 'Paper');
    children.get(paperPage.id)!.push({
      type: 'paragraph',
      paragraph: { rich_text: [{ text: { content: 'My private notes' } }] },
    });
    const priorPatches = patches;
    await engine.run('notion');
    expect(pages).toHaveLength(2);
    expect(patches).toBe(priorPatches);
    await store.transaction((db) => {
      db.papers[0].year = 2025;
    });
    await engine.run('notion');
    expect(paperPage.properties.Year.number).toBe(2025);
    expect(JSON.stringify(children.get(paperPage.id))).toContain('My private notes');
    expect(pages.filter((p) => p.properties.Kind.select.name === 'Paper')).toHaveLength(1);
    expect(JSON.stringify(await engine.status())).not.toContain('test-notion-token');
  } finally {
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
