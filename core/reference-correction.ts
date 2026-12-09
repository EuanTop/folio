import { z } from 'zod';
import { AuthorSchema, normalizeDOI, type Library, type Paper } from './model.ts';

function isPublicSourceLink(value: string) {
  const url = new URL(value);
  const credential =
    /^(?:access[-_]?token|refresh[-_]?token|token|auth(?:orization)?|api[-_]?key|secret|client[-_]?secret|password|signature|sig|key|credential|x-(?:amz|goog)-.+)$/i;
  const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
  return !url.username && !url.password && !keys.some((key) => credential.test(key));
}

export const correctionParams = z.strictObject({
  expectedUpdatedAt: z.string().min(1).max(100),
  source: z.strictObject({
    url: z
      .string()
      .max(4000)
      .pipe(z.url({ protocol: /^https?$/ }))
      .refine(isPublicSourceLink, 'Provide a source URL without login or access credentials.'),
    note: z.string().trim().min(1).max(4000),
  }),
  changes: z
    .strictObject({
      title: z.string().trim().min(1).max(3000).optional(),
      authors: z.array(AuthorSchema).max(200).optional(),
      containerTitle: z.string().trim().max(3000).optional(),
      doi: z.string().trim().max(400).optional(),
      issuedDate: z
        .string()
        .regex(/^$|^\d{4}(?:-\d{2}(?:-\d{2})?)?$/)
        .optional(),
    })
    .refine((value) => Object.keys(value).length > 0, 'Provide a bibliographic field to correct.'),
});
export type ReferenceCorrection = z.infer<typeof correctionParams>;

export function prepareReferenceCorrection(
  db: Library,
  paper: Paper,
  correction: ReferenceCorrection,
) {
  if (paper.updatedAt !== correction.expectedUpdatedAt)
    throw Error(
      'This reference changed. Inspect and preview it again before applying a correction.',
    );
  const { changes, source } = correction;
  const patch: ReferenceCorrection['changes'] & { year?: number | null } = { ...changes };
  if (changes.doi !== undefined) {
    const doi = normalizeDOI(changes.doi);
    if (doi && !/^10\.\d{4,9}\/\S+$/u.test(doi)) throw Error('Invalid DOI.');
    if (
      doi &&
      db.papers.some(
        (other) =>
          other.id !== paper.id && other.isDemo === paper.isDemo && normalizeDOI(other.doi) === doi,
      )
    )
      throw Error('Another reference already uses this DOI.');
    patch.doi = doi;
  }
  if (changes.issuedDate !== undefined) {
    const raw = changes.issuedDate;
    const year = raw ? Number(raw.slice(0, 4)) : null;
    if (raw) {
      const full = raw.length === 4 ? raw + '-01-01' : raw.length === 7 ? raw + '-01' : raw;
      const date = new Date(full + 'T00:00:00Z');
      if (
        !year ||
        year < 1000 ||
        year > 2200 ||
        Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== full
      )
        throw Error('Invalid publication date.');
    }
    patch.year = year;
  }
  const fields = (Object.keys(patch) as (keyof typeof patch)[]).flatMap((key) => {
    const before = paper[key];
    const after = patch[key];
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ key, before, after }];
  });
  return { patch, fields, source };
}

export function applyReferenceCorrection(
  db: Library,
  paper: Paper,
  correction: ReferenceCorrection,
) {
  const { patch, fields, source } = prepareReferenceCorrection(db, paper, correction);
  if (!fields.length) return undefined;
  const at = new Date(Math.max(Date.now(), (Date.parse(paper.updatedAt) || 0) + 1)).toISOString();
  const entry = { at, source, fields };
  Object.assign(paper, patch, {
    updatedAt: at,
    metadataCorrections: [...(paper.metadataCorrections ?? []), entry],
  });
  return entry;
}
