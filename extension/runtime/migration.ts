import { BrowserStore } from './store.ts';
import { extensionAPI } from './platform.ts';
import { addPaper } from '../../core/library-operations.ts';
import { LibrarySchema, normalizeDOI } from '../../core/model.ts';
import { validateRelations } from '../../core/library-operations.ts';
import { realLibrary, restoreRealLibrary } from '../../core/demo.ts';
export async function importLegacyDirectory(files: File[]) {
  const candidates = files.filter((f) => f.name === 'library.json');
  if (candidates.length !== 1) throw Error('请选择包含 library.json 的旧版 .folio-data 文件夹');
  const incoming = LibrarySchema.parse(JSON.parse(await candidates[0]!.text()));
  validateRelations(incoming);
  const knownFiles = new Map(
    files.map((f) => [f.webkitRelativePath.split('/').slice(-2).join('/'), f]),
  );
  const blobs: { id: string; blob: Blob }[] = [];
  let missing = 0;
  for (const item of incoming.papers.flatMap((p) => p.attachments)) {
    const file = knownFiles.get('attachments/' + item.id);
    if (file) blobs.push({ id: item.id, blob: new Blob([file], { type: item.mime }) });
    else missing++;
  }
  const store = new BrowserStore(),
    current = await store.read();
  const personal = realLibrary(current),
    source = realLibrary(incoming);
  for (const workspace of source.workspaces) {
    const existing = personal.workspaces.find((w) => w.id === workspace.id);
    if (!existing) personal.workspaces.push(workspace);
    else if (['我的文献', '恢复的收藏'].includes(existing.name)) Object.assign(existing, workspace);
  }
  for (const category of source.categories) {
    const existing = personal.categories.find((c) => c.id === category.id);
    if (!existing) personal.categories.push(category);
    else if (existing.workspaceId !== category.workspaceId) throw Error('分类所属空间冲突，未导入');
    else if (existing.name === '恢复的分类') existing.name = category.name;
  }
  for (const paper of source.papers) {
    const existing = personal.papers.find((p) => p.id === paper.id);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(paper))
        throw Error('已有文献与旧版记录内容不同，请先备份并解决冲突；当前文献库未改变');
      continue;
    }
    const duplicate = personal.papers.find(
      (p) =>
        (paper.doi && normalizeDOI(paper.doi) === normalizeDOI(p.doi)) ||
        (paper.arxivId && paper.arxivId.replace(/v\d+$/, '') === p.arxivId.replace(/v\d+$/, '')) ||
        (!paper.doi &&
          !paper.arxivId &&
          !p.doi &&
          !p.arxivId &&
          p.title.trim().toLowerCase() === paper.title.trim().toLowerCase()),
    );
    if (!duplicate) {
      personal.papers.push(paper);
      continue;
    }
    if (duplicate.notes && paper.notes && duplicate.notes !== paper.notes)
      throw Error('相同文献的笔记内容不同，请先备份并解决冲突；当前文献库未改变');
    // Preserve the old stable ID, fill missing fields, and retain existing browser edits.
    const previousId = duplicate.id;
    for (const [key, value] of Object.entries(paper)) {
      const record = duplicate as unknown as Record<string, unknown>,
        current = record[key];
      if (
        current === '' ||
        current === null ||
        current === undefined ||
        (Array.isArray(current) && !current.length)
      )
        record[key] = value;
    }
    for (const key of ['citations', 'impactFactor', 'jcr', 'cas'] as const)
      duplicate.metrics[key] ??= paper.metrics[key] as any;
    duplicate.extraCSL = { ...paper.extraCSL, ...duplicate.extraCSL };
    duplicate.attachments = [
      ...new Map([...paper.attachments, ...duplicate.attachments].map((a) => [a.id, a])).values(),
    ];
    duplicate.id = paper.id;
    for (const membership of personal.memberships)
      if (membership.paperId === previousId) membership.paperId = paper.id;
  }
  for (const membership of source.memberships) {
    const existing = personal.memberships.find(
      (m) => m.paperId === membership.paperId && m.workspaceId === membership.workspaceId,
    );
    if (!existing) personal.memberships.push(membership);
    else existing.categoryIds = [...new Set([...existing.categoryIds, ...membership.categoryIds])];
  }
  restoreRealLibrary(current, personal);
  const result = await store.restore(current, blobs, current.revision);
  return { ...result, attachments: blobs.length, missing };
}
export async function migratePending() {
  const browser = extensionAPI();
  await navigator.locks.request('folio-pending-migration', async () => {
    const store = new BrowserStore();
    if (!(await store.read()).workspaces.length) await store.initialize();
    const saved = await browser.storage.local.get(['pending', 'libraryCache']);
    const pending = (saved.pending as any[]) || [];
    if (!pending.length) return;
    await store.transaction((db) => {
      for (const x of pending) {
        if (!db.workspaces.some((w) => w.id === x.workspaceId)) {
          const cached = (saved.libraryCache as any)?.workspaces?.find(
            (w: any) => w.id === x.workspaceId,
          );
          db.workspaces.push({
            id: x.workspaceId,
            name: cached?.name || '恢复的收藏',
            color: 'blue',
            createdAt: new Date().toISOString(),
          });
        }
        for (const id of x.categoryIds || [])
          if (!db.categories.some((c) => c.id === id)) {
            const cached = (saved.libraryCache as any)?.categories?.find((c: any) => c.id === id);
            db.categories.push({
              id,
              workspaceId: x.workspaceId,
              name: cached?.name || '恢复的分类',
            });
          }
        addPaper(db, x.paper, x.workspaceId, x.categoryIds || []);
      }
    });
    // Keep original recoverable; clear only after committed replay.
    await browser.storage.local.set({ pendingMigrationBackup: pending, pending: [] });
  });
}
