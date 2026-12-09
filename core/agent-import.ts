import { z } from 'zod';
import { addPaper, findMatchingPaper } from './library-operations.ts';
import { authorName } from './item-types.ts';
import { normalizeDOI, toCSL, type Library, type Paper } from './model.ts';
import { updateNotes } from './notes.ts';
import { applyReferenceCorrection, type ReferenceCorrection } from './reference-correction.ts';

export const InspectParams = z
  .object({
    workspaceId: z.string().min(1),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().min(1).max(100).default(25),
    includeNotes: z.boolean().default(false),
    includeAttachments: z.boolean().default(false),
    includeMetadataHistory: z.boolean().default(false),
    query: z.string().trim().min(1).max(500).optional(),
    category: z.string().trim().min(1).max(256).optional(),
    hasNotes: z.boolean().optional(),
    noteContains: z.string().trim().min(1).max(500).optional(),
    lightweight: z.boolean().default(false),
    revision: z.number().int().nonnegative().optional(),
  })
  .strict();

export function agentWorkspace(db: Library, id: string) {
  const workspace = db.workspaces.find((w) => w.id === id && !w.isDemo);
  if (!workspace) throw Error('This workspace is no longer available for agent access.');
  return { id: workspace.id, name: workspace.name };
}

function workspaceReferences(db: Library, workspaceId: string) {
  const papers = new Map(db.papers.map((p) => [p.id, p]));
  return db.memberships
    .filter((membership) => membership.workspaceId === workspaceId)
    .map((membership) => ({ membership, paper: papers.get(membership.paperId)! }));
}

const hasNotes = (paper: Paper) => /\S/u.test(paper.notes);

export function inspectAgentWorkspace(db: Library, input: z.input<typeof InspectParams>) {
  const params = InspectParams.parse(input);
  const workspace = agentWorkspace(db, params.workspaceId);
  if (params.revision !== undefined && params.revision !== db.revision)
    throw Error('Library changed between pages. Restart from offset 0.');
  const categories = new Map(
    db.categories.filter((c) => c.workspaceId === workspace.id).map((c) => [c.id, c.name]),
  );
  const query = params.query?.toLowerCase();
  const doiQuery = query && normalizeDOI(query);
  const category = params.category?.toLowerCase();
  const note = params.noteContains?.toLowerCase();
  const matches = workspaceReferences(db, workspace.id).filter(({ membership, paper }) => {
    if (
      category &&
      !membership.categoryIds.some(
        (id) => id === params.category || categories.get(id)?.toLowerCase() === category,
      )
    )
      return false;
    if (params.hasNotes !== undefined && params.hasNotes !== hasNotes(paper)) return false;
    if (note && !paper.notes.toLowerCase().includes(note)) return false;
    if (!query) return true;
    return (
      Boolean(doiQuery && normalizeDOI(paper.doi).includes(doiQuery)) ||
      [
        paper.title,
        paper.citekey,
        ...paper.authors.flatMap((author) => [
          authorName(author),
          [author.family, author.given].filter(Boolean).join(' '),
        ]),
      ].some((field) => field.toLowerCase().includes(query))
    );
  });
  function metadata(paper: Paper) {
    if (params.lightweight)
      return {
        title: paper.title,
        doi: paper.doi,
        authors: paper.authors,
        year: paper.year,
        hasNotes: hasNotes(paper),
        notesUpdatedAt: paper.notesUpdatedAt,
        attachmentCount: paper.attachments.length,
      };
    const csl = toCSL(paper);
    // Imported CSL can retain original note and local file fields in extraCSL.
    for (const field of ['note', 'annote', 'notes', 'attachments', 'file']) delete csl[field];
    return { csl };
  }
  const records = matches
    .slice(params.offset, params.offset + params.limit)
    .map(({ membership, paper }) => {
      return {
        id: paper.id,
        citekey: paper.citekey,
        updatedAt: paper.updatedAt,
        ...metadata(paper),
        categories: membership.categoryIds.map((id) => categories.get(id)!),
        ...(params.includeNotes
          ? { notes: paper.notes, notesUpdatedAt: paper.notesUpdatedAt }
          : {}),
        ...(params.includeAttachments ? { attachments: paper.attachments } : {}),
        ...(params.includeMetadataHistory
          ? { metadataCorrections: paper.metadataCorrections ?? [] }
          : {}),
      };
    });
  const end = params.offset + records.length;
  return {
    workspace,
    revision: db.revision,
    total: matches.length,
    offset: params.offset,
    nextOffset: end < matches.length ? end : null,
    records,
  };
}

type PreparedAttachment = { name: string; mime: string; sha256: string; blob: Blob };
export type PreparedRecord = {
  paper: Partial<Paper> & { title: string };
  categories: string[];
  note?: string;
  attachments: PreparedAttachment[];
};

type ReferenceSelector = { id: string } | { citekey: string };
export type PreparedUpdate = {
  reference: ReferenceSelector;
  categories: string[];
  note?:
    | { mode: 'append'; markdown: string }
    | { mode: 'replace'; markdown: string; expectedNotesUpdatedAt: string };
  attachments: PreparedAttachment[];
  links: { name: string; url: string }[];
  metadata?: ReferenceCorrection;
};

export function agentCorrectionState(db: Library, workspaceId: string, updates: PreparedUpdate[]) {
  const references = workspaceReferences(db, workspaceId);
  return JSON.stringify(
    updates.flatMap(({ reference, metadata }) => {
      if (!metadata) return [];
      const { paper } = selectReference(references, reference);
      const { title, authors, containerTitle, doi, issuedDate, year } = paper;
      return [[paper.id, title, authors, containerTitle, doi, issuedDate, year]];
    }),
  );
}

function selectReference(
  references: ReturnType<typeof workspaceReferences>,
  selector: ReferenceSelector,
) {
  if ('id' in selector) {
    const match = references.find(({ paper }) => paper.id === selector.id);
    if (!match) throw Error('Reference ID is not in this workspace: ' + selector.id);
    return match;
  }
  const matches = references.filter(({ paper }) => paper.citekey === selector.citekey);
  if (!matches.length) throw Error('Citation key is not in this workspace: ' + selector.citekey);
  if (matches.length > 1)
    throw Error('Citation key is ambiguous in this workspace: ' + selector.citekey);
  return matches[0]!;
}

export function selectAgentCitations(db: Library, workspaceId: string, citekeys: string[]) {
  agentWorkspace(db, workspaceId);
  if (new Set(citekeys).size !== citekeys.length) throw Error('Supply each citation key once.');
  const references = workspaceReferences(db, workspaceId);
  return citekeys.map((citekey) => selectReference(references, { citekey }).paper);
}

function workspaceCategories(db: Library, workspaceId: string) {
  return new Map(
    db.categories
      .filter((c) => c.workspaceId === workspaceId)
      .map((c) => [c.name.toLowerCase(), c.id]),
  );
}

function resolveCategories(
  db: Library,
  workspaceId: string,
  categories: Map<string, string>,
  names: string[],
) {
  return [
    ...new Set(
      names.map((name) => {
        const key = name.toLowerCase();
        const known = categories.get(key);
        if (known) return known;
        const id = crypto.randomUUID();
        db.categories.push({ id, workspaceId, name });
        categories.set(key, id);
        return id;
      }),
    ),
  ];
}

function attachEvidence(
  paper: Paper,
  files: PreparedAttachment[],
  saveBlob: (id: string, blob: Blob) => void,
) {
  const initialCount = paper.attachments.length;
  const images = new Map<string, string>();
  for (const file of files) {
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
    }
    const label = attachment.name.replace(/[\\\[\]\r\n]/g, ' ');
    const destination = '](folio-attachment:' + attachment.id + ')';
    images.set(destination, '![' + label + destination);
  }
  return { images, attachmentsAdded: paper.attachments.length - initialCount };
}

function withEvidenceImages(markdown: string, images: Map<string, string>) {
  if (!images.size) return markdown;
  return [
    markdown,
    ...Array.from(images, ([destination, image]) => (markdown.includes(destination) ? '' : image)),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function appendParagraph(markdown: string, paragraph: string) {
  if (!paragraph || ('\n\n' + markdown + '\n\n').includes('\n\n' + paragraph + '\n\n'))
    return markdown;
  return [markdown, paragraph].filter(Boolean).join('\n\n');
}

function evidenceLink({ name, url }: PreparedUpdate['links'][number]) {
  const label = name.replace(/[\\\[\]<>]/g, '\\$&');
  const destination = new URL(url).href
    .replaceAll('&', '&amp;')
    .replaceAll('<', '%3C')
    .replaceAll('>', '%3E');
  return '[' + label + '](<' + destination + '>)';
}

export function updateAgentReferences(
  db: Library,
  workspaceId: string,
  updates: PreparedUpdate[],
  saveBlob: (id: string, blob: Blob) => void,
) {
  agentWorkspace(db, workspaceId);
  const references = workspaceReferences(db, workspaceId);
  const targets = updates.map(({ reference }) => selectReference(references, reference));
  if (new Set(targets.map(({ paper }) => paper.id)).size !== targets.length)
    throw Error('Supply each reference once per batch.');
  const categories = workspaceCategories(db, workspaceId);
  const records = updates.map((update, index) => {
    const { paper, membership } = targets[index]!;
    const note = update.note;
    if (note?.mode === 'replace' && note.expectedNotesUpdatedAt !== paper.notesUpdatedAt)
      throw Error('Notes have changed. Read the reference again before replacing its notes.');
    const metadataCorrection =
      update.metadata && applyReferenceCorrection(db, paper, update.metadata);
    let markdown = note?.mode === 'replace' ? note.markdown : paper.notes;
    if (note?.mode === 'append') markdown = appendParagraph(markdown, note.markdown);
    for (const link of update.links) markdown = appendParagraph(markdown, evidenceLink(link));
    const { images, attachmentsAdded } = attachEvidence(paper, update.attachments, saveBlob);
    markdown = withEvidenceImages(markdown, images);
    const notesChanged = markdown !== paper.notes;
    if (notesChanged) updateNotes(db, paper.id, markdown, paper.notesUpdatedAt);
    const categoryIds = resolveCategories(db, workspaceId, categories, update.categories);
    const additions = categoryIds.filter((id) => !membership.categoryIds.includes(id));
    membership.categoryIds.push(...additions);
    return {
      id: paper.id,
      citekey: paper.citekey,
      categories: membership.categoryIds.map((id) => db.categories.find((c) => c.id === id)!.name),
      categoryAssignmentsAdded: additions.length,
      notesChanged,
      hasNotes: hasNotes(paper),
      notesUpdatedAt: paper.notesUpdatedAt,
      attachmentsAdded,
      attachmentCount: paper.attachments.length,
      ...(metadataCorrection ? { metadataCorrection, updatedAt: paper.updatedAt } : {}),
    };
  });
  return {
    updated: records.filter(
      (r) =>
        r.notesChanged || r.categoryAssignmentsAdded || r.attachmentsAdded || r.metadataCorrection,
    ).length,
    records,
  };
}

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
  const categories = workspaceCategories(db, workspaceId);
  const initialCategoryCount = categories.size;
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
    const ids = resolveCategories(db, workspaceId, categories, record.categories);
    const previous =
      match && db.memberships.find((m) => m.workspaceId === workspaceId && m.paperId === match.id);
    result.categoryAssignmentsAdded += ids.filter(
      (id) => !previous?.categoryIds.includes(id),
    ).length;
    const { paper, duplicate } = addPaper(db, record.paper, workspaceId, ids);
    if (duplicate) result.matched++;
    else {
      result.created++;
      result.addedToWorkspace++;
      original.add(paper.id);
    }
    let markdown = paper.notes;
    const note = record.note?.trim();
    if (note && !paper.notes.includes(note)) markdown = appendParagraph(markdown, note);
    const { images, attachmentsAdded } = attachEvidence(paper, record.attachments, saveBlob);
    result.attachmentsAdded += attachmentsAdded;
    markdown = withEvidenceImages(markdown, images);
    if (markdown !== paper.notes) {
      updateNotes(db, paper.id, markdown, paper.notesUpdatedAt);
      result.notesAdded++;
    }
  }
  result.categoriesCreated = categories.size - initialCategoryCount;
  return result;
}
