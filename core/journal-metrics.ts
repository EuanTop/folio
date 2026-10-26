import { z } from 'zod';
import type { Paper } from './model.ts';
export const JournalValueSchema = z
  .object({
    metric: z.enum(['impactFactor', 'jcr', 'cas']),
    value: z.string().min(1).max(100),
    year: z.number().int().min(1900).max(2200).optional(),
    category: z.string().max(300).default(''),
    source: z.string().max(300).optional(),
    scope: z.enum(['broad', 'small']).optional(),
  })
  .refine(
    (v) =>
      v.metric === 'impactFactor'
        ? /^\d+(?:\.\d+)?$/.test(v.value)
        : v.metric === 'jcr'
          ? /^Q[1-4]$/.test(v.value)
          : /^[1-4]区$/.test(v.value),
    '指标值格式不正确',
  );
export const JournalReportSchema = z.object({
  provider: z.enum(['easyscholar', 'local']),
  journal: z.string().min(1).max(500),
  issns: z.array(z.string()).default([]),
  aliases: z.array(z.string()).default([]),
  source: z.string().min(1).max(300),
  sourceUrl: z
    .string()
    .url()
    .regex(/^https:\/\//)
    .optional(),
  updatedAt: z.string(),
  values: z.array(JournalValueSchema).min(1).max(200),
});
export type JournalReport = z.infer<typeof JournalReportSchema>;
export type JournalValue = z.infer<typeof JournalValueSchema>;
export function journalName(value: string) {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}
export function journalISSNs(value: string) {
  return [
    ...new Set(
      (value.toUpperCase().match(/\d{4}-?\d{3}[\dX]/g) || [])
        .map((v) => v.replace('-', ''))
        .map((v) => v.slice(0, 4) + '-' + v.slice(4)),
    ),
  ];
}
export function matchJournal(
  paper: Pick<Paper, 'issn' | 'containerTitle'>,
  records: JournalReport[],
) {
  const issns = journalISSNs(paper.issn);
  const byISSN = records.filter((r) => r.issns.some((i) => issns.includes(i)));
  const byName = records.filter((r) =>
    [r.journal, ...r.aliases].some((n) => journalName(n) === journalName(paper.containerTitle)),
  );
  // A contradictory ISSN must not be overridden by a coincidentally identical title.
  const matches = byISSN.length ? byISSN : byName.filter((r) => !issns.length || !r.issns.length);
  if (!matches.length) return null;
  const identities = new Set(
    matches.map((r) => (r.issns.length ? [...r.issns].sort().join('|') : journalName(r.journal))),
  );
  if (!byISSN.length && identities.size > 1) throw Error('期刊匹配存在歧义，请核对 ISSN');
  const latest = [...matches].sort(
    (a, b) =>
      Math.max(...b.values.map((v) => v.year || 0)) - Math.max(...a.values.map((v) => v.year || 0)),
  )[0]!;
  return latest;
}
export function preferredJournalValue(values: JournalValue[], metric: JournalValue['metric']) {
  return values
    .filter((v) => v.metric === metric)
    .sort(
      (a, b) =>
        (b.year || 0) - (a.year || 0) ||
        (metric === 'cas' ? Number(a.scope === 'small') - Number(b.scope === 'small') : 0) ||
        a.value.localeCompare(b.value),
    )[0];
}
export function applyJournalReport(paper: Paper, report: JournalReport) {
  paper.journalMetrics = report;
  for (const key of ['impactFactor', 'jcr', 'cas'] as const) {
    const value = preferredJournalValue(report.values, key);
    const previous = paper.metrics[key];
    // Manual/Agent values are authoritative. Automatic refresh never replaces them.
    if (
      !value ||
      (previous &&
        (!previous.provider ||
          (previous.provider === 'local' && report.provider !== 'local') ||
          (previous.year || 0) > (value.year || 0)))
    )
      continue;
    const provenance = {
      source: value.source || report.source,
      updatedAt: report.updatedAt,
      provider: report.provider,
      ...(value.year ? { year: value.year } : {}),
      category: value.category,
    };
    if (key === 'impactFactor')
      paper.metrics.impactFactor = { ...provenance, value: Number(value.value) };
    else if (value.year)
      paper.metrics[key] = { ...provenance, year: value.year, value: value.value as 'Q1' };
  }
}
export function markManualMetricChanges(previous: Paper, patch: Partial<Paper>) {
  for (const key of ['impactFactor', 'jcr', 'cas'] as const) {
    const value = patch.metrics?.[key];
    if (value && JSON.stringify(value) !== JSON.stringify(previous.metrics[key]))
      delete value.provider;
  }
}
