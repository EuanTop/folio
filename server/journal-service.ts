import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LibraryStore } from '../core/store.ts';
import {
  JournalReportSchema,
  journalName,
  matchJournal,
  applyJournalReport,
  type JournalReport,
} from '../core/journal-metrics.ts';
import { easyScholarReport, importJournalTable } from './journal-import.ts';
const SettingsSchema = z.object({
  secretKey: z.string().default(''),
  connectedAt: z.string().default(''),
});
const ReportsSchema = z.array(JournalReportSchema);
export class JournalMetricsService {
  private running: Promise<unknown> | null = null;
  private onlineQueue: Promise<unknown> = Promise.resolve();
  private job = { state: 'idle', total: 0, updated: 0, failed: 0, message: '' };
  constructor(
    private store: LibraryStore,
    private fetcher: typeof fetch = fetch,
  ) {}
  private async read<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(path.join(this.store.directory, name), 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw e;
    }
  }
  private async save(name: string, data: unknown) {
    await mkdir(this.store.directory, { recursive: true });
    const target = path.join(this.store.directory, name),
      temp = target + '.' + randomUUID() + '.tmp';
    await writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await rename(temp, target);
  }
  private async settings() {
    return SettingsSchema.parse(await this.read('journal-metrics-config.json', {}));
  }
  async status() {
    const settings = await this.settings();
    const local = ReportsSchema.parse(await this.read('journal-metrics-local.json', []));
    const papers = (await this.store.read()).papers.filter((p) => p.type === 'article-journal');
    return {
      connected: !!settings.secretKey,
      connectedAt: settings.connectedAt,
      localCount: local.length,
      applicable: papers.length,
      job: this.job,
    };
  }
  private async online(journal: string, key: string): Promise<JournalReport> {
    const query = async () => {
      const url = new URL('https://www.easyscholar.cc/open/getPublicationRank');
      url.searchParams.set('secretKey', key);
      url.searchParams.set('publicationName', journal);
      try {
        const response = await this.fetcher(url.href, {
          redirect: 'error',
          signal: AbortSignal.timeout(12_000),
        });
        if (response.status === 429) throw Error('easyScholar 查询限流，请稍后重试');
        if (!response.ok) throw Error('easyScholar 服务暂时不可用');
        return easyScholarReport(await response.json(), journal);
      } catch (e) {
        const message = (e as Error).message;
        // Never propagate request URLs or provider messages which may contain the secret.
        if (message.startsWith('easyScholar ')) throw e;
        throw Error('无法连接 easyScholar，请检查网络后重试');
      }
    };
    const task = this.onlineQueue.catch(() => {}).then(query);
    this.onlineQueue = task.then(
      () => new Promise((r) => setTimeout(r, 600)),
      () => new Promise((r) => setTimeout(r, 600)),
    );
    return task;
  }
  async connect(secretKey: string) {
    const key = z.string().trim().min(1).max(500).parse(secretKey);
    const report = await this.online('Nature', key);
    // Persist only after a successful real lookup. A failed replacement keeps the old key.
    await this.save('journal-metrics-config.json', {
      secretKey: key,
      connectedAt: new Date().toISOString(),
    });
    await this.save('journal-metrics-cache.json', [report]);
    void this.refresh();
    return this.status();
  }
  async disconnect() {
    if (this.running) throw Error('指标更新中，请完成后再断开');
    await this.save('journal-metrics-config.json', { secretKey: '', connectedAt: '' });
    await this.save('journal-metrics-cache.json', []);
    return this.status();
  }
  async import(text: string, source: string, year?: number) {
    const reports = importJournalTable(text, z.string().trim().min(1).max(300).parse(source), year);
    const existing = ReportsSchema.parse(await this.read('journal-metrics-local.json', []));
    for (const incoming of reports) {
      const previous = matchJournal(
        { issn: incoming.issns.join(' '), containerTitle: incoming.journal },
        existing,
      );
      if (!previous) {
        existing.push(incoming);
        continue;
      }
      const values = new Map(
        previous.values.map((v) => [
          [v.metric, v.year || '', v.category, v.scope || ''].join('|'),
          v,
        ]),
      );
      for (const value of incoming.values)
        values.set(
          [value.metric, value.year || '', value.category, value.scope || ''].join('|'),
          value,
        );
      Object.assign(previous, incoming, {
        issns: [...new Set([...previous.issns, ...incoming.issns])],
        values: [...values.values()],
      });
    }
    await this.save('journal-metrics-local.json', existing);
    void this.refresh();
    return { ...(await this.status()), imported: reports.length };
  }
  private async report(paper: { issn: string; containerTitle: string }, force: boolean) {
    const local = ReportsSchema.parse(await this.read('journal-metrics-local.json', []));
    const fromLocal = matchJournal(paper, local);
    if (fromLocal) return fromLocal;
    const config = await this.settings();
    if (!config.secretKey)
      throw Error(local.length ? '本地指标表未匹配该期刊' : '请先连接 easyScholar 或导入指标表');
    if (!paper.containerTitle.trim()) throw Error('请先补充期刊名称');
    const cache = ReportsSchema.parse(await this.read('journal-metrics-cache.json', []));
    const cached = cache.find((r) => journalName(r.journal) === journalName(paper.containerTitle));
    if (cached && !force && Date.now() - Date.parse(cached.updatedAt) < 7 * 86400000) return cached;
    const found = await this.online(paper.containerTitle, config.secretKey);
    await this.save('journal-metrics-cache.json', [
      ...cache.filter((r) => journalName(r.journal) !== journalName(found.journal)),
      found,
    ]);
    return found;
  }
  async update(paperId: string, force = false) {
    const paper = (await this.store.read()).papers.find((p) => p.id === paperId);
    if (!paper) throw Error('论文不存在');
    if (paper.type !== 'article-journal') throw Error('期刊指标只适用于期刊论文');
    const attemptedAt = new Date().toISOString();
    await this.store.transaction((db) => {
      const p = db.papers.find((p) => p.id === paperId)!;
      p.journalLookup = { state: 'pending', message: '正在查询期刊指标', attemptedAt };
    });
    try {
      const report = await this.report(paper, force);
      return await this.store.transaction((db) => {
        const p = db.papers.find((p) => p.id === paperId);
        if (!p) throw Error('论文已移除');
        if (
          p.issn !== paper.issn ||
          p.containerTitle !== paper.containerTitle ||
          p.type !== 'article-journal'
        )
          throw Error('期刊信息已改变，请重新查询');
        applyJournalReport(p, report);
        p.journalLookup = { state: 'available', message: report.source, attemptedAt };
        p.updatedAt = new Date().toISOString();
        return p;
      });
    } catch (e) {
      const message = (e as Error).message;
      await this.store.transaction((db) => {
        const p = db.papers.find((p) => p.id === paperId);
        if (p)
          p.journalLookup = {
            state: message.startsWith('请先连接')
              ? 'unconfigured'
              : message.includes('未匹配') || message.includes('未收录')
                ? 'unavailable'
                : 'failed',
            message,
            attemptedAt,
          };
      });
      throw e;
    }
  }
  refresh(onlyMissing = false) {
    if (this.running) return this.running;
    this.running = (async () => {
      const status = await this.status();
      if (!status.connected && !status.localCount) return;
      const papers = (await this.store.read()).papers.filter(
        (p) =>
          p.type === 'article-journal' &&
          (!onlyMissing ||
            !p.journalLookup ||
            Date.now() - Date.parse(p.journalLookup.attemptedAt) > 86400000),
      );
      this.job = { state: 'running', total: papers.length, updated: 0, failed: 0, message: '' };
      for (const paper of papers) {
        try {
          await this.update(paper.id);
          this.job.updated++;
        } catch (e) {
          this.job.failed++;
          this.job.message = (e as Error).message;
        }
      }
      this.job.state = 'done';
    })()
      .catch(() => {
        this.job.state = 'failed';
        this.job.message = '期刊指标更新未完成，请重试';
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }
  startAuto() {
    const initial = setTimeout(() => void this.refresh(true), 1000);
    initial.unref();
    const timer = setInterval(() => void this.refresh(true), 60_000);
    timer.unref();
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }
}
