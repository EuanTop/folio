import type { Paper } from './model.ts';
import { preferredJournalValue } from './journal-metrics.ts';
export type MetricKey = 'citations' | 'impactFactor' | 'jcr' | 'cas';
export function metricDisplay(
  p: Paper,
  key: MetricKey,
): { label: string; hint: string; state: string } {
  const metric = p.metrics[key];
  if (metric)
    return {
      label:
        (typeof metric.value === 'number' ? metric.value.toLocaleString() : metric.value) +
        (key !== 'citations' && metric.provider && !metric.year ? '*' : ''),
      hint: `${metric.source}${metric.year ? ` · ${metric.year}` : key === 'citations' ? '' : ' · 年度待确认'}${metric.category ? ` · ${metric.category}` : ''} · 更新 ${metric.updatedAt.slice(0, 10)}`,
      state: 'available',
    };
  if (key !== 'citations' && p.type === 'article-journal') {
    const value = p.journalMetrics && preferredJournalValue(p.journalMetrics.values, key);
    if (value)
      return {
        label: value.value + (value.year ? '' : '*'),
        hint: `${value.source || p.journalMetrics!.source} · ${value.year || '年度待确认'}${value.category ? ' · ' + value.category : ''}${key === 'jcr' ? ' · 同年多学科显示最佳分区' : key === 'cas' ? ' · 优先显示当年大类分区' : ''}`,
        state: value.year ? 'available' : 'unverified',
      };
    const lookup = p.journalLookup;
    if (lookup)
      return {
        label:
          lookup.state === 'pending'
            ? '查询中'
            : lookup.state === 'unavailable'
              ? '未匹配'
              : lookup.state === 'unconfigured'
                ? '待连接'
                : lookup.state === 'available'
                  ? '未提供'
                  : '查询失败',
        hint: lookup.message,
        state: lookup.state,
      };
  }
  if (key !== 'citations')
    return p.type === 'article-journal'
      ? {
          label: '待连接',
          hint: '在设置 → 期刊指标中连接 easyScholar 或导入指标表',
          state: 'unconfigured',
        }
      : p.type === 'article' && !p.arxivId
        ? {
            label: '待确认',
            hint: '请先确认文献类型；期刊论文可关联期刊指标来源',
            state: 'unconfirmed',
          }
        : {
            label: '不适用',
            hint: '期刊影响因子及分区不适用于这类文献',
            state: 'not-applicable',
          };
  if (!p.doi && !p.arxivId)
    return {
      label: '待补充',
      hint: '补充 DOI 或 arXiv 编号后可查询被引次数',
      state: 'unavailable',
    };
  const lookup = p.citationLookup;
  if (!lookup)
    return {
      label: '待查询',
      hint: '尚未查询被引次数；收藏后会在后台尝试获取',
      state: 'unqueried',
    };
  return {
    label:
      lookup.state === 'failed' ? '查询失败' : lookup.state === 'unavailable' ? '未收录' : '查询中',
    hint: lookup.message || '正在查询被引次数',
    state: lookup.state,
  };
}
