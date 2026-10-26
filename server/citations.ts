import type { LibraryStore } from '../core/store.ts';
import { fetchCitations } from './metadata.ts';
export function createCitationUpdater(store: LibraryStore) {
  const running = new Map<string, Promise<unknown>>();
  let scanning = false;
  async function update(id: string): Promise<unknown> {
    if (running.has(id)) return running.get(id);
    const task = (async () => {
      const paper = (await store.read()).papers.find((p) => p.id === id);
      if (!paper) throw Error('论文不存在');
      const attemptedAt = new Date().toISOString();
      await store.transaction((db) => {
        const p = db.papers.find((p) => p.id === id)!;
        p.citationLookup = { state: 'pending', attemptedAt, message: '正在连接文献指标来源' };
      });
      try {
        const citations = await fetchCitations(paper);
        return await store.transaction((db) => {
          const p = db.papers.find((p) => p.id === id)!;
          p.metrics.citations = citations;
          p.citationLookup = { state: 'available', attemptedAt, message: citations.source };
          p.updatedAt = new Date().toISOString();
          return p;
        });
      } catch (e) {
        const message = (e as Error).message;
        await store.transaction((db) => {
          const p = db.papers.find((p) => p.id === id);
          if (p)
            p.citationLookup = {
              state:
                message.includes('未收录') &&
                !message.includes('限流') &&
                !message.includes('连接失败')
                  ? 'unavailable'
                  : 'failed',
              attemptedAt,
              message,
            };
        });
        throw e;
      }
    })();
    running.set(id, task);
    try {
      return await task;
    } finally {
      running.delete(id);
    }
  }
  async function missing() {
    if (scanning) return;
    scanning = true;
    try {
      for (const paper of (await store.read()).papers) {
        if (paper.isDemo || paper.metrics.citations || (!paper.doi && !paper.arxivId)) continue;
        const age = Date.now() - Date.parse(paper.citationLookup?.attemptedAt || '');
        if (
          paper.citationLookup &&
          age < (paper.citationLookup.state === 'pending' ? 120000 : 86400000)
        )
          continue;
        try {
          await update(paper.id);
        } catch {}
        await new Promise((r) => setTimeout(r, 700));
      }
    } finally {
      scanning = false;
    }
  }
  const initial = setTimeout(() => void missing(), 600);
  initial.unref();
  const timer = setInterval(() => void missing(), 10000);
  timer.unref();
  return {
    update,
    missing,
    stop() {
      clearTimeout(initial);
      clearInterval(timer);
    },
  };
}
