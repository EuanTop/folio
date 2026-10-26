import { test, expect, vi, afterEach } from 'vitest';
import { PaperSchema } from '../core/model.ts';
import { metricDisplay } from '../core/metric-display.ts';
import { fetchCitations } from '../server/metadata.ts';
const paper = PaperSchema.parse({
  id: 'p',
  title: 'T',
  type: 'paper-conference',
  doi: '10.1234/test',
  createdAt: '2026',
  updatedAt: '2026',
});
afterEach(() => vi.unstubAllGlobals());
test('指标状态区分真实零值、待查、失败与不适用', () => {
  expect(metricDisplay(paper, 'citations').label).toBe('待查询');
  expect(metricDisplay(paper, 'impactFactor').label).toBe('不适用');
  expect(metricDisplay({ ...paper, type: 'article-journal' }, 'jcr').label).toBe('待连接');
  expect(
    metricDisplay(
      { ...paper, citationLookup: { state: 'failed', message: '限流', attemptedAt: '2026' } },
      'citations',
    ).label,
  ).toBe('查询失败');
  expect(
    metricDisplay(
      {
        ...paper,
        metrics: { ...paper.metrics, citations: { value: 0, source: 'S', updatedAt: '2026' } },
      },
      'citations',
    ).label,
  ).toBe('0');
});
test('DOI 优先来源失败后明确使用 Crossref 的被引口径', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.includes('crossref.org')
        ? Response.json({ message: { title: ['T'], 'is-referenced-by-count': 7 } })
        : Response.json({}, { status: 429 }),
    ),
  );
  const result = await fetchCitations(paper);
  expect(result.value).toBe(7);
  expect(result.source).toContain('Crossref');
});
test('arXiv 标识使用对应 DOI 的 OpenAlex 记录，失败不伪造零值', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      expect(url).toContain('10.48550/arxiv.1706.03762');
      return Response.json({ title: 'T', cited_by_count: 8 });
    }),
  );
  expect((await fetchCitations({ ...paper, doi: '', arxivId: '1706.03762' })).value).toBe(8);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status: 429 })),
  );
  await expect(fetchCitations(paper)).rejects.toThrow('限流');
});
test('指标服务返回另一个作品时拒绝采用其被引量', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        title: 'LoRA Fine-Tuning of a 3B Code LLM for Algorithmic Efficiency',
        cited_by_count: 2499,
        citationCount: 2499,
        message: { title: ['Unrelated paper'], 'is-referenced-by-count': 2499 },
      }),
    ),
  );
  await expect(
    fetchCitations({ ...paper, title: 'LoRA: Low-Rank Adaptation of Large Language Models' }),
  ).rejects.toThrow('标题不匹配');
});
