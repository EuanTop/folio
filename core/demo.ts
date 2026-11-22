import examples from '../data/demo.json' with { type: 'json' };
import { PaperSchema, type Library } from './model.ts';
import { demoCategoryLabels, text, type Locale } from './locale.ts';
import { normalizeItemType } from './item-types.ts';
export const DEMO_WORKSPACE_ID = 'workspace-demo';
export function loadDemoWorkspace(db: Library, reset = false, locale: Locale = 'zh') {
  const existing = db.workspaces.find((w) => w.id === DEMO_WORKSPACE_ID);
  if (existing && !existing.isDemo) throw Error('示例空间 ID 已被普通空间占用，未修改数据');
  if (existing && !reset) return existing;
  const demoPaperIds = new Set(db.papers.filter((p) => p.isDemo).map((p) => p.id));
  if (reset) {
    db.workspaces = db.workspaces.filter((w) => !w.isDemo);
    db.categories = db.categories.filter((c) => db.workspaces.some((w) => w.id === c.workspaceId));
    db.memberships = db.memberships.filter(
      (m) => !demoPaperIds.has(m.paperId) && db.workspaces.some((w) => w.id === m.workspaceId),
    );
    db.papers = db.papers.filter((p) => !p.isDemo);
  }
  const now = new Date().toISOString();
  const workspace = {
    id: DEMO_WORKSPACE_ID,
    name: text('示例工作空间', 'Sample Workspace', locale),
    color: 'green',
    createdAt: now,
    isDemo: true,
  };
  db.workspaces.push(workspace);
  const cats = demoCategoryLabels.map(([zh, en], i) => ({
    id: 'demo-category-' + i,
    workspaceId: workspace.id,
    name: text(zh, en, locale),
  }));
  db.categories.push(...cats);
  for (const entry of examples) {
    const { demoCategories, ...data } = entry;
    const paper = PaperSchema.parse({
      ...data,
      notes: locale === 'zh' ? data.notes : englishSampleNote(data.url),
      ...(locale === 'en' && 'citationLookup' in data && data.citationLookup
        ? { citationLookup: { ...data.citationLookup, message: 'OpenAlex · Title verified' } }
        : {}),
      ...normalizeItemType(data),
      citekey: 'example_' + entry.itemType,
      id: 'demo-paper-' + entry.itemType,
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      notesUpdatedAt: now,
    });
    if (db.papers.some((p) => p.id === paper.id)) throw Error('示例记录 ID 已被占用，未覆盖');
    db.papers.push(paper);
    const categoryIds = demoCategories.map((name: string) => {
      const category = cats[demoCategoryLabels.findIndex(([zh]) => zh === name)];
      if (!category) throw Error('示例文献分类不存在');
      return category.id;
    });
    db.memberships.push({ workspaceId: workspace.id, paperId: paper.id, categoryIds });
  }
  return workspace;
}
function englishSampleNote(url: string): string {
  return [
    '# Sample reference',
    '',
    'This public reference demonstrates bibliographic item types, record details, and reference formatting.',
    '',
    `- [Original source](${url})`,
    '- [ ] Verify the author list and publication details.',
    '- [ ] Compare the GB/T 7714-2015, ACM, and IEEE exports.',
    '',
    'The sample workspace is separate from personal references and is excluded from cloud sync.',
  ].join('\n');
}
export function realLibrary(db: Library): Library {
  const workspaces = db.workspaces.filter((w) => !w.isDemo),
    workspaceIds = new Set(workspaces.map((w) => w.id));
  const papers = db.papers.filter((p) => !p.isDemo),
    paperIds = new Set(papers.map((p) => p.id));
  return {
    ...db,
    workspaces,
    papers,
    categories: db.categories.filter((c) => workspaceIds.has(c.workspaceId)),
    memberships: db.memberships.filter(
      (m) => workspaceIds.has(m.workspaceId) && paperIds.has(m.paperId),
    ),
  };
}
export function restoreRealLibrary(target: Library, incoming: Library) {
  const retainedWorkspaceIds = new Set(target.workspaces.filter((w) => w.isDemo).map((w) => w.id));
  const retainedPaperIds = new Set(target.papers.filter((p) => p.isDemo).map((p) => p.id));
  const personal = realLibrary(incoming);
  target.workspaces = [
    ...personal.workspaces,
    ...target.workspaces.filter((w) => retainedWorkspaceIds.has(w.id)),
  ];
  target.papers = [...personal.papers, ...target.papers.filter((p) => retainedPaperIds.has(p.id))];
  target.categories = [
    ...personal.categories,
    ...target.categories.filter((c) => retainedWorkspaceIds.has(c.workspaceId)),
  ];
  target.memberships = [
    ...personal.memberships,
    ...target.memberships.filter((m) => retainedWorkspaceIds.has(m.workspaceId)),
  ];
}
