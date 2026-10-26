import { loadDemoWorkspace } from './demo.ts';
import { validateRelations } from './library-operations.ts';
export { validateRelations, addPaper } from './library-operations.ts';
import { mkdir, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { LibrarySchema, PaperSchema, normalizeDOI, type Library, type Paper } from './model.ts';

export class LibraryStore {
  constructor(public directory: string) {}
  async read(): Promise<Library> {
    await mkdir(this.directory, { recursive: true });
    try {
      return LibrarySchema.parse(
        JSON.parse(await readFile(path.join(this.directory, 'library.json'), 'utf8')),
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      return {
        schemaVersion: 1,
        revision: 0,
        workspaces: [],
        categories: [],
        papers: [],
        memberships: [],
      };
    }
  }
  async transaction<T>(
    fn: (library: Library) => T | Promise<T>,
  ): Promise<{ result: T; library: Library }> {
    await mkdir(this.directory, { recursive: true });
    const lock = path.join(this.directory, '.write-lock');
    const start = Date.now();
    while (true) {
      try {
        await mkdir(lock);
        await writeFile(path.join(lock, 'owner'), String(process.pid));
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        try {
          const pid = Number(await readFile(path.join(lock, 'owner'), 'utf8'));
          try {
            process.kill(pid, 0);
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
              await rm(lock, { recursive: true, force: true });
              continue;
            }
          }
        } catch {
          try {
            if (Date.now() - (await stat(lock)).mtimeMs > 30000) {
              await rm(lock, { recursive: true, force: true });
              continue;
            }
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
            throw err;
          }
        }
        if (Date.now() - start > 5000) throw new Error('文献库正在写入，请稍后重试');
        await new Promise((resolve) => setTimeout(resolve, 35));
      }
    }
    try {
      const library = await this.read();
      const result = await fn(library);
      library.revision++;
      const checked = LibrarySchema.parse(library);
      validateRelations(checked);
      const target = path.join(this.directory, 'library.json');
      try {
        await writeFile(path.join(this.directory, 'library.backup.json'), await readFile(target), {
          mode: 0o600,
        });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      const temp = `${target}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(checked, null, 2), { mode: 0o600 });
      await rename(temp, target);
      return { result, library: checked };
    } finally {
      await rm(lock, { recursive: true, force: true });
    }
  }
  async initialize(options: { withDemo?: boolean } = {}) {
    return this.transaction((db) => {
      const firstRun = !db.workspaces.length;
      if (firstRun)
        db.workspaces.push({
          id: 'workspace-default',
          name: '我的文献',
          color: 'blue',
          createdAt: new Date().toISOString(),
        });
      if (firstRun && options.withDemo) loadDemoWorkspace(db);
    });
  }
}
