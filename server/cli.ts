#!/usr/bin/env node
import { SyncEngine } from './sync/engine.ts';
import { JournalMetricsService } from './journal-service.ts';
import { ITEM_TYPES } from '../core/item-types.ts';
import { loadDemoWorkspace } from '../core/demo.ts';
import { ProviderSchema } from '../core/sync-types.ts';
import { Command } from 'commander';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { LibraryStore, addPaper } from '../core/store.ts';
import { filterPapers, type Paper } from '../core/model.ts';
import { formatBibliography } from '../core/format.ts';
import { parseReferences, structuredExport } from '../core/import-export.ts';
const program = new Command()
  .name('folio')
  .description('Folio 文献库 CLI：结构化 JSON 输出')
  .option('--data <directory>', '文献库目录', process.env.FOLIO_DATA_DIR || '.folio-data');
const store = () => new LibraryStore(path.resolve(program.opts().data));
const print = (value: unknown): void => {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
};
const ids = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
program
  .command('journal-status')
  .action(async () => print(await new JournalMetricsService(store()).status()));
program
  .command('journal-update <paperId>')
  .action(async (paperId) =>
    print((await new JournalMetricsService(store()).update(paperId)).result),
  );
program
  .command('journal-import <file>')
  .option('--year <year>', '仅补充表内缺失的年度')
  .option('--source <name>', '指标来源名称')
  .action(async (file, options) => {
    const service = new JournalMetricsService(store());
    await service.import(
      await readFile(file, 'utf8'),
      options.source || path.basename(file),
      options.year ? Number(options.year) : undefined,
    );
    await service.refresh();
    print(await service.status());
  });
program.command('workspaces').action(async () => print((await store().read()).workspaces));
program.command('item-types').action(() => print(ITEM_TYPES));
program
  .command('demo')
  .option('--reset', '仅重置公开示例空间')
  .action(async ({ reset }) => {
    const library = store();
    await library.initialize();
    print(await library.transaction((db) => loadDemoWorkspace(db, Boolean(reset))));
  });
program
  .command('categories <workspace>')
  .action(async (workspace) =>
    print((await store().read()).categories.filter((c) => c.workspaceId === workspace)),
  );
program
  .command('list')
  .option('--workspace <id>')
  .option('--category <ids>', '逗号分隔分类 ID，uncategorized 表示未分类')
  .option('--query <text>', '检索当前文献库')
  .action(async (options) => {
    const db = await store().read();
    if (!options.workspace) return print(db.papers);
    const selected = options.category
      ? ids(options.category)
      : [
          ...db.categories.filter((c) => c.workspaceId === options.workspace).map((c) => c.id),
          'uncategorized',
        ];
    print(filterPapers(db, options.workspace, selected, options.query));
  });
program.command('get <id>').action(async (id) => {
  const p = (await store().read()).papers.find((p) => p.id === id);
  if (!p) throw Error('论文不存在');
  print({
    paper: p,
    attachments: p.attachments.map((a) => ({
      ...a,
      path: path.join(path.resolve(program.opts().data), 'attachments', a.id),
    })),
  });
});
program.command('create-workspace <name>').action(async (name) =>
  print(
    await store().transaction((db) => {
      const w = { id: randomUUID(), name, color: 'blue', createdAt: new Date().toISOString() };
      db.workspaces.push(w);
      return w;
    }),
  ),
);
program.command('create-category <workspace> <name>').action(async (workspaceId, name) =>
  print(
    await store().transaction((db) => {
      if (db.categories.some((c) => c.workspaceId === workspaceId && c.name === name))
        throw Error('分类已存在');
      const c = { id: randomUUID(), workspaceId, name };
      db.categories.push(c);
      return c;
    }),
  ),
);
program
  .command('add <file>')
  .requiredOption('--workspace <id>')
  .option('--categories <ids>', '分类 ID', '')
  .action(async (file, options) => {
    const input = JSON.parse(await readFile(file, 'utf8'));
    print(
      await store().transaction((db) =>
        addPaper(db, input, options.workspace, ids(options.categories)),
      ),
    );
  });
program
  .command('import <file>')
  .requiredOption('--workspace <id>')
  .option('--categories <ids>', '分类 ID', '')
  .action(async (file, options) => {
    const papers = parseReferences(await readFile(file, 'utf8'));
    print(
      await store().transaction((db) =>
        papers.map((p) =>
          addPaper(
            db,
            p as Partial<Paper> & { title: string },
            options.workspace,
            ids(options.categories),
          ),
        ),
      ),
    );
  });
program
  .command('assign <paper>')
  .requiredOption('--workspace <id>')
  .option('--categories <ids>', '替换为这些分类；留空即未分类', '')
  .action(async (paperId, options) =>
    print(
      await store().transaction((db) => {
        const m = db.memberships.find(
          (m) => m.paperId === paperId && m.workspaceId === options.workspace,
        );
        if (m) m.categoryIds = ids(options.categories);
        else
          db.memberships.push({
            paperId,
            workspaceId: options.workspace,
            categoryIds: ids(options.categories),
          });
      }),
    ),
  );
program
  .command('export <paperIds>')
  .option('--style <id>', 'gbt2015/acm/ieee/apa/chicago/harvard/mla', 'gbt2015')
  .option('--format <format>', 'text/html/bibtex/ris/json', 'text')
  .action(async (paperIds, options) => {
    const db = await store().read();
    const papers = ids(paperIds)
      .map((id) => db.papers.find((p) => p.id === id))
      .filter((p) => p !== undefined);
    if (!papers.length) throw Error('没有匹配的论文');
    if (['bibtex', 'ris', 'json'].includes(options.format))
      process.stdout.write(structuredExport(papers, options.format) + '\n');
    else {
      const result = await formatBibliography(papers, options.style);
      process.stdout.write((options.format === 'html' ? result.html : result.text) + '\n');
    }
  });
program
  .command('sync [provider]')
  .option('--direction <direction>', 'sync/push/pull', 'sync')
  .option('--expected-remote-hash <hash>', '解决冲突时必须传入已读取的远端哈希')
  .action(async (provider, options) => {
    const engine = new SyncEngine(store());
    if (!provider) {
      print(await engine.status());
      return;
    }
    if (!['sync', 'push', 'pull'].includes(options.direction)) throw Error('无效同步方向');
    print(
      await engine.run(
        ProviderSchema.parse(provider),
        options.direction,
        options.expectedRemoteHash,
      ),
    );
  });
try {
  await program.parseAsync();
} catch (e) {
  process.stderr.write(JSON.stringify({ error: (e as Error).message }) + '\n');
  process.exitCode = 1;
}
