import { z } from 'zod';
import { extensionAPI } from './platform.ts';
import type { BrowserStore } from './store.ts';
import { formatBibliographyText, listCitationStyles } from './format.ts';
import { bibliographyWarnings } from '../../core/citation-export.ts';
import { correctionParams } from '../../core/reference-correction.ts';
import {
  agentWorkspace,
  agentCorrectionState,
  importAgentRecords,
  inspectAgentWorkspace,
  selectAgentCitations,
  updateAgentReferences,
  type PreparedRecord,
} from '../../core/agent-import.ts';
import { paperFromCSL, structuredExport } from '../../core/import-export.ts';

const HOST = 'org.euantop.folio_agent';
const CONFIG = 'folioAgentConnection';
const NATIVE = { permissions: ['nativeMessaging' as const] };
const MAX_INBOUND = 750_000;
const MAX_OUTBOUND = 8 * 1024 * 1024 - 1024;
const permission = z.object({
  installationId: z.string().uuid(),
  workspaceId: z.string().min(1),
  enabled: z.boolean(),
});
type Grant = Pick<z.infer<typeof permission>, 'installationId' | 'workspaceId'>;
type Runtime = ReturnType<typeof extensionAPI>['runtime'];
type Port = ReturnType<Runtime['connectNative']>;
function nativeRuntime(fallback: Runtime) {
  const globals = globalThis as { chrome?: { runtime?: Runtime }; browser?: { runtime?: Runtime } };
  return [globals.chrome?.runtime, globals.browser?.runtime, fallback].find(
    (runtime) => typeof runtime?.connectNative === 'function',
  );
}
const envelope = z
  .object({
    type: z.literal('request'),
    id: z.string().min(1).max(128),
    method: z.enum([
      'inspect_workspace',
      'import_references',
      'export_citations',
      'list_citation_styles',
      'update_references',
    ]),
    params: z.record(z.string(), z.unknown()),
  })
  .strict();
const fileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .refine((n) => !/[\u0000-\u001f]/.test(n)),
    mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
    dataBase64: z.string().min(4).max(MAX_INBOUND),
  })
  .strict();
const importParams = z
  .object({
    workspaceId: z.string().min(1),
    records: z
      .array(
        z
          .object({
            csl: z.object({ title: z.string().trim().min(1).max(3000) }).passthrough(),
            categories: z.array(z.string().trim().min(1).max(150)).max(100).default([]),
            note: z.string().max(2_000_000).optional(),
            attachments: z.array(fileSchema).max(10).default([]),
          })
          .strict(),
      )
      .min(1)
      .max(25),
  })
  .strict();
const citekey = z.string().min(1).max(3000);
const exportParams = z.strictObject({
  workspaceId: z.string().min(1),
  citekeys: z.array(citekey).min(1).max(500),
  format: z.enum(['bibtex', 'gbt7714', 'gbt2015', 'gbt2025', 'apa', 'acm', 'text']),
  styleId: z.string().min(1).max(100).optional(),
});
const note = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('append'),
    markdown: z
      .string()
      .max(MAX_INBOUND)
      .refine((value) => /\S/u.test(value)),
  }),
  z.strictObject({
    mode: z.literal('replace'),
    markdown: z.string().max(MAX_INBOUND),
    expectedNotesUpdatedAt: z.string().max(100),
  }),
]);
const update = z
  .strictObject({
    reference: z.union([
      z.strictObject({ id: z.string().min(1).max(256) }),
      z.strictObject({ citekey }),
    ]),
    categories: z.array(z.string().trim().min(1).max(150)).max(100).default([]),
    note: note.optional(),
    metadata: correctionParams.optional(),
    attachments: z.array(fileSchema).max(10).default([]),
    links: z
      .array(
        z.strictObject({
          name: z
            .string()
            .trim()
            .min(1)
            .max(300)
            .refine((name) => !/[\u0000-\u001f]/.test(name)),
          url: z
            .string()
            .max(4000)
            .pipe(z.url({ protocol: /^https?$/ })),
        }),
      )
      .max(10)
      .default([]),
  })
  .refine(
    (value) =>
      value.metadata ||
      value.note ||
      value.categories.length ||
      value.attachments.length ||
      value.links.length,
    'Supply at least one change for each reference.',
  );
const updateParams = z.strictObject({
  workspaceId: z.string().min(1),
  updates: z.array(update).min(1).max(25),
  mode: z.enum(['preview', 'apply']).optional(),
  previewToken: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
function correctionPreviewKey(params: z.infer<typeof updateParams>) {
  const corrections = params.updates.flatMap(({ reference, metadata }) =>
    metadata ? [{ reference, metadata }] : [],
  );
  return corrections.length ? JSON.stringify([params.workspaceId, corrections]) : undefined;
}
const previews = new WeakMap<
  BrowserStore,
  Map<string, { key: string; state: string; expires: number }>
>();
function recordCorrectionPreview(store: BrowserStore, key: string, state: string) {
  const active = previews.get(store) ?? new Map();
  previews.set(store, active);
  if (active.size >= 128) active.delete(active.keys().next().value!);
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  active.set(token, { key, state, expires: Date.now() + 10 * 60_000 });
  return token;
}
const byteLength = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
function boundedResponse<T>(result: T, guidance: string): T {
  if (byteLength(result) > MAX_OUTBOUND) throw Error('Result exceeds 8 MiB. ' + guidance);
  return result;
}
async function prepareImage(file: z.infer<typeof fileSchema>) {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.dataBase64))
    throw Error('Invalid image base64.');
  const data = atob(file.dataBase64);
  const valid = {
    'image/png': data.startsWith('\x89PNG\r\n\x1a\n'),
    'image/jpeg': data.startsWith('\xff\xd8\xff'),
    'image/gif': data.startsWith('GIF87a') || data.startsWith('GIF89a'),
    'image/webp': data.startsWith('RIFF') && data.slice(8, 12) === 'WEBP',
  };
  if (!valid[file.mime]) throw Error('Image bytes do not match the supplied image type.');
  const bytes = Uint8Array.from(data, (c) => c.charCodeAt(0));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return {
    name: file.name,
    mime: file.mime,
    sha256: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join(''),
    blob: new Blob([bytes], { type: file.mime }),
  };
}

export async function executeAgentRequest(
  store: BrowserStore,
  grant: Grant,
  raw: unknown,
  assertActive: () => void,
) {
  if (byteLength(raw) > MAX_INBOUND)
    throw Error(
      'Request exceeds 750000 bytes. Use a smaller batch or attach the original image in Folio.',
    );
  const request = envelope.parse(raw);
  assertActive();
  const { installationId, ...methodParams } = request.params;
  if (installationId !== grant.installationId) throw Error('This installation is not authorized.');
  if (methodParams.workspaceId !== grant.workspaceId)
    throw Error('This workspace is not authorized.');
  if (request.method === 'list_citation_styles') {
    z.strictObject({ workspaceId: z.string().min(1) }).parse(methodParams);
    agentWorkspace(await store.read(), grant.workspaceId);
    const styles = await listCitationStyles();
    assertActive();
    return { styles };
  }
  if (request.method === 'inspect_workspace') {
    const db = await store.read();
    assertActive();
    return boundedResponse(
      inspectAgentWorkspace(db, { ...methodParams, workspaceId: grant.workspaceId }),
      'Reduce the page size.',
    );
  }
  if (request.method === 'export_citations') {
    const { citekeys, format, styleId } = exportParams.parse(methodParams);
    if ((format === 'text') !== Boolean(styleId))
      throw Error('Supply styleId with the text format.');
    const db = await store.read();
    assertActive();
    const papers = selectAgentCitations(db, grant.workspaceId, citekeys);
    const warnings = bibliographyWarnings(papers);
    if (format === 'bibtex')
      return boundedResponse(
        { format, content: structuredExport(papers, 'bibtex'), warnings },
        'Export fewer references per call.',
      );
    const { text, citationStyle } = await formatBibliographyText(
      papers,
      styleId ?? (format === 'gbt7714' ? 'gbt2015' : format),
    );
    assertActive();
    return boundedResponse(
      { format, content: text, citationStyle, warnings },
      'Export fewer references per call.',
    );
  }
  if (request.method === 'update_references') {
    const params = updateParams.parse(methodParams);
    const { updates, mode, previewToken } = params;
    const key = correctionPreviewKey(params);
    const receipt = previewToken ? previews.get(store)?.get(previewToken) : undefined;
    if (
      key &&
      mode !== 'preview' &&
      (mode !== 'apply' || receipt?.key !== key || receipt.expires <= Date.now())
    )
      throw Error('Preview the same metadata corrections before applying them.');
    const prepared = await Promise.all(
      updates.map(async (entry) => ({
        ...entry,
        attachments: await Promise.all(entry.attachments.map(prepareImage)),
      })),
    );
    if (mode === 'preview') {
      const db = await store.read();
      assertActive();
      const state = key ? agentCorrectionState(db, grant.workspaceId, prepared) : '';
      const result = updateAgentReferences(db, grant.workspaceId, prepared, () => {});
      return boundedResponse(
        {
          ...result,
          preview: true,
          previewToken: key && recordCorrectionPreview(store, key, state),
          revision: db.revision,
        },
        'Use a smaller update batch.',
      );
    }
    const { result, library } = await store.transaction(
      (db, saveBlob) => {
        assertActive();
        if (receipt && receipt.state !== agentCorrectionState(db, grant.workspaceId, prepared))
          throw Error('This reference changed. Inspect and preview it again.');
        return boundedResponse(
          updateAgentReferences(db, grant.workspaceId, prepared, saveBlob),
          'Use a smaller update batch.',
        );
      },
      prepared.some((entry) => entry.attachments.length > 0),
      (receipt) => receipt.updated > 0,
    );
    if (previewToken) previews.get(store)?.delete(previewToken);
    return { ...result, revision: library.revision };
  }
  const params = importParams.parse(methodParams);
  const prepared: PreparedRecord[] = await Promise.all(
    params.records.map(async (record) => {
      const paper = paperFromCSL(record.csl);
      const arxiv = paper.url?.match(
        /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|html|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?$/i,
      );
      if (arxiv) paper.arxivId = arxiv[1];
      return {
        paper,
        categories: record.categories,
        note: record.note,
        attachments: await Promise.all(record.attachments.map(prepareImage)),
      };
    }),
  );
  const { result } = await store.transaction(
    (db, saveBlob) => {
      assertActive();
      return importAgentRecords(db, grant.workspaceId, prepared, saveBlob);
    },
    prepared.some((r) => r.attachments.length > 0),
    (counts) =>
      Boolean(
        counts.created ||
        counts.categoryAssignmentsAdded ||
        counts.notesAdded ||
        counts.attachmentsAdded,
      ),
  );
  return result;
}

export function createAgentBridge(store: BrowserStore) {
  const api = extensionAPI();
  let current: Port | undefined,
    currentWorkspace = '',
    message = '',
    needsReload = false,
    generation = 0;
  let sequence = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = sequence.then(fn);
    sequence = run.then(
      () => {},
      () => {},
    );
    return run;
  };
  async function config() {
    const value = await api.storage.local.get(CONFIG);
    return permission.safeParse(value[CONFIG]).data;
  }
  function stop() {
    generation++;
    previews.delete(store);
    const port = current;
    current = undefined;
    currentWorkspace = '';
    message = '';
    needsReload = false;
    port?.disconnect();
  }
  async function connect() {
    if (current) return;
    const grant = await config();
    if (!grant?.enabled) return;
    if (!(await api.permissions.contains(NATIVE))) {
      message = 'Native Messaging permission is missing.';
      return;
    }
    const workspace = agentWorkspace(await store.read(), grant.workspaceId);
    const token = ++generation;
    const assertActive = () => {
      if (generation !== token || !current) throw Error('Agent access has been disconnected.');
    };
    try {
      const runtime = nativeRuntime(api.runtime);
      needsReload = !runtime;
      if (!runtime) {
        message = '';
        return;
      }
      const port = runtime.connectNative(HOST);
      current = port;
      currentWorkspace = workspace.id;
      message = '';
      port.onDisconnect.addListener(() => {
        const reason = runtime.lastError?.message || 'Native host disconnected.';
        if (current !== port) return;
        current = undefined;
        currentWorkspace = '';
        generation++;
        message = reason;
      });
      port.onMessage.addListener((raw: unknown) => {
        const id =
          typeof raw === 'object' &&
          raw &&
          'id' in raw &&
          typeof raw.id === 'string' &&
          raw.id.length <= 128
            ? raw.id
            : '';
        void executeAgentRequest(store, grant, raw, assertActive)
          .then(
            (result) => {
              if (current === port) port.postMessage({ type: 'response', id, result });
            },
            (error) => {
              if (current === port)
                port.postMessage({
                  type: 'response',
                  id,
                  error: (error instanceof Error ? error.message : 'Request failed').slice(0, 2000),
                });
            },
          )
          .catch(() => {});
      });
      port.postMessage({
        type: 'hello',
        installationId: grant.installationId,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
      });
    } catch (e) {
      stop();
      message = e instanceof Error ? e.message : 'Native host unavailable.';
    }
  }
  async function status() {
    const cfg = await config();
    return {
      enabled: cfg?.enabled ?? false,
      workspaceId: cfg?.workspaceId ?? '',
      installationId: cfg?.installationId ?? '',
      connected: Boolean(current && currentWorkspace === cfg?.workspaceId),
      needsReload,
      message,
    };
  }
  return {
    resume: () => serial(connect),
    status,
    configure: (raw: unknown) =>
      serial(async () => {
        const choice = z
          .object({ workspaceId: z.string().min(1), enabled: z.boolean() })
          .strict()
          .parse(raw);
        if (choice.enabled) {
          if (!(await api.permissions.contains(NATIVE)))
            throw Error('Native Messaging permission is required.');
          agentWorkspace(await store.read(), choice.workspaceId);
        }
        const cfg = await config();
        stop();
        await api.storage.local.set({
          [CONFIG]: { ...choice, installationId: cfg?.installationId || crypto.randomUUID() },
        });
        if (choice.enabled) await connect();
        return status();
      }),
    permissionRemoved: () =>
      serial(async () => {
        stop();
        const cfg = await config();
        if (cfg) await api.storage.local.set({ [CONFIG]: { ...cfg, enabled: false } });
      }),
  };
}
