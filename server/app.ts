import { loadDemoWorkspace } from '../core/demo.ts';
import { agentConfiguration } from './agent-config.ts';
import { JournalMetricsService } from './journal-service.ts';
import { markManualMetricChanges } from '../core/journal-metrics.ts';
import { importJournalTable } from './journal-import.ts';
import { ConnectorSessions } from './connector.ts';
import { EXTENSION_ID, EXTENSION_ORIGIN, CONNECTOR_PROTOCOL } from '../core/extension-identity.ts';
import { normalizeItemType, ITEM_TYPES } from '../core/item-types.ts';
import { updateNotes } from '../core/notes.ts';
import { NotionConnection } from './sync/notion-auth.ts';
import { createCitationUpdater } from './citations.ts';
import { Hono } from 'hono';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { LibraryStore, addPaper, validateRelations } from '../core/store.ts';
import { LibrarySchema, PaperSchema, STYLES, type Library } from '../core/model.ts';
import { formatBibliography, exportRTF } from '../core/format.ts';
import { parseReferences, structuredExport } from '../core/import-export.ts';
import { resolveMetadata, fetchCitations } from './metadata.ts';
import { SyncEngine } from './sync/engine.ts';
import { ProviderSchema } from '../core/sync-types.ts';

export const dataDirectory = path.resolve(process.env.FOLIO_DATA_DIR || '.folio-data');
export const store = new LibraryStore(dataDirectory);
await store.initialize({ withDemo: true });
const tokenPath = path.join(dataDirectory, 'connection-token');
let token: string;
try {
  token = (await readFile(tokenPath, 'utf8')).trim();
} catch {
  token = randomBytes(24).toString('hex');
  await writeFile(tokenPath, token, { mode: 0o600 });
}
export const syncEngine = new SyncEngine(store);
syncEngine.startAuto();
const citationUpdater = createCitationUpdater(store);
const notionConnection = new NotionConnection(syncEngine);
export const journalMetrics = new JournalMetricsService(store);
journalMetrics.startAuto();
const app = new Hono();
export const connector = new ConnectorSessions(dataDirectory);
function authorized(header: string | undefined) {
  const given = Buffer.from((header || '').replace(/^Bearer /, ''));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
app.use('/api/*', async (c, next) => {
  const hostname = (c.req.header('host') || '').split(':')[0];
  if (!['localhost', '127.0.0.1', 'terminal.local'].includes(hostname))
    return c.json({ error: '不允许的 Host' }, 403);
  if (c.req.method === 'GET' && c.req.path === '/api/sync/notion/oauth/callback') return next();
  const origin = c.req.header('origin');
  const local =
    !origin || /^https?:\/\/(?:localhost|127\.0\.0\.1|terminal\.local)(?::\d+)?$/.test(origin);
  const extension = Boolean(
    origin?.startsWith('chrome-extension://') || origin?.startsWith('moz-extension://'),
  );
  if ((extension && origin !== EXTENSION_ORIGIN) || (origin && !local && !extension))
    return c.json({ error: '请从 Folio 应用打开' }, 403);
  if (origin) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
    c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    c.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204);
  const authorization = c.req.header('authorization');
  const appAuthorized = await connector.authorize(
    (authorization || '').replace(/^Bearer /, ''),
    origin || '',
    c.req.path,
  );
  if (c.req.header('sec-fetch-site') === 'cross-site' && !extension && !appAuthorized)
    return c.json({ error: '不允许跨站请求' }, 403);
  const publicConnector =
    (c.req.method === 'GET' && c.req.path === '/api/health') ||
    (c.req.method === 'POST' && c.req.path === '/api/connector/session');
  if (
    !publicConnector &&
    !(
      !authorization &&
      local &&
      ['GET', 'HEAD'].includes(c.req.method) &&
      !c.req.path.startsWith('/api/connector/')
    ) &&
    !(!extension && authorized(authorization)) &&
    !appAuthorized
  )
    return c.json({ error: '请在 Folio 应用中连接文献库' }, 401);
  await next();
});
app.onError((e, c) =>
  c.json(
    {
      error:
        e instanceof z.ZodError
          ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；')
          : e.message,
    },
    400,
  ),
);
app.get('/api/health', (c) =>
  c.json({
    name: 'folio',
    version: '0.2.0',
    connectorProtocol: CONNECTOR_PROTOCOL,
    extensionId: EXTENSION_ID,
  }),
);
app.post('/api/connector/session', async (c) =>
  c.json(await connector.issue(c.req.header('origin') || '', await c.req.json())),
);
app.get('/api/connector/current', async (c) =>
  c.json({
    ...(await connector.current(
      (c.req.header('authorization') || '').replace(/^Bearer /, ''),
      c.req.header('origin') || '',
    )),
    dataDirectory,
  }),
);
app.get('/api/connector/clients', async (c) => c.json(await connector.list()));
app.delete('/api/connector/clients/:id', async (c) =>
  c.json(await connector.revoke(c.req.param('id'))),
);
app.get('/api/connector/library', async (c) => {
  const db = await store.read();
  const workspaces = db.workspaces.filter((w) => !w.isDemo),
    ids = new Set(workspaces.map((w) => w.id));
  return c.json({
    workspaces,
    categories: db.categories.filter((cat) => ids.has(cat.workspaceId)),
  });
});
app.get('/api/session', (c) => {
  if (c.req.header('origin')?.includes('-extension://'))
    return c.json({ error: '扩展不能读取服务端主凭据' }, 403);
  return c.json({ token, dataDirectory });
});
app.get('/api/library', async (c) => {
  const db = await store.read();
  return c.json(c.req.query('after') === String(db.revision) ? null : db);
});
app.get('/api/styles', (c) => c.json(STYLES));
app.get('/api/agent/config', (c) => c.json(agentConfiguration(dataDirectory)));
app.get('/api/journal-metrics', async (c) => c.json(await journalMetrics.status()));
app.post('/api/journal-metrics/connect', async (c) => {
  const { secretKey } = z.object({ secretKey: z.string() }).parse(await c.req.json());
  return c.json(await journalMetrics.connect(secretKey));
});
app.post('/api/journal-metrics/disconnect', async (c) => c.json(await journalMetrics.disconnect()));
const JournalImportSchema = z.object({
  text: z.string().max(20_000_000),
  source: z.string().trim().min(1).max(300),
  year: z.number().int().min(1900).max(2200).optional(),
});
app.post('/api/journal-metrics/preview', async (c) => {
  const { text, source, year } = JournalImportSchema.parse(await c.req.json());
  const records = importJournalTable(text, source, year);
  return c.json({
    count: records.length,
    years: [...new Set(records.flatMap((r) => r.values.map((v) => v.year).filter(Boolean)))],
    unknownYear: records.filter((r) => r.values.some((v) => !v.year)).length,
  });
});
app.post('/api/journal-metrics/import', async (c) => {
  const { text, source, year } = JournalImportSchema.parse(await c.req.json());
  return c.json(await journalMetrics.import(text, source, year));
});
app.post('/api/journal-metrics/refresh', async (c) => {
  void journalMetrics.refresh();
  return c.json(await journalMetrics.status());
});
app.post('/api/journal-metrics/papers/:id', async (c) =>
  c.json(await journalMetrics.update(c.req.param('id'))),
);
app.get('/api/item-types', (c) => c.json(ITEM_TYPES));
app.get('/api/sync', async (c) => c.json(await syncEngine.status()));
app.post('/api/sync/config/:provider', async (c) =>
  c.json(
    await syncEngine.configure(ProviderSchema.parse(c.req.param('provider')), await c.req.json()),
  ),
);
app.post('/api/sync/run/:provider', async (c) => {
  const body = z
    .object({
      direction: z.enum(['sync', 'push', 'pull']).default('sync'),
      expectedRemoteHash: z.string().optional(),
    })
    .parse(await c.req.json());
  return c.json(
    await syncEngine.run(
      ProviderSchema.parse(c.req.param('provider')),
      body.direction,
      body.expectedRemoteHash,
    ),
  );
});
app.post('/api/sync/disconnect/:provider', async (c) =>
  c.json(await syncEngine.disconnect(ProviderSchema.parse(c.req.param('provider')))),
);
app.get('/api/sync/notion/connection', async (c) => c.json(await notionConnection.info()));
app.post('/api/sync/notion/oauth/start', async (c) => c.json(await notionConnection.begin()));
app.get('/api/sync/notion/oauth/callback', async (c) => {
  try {
    await notionConnection.finish(
      c.req.query('code') || '',
      c.req.query('state') || '',
      c.req.query('error'),
    );
    return c.html(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Notion 已连接</title><p>Notion 授权完成，请返回 Folio 选择存储页面。</p></html>',
    );
  } catch {
    return c.html(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>授权未完成</title><p>授权未完成或会话已过期，请返回 Folio 重新连接。</p></html>',
      400,
    );
  }
});
app.post('/api/sync/notion/pages', async (c) => {
  const { query, cursor } = z
    .object({ query: z.string().max(200).default(''), cursor: z.string().optional() })
    .parse(await c.req.json());
  return c.json(await notionConnection.pages(query, cursor));
});
app.post('/api/sync/notion/select-page', async (c) => {
  const { pageId } = z.object({ pageId: z.string() }).parse(await c.req.json());
  return c.json(await notionConnection.select(pageId));
});
app.post('/api/workspaces', async (c) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(await c.req.json());
  const result = await store.transaction((db) => {
    const w = {
      id: randomUUID(),
      name,
      color: ['blue', 'violet', 'amber', 'green'][db.workspaces.length % 4],
      createdAt: new Date().toISOString(),
    };
    db.workspaces.push(w);
    return w;
  });
  return c.json(result);
});
app.patch('/api/workspaces/:id', async (c) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(await c.req.json());
  return c.json(
    await store.transaction((db) => {
      const w = db.workspaces.find((w) => w.id === c.req.param('id'));
      if (!w) throw new Error('工作空间不存在');
      w.name = name;
    }),
  );
});
app.post('/api/categories', async (c) => {
  const data = z
    .object({ name: z.string().trim().min(1).max(60), workspaceId: z.string() })
    .parse(await c.req.json());
  return c.json(
    await store.transaction((db) => {
      if (
        db.categories.some((cat) => cat.workspaceId === data.workspaceId && cat.name === data.name)
      )
        throw new Error('分类名称已存在');
      const cat = { id: randomUUID(), ...data };
      db.categories.push(cat);
      return cat;
    }),
  );
});
app.patch('/api/categories/:id', async (c) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(await c.req.json());
  return c.json(
    await store.transaction((db) => {
      const cat = db.categories.find((cat) => cat.id === c.req.param('id'));
      if (!cat) throw new Error('分类不存在');
      if (
        db.categories.some(
          (x) => x.id !== cat.id && x.workspaceId === cat.workspaceId && x.name === name,
        )
      )
        throw new Error('分类名称已存在');
      cat.name = name;
    }),
  );
});
app.delete('/api/categories/:id', async (c) =>
  c.json(
    await store.transaction((db) => {
      const id = c.req.param('id');
      db.categories = db.categories.filter((cat) => cat.id !== id);
      db.memberships.forEach((m) => (m.categoryIds = m.categoryIds.filter((cat) => cat !== id)));
    }),
  ),
);
app.post('/api/resolve', async (c) => {
  const { identifier } = z
    .object({ identifier: z.string().min(1).max(2000) })
    .parse(await c.req.json());
  return c.json(await resolveMetadata(identifier));
});
app.post('/api/papers', async (c) => {
  const { paper, workspaceId, categoryIds = [] } = await c.req.json();
  return c.json(await store.transaction((db) => addPaper(db, paper, workspaceId, categoryIds)));
});
app.patch('/api/papers/:id', async (c) => {
  const body = await c.req.json();
  return c.json(
    await store.transaction((db) => {
      const index = db.papers.findIndex((p) => p.id === c.req.param('id'));
      if (index < 0) throw new Error('论文不存在');
      if (body.expectedUpdatedAt && db.papers[index].updatedAt !== body.expectedUpdatedAt)
        throw new Error('这篇论文已被其他窗口或 Agent 修改，请重新打开详情');
      const notesChanged =
        body.paper?.notes !== undefined && body.paper.notes !== db.papers[index].notes;
      markManualMetricChanges(db.papers[index], body.paper || {});
      db.papers[index] = PaperSchema.parse({
        ...db.papers[index],
        ...body.paper,
        ...normalizeItemType(body.paper, db.papers[index]),
        isDemo: db.papers[index].isDemo,
        notesUpdatedAt: notesChanged
          ? new Date(
              Math.max(Date.now(), (Date.parse(db.papers[index].notesUpdatedAt) || 0) + 1),
            ).toISOString()
          : db.papers[index].notesUpdatedAt,
        id: db.papers[index].id,
        createdAt: db.papers[index].createdAt,
        updatedAt: new Date().toISOString(),
      });
      return db.papers[index];
    }),
  );
});
app.patch('/api/papers/:id/notes', async (c) => {
  const body = z
    .object({ markdown: z.string().max(2_000_000), expectedNotesUpdatedAt: z.string() })
    .parse(await c.req.json());
  return c.json(
    await store.transaction((db) =>
      updateNotes(db, c.req.param('id'), body.markdown, body.expectedNotesUpdatedAt),
    ),
  );
});
app.post('/api/memberships', async (c) => {
  const { workspaceId, paperIds, categoryIds } = z
    .object({
      workspaceId: z.string(),
      paperIds: z.array(z.string()).min(1),
      categoryIds: z.array(z.string()),
    })
    .parse(await c.req.json());
  return c.json(
    await store.transaction((db) => {
      for (const paperId of paperIds) {
        const m = db.memberships.find(
          (m) => m.workspaceId === workspaceId && m.paperId === paperId,
        );
        if (m) m.categoryIds = categoryIds;
        else db.memberships.push({ workspaceId, paperId, categoryIds });
      }
    }),
  );
});
app.post('/api/remove', async (c) => {
  const { workspaceId, paperIds } = z
    .object({ workspaceId: z.string(), paperIds: z.array(z.string()) })
    .parse(await c.req.json());
  return c.json(
    await store.transaction((db) => {
      const removed = db.memberships.filter(
        (m) => m.workspaceId === workspaceId && paperIds.includes(m.paperId),
      );
      db.memberships = db.memberships.filter(
        (m) => !(m.workspaceId === workspaceId && paperIds.includes(m.paperId)),
      );
      return removed;
    }),
  );
});
app.post('/api/metrics/:id', async (c) => c.json(await citationUpdater.update(c.req.param('id'))));
app.post('/api/format', async (c) => {
  const { paperIds, style } = z
    .object({ paperIds: z.array(z.string()).min(1).max(500), style: z.string() })
    .parse(await c.req.json());
  const db = await store.read();
  const papers = paperIds.map((id) => {
    const paper = db.papers.find((p) => p.id === id);
    if (!paper) throw Error('部分论文不存在，请重新选择');
    return paper;
  });
  return c.json(await formatBibliography(papers, style));
});
app.post('/api/export', async (c) => {
  const {
    paperIds,
    format,
    style = 'gbt2015',
  } = z
    .object({
      paperIds: z.array(z.string()).min(1).max(500),
      format: z.enum(['bibtex', 'ris', 'json', 'txt', 'html', 'rtf']),
      style: z.string().optional(),
    })
    .parse(await c.req.json());
  const db = await store.read();
  const papers = paperIds.map((id) => {
    const paper = db.papers.find((p) => p.id === id);
    if (!paper) throw Error('部分论文不存在，请重新选择');
    return paper;
  });
  if (['bibtex', 'ris', 'json'].includes(format))
    return c.json({ content: structuredExport(papers, format as 'bibtex' | 'ris' | 'json') });
  const result = await formatBibliography(papers, style);
  return c.json({
    content:
      format === 'html'
        ? '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>参考文献</title><style>.csl-entry{margin-bottom:1em;line-height:1.6}</style><body>' +
          result.html +
          '</body></html>'
        : format === 'rtf'
          ? exportRTF(result.text)
          : result.text,
  });
});
app.post('/api/import', async (c) => {
  const {
    text,
    workspaceId,
    categoryIds = [],
  } = z
    .object({
      text: z.string().max(20_000_000),
      workspaceId: z.string(),
      categoryIds: z.array(z.string()).optional(),
    })
    .parse(await c.req.json());
  const papers = parseReferences(text);
  if (!papers.length) throw new Error('没有识别出文献');
  return c.json(
    await store.transaction((db) => {
      let duplicates = 0;
      for (const p of papers) {
        const result = addPaper(db, p as any, workspaceId, categoryIds);
        if (result.duplicate) duplicates++;
      }
      return { imported: papers.length - duplicates, duplicates };
    }),
  );
});
app.get('/api/backup', async (c) => c.json(await store.read()));
app.post('/api/restore', async (c) => {
  const incoming = LibrarySchema.parse(await c.req.json());
  validateRelations(incoming);
  return c.json(
    await store.transaction((db) => {
      Object.assign(db, incoming, { revision: db.revision });
    }),
  );
});
app.post('/api/attachments/:id', async (c) => {
  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) throw new Error('请选择文件');
  if (file.size > 50 * 1024 * 1024) throw new Error('单个附件最大 50 MB');
  if (!(await store.read()).papers.some((p) => p.id === c.req.param('id')))
    throw new Error('论文不存在');
  const id = randomUUID();
  await mkdir(path.join(dataDirectory, 'attachments'), { recursive: true });
  await writeFile(
    path.join(dataDirectory, 'attachments', id),
    Buffer.from(await file.arrayBuffer()),
  );
  return c.json(
    await store.transaction((db) => {
      db.papers
        .find((p) => p.id === c.req.param('id'))!
        .attachments.push({
          id,
          name: file.name,
          size: file.size,
          mime: file.type || 'application/octet-stream',
        });
    }),
  );
});
app.get('/api/attachments/:id', async (c) => {
  const id = c.req.param('id');
  const file = (await store.read()).papers.flatMap((p) => p.attachments).find((a) => a.id === id);
  if (!file) return c.notFound();
  const bytes = await readFile(path.join(dataDirectory, 'attachments', id));
  c.header('Content-Type', file.mime);
  c.header(
    'Content-Disposition',
    `${['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  );
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(bytes as any);
});
async function capture(data: any) {
  const { workspaceId, categoryIds = [], paper } = data;
  let resolved = paper;
  if (paper.doi || paper.arxivId) {
    try {
      resolved = {
        ...paper,
        ...(await resolveMetadata(paper.doi || paper.arxivId)),
        url: paper.url,
      };
    } catch {
      /* The page's own metadata remains usable offline. */
    }
  }
  return store.transaction((db) => addPaper(db, resolved, workspaceId, categoryIds));
}
app.post('/api/capture', async (c) => c.json(await capture(await c.req.json())));
app.post('/api/connector/capture', async (c) => {
  const saved = await capture(await c.req.json());
  return c.json({
    result: {
      duplicate: saved.result.duplicate,
      paper: { id: saved.result.paper.id, title: saved.result.paper.title },
    },
  });
});
app.post('/api/demo', async (c) => {
  const body = z.object({ reset: z.boolean().default(false) }).parse(await c.req.json());
  return c.json(await store.transaction((db) => loadDemoWorkspace(db, body.reset)));
});
export default app;
