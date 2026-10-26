import { realLibrary, restoreRealLibrary } from '../../core/demo.ts';
import { mkdir, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { LibraryStore } from '../../core/store.ts';
import {
  SyncConfigSchema,
  libraryHash,
  snapshotOf,
  planSync,
  type Provider,
  type SyncConfig,
} from '../../core/sync-types.ts';
import { NotionAdapter } from './notion.ts';
type Job = {
  id: string;
  provider: Provider;
  status: 'running' | 'done' | 'failed' | 'conflict';
  startedAt: string;
  finishedAt?: string;
  action?: string;
  error?: string;
  warnings: string[];
};
type State = { base: Partial<Record<Provider, string>>; jobs: Job[] };
export class SyncEngine {
  constructor(public store: LibraryStore) {}
  private file(name: string) {
    return path.join(this.store.directory, name);
  }
  private async readJSON<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(this.file(name), 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw e;
    }
  }
  private async save(name: string, data: unknown) {
    await mkdir(this.store.directory, { recursive: true });
    const temp = this.file(name + '.' + randomUUID() + '.tmp');
    await writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await rename(temp, this.file(name));
  }
  async config() {
    return SyncConfigSchema.parse(await this.readJSON('sync-config.json', {}));
  }
  async status() {
    const cfg = await this.config();
    const state = await this.readJSON<State>('sync-state.json', { base: {}, jobs: [] });
    return {
      config: {
        notion: {
          ...cfg.notion,
          token: undefined,
          refreshToken: undefined,
          hasToken: !!cfg.notion.token,
        },
      },
      jobs: state.jobs.slice(-8).reverse(),
    };
  }
  async configure(provider: Provider, input: Record<string, unknown>) {
    await this.locked(async () => {
      const config = await this.config();
      const previous = config[provider];
      const parsed = SyncConfigSchema.parse({
        ...config,
        [provider]: {
          ...previous,
          ...input,
          token: input.token === '' ? previous.token : (input.token ?? previous.token),
        },
      });
      await this.save('sync-config.json', parsed);
      if (
        ['parentPageId', 'databaseId', 'dataSourceId'].some(
          (key) => (previous as any)[key] !== (parsed[provider] as any)[key],
        ) ||
        (input.token && input.token !== previous.token)
      ) {
        const state = await this.readJSON<State>('sync-state.json', { base: {}, jobs: [] });
        delete state.base[provider];
        await this.save('sync-state.json', state);
      }
    });
    return this.status();
  }
  async disconnect(provider: Provider) {
    await this.locked(async () => {
      const cfg = await this.config();
      cfg[provider].enabled = false;
      cfg[provider].auto = false;
      cfg[provider].token = '';
      if (provider === 'notion') cfg.notion.refreshToken = '';
      await this.save('sync-config.json', cfg);
    });
    return this.status();
  }
  private async locked<T>(fn: () => Promise<T>) {
    await mkdir(this.store.directory, { recursive: true });
    const lock = this.file('.sync-lock');
    try {
      await mkdir(lock);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let pid = 0;
      try {
        pid = Number(await readFile(path.join(lock, 'owner'), 'utf8'));
      } catch {}
      if (pid) {
        try {
          process.kill(pid, 0);
          throw Error('同步任务正在运行，请稍后再试');
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e;
        }
      } else {
        const age = Date.now() - (await stat(lock)).mtimeMs;
        if (age < 30000) throw Error('同步任务正在初始化，请稍后再试');
      }
      await rm(lock, { recursive: true, force: true });
      await mkdir(lock);
    }
    await writeFile(path.join(lock, 'owner'), String(process.pid));
    try {
      return await fn();
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  }
  async run(
    provider: Provider,
    direction: 'sync' | 'push' | 'pull' = 'sync',
    expectedRemoteHash?: string,
  ) {
    return this.locked(async () => {
      const config = await this.config();
      if (!config[provider].enabled || !config.notion.token) throw Error('请先配置并启用同步连接');
      const state = await this.readJSON<State>('sync-state.json', { base: {}, jobs: [] });
      for (const stale of state.jobs.filter((j) => j.status === 'running')) {
        stale.status = 'failed';
        stale.error = '上次任务中断，重试会先读取远端状态';
      }
      const job: Job = {
        id: randomUUID(),
        provider,
        status: 'running',
        startedAt: new Date().toISOString(),
        warnings: [],
      };
      state.jobs = state.jobs.slice(-19);
      state.jobs.push(job);
      await this.save('sync-state.json', state);
      try {
        const adapter = new NotionAdapter(
          config.notion,
          async (databaseId, dataSourceId) => {
            config.notion.databaseId = databaseId;
            config.notion.dataSourceId = dataSourceId;
            await this.save('sync-config.json', config);
          },
          async () => this.save('sync-config.json', config),
        );
        const local = realLibrary(await this.store.read());
        const localHash = libraryHash(local);
        const remote = await adapter.read();
        const remoteHash = remote?.hash ?? null;
        let action = planSync(localHash, remoteHash, state.base[provider]);
        if (direction !== 'sync') {
          if (expectedRemoteHash !== (remoteHash ?? '')) throw Error('远端已改变，请重新查看冲突');
          action = direction;
        }
        if (action === 'conflict') {
          job.status = 'conflict';
          job.action = 'conflict';
          job.finishedAt = new Date().toISOString();
          await this.save('sync-state.json', state);
          return {
            job,
            conflict: {
              localHash,
              remoteHash,
              localPapers: local.papers.length,
              remotePapers: remote?.library.papers.length ?? 0,
            },
          };
        }
        job.action = action;
        if (action === 'pull') {
          if (!remote) throw Error('远端没有可恢复的快照');
          if (provider === 'notion' && remote.library.papers.some((p) => p.attachments.length))
            job.warnings.push('Notion 快照包含附件记录，附件需从原设备另行备份');
          // Check again under the library lock; never overwrite a change made while the network was busy.
          await this.save('before-sync-' + job.id + '.json', local);
          await this.store.transaction((db) => {
            if (libraryHash(realLibrary(db)) !== localHash)
              throw Error('本地数据在同步期间已改变，请重试');
            restoreRealLibrary(db, remote.library);
          });
          state.base[provider] = remote.hash;
        } else if (action === 'push') {
          await adapter.write(snapshotOf(local), remoteHash);
          state.base[provider] = localHash;
        } else state.base[provider] = localHash;
        // Persist the synchronization boundary before the optional human-readable projection.
        await this.save('sync-state.json', state);
        const projection = await adapter.project(realLibrary(await this.store.read()));
        job.warnings.push(...projection.warnings);
        job.status = 'done';
        job.finishedAt = new Date().toISOString();
        await this.save('sync-state.json', state);
        return { job };
      } catch (e) {
        job.status = 'failed';
        job.error = (e as Error).message;
        job.finishedAt = new Date().toISOString();
        await this.save('sync-state.json', state);
        throw e;
      }
    });
  }
  startAuto() {
    const timer = setInterval(async () => {
      try {
        const config = await this.config();
        for (const provider of ['notion'] as const)
          if (config[provider].enabled && config[provider].auto) {
            try {
              await this.run(provider);
            } catch {
              /* surfaced by durable job status; no unhandled background rejection */
            }
          }
      } catch {}
    }, 60000);
    timer.unref();
    return () => clearInterval(timer);
  }
}
