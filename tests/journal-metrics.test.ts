import { test, expect, vi, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LibraryStore, addPaper } from '../core/store.ts';
import { PaperSchema } from '../core/model.ts';
import { metricDisplay } from '../core/metric-display.ts';
import {
  matchJournal,
  applyJournalReport,
  markManualMetricChanges,
  preferredJournalValue,
} from '../core/journal-metrics.ts';
import { easyScholarReport, importJournalTable } from '../server/journal-import.ts';
import { JournalMetricsService } from '../server/journal-service.ts';
afterEach(() => vi.unstubAllGlobals());
// Isolated synthetic metric values: these never enter the sample or personal libraries.
const reply = () => ({
  code: 200,
  data: {
    officialRank: {
      all: { sciif: '8.9', sci: 'Q1', sciUp: '计算机科学2区', sciUpSmall: '软件工程1区' },
    },
  },
});
const paper = () =>
  PaperSchema.parse({
    id: 'p',
    title: 'Fixture',
    type: 'article-journal',
    containerTitle: 'Nature',
    issn: '0028-0836',
    createdAt: '2026',
    updatedAt: '2026',
  });
test('easyScholar 解析真实字段形状，不从当前年份推断指标年度，未确认分区保持独立', () => {
  const report = easyScholarReport(reply(), 'Nature');
  expect(report.values).toHaveLength(4);
  expect(report.values.every((v) => v.year === undefined)).toBe(true);
  const p = paper();
  applyJournalReport(p, report);
  expect(p.metrics.impactFactor?.value).toBe(8.9);
  expect(p.metrics.jcr).toBeNull();
  expect(metricDisplay(p, 'jcr').label).toBe('Q1*');
  expect(metricDisplay(p, 'jcr').hint).toContain('年度待确认');
  expect(() =>
    easyScholarReport({ code: 40002, msg: 'do-not-reflect-private-key' }, 'Nature'),
  ).toThrow('密钥无效');
});
test('ShowJCR 真实列名可直接导入，保留多个学科和年度，真实零值不丢失', () => {
  const [r] = importJournalTable(
    'Journal,ISSN,EISSN,IF(2025),Category_1,IF Quartile(2025)_1,Category_2,IF Quartile(2025)_2\nNature,0028-0836,1476-4687,0,Subject A,Q2,Subject B,Q1',
    'JCR2025.csv',
  );
  expect(r.issns).toEqual(['0028-0836', '1476-4687']);
  expect(r.values).toHaveLength(3);
  expect(r.values.every((v) => v.year === 2025)).toBe(true);
  expect(preferredJournalValue(r.values, 'jcr')?.category).toBe('Subject B');
  const [cas] = importJournalTable(
    'Journal,年份,ISSN/EISSN,大类,大类分区,小类1,小类1分区\nNature,2025,0028-0836,综合性期刊,1,Subject C,2',
    'CAS2025.csv',
  );
  expect(cas.values.map((v) => [v.value, v.category])).toEqual([
    ['1区', '综合性期刊'],
    ['2区', 'Subject C'],
  ]);
  const p = paper();
  applyJournalReport(p, r);
  expect(p.metrics.impactFactor?.value).toBe(0);
  expect(p.metrics.jcr?.year).toBe(2025);
});
test('带引号 CSV、BOM、JSON、年度补充和导入错误', () => {
  expect(
    importJournalTable('\uFEFFjournal,if,jcr\n"Journal, name",2.5,Q2', 'file.csv', 2024)[0].journal,
  ).toBe('Journal, name');
  expect(
    importJournalTable(
      JSON.stringify({
        journals: [{ journal: 'Nature', issn: ['0028-0836'], if: 3, cas: 1, year: 2025 }],
      }),
      'file.json',
    )[0].values,
  ).toHaveLength(2);
  expect(() => importJournalTable('journal,if\nNature,not-a-number', 'bad.csv')).toThrow('格式');
  expect(() => importJournalTable('title,foo\nWrong,1', 'bad.csv')).toThrow('期刊名称');
});
test('ISSN 优先匹配，拒绝矛盾和同名歧义；不使用模糊子串', () => {
  const records = importJournalTable(
    'journal,issn,if,year\nNature,0028-0836,1,2025\nNature,1111-1111,2,2025',
    'table.csv',
  );
  expect(matchJournal(paper(), records)?.values[0].value).toBe('1');
  expect(() => matchJournal({ issn: '', containerTitle: 'Nature' }, records)).toThrow('歧义');
  expect(matchJournal({ issn: '2222-2222', containerTitle: 'Nature' }, records)).toBeNull();
  expect(matchJournal({ issn: '', containerTitle: 'Nature Medicine' }, records)).toBeNull();
});
test('自动补齐保留人工/Agent 指标，较旧数据不能覆盖较新值', () => {
  const p = paper();
  p.metrics.jcr = { value: 'Q3', year: 2025, source: 'Manual verified', updatedAt: '2026' };
  const [report] = importJournalTable('journal,if,jcr,year\nNature,2,Q1,2024', 'table.csv');
  applyJournalReport(p, report);
  expect(p.metrics.jcr.value).toBe('Q3');
  p.metrics.impactFactor = {
    value: 7,
    year: 2025,
    source: 'table',
    updatedAt: '2026',
    provider: 'local',
  };
  applyJournalReport(p, report);
  expect(p.metrics.impactFactor.value).toBe(7);
  const patch = { metrics: structuredClone(p.metrics) };
  patch.metrics.impactFactor!.value = 9;
  markManualMetricChanges(p, patch);
  expect(patch.metrics.impactFactor!.provider).toBeUndefined();
});
test('验证后才保存密钥，状态/快照不包含凭据；同刊缓存复用，失败不清空旧值', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-journal-'));
  try {
    const store = new LibraryStore(dir);
    await store.initialize();
    const added = await store.transaction((db) =>
      addPaper(
        db,
        { title: 'Fixture', type: 'article-journal', containerTitle: 'Nature', issn: '0028-0836' },
        'workspace-default',
      ),
    );
    let offline = false;
    const fetcher = vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.get('secretKey')).toBe('private-key');
      if (offline) throw TypeError(url);
      return Response.json(reply());
    }) as unknown as typeof fetch;
    const service = new JournalMetricsService(store, fetcher);
    await service.connect('private-key');
    await service.refresh();
    await service.update(added.result.paper.id);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(await service.status())).not.toContain('private-key');
    expect(JSON.stringify(await store.read())).not.toContain('private-key');
    const saved = (await store.read()).papers[0].metrics.impactFactor;
    offline = true;
    await expect(service.update(added.result.paper.id, true)).rejects.toThrow('无法连接');
    expect((await store.read()).papers[0].metrics.impactFactor).toEqual(saved);
    expect(JSON.stringify(await store.read())).not.toContain('secretKey');
    await expect(service.connect('private-key')).rejects.toThrow('无法连接');
    expect((await service.status()).connected).toBe(true);
    expect(await readFile(path.join(dir, 'journal-metrics-config.json'), 'utf8')).toContain(
      'private-key',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('本地表合并 JCR 与 CAS，错误导入原子保留旧表；只改变期刊指标', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'folio-journal-local-'));
  try {
    const store = new LibraryStore(dir);
    await store.initialize();
    const added = await store.transaction((db) =>
      addPaper(
        db,
        {
          title: 'Keep title',
          notes: 'Keep notes',
          type: 'article-journal',
          containerTitle: 'Nature',
          issn: '0028-0836',
        },
        'workspace-default',
      ),
    );
    const service = new JournalMetricsService(
      store,
      vi.fn(() => {
        throw Error('network not allowed');
      }) as unknown as typeof fetch,
    );
    await service.import('journal,issn,if,jcr,year\nNature,0028-0836,3,Q1,2025', 'JCR.csv');
    await service.refresh();
    await service.import('journal,issn,cas,year\nNature,0028-0836,1,2025', 'CAS.csv');
    await service.refresh();
    const p = (await store.read()).papers.find((p) => p.id === added.result.paper.id)!;
    expect(p.metrics.jcr?.source).toBe('JCR.csv');
    expect(p.metrics.cas?.source).toBe('CAS.csv');
    expect(p.notes).toBe('Keep notes');
    expect(p.title).toBe('Keep title');
    const original = await readFile(path.join(dir, 'journal-metrics-local.json'), 'utf8');
    await expect(service.import('journal,if\nNature,invalid', 'bad.csv')).rejects.toThrow();
    expect(await readFile(path.join(dir, 'journal-metrics-local.json'), 'utf8')).toBe(original);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
