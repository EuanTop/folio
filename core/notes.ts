import type { Library } from './model.ts';
export function updateNotes(
  db: Library,
  paperId: string,
  markdown: string,
  expectedNotesUpdatedAt: string,
) {
  const paper = db.papers.find((p) => p.id === paperId);
  if (!paper) throw Error('论文不存在');
  if (markdown.length > 2_000_000) throw Error('笔记最多 200 万字符');
  if (paper.notesUpdatedAt !== expectedNotesUpdatedAt)
    throw Error('笔记已被其他窗口或 Agent 修改，请重新读取');
  paper.notes = markdown;
  paper.notesUpdatedAt = new Date(
    Math.max(
      Date.now(),
      (Date.parse(paper.notesUpdatedAt) || 0) + 1,
      (Date.parse(paper.updatedAt) || 0) + 1,
    ),
  ).toISOString();
  paper.updatedAt = paper.notesUpdatedAt;
  return paper;
}
