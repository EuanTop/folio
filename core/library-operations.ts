import { normalizeItemType } from './item-types.ts';
import { PaperSchema, normalizeDOI, type Library, type Paper } from './model.ts';
import { citationKeyIdentity } from './citation-export.ts';
export function validateRelations(db: Library) {
  const ws = new Set(db.workspaces.map((w) => w.id));
  const ps = new Set(db.papers.map((p) => p.id));
  if (
    ws.size !== db.workspaces.length ||
    ps.size !== db.papers.length ||
    new Set(db.categories.map((c) => c.id)).size !== db.categories.length
  )
    throw new Error('存在重复记录 ID');
  for (const cat of db.categories)
    if (!ws.has(cat.workspaceId)) throw new Error('分类所属空间不存在');
  const keys = new Set<string>();
  for (const m of db.memberships) {
    if (!ws.has(m.workspaceId) || !ps.has(m.paperId)) throw new Error('文献归属无效');
    if (
      Boolean(db.workspaces.find((w) => w.id === m.workspaceId)!.isDemo) !==
      db.papers.find((p) => p.id === m.paperId)!.isDemo
    )
      throw Error('示例与真实文献不能直接混合归属');
    if (
      m.categoryIds.some(
        (id) => !db.categories.some((c) => c.id === id && c.workspaceId === m.workspaceId),
      )
    )
      throw new Error('分类不属于当前工作空间');
    const key = `${m.workspaceId}:${m.paperId}`;
    if (keys.has(key)) throw new Error('重复文献归属');
    keys.add(key);
    m.categoryIds = [...new Set(m.categoryIds)];
  }
}
export function findMatchingPaper(
  db: Library,
  input: Partial<Paper> & { title: string },
  isDemo: boolean,
) {
  const doi = normalizeDOI(input.doi ?? '');
  const arxivId = (input.arxivId ?? '').replace(/v\d+$/, '');
  return db.papers.find(
    (p) =>
      p.isDemo === isDemo &&
      ((doi && normalizeDOI(p.doi) === doi) ||
        (arxivId && p.arxivId === arxivId) ||
        (!doi &&
          !arxivId &&
          p.title.toLocaleLowerCase().trim() === input.title.toLocaleLowerCase().trim())),
  );
}
export function addPaper(
  db: Library,
  input: Partial<Paper> & { title: string },
  workspaceId: string,
  categoryIds: string[] = [],
) {
  const workspace = db.workspaces.find((w) => w.id === workspaceId);
  if (!workspace) throw new Error('工作空间不存在');
  const isDemo = Boolean(workspace.isDemo);
  const doi = normalizeDOI(input.doi ?? '');
  const arxivId = (input.arxivId ?? '').replace(/v\d+$/, '');
  const existing = findMatchingPaper(db, input, isDemo);
  const now = new Date().toISOString();
  const paper =
    existing ??
    PaperSchema.parse({
      ...input,
      ...normalizeItemType(input),
      isDemo,
      id: crypto.randomUUID(),
      doi,
      arxivId,
      createdAt: now,
      updatedAt: now,
      citekey: input.citekey || makeCitekey(input, db),
    });
  if (!existing) db.papers.push(paper);
  const membership = db.memberships.find(
    (m) => m.workspaceId === workspaceId && m.paperId === paper.id,
  );
  if (membership)
    membership.categoryIds = [...new Set([...membership.categoryIds, ...categoryIds])];
  else
    db.memberships.push({ workspaceId, paperId: paper.id, categoryIds: [...new Set(categoryIds)] });
  return { paper, duplicate: Boolean(existing) };
}
function makeCitekey(p: Partial<Paper>, db: Library) {
  const base =
    `${p.authors?.[0]?.family || 'ref'}${p.year ?? ''}${p.title?.split(/\s+/).slice(0, 2).join('') || ''}`
      .replace(/[^\p{L}\p{N}_-]/gu, '')
      .slice(0, 70)
      .replace(/[\uD800-\uDFFF]$/u, '') || 'ref';
  let key = base;
  let i = 1;
  while (db.papers.some((p) => citationKeyIdentity(p.citekey) === citationKeyIdentity(key)))
    key = `${base}_${i++}`;
  return key;
}
