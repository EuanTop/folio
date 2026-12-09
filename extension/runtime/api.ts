import { Hono } from 'hono';
import { z } from 'zod';
import { BrowserStore, attachment, saveAttachment, getValue, putValue } from './store.ts';
import { addPaper, validateRelations } from '../../core/library-operations.ts';
import { LibrarySchema, PaperSchema } from '../../core/model.ts';
import { normalizeItemType, ITEM_TYPES } from '../../core/item-types.ts';
import { updateNotes } from '../../core/notes.ts';
import { uiLocale } from '../../core/locale.ts';
import { loadDemoWorkspace } from '../../core/demo.ts';
import { markManualMetricChanges } from '../../core/journal-metrics.ts';
import {
  formatBibliography,
  exportRTF,
  importCitationStyle,
  listCitationStyles,
} from './format.ts';
import { MAX_CSL_BYTES } from '../../core/citation-style.ts';
import { bibliographyWarnings } from '../../core/citation-export.ts';
import { parseReferences, structuredExport } from '../../core/import-export.ts';
import { ProviderSchema } from '../../core/sync-types.ts';
import { resolveMetadata } from './metadata.ts';
import { createCitationUpdater } from './citations.ts';
import { JournalMetricsService } from './journal.ts';
import { importJournalTable } from './journal-import.ts';
import { SyncEngine } from './sync.ts';
import { NotionConnection } from './auth.ts';
import { brokerDiagnostics } from './broker.ts';
import { NOTION_OAUTH_BROKER } from '../../core/notion-oauth-config.ts';
export const store = new BrowserStore();
export const syncEngine = new SyncEngine(store);
const notionConnection = new NotionConnection(syncEngine);
const citationUpdater = createCitationUpdater(store);
const journalMetrics = new JournalMetricsService(store);
const app = new Hono();
app.onError((e, c) => c.json({ error: e.message }, 400));
app.get('/api/connector/current', (c) =>
  c.json({ id: 'browser', dataDirectory: '当前浏览器 · IndexedDB' }),
);
app.get('/api/connector/library', async (c) => {
  const db = await store.read();
  const workspaces = db.workspaces.filter((w) => !w.isDemo);
  return c.json({
    workspaces,
    categories: db.categories.filter((c) => workspaces.some((w) => w.id === c.workspaceId)),
  });
});
app.get('/api/library', async (c) => {
  const db = await store.read();
  return c.json(c.req.query('after') === String(db.revision) ? null : db);
});
app.get('/api/styles', async (c) => c.json(await listCitationStyles()));
app.post('/api/styles', async (c) => {
  const { xml } = z.object({ xml: z.string().min(1).max(MAX_CSL_BYTES) }).parse(await c.req.json());
  return c.json(await importCitationStyle(xml));
});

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
app.get('/api/sync/notion/diagnostics', async (c) =>
  c.json(await brokerDiagnostics(NOTION_OAUTH_BROKER)),
);
app.post('/api/sync/notion/oauth/start', async (c) => c.json(await notionConnection.begin()));
app.post('/api/sync/notion/oauth/cancel', async (c) => c.json(await notionConnection.cancel()));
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
      id: crypto.randomUUID(),
      name,
      color: ['blue', 'violet', 'amber', 'green'][db.workspaces.length % 4]!,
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
      const cat = { id: crypto.randomUUID(), ...data };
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
      const existing = db.papers[index]!;
      if (body.expectedUpdatedAt && existing.updatedAt !== body.expectedUpdatedAt)
        throw new Error('这篇论文已被其他窗口或 Agent 修改，请重新打开详情');
      const notesChanged = body.paper?.notes !== undefined && body.paper.notes !== existing.notes;
      markManualMetricChanges(existing, body.paper || {});
      db.papers[index] = PaperSchema.parse({
        ...existing,
        ...body.paper,
        ...normalizeItemType(body.paper, existing),
        isDemo: existing.isDemo,
        notesUpdatedAt: notesChanged
          ? new Date(
              Math.max(Date.now(), (Date.parse(existing.notesUpdatedAt) || 0) + 1),
            ).toISOString()
          : existing.notesUpdatedAt,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: new Date(
          Math.max(Date.now(), (Date.parse(existing.updatedAt) || 0) + 1),
        ).toISOString(),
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
    return c.json({
      content: structuredExport(papers, format as 'bibtex' | 'ris' | 'json'),
      warnings: bibliographyWarnings(papers),
    });
  const result = await formatBibliography(papers, style);
  return c.json({
    citationStyle: result.citationStyle,
    warnings: result.warnings,
    content:
      format === 'html'
        ? '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>参考文献</title><style>.csl-entry{margin-bottom:1em;line-height:1.6}</style><body>' +
          result.html +
          '</body></html>'
        : format === 'rtf'
          ? exportRTF(result.entries)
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
  return c.json(await store.restore(incoming));
});
async function capture(data: any) {
  const { workspaceId, categoryIds = [], paper } = data;
  return store.transaction((db) => addPaper(db, paper, workspaceId, categoryIds));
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
  return c.json(await store.transaction((db) => loadDemoWorkspace(db, body.reset, uiLocale())));
});

app.post('/api/attachments/:id', async (c) => {
  const f = (await c.req.formData()).get('file');
  if (!(f instanceof File)) throw Error('请选择文件');
  return c.json(await saveAttachment(c.req.param('id'), f));
});
app.get('/api/attachments/:id', async (c) => new Response(await attachment(c.req.param('id'))));
export async function initializeRuntime() {
  await navigator.locks.request('folio-initialize', async () => {
    if (!(await store.read()).workspaces.length) await store.initialize();
  });
}
export async function runtimeAPI(route: string, body?: unknown, method?: string) {
  await initializeRuntime();
  return app.request('https://folio.local/api' + route, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
}
export async function resumeTasks() {
  await initializeRuntime();
  await notionConnection.info();
  await Promise.allSettled([
    journalMetrics.refresh(true),
    citationUpdater.missing(),
    (async () => {
      const cfg = await syncEngine.config();
      if (cfg.notion.enabled && cfg.notion.auto) await syncEngine.run('notion');
    })(),
  ]);
}
export default app;
