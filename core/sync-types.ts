import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { LibrarySchema, type Library } from './model.ts';
import { validateRelations } from './library-operations.ts';
export const ProviderSchema = z.enum(['notion']);
export type Provider = z.infer<typeof ProviderSchema>;
export const SyncConfigSchema = z.object({
  notion: z
    .object({
      enabled: z.boolean().default(false),
      auto: z.boolean().default(false),
      token: z.string().default(''),
      refreshToken: z.string().default(''),
      parentPageName: z.string().default(''),
      parentPageId: z.string().default(''),
      databaseId: z.string().default(''),
      dataSourceId: z.string().default(''),
    })
    .default({
      enabled: false,
      auto: false,
      token: '',
      refreshToken: '',
      parentPageName: '',
      parentPageId: '',
      databaseId: '',
      dataSourceId: '',
    }),
});
export type SyncConfig = z.infer<typeof SyncConfigSchema>;
export function libraryHash(library: Library) {
  const { revision, ...content } = library;
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(content))));
}
export const SnapshotSchema = z.object({
  format: z.literal('folio-snapshot-v1'),
  hash: z.string(),
  createdAt: z.string(),
  library: LibrarySchema,
});
export type Snapshot = z.infer<typeof SnapshotSchema>;
export function snapshotOf(library: Library): Snapshot {
  return {
    format: 'folio-snapshot-v1',
    hash: libraryHash(library),
    createdAt: new Date().toISOString(),
    library,
  };
}
export function checkSnapshot(input: unknown) {
  const s = SnapshotSchema.parse(input);
  validateRelations(s.library);
  if (libraryHash((input as Snapshot).library) !== s.hash)
    throw Error('远端快照校验失败，未修改本地数据');
  return s;
}
export interface SyncAdapter {
  read(): Promise<Snapshot | null>;
  write(snapshot: Snapshot, expectedHash: string | null): Promise<void>;
  project(library: Library): Promise<{ written: number; warnings: string[] }>;
}
export type SyncAction = 'push' | 'pull' | 'same' | 'conflict';
export function planSync(local: string, remote: string | null, base?: string): SyncAction {
  if (remote === local) return 'same';
  if (!remote) return 'push';
  if (!base) return 'conflict';
  if (remote === base) return 'push';
  if (local === base) return 'pull';
  return 'conflict';
}
