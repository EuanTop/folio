import { normalizeItemType, ITEM_TYPES } from '../core/item-types.ts';
import { markManualMetricChanges } from '../core/journal-metrics.ts';
import { JournalMetricsService } from './journal-service.ts';
import { loadDemoWorkspace } from '../core/demo.ts';
import { updateNotes } from '../core/notes.ts';
import { SyncEngine } from './sync/engine.ts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { LibraryStore, addPaper } from '../core/store.ts';
import { filterPapers, PaperSchema } from '../core/model.ts';
import { formatBibliography } from '../core/format.ts';
import { structuredExport } from '../core/import-export.ts';
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const store = new LibraryStore(
  path.resolve(process.env.FOLIO_DATA_DIR || path.join(projectRoot, '.folio-data')),
);
const server = new McpServer({ name: 'folio', version: '0.2.0' });
const journalMetrics = new JournalMetricsService(store);
const result = (data: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});
function tool(
  name: string,
  description: string,
  inputSchema: Record<string, z.ZodType>,
  fn: (input: any) => Promise<unknown>,
) {
  server.registerTool(name, { description, inputSchema }, async (input) => {
    try {
      return result(await fn(input));
    } catch (e) {
      return { ...result({ error: (e as Error).message }), isError: true };
    }
  });
}
tool('list_workspaces', '列出本地工作空间', {}, async () => (await store.read()).workspaces);
tool(
  'list_item_types',
  '列出文献类型、对应 CSL 类型及专用字段。文献类型影响引用格式，与工作空间分类不同。',
  {},
  async () => ITEM_TYPES,
);
tool(
  'load_demo_workspace',
  '载入独立的公开示例空间；reset=true 仅恢复示例，不影响真实文献。示例不参与云同步。',
  { reset: z.boolean().default(false) },
  async ({ reset }) => store.transaction((db) => loadDemoWorkspace(db, reset)),
);
tool(
  'list_categories',
  '列出工作空间的一层分类。没有独立 Tag，也不支持子分类。',
  { workspaceId: z.string() },
  async ({ workspaceId }) =>
    (await store.read()).categories.filter((c) => c.workspaceId === workspaceId),
);
tool(
  'list_papers',
  '查询已有收藏。分类多选使用并集并去重；uncategorized 表示无分类。',
  {
    workspaceId: z.string(),
    categoryIds: z.array(z.string()).optional(),
    query: z.string().optional(),
  },
  async ({ workspaceId, categoryIds, query }) => {
    const db = await store.read();
    return filterPapers(
      db,
      workspaceId,
      categoryIds ?? [
        ...db.categories.filter((c) => c.workspaceId === workspaceId).map((c) => c.id),
        'uncategorized',
      ],
      query,
    );
  },
);
tool(
  'get_paper',
  '返回完整元数据、指标来源及本地附件路径。',
  { paperId: z.string() },
  async ({ paperId }) => {
    const db = await store.read();
    const paper = db.papers.find((p) => p.id === paperId);
    if (!paper) throw Error('论文不存在');
    return {
      paper,
      memberships: db.memberships.filter((m) => m.paperId === paperId),
      attachments: paper.attachments.map((a) => ({
        ...a,
        path: path.join(store.directory, 'attachments', a.id),
      })),
    };
  },
);
tool(
  'create_workspace',
  '新建工作空间',
  { name: z.string().trim().min(1).max(60) },
  async ({ name }) =>
    store.transaction((db) => {
      const w = { id: randomUUID(), name, color: 'blue', createdAt: new Date().toISOString() };
      db.workspaces.push(w);
      return w;
    }),
);
tool(
  'create_category',
  '在工作空间中创建平级分类',
  { workspaceId: z.string(), name: z.string().trim().min(1).max(60) },
  async ({ workspaceId, name }) =>
    store.transaction((db) => {
      if (db.categories.some((c) => c.workspaceId === workspaceId && c.name === name))
        throw Error('分类已存在');
      const c = { id: randomUUID(), workspaceId, name };
      db.categories.push(c);
      return c;
    }),
);
tool(
  'add_paper',
  '添加文献元数据，按 DOI/arXiv ID 去重，并关联到工作空间和多个分类。',
  {
    workspaceId: z.string(),
    categoryIds: z.array(z.string()).default([]),
    paper: PaperSchema.omit({ id: true, createdAt: true, updatedAt: true })
      .partial()
      .extend({ title: z.string().min(1) }),
  },
  async ({ workspaceId, categoryIds, paper }) =>
    store.transaction((db) => addPaper(db, paper, workspaceId, categoryIds)),
);
tool(
  'update_paper',
  '更新元数据或指标；每个指标必须包含来源、更新时间，分区还需年度。使用 expectedUpdatedAt 避免覆盖其他修改。',
  {
    paperId: z.string(),
    expectedUpdatedAt: z.string(),
    patch: PaperSchema.omit({ id: true, createdAt: true, updatedAt: true }).partial(),
  },
  async ({ paperId, expectedUpdatedAt, patch }) =>
    store.transaction((db) => {
      const i = db.papers.findIndex((p) => p.id === paperId);
      if (i < 0) throw Error('论文不存在');
      if (db.papers[i].updatedAt !== expectedUpdatedAt) throw Error('记录已改变，请重新读取');
      const notesChanged = patch.notes !== undefined && patch.notes !== db.papers[i].notes;
      markManualMetricChanges(db.papers[i], patch);
      db.papers[i] = PaperSchema.parse({
        ...db.papers[i],
        ...patch,
        ...normalizeItemType(patch, db.papers[i]),
        isDemo: db.papers[i].isDemo,
        notesUpdatedAt: notesChanged
          ? new Date(
              Math.max(Date.now(), (Date.parse(db.papers[i].notesUpdatedAt) || 0) + 1),
            ).toISOString()
          : db.papers[i].notesUpdatedAt,
        updatedAt: new Date().toISOString(),
      });
      return db.papers[i];
    }),
);
tool(
  'assign_categories',
  '替换论文在此空间中的分类，多选允许；空数组归入未分类。不会复制论文。',
  {
    workspaceId: z.string(),
    paperIds: z.array(z.string()).min(1),
    categoryIds: z.array(z.string()),
  },
  async ({ workspaceId, paperIds, categoryIds }) =>
    store.transaction((db) => {
      for (const paperId of paperIds) {
        const m = db.memberships.find(
          (m) => m.workspaceId === workspaceId && m.paperId === paperId,
        );
        if (m) m.categoryIds = categoryIds;
        else db.memberships.push({ workspaceId, paperId, categoryIds });
      }
    }),
);
tool(
  'export_bibliography',
  '用离线 CSL 引擎生成严格格式参考列表。样式 gbt2015、acm、ieee、apa、chicago、harvard、mla。',
  {
    paperIds: z.array(z.string()).min(1),
    style: z
      .enum(['gbt2015', 'acm', 'ieee', 'apa', 'chicago', 'harvard', 'mla'])
      .default('gbt2015'),
  },
  async ({ paperIds, style }) => {
    const db = await store.read();
    const papers = paperIds.map((id: string) => db.papers.find((p) => p.id === id));
    if (papers.some((p: unknown) => !p)) throw Error('部分论文不存在');
    return formatBibliography(papers, style);
  },
);
tool(
  'export_metadata',
  '导出 BibTeX、RIS 或 CSL-JSON，引用键保持稳定。',
  { paperIds: z.array(z.string()).min(1), format: z.enum(['bibtex', 'ris', 'json']) },
  async ({ paperIds, format }) => {
    const db = await store.read();
    const papers = paperIds.map((id: string) => db.papers.find((p) => p.id === id));
    if (papers.some((p: unknown) => !p)) throw Error('部分论文不存在');
    return { content: structuredExport(papers, format) };
  },
);
tool(
  'read_notes',
  '读取指定论文的 Markdown 笔记及版本。',
  { paperId: z.string() },
  async ({ paperId }) => {
    const paper = (await store.read()).papers.find((p) => p.id === paperId);
    if (!paper) throw Error('论文不存在');
    return { paperId, markdown: paper.notes, notesUpdatedAt: paper.notesUpdatedAt };
  },
);
tool(
  'update_notes',
  '保存 Markdown 笔记。先读取笔记，将 notesUpdatedAt 作为 expectedNotesUpdatedAt，防止覆盖其他修改。',
  { paperId: z.string(), markdown: z.string().max(2_000_000), expectedNotesUpdatedAt: z.string() },
  async ({ paperId, markdown, expectedNotesUpdatedAt }) =>
    store.transaction((db) => updateNotes(db, paperId, markdown, expectedNotesUpdatedAt)),
);
tool('sync_status', '返回同步连接状态和最近任务，不包含凭据。', {}, async () =>
  new SyncEngine(store).status(),
);
tool(
  'sync_library',
  '同步已配置的 Notion。冲突时返回差异，不自动覆盖；用网页设置解决冲突。',
  { provider: z.enum(['notion']) },
  async ({ provider }) => new SyncEngine(store).run(provider),
);
tool('journal_metrics_status', '查看期刊指标来源连接状态与本地表数量，不返回密钥。', {}, () =>
  journalMetrics.status(),
);
tool(
  'update_journal_metrics',
  '从已配置的 easyScholar 或本地表补齐期刊指标；不会覆盖人工或 Agent 录入值。',
  { paperId: z.string() },
  async ({ paperId }) => (await journalMetrics.update(paperId)).result,
);
tool(
  'import_journal_metrics',
  '导入有权使用的 CSV/JSON 指标表，自动识别列名。未注明的年度保持未知，不猜填。',
  {
    text: z.string().max(20_000_000),
    source: z.string().min(1).max(300),
    year: z.number().int().min(1900).max(2200).optional(),
  },
  async ({ text, source, year }) => {
    await journalMetrics.import(text, source, year);
    await journalMetrics.refresh();
    return journalMetrics.status();
  },
);
await server.connect(new StdioServerTransport());
