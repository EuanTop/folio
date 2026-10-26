import { parse } from 'csv-parse/browser/esm/sync';
import {
  JournalReportSchema,
  journalISSNs,
  type JournalReport,
  type JournalValue,
} from '../../core/journal-metrics.ts';
const clean = (s: unknown) => String(s ?? '').trim();
const yearOf = (s: unknown) => {
  const v = Number(s);
  return Number.isInteger(v) && v >= 1900 && v <= 2200 ? v : undefined;
};
export function rankValues(metric: 'jcr' | 'cas', input: unknown, year?: number): JournalValue[] {
  const text = clean(input);
  if (!text) return [];
  if (metric === 'jcr')
    return [...text.matchAll(/(?:([^;；|]*?)\s*[:：]\s*)?(Q[1-4])\b/gi)].map((m) => ({
      metric,
      value: m[2]!.toUpperCase(),
      category: (m[1] || '').trim(),
      ...(year ? { year } : {}),
    }));
  return text.split(/[;；|]/).flatMap((part) => {
    const m = part.match(/([1-4一二三四])\s*区/);
    if (!m) return [];
    const digit =
      ({ 一: '1', 二: '2', 三: '3', 四: '4' } as Record<string, string>)[m[1]!] || m[1]!;
    return [
      {
        metric,
        value: digit + '区',
        category: part.replace(m[0], '').replace(/[:：]/g, '').trim(),
        ...(year ? { year } : {}),
      },
    ];
  });
}
export function easyScholarReport(data: any, journal: string): JournalReport {
  if (data?.code !== 200) {
    const code = Number(data?.code);
    throw Error(
      code === 40002 || code === 40005
        ? 'easyScholar 密钥无效，请重新获取'
        : 'easyScholar 暂时无法查询，请检查账号额度后重试',
    );
  }
  const fields = data.data?.officialRank?.all;
  if (!fields || typeof fields !== 'object') throw Error('easyScholar 未返回期刊指标');
  const values: JournalValue[] = [];
  const ifYear = yearOf(fields.sciifYear);
  const jcrYear = yearOf(fields.sciYear);
  const casYear = yearOf(fields.sciUpYear);
  const factor = clean(fields.sciif);
  if (/^\d+(?:\.\d+)?$/.test(factor))
    values.push({
      metric: 'impactFactor',
      value: factor,
      category: '',
      ...(ifYear ? { year: ifYear } : {}),
    });
  values.push(
    ...rankValues('jcr', fields.sci, jcrYear),
    ...rankValues('jcr', fields.ssci, jcrYear),
  );
  // Preserve broad and small categories separately; never substitute an old base edition.
  values.push(
    ...rankValues('cas', fields.sciUp, casYear).map((v) => ({ ...v, scope: 'broad' as const })),
    ...rankValues('cas', fields.sciUpSmall, casYear).map((v) => ({
      ...v,
      scope: 'small' as const,
    })),
  );
  if (!values.length) throw Error('easyScholar 未收录该期刊的 IF 或分区');
  return JournalReportSchema.parse({
    provider: 'easyscholar',
    journal,
    source: 'easyScholar',
    sourceUrl: 'https://www.easyscholar.cc/',
    updatedAt: new Date().toISOString(),
    values,
  });
}
const aliases: Record<string, string[]> = {
  journal: ['journal', 'journalname', 'journaltitle', 'name', '期刊名称', '刊名', '期刊名'],
  issn: ['issn', 'issns', 'printissn', 'pissn', 'issn/eissn'],
  eissn: ['eissn', 'electronicissn'],
  impactFactor: ['if', 'jif', 'impactfactor', 'journalimpactfactor', 'sciif', '影响因子'],
  jcr: ['jcr', 'quartile', 'jcrquartile', 'jifquartile', 'sci', 'jcr分区'],
  cas: ['cas', 'casquartile', 'sciup', '中科院分区', '大类分区'],
  category: ['category', 'cascategory', 'subject', '学科', '大类学科', '大类'],
  year: ['year', 'metricyear', '指标年度', '年份', '年度'],
};
const column = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_()（）-]/g, '');
export function importJournalTable(
  text: string,
  source: string,
  defaultYear?: number,
): JournalReport[] {
  if (defaultYear !== undefined && !yearOf(defaultYear)) throw Error('指标年度需为有效的四位年份');
  if (!text.trim() || text.length > 20_000_000) throw Error('请选择不超过 20 MB 的指标表');
  let rows: any[];
  try {
    if (/^[\s\uFEFF]*[\[{]/.test(text)) {
      const json = JSON.parse(text.replace(/^\uFEFF/, ''));
      rows = Array.isArray(json) ? json : json.journals;
    } else
      rows = parse(text, {
        columns: true,
        bom: true,
        skip_empty_lines: true,
        trim: true,
        max_record_size: 100_000,
        delimiter: text.split('\n')[0]!.includes('\t') ? '\t' : ',',
      });
  } catch {
    throw Error('无法读取指标表，请选择 UTF-8 CSV 或 JSON 文件');
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 100_000)
    throw Error('指标表为空或条目过多');
  const result: JournalReport[] = [];
  for (const [index, row] of rows.entries()) {
    const fields = Object.fromEntries(Object.entries(row).map(([k, v]) => [column(k), v]));
    const get = (key: string) =>
      aliases[key]!.map((k) => fields[column(k)]).find((v) => v !== undefined && clean(v) !== '');
    const journal = clean(get('journal'));
    if (!journal) throw Error(`第 ${index + 2} 行缺少期刊名称`);
    const headerYear = Object.keys(row)
      .map((k) => k.match(/^IF\((\d{4})\)$/i)?.[1])
      .find(Boolean);
    const year = yearOf(get('year')) || yearOf(headerYear) || defaultYear;
    const factor = clean(get('impactFactor') ?? (headerYear ? row[`IF(${headerYear})`] : ''));
    const values: JournalValue[] = [];
    if (factor && !['n/a', 'na', '-', '—'].includes(factor.toLowerCase())) {
      if (!/^\d+(?:\.\d+)?$/.test(factor)) throw Error(`第 ${index + 2} 行影响因子格式不正确`);
      values.push({
        metric: 'impactFactor',
        value: factor,
        category: '',
        ...(year ? { year } : {}),
      });
    }
    const cas = clean(get('cas'));
    values.push(
      ...rankValues('jcr', get('jcr'), year),
      ...rankValues('cas', /^[1-4]$/.test(cas) ? cas + '区' : cas, year).map((v) => ({
        ...v,
        scope: 'broad' as const,
      })),
    );
    for (let i = 1; i <= 6; i++) {
      const jcrKey = Object.keys(row).find((k) =>
        new RegExp(`^IF Quartile\\((\\d{4})\\)_${i}$`, 'i').test(k),
      );
      if (jcrKey) {
        const rankYear = yearOf(jcrKey.match(/\((\d{4})\)/)?.[1]);
        values.push(
          ...rankValues('jcr', row[jcrKey], rankYear).map((v) => ({
            ...v,
            category: clean(row[`Category_${i}`]),
          })),
        );
      }
      const sub = clean(row[`小类${i}分区`]);
      values.push(
        ...rankValues('cas', /^[1-4]$/.test(sub) ? sub + '区' : sub, year).map((v) => ({
          ...v,
          scope: 'small' as const,
          category: clean(row[`小类${i}`]),
        })),
      );
    }
    for (const value of values) if (!value.category) value.category = clean(get('category'));
    for (const value of values) value.source = source;
    if (!values.length) continue;
    result.push(
      JournalReportSchema.parse({
        provider: 'local',
        journal,
        issns: journalISSNs([get('issn'), get('eissn')].map(clean).join(' ')),
        aliases: Array.isArray(row.aliases) ? row.aliases : [],
        source,
        updatedAt: new Date().toISOString(),
        values,
      }),
    );
  }
  if (!result.length) throw Error('表内没有可识别的 IF、JCR 或中科院分区');
  return result;
}
