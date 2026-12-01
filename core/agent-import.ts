import { z } from 'zod';
import { addPaper, findMatchingPaper } from './library-operations.ts';
import { toCSL, type Library, type Paper } from './model.ts';
import { updateNotes } from './notes.ts';

export const InspectParams = z
  .object({
    workspaceId: z.string().min(1),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(100).default(25),
    includeNotes: z.boolean().default(false),
    includeAttachments: z.boolean().default(false),
    revision: z.number().int().nonnegative().optional(),
  })
  .strict();

export function agentWorkspace(db: Library, id: string) {
  const workspace = db.workspaces.find((w) => w.id === id && !w.isDemo);
  if (!workspace) throw Error('This workspace is no longer available for agent access.');
  return { id: workspace.id, name: workspace.name };
}

export function inspectAgentWorkspace(db: Library, input: z.input<typeof InspectParams>) {
  const params = InspectParams.parse(input);
  const workspace = agentWorkspace(db, params.workspaceId);
  if (params.revision !== undefined && params.revision !== db.revision)
    throw Error('Library changed between pages. Restart from offset 0.');
  const memberships = db.memberships.filter((m) => m.workspaceId === workspace.id);
  const categories = new Map(
    db.categories.filter((c) => c.workspaceId === workspace.id).map((c) => [c.id, c.name]),
  );
  const papers = new Map(db.papers.map((p) => [p.id, p]));
  const records = memberships.slice(params.offset, params.offset + params.limit).map((m) => {
    const p = papers.get(m.paperId)!;
    const csl = toCSL(p);
    // Imported CSL can retain original note and local file fields in extraCSL.
    for (const field of ['note', 'annote', 'notes', 'attachments', 'file']) delete csl[field];
    return {
      id: p.id,
      citekey: p.citekey,
      csl,
      categories: m.categoryIds.map((id) => categories.get(id)!),
      ...(params.includeNotes ? { notes: p.notes } : {}),
      ...(params.includeAttachments ? { attachments: p.attachments } : {}),
    };
  });
  const end = params.offset + records.length;
  return {
    workspace,
    revision: db.revision,
    total: memberships.length,
    offset: params.offset,
    nextOffset: end < memberships.length ? end : null,
    records,
  };
}

export type PreparedRecord = {
  paper: Partial<Paper> & { title: string };
  categories: string[];
  note?: string;
  attachments: { name: string; mime: string; sha256: string; blob: Blob }[];
};

export function importAgentRecords(
  db: Library,
  workspaceId: string,
  records: PreparedRecord[],
  saveBlob: (id: string, blob: Blob) => void,
) {
  agentWorkspace(db, workspaceId);
  const original = new Set(
    db.memberships.filter((m) => m.workspaceId === workspaceId).map((m) => m.paperId),
  );
  const categories = new Map(
    db.categories
      .filter((c) => c.workspaceId === workspaceId)
      .map((c) => [c.name.toLowerCase(), c.id]),
  );
  const result = {
    received: records.length,
    created: 0,
    matched: 0,
    addedToWorkspace: 0,
    categoriesCreated: 0,
    categoryAssignmentsAdded: 0,
    notesAdded: 0,
    attachmentsAdded: 0,
    skippedConflict: 0,
    conflicts: [] as { index: number; reason: string }[],
  };
  for (const [index, record] of records.entries()) {
    const match = findMatchingPaper(db, record.paper, false);
    if (match && !original.has(match.id)) {
      result.skippedConflict++;
      result.conflicts.push({ index, reason: 'workspace_membership_required' });
      continue;
    }
    const ids = record.categories.map((name) => {
      const key = name.toLowerCase();
      const known = categories.get(key);
      if (known) return known;
      const id = crypto.randomUUID();
      db.categories.push({ id, workspaceId, name });
      categories.set(key, id);
      result.categoriesCreated++;
      return id;
    });
    const previous =
      match && db.memberships.find((m) => m.workspaceId === workspaceId && m.paperId === match.id);
    result.categoryAssignmentsAdded += new Set(
      ids.filter((id) => !previous?.categoryIds.includes(id)),
    ).size;
    const { paper, duplicate } = addPaper(db, record.paper, workspaceId, ids);
    if (duplicate) result.matched++;
    else {
      result.created++;
      result.addedToWorkspace++;
      original.add(paper.id);
    }
    const noteParts: string[] = [];
    const note = record.note?.trim();
    if (note && !paper.notes.includes(note)) noteParts.push(note);
    for (const file of record.attachments) {
      let attachment = paper.attachments.find(
        (a) => a.sha256 === file.sha256 && a.name === file.name && a.mime === file.mime,
      );
      if (!attachment) {
        const id = crypto.randomUUID();
        attachment = {
          id,
          name: file.name,
          mime: file.mime,
          size: file.blob.size,
          sha256: file.sha256,
        };
        paper.attachments.push(attachment);
        saveBlob(id, file.blob);
        result.attachmentsAdded++;
      }
      const label = attachment.name.replace(/[\\\[\]\r\n]/g, ' ');
      const image = '![' + label + '](folio-attachment:' + attachment.id + ')';
      if (
        !paper.notes.includes('](folio-attachment:' + attachment.id + ')') &&
        !noteParts.includes(image)
      )
        noteParts.push(image);
    }
    if (noteParts.length) {
      updateNotes(
        db,
        paper.id,
        [paper.notes, ...noteParts].filter(Boolean).join('\n\n'),
        paper.notesUpdatedAt,
      );
      result.notesAdded++;
    }
  }
  return result;
}
