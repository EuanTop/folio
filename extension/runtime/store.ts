import { LibrarySchema, type Library } from '../../core/model.ts';
import { validateRelations } from '../../core/library-operations.ts';
import { text, uiLocale } from '../../core/locale.ts';
import { loadDemoWorkspace } from '../../core/demo.ts';
let connection: Promise<IDBDatabase> | undefined;
function database() {
  return (connection ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('folio-library', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('data');
      r.result.createObjectStore('attachments');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      connection = undefined;
      reject(r.error);
    };
  }));
}
export async function getValue<T>(key: string, fallback: T): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db.transaction('data').objectStore('data').get(key);
    r.onsuccess = () => resolve(r.result ?? fallback);
    r.onerror = () => reject(r.error);
  });
}
export async function putValue(key: string, value: unknown) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('data', 'readwrite');
    tx.objectStore('data').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}
export async function updateValue<T>(key: string, fallback: T, update: (current: T) => T) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('data', 'readwrite');
    const data = tx.objectStore('data');
    const request = data.get(key);
    let value: T;
    request.onsuccess = () => {
      try {
        value = update(request.result ?? fallback);
        data.put(value, key);
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error || Error('Browser storage update failed.'));
  });
}
const empty = (): Library => ({
  schemaVersion: 1,
  revision: 0,
  workspaces: [],
  categories: [],
  papers: [],
  memberships: [],
});
export class BrowserStore {
  async read(): Promise<Library> {
    return LibrarySchema.parse(await getValue('library', empty()));
  }
  async transaction<T>(
    fn: (db: Library, saveBlob: (id: string, blob: Blob) => void) => T,
    withAttachments = false,
    hasChanges?: (result: T) => boolean,
  ): Promise<{ result: T; library: Library }> {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(withAttachments ? ['data', 'attachments'] : 'data', 'readwrite'),
        data = tx.objectStore('data'),
        r = data.get('library');
      let result: T, library: Library;
      let changed = true;
      r.onsuccess = () => {
        try {
          library = LibrarySchema.parse(r.result ?? empty());
          result = fn(library, (id, blob) => tx.objectStore('attachments').put(blob, id));
          if (result instanceof Promise) throw Error('文献写事务不能等待网络');
          changed = hasChanges?.(result) ?? true;
          if (!changed) return;
          library.revision++;
          library = LibrarySchema.parse(library);
          validateRelations(library);
          data.put(library, 'library');
        } catch (e) {
          reject(e);
          tx.abort();
        }
      };
      tx.oncomplete = () => {
        if (changed) {
          const channel = new BroadcastChannel('folio-library');
          channel.postMessage({ revision: library.revision });
          channel.close();
        }
        resolve({ result, library });
      };
      tx.onabort = () => reject(tx.error || Error('文献保存未完成'));
      tx.onerror = () => reject(tx.error);
    });
  }
  async initialize() {
    return this.transaction((db) => {
      if (!db.workspaces.length) {
        db.workspaces.push({
          id: 'workspace-default',
          name: text('我的文献', 'My Library'),
          color: 'blue',
          createdAt: new Date().toISOString(),
        });
        loadDemoWorkspace(db, false, uiLocale());
      }
    });
  }
  async restore(
    input: unknown,
    attachments: { id: string; blob: Blob }[] = [],
    expectedRevision?: number,
  ) {
    const incoming = LibrarySchema.parse(input);
    validateRelations(incoming);
    const db = await database();
    return new Promise<{ library: Library }>((resolve, reject) => {
      const tx = db.transaction(['data', 'attachments'], 'readwrite');
      const data = tx.objectStore('data'),
        request = data.get('library');
      let library: Library;
      request.onsuccess = () => {
        try {
          const previous = LibrarySchema.parse(request.result ?? empty());
          if (expectedRevision !== undefined && previous.revision !== expectedRevision)
            throw Error('导入期间文献库已改变，请重新导入；原数据已保留');
          data.put(previous, 'before-restore');
          library = { ...incoming, revision: previous.revision + 1 };
          data.put(library, 'library');
          for (const file of attachments) tx.objectStore('attachments').put(file.blob, file.id);
        } catch (e) {
          reject(e);
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve({ library });
      tx.onabort = () => reject(tx.error || Error('导入未完成，原文献库已保留'));
      tx.onerror = () => reject(tx.error);
    });
  }
}
export async function saveAttachment(paperId: string, file: File) {
  if (file.size > 50 * 1024 * 1024) throw Error('单个附件最大 50 MB');
  const db = await database(),
    id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['data', 'attachments'], 'readwrite'),
      data = tx.objectStore('data'),
      r = data.get('library');
    let library: Library;
    r.onsuccess = () => {
      try {
        library = LibrarySchema.parse(r.result);
        const p = library.papers.find((p) => p.id === paperId);
        if (!p) throw Error('论文不存在');
        p.attachments.push({
          id,
          name: file.name,
          size: file.size,
          mime: file.type || 'application/octet-stream',
        });
        p.updatedAt = new Date().toISOString();
        library.revision++;
        data.put(LibrarySchema.parse(library), 'library');
        tx.objectStore('attachments').put(file, id);
      } catch (e) {
        reject(e);
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve({ library });
    tx.onabort = () => reject(tx.error || Error('附件保存失败'));
  });
}
export async function attachment(id: string): Promise<Blob> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db.transaction('attachments').objectStore('attachments').get(id);
    r.onsuccess = () =>
      r.result ? resolve(r.result) : reject(Error('此附件未迁移或未在本设备保存'));
    r.onerror = () => reject(r.error);
  });
}
