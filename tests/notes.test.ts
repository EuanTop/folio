import { test, expect, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PaperSchema } from '../core/model.ts';
import { libraryHash, checkSnapshot } from '../core/sync-types.ts';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
test('旧快照在添加笔记默认字段后仍可恢复', () => {
  const old: any = {
    schemaVersion: 1,
    revision: 1,
    workspaces: [{ id: 'w', name: 'W', color: 'blue', createdAt: '2026' }],
    categories: [],
    papers: [
      { ...PaperSchema.parse({ id: 'p', title: 'T', createdAt: '2026', updatedAt: '2026' }) },
    ],
    memberships: [{ paperId: 'p', workspaceId: 'w', categoryIds: [] }],
  };
  delete old.papers[0].notes;
  delete old.papers[0].notesUpdatedAt;
  const snapshot = {
    format: 'folio-snapshot-v1',
    hash: libraryHash(old),
    createdAt: '2026',
    library: old,
  };
  expect(checkSnapshot(snapshot).library.papers[0].notes).toBe('');
});
test('Markdown 支持 GFM，隔离 HTML 与危险链接', () => {
  const html = renderToStaticMarkup(
    React.createElement(Markdown, {
      remarkPlugins: [remarkGfm],
      children: '# Note\n\n- [x] Done\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))',
    }),
  );
  expect(html).toContain('<h1>Note</h1>');
  expect(html).toContain('type="checkbox"');
  expect(html).not.toContain('<script>');
  expect(html).not.toContain('href="javascript:');
});
test('笔记独立版本保护，不覆盖其他窗口修改', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'folio-notes-'));
  vi.stubEnv('FOLIO_DATA_DIR', directory);
  try {
    const { default: app } = await import('../server/app.ts');
    const send = async (route: string, body?: unknown, method = 'POST') =>
      app.request('http://localhost/api' + route, {
        method,
        headers: {
          Host: 'localhost',
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    let token = '';
    token = (await (await send('/session', undefined, 'GET')).json()).token;
    const added = await (
      await send('/papers', { workspaceId: 'workspace-default', paper: { title: 'Notes fixture' } })
    ).json();
    const id = added.result.paper.id;
    const first = await (
      await send(
        '/papers/' + id + '/notes',
        { markdown: '## 理解\n\n- [x] 阅读', expectedNotesUpdatedAt: '' },
        'PATCH',
      )
    ).json();
    expect(first.result.notes).toContain('## 理解');
    expect(first.result.notesUpdatedAt).not.toBe('');
    const stale = await send(
      '/papers/' + id + '/notes',
      { markdown: 'stale overwrite', expectedNotesUpdatedAt: '' },
      'PATCH',
    );
    expect(stale.status).toBe(400);
    const db = await (await send('/library', undefined, 'GET')).json();
    expect(db.papers.find((p: any) => p.id === id).notes).toBe(first.result.notes);
  } finally {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
});
