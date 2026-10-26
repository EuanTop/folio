import { test, expect, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
test('本地 API：来源检查、写入凭据、分类与导出错误', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'folio-api-'));
  vi.stubEnv('FOLIO_DATA_DIR', directory);
  try {
    const { default: app, journalMetrics } = await import('../server/app.ts');
    const send = (route: string, body?: unknown, headers: Record<string, string> = {}) =>
      app.request('http://localhost/api' + route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Host: 'localhost', 'Content-Type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    expect((await send('/library', undefined, { Origin: 'https://evil.example' })).status).toBe(
      403,
    );
    expect(
      (await send('/papers', { paper: { title: 'P' }, workspaceId: 'workspace-default' })).status,
    ).toBe(401);
    const session = await (await send('/session')).json();
    const auth = { Authorization: 'Bearer ' + session.token };
    const created = await (
      await send('/papers', { paper: { title: 'P' }, workspaceId: 'workspace-default' }, auth)
    ).json();
    expect(created.library.papers.filter((p: any) => !p.isDemo)).toHaveLength(1);
    expect(created.library.papers.filter((p: any) => p.isDemo)).toHaveLength(5);
    expect(await (await send('/library?after=' + created.library.revision)).json()).toBeNull();
    const table = {
      text: 'journal,issn,if,jcr,year\nNature,0028-0836,3,Q1,2025',
      source: 'Isolated test table',
    };
    expect((await send('/journal-metrics/import', table)).status).toBe(401);
    const preview = await (await send('/journal-metrics/preview', table, auth)).json();
    expect(preview).toMatchObject({ count: 1, years: [2025], unknownYear: 0 });
    expect((await send('/journal-metrics/import', table, auth)).status).toBe(200);
    await journalMetrics.refresh();
    expect((await (await send('/journal-metrics', undefined, auth)).json()).localCount).toBe(1);
    const updated = await (await send('/library', undefined, auth)).json();
    expect(
      updated.papers.find((p: any) => p.id === 'demo-paper-journalArticle').metrics.jcr.year,
    ).toBe(2025);
    expect(
      updated.papers.find((p: any) => p.id === created.result.paper.id).metrics.impactFactor,
    ).toBeNull();
    expect((await send('/export', { paperIds: ['missing'], format: 'json' }, auth)).status).toBe(
      400,
    );
    expect((await send('/sync')).status).toBe(200);
    expect(
      (
        await send(
          '/sync/config/obsidian',
          { token: 'private', endpoint: 'https://external.example' },
          auth,
        )
      ).status,
    ).toBe(400);
  } finally {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
});
