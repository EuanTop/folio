import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { Window } from 'happy-dom';
import net from 'node:net';
import path from 'node:path';

vi.mock('../extension/runtime/platform.ts', () => ({
  extensionAPI: () => (globalThis as any).browser,
}));

const origin = 'chrome-extension://nbjfnfllcfomebcjocplcafoaldbofhb/';
const pngBase64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aYQAAAAASUVORK5CYII=';
const frame = (value: unknown) => {
  const bytes = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(bytes.length);
  return Buffer.concat([header, bytes]);
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function bounded<T>(label: string, promise: Promise<T>, ms = 5_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(`${label} timed out`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function fragmented(stream: NodeJS.WritableStream, value: unknown) {
  const bytes = frame(value);
  stream.write(bytes.subarray(0, 1));
  await pause(5);
  stream.write(bytes.subarray(1, 3));
  await pause(5);
  stream.write(bytes.subarray(3));
}

type Grant = { installationId: string; workspaceId: string };
async function nativeHost(
  dir: string,
  grant: Grant,
  workspaceName: string,
  receive: (value: unknown) => Promise<unknown>,
) {
  const child = spawn(process.execPath, ['server/browser-native-host.mjs', origin], {
    cwd: process.cwd(),
    env: { ...process.env, FOLIO_BRIDGE_DIR: dir },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const requests: any[] = [];
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += String(chunk); });
  let buffer = Buffer.alloc(0);
  let replies: Promise<void> = Promise.resolve();
  child.stdout.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
      const size = buffer.readUInt32LE(0);
      const message = JSON.parse(buffer.subarray(4, 4 + size).toString('utf8'));
      buffer = buffer.subarray(4 + size);
      requests.push(message);
      replies = replies.then(async () => {
        try {
          const result = await receive(message);
          await fragmented(child.stdin, { type: 'response', id: message.id, result });
        } catch (error) {
          await fragmented(child.stdin, {
            type: 'response', id: message.id,
            error: error instanceof Error ? error.message : 'fixture failed',
          });
        }
      });
    }
  });
  await fragmented(child.stdin, { type: 'hello', ...grant, workspaceName });
  return { child, requests, stderr: () => stderr };
}

function socketFile(dir: string, grant: Grant) {
  const key = createHash('sha256')
    .update(JSON.stringify([grant.installationId, grant.workspaceId]))
    .digest('hex').slice(0, 40);
  return path.join(dir, key + '.sock');
}

async function socketRequest(file: string, request: unknown): Promise<any> {
  return await new Promise((resolve, reject) => {
    const socket = net.connect(file);
    let buffer = Buffer.alloc(0);
    let settled = false;
    socket.setTimeout(3_000, () => socket.destroy(Error('fixture socket timeout')));
    socket.on('error', reject);
    socket.on('end', () => { if (!settled) reject(Error('Socket closed without an error response')); });
    socket.on('close', () => { if (!settled) reject(Error('Socket closed without an error response')); });
    socket.on('connect', () => { socket.write(frame(request)); });
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
        const result = JSON.parse(buffer.subarray(4, 4 + buffer.readUInt32LE(0)).toString('utf8'));
        settled = true;
        socket.destroy();
        resolve(result);
      }
    });
  });
}

async function stop(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await bounded('native host exit', exited);
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', {
    language: 'zh-CN',
    locks: { request: (_name: string, run: () => Promise<void>) => run() },
  });
});
afterEach(() => vi.unstubAllGlobals());

test('MCP 真子进程、原生分帧、伪扩展与隔离数据库端到端往返并隔离工作空间', async () => {
  const dir = await mkdtemp('/tmp/folio-mcp-test-');
  const children: ChildProcessWithoutNullStreams[] = [];
  const { BrowserStore, attachment } = await import('../extension/runtime/store.ts');
  const { executeAgentRequest } = await import('../extension/runtime/agent-bridge.ts');
  const store = new BrowserStore();
  await store.initialize();
  const a = { installationId: randomUUID(), workspaceId: 'isolated-a' };
  const b = { installationId: randomUUID(), workspaceId: 'isolated-b' };
  await store.transaction((db) => {
    db.workspaces.push(
      { id: a.workspaceId, name: 'Test A', color: 'blue', createdAt: '2026' },
      { id: b.workspaceId, name: 'Test B', color: 'blue', createdAt: '2026' },
    );
  });
  const hostA = await nativeHost(dir, a, 'Test A', (raw) => executeAgentRequest(store, a, raw, () => {}));
  const hostB = await nativeHost(dir, b, 'Test B', (raw) => executeAgentRequest(store, b, raw, () => {}));
  children.push(hostA.child, hostB.child);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve('server/browser-mcp.mjs')],
    cwd: process.cwd(),
    env: { ...process.env, FOLIO_BRIDGE_DIR: dir } as Record<string, string>,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'isolated-bridge-test', version: '1' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const result: any = await bounded(name, client.callTool({ name, arguments: args }));
    if (result.isError) throw Error(JSON.stringify(result.content));
    return JSON.parse(result.content[0].text);
  };
  try {
    await bounded('MCP connect', client.connect(transport));
    const tools = (await bounded('MCP tools', client.listTools())).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining([
      'list_connections', 'import_references', 'inspect_workspace', 'export_citations', 'update_references',
    ]));
    let connections: any[] = [];
    for (let attempt = 0; attempt < 100; attempt++) {
      connections = (await call('list_connections', {})).connections;
      if (connections.length === 2) break;
      await pause(30);
    }
    expect(connections).toEqual(expect.arrayContaining([
      { ...a, workspaceName: 'Test A' },
      { ...b, workspaceName: 'Test B' },
    ]));

    const records = [{
      csl: {
        title: 'Round-trip evidence', type: 'article-journal', DOI: '10.1234/mcp',
        author: [{ given: 'Marie', family: 'Curie' }],
        abstract: 'Omitted from lightweight responses.',
      },
      categories: ['Source', 'Evidence'],
      note: '[待补] Claim and exact original text, PDF p. 5.',
      attachments: [{ name: 'evidence.png', mime: 'image/png', dataBase64: pngBase64 }],
    }];
    expect(await call('import_references', { ...a, records })).toMatchObject({
      created: 1, notesAdded: 1, attachmentsAdded: 1, categoriesCreated: 2,
    });
    expect(await call('import_references', { ...a, records })).toMatchObject({
      created: 0, matched: 1, notesAdded: 0, attachmentsAdded: 0,
    });
    const result = await call('inspect_workspace', { ...a, includeNotes: true, includeAttachments: true });
    expect(result.total).toBe(1);
    expect(result.records[0].notes).toContain(records[0].note);
    expect(result.records[0].categories).toEqual(expect.arrayContaining(records[0].categories));
    const bytes = await (await attachment(result.records[0].attachments[0].id)).arrayBuffer();
    expect(Buffer.from(bytes).equals(Buffer.from(pngBase64, 'base64'))).toBe(true);
    expect((await call('inspect_workspace', b)).total).toBe(0);

    await call('import_references', { ...a, records: [{
      csl: {
        type: 'webpage', title: '中文网页', DOI: '10.1234/other',
        URL: 'https://shanghaitype.org/中文', 'citation-key': 'ref中文网页-',
      },
      categories: ['Source'],
    }] });
    const { id, citekey } = result.records[0];
    const filters = {
      category: 'source', hasNotes: true, noteContains: '待补', lightweight: true,
    };
    for (const query of ['round-trip', 'Curie Marie', 'https://doi.org/10.1234/MCP', citekey]) {
      const filtered = await call('inspect_workspace', { ...a, ...filters, query });
      expect(filtered.total).toBe(1);
      expect(filtered.records[0]).toMatchObject({
        id, citekey, title: 'Round-trip evidence', hasNotes: true, attachmentCount: 1,
      });
      expect(filtered.records[0]).not.toHaveProperty('csl');
      expect(filtered.records[0]).not.toHaveProperty('notes');
      expect(filtered.records[0]).not.toHaveProperty('attachments');
    }
    const page = await call('inspect_workspace', { ...a, category: 'Source', limit: 1 });
    expect(page).toMatchObject({ total: 2, nextOffset: 1 });
    const { records: [second] } = await call('inspect_workspace', {
      ...a, category: 'Source', offset: page.nextOffset, revision: page.revision,
    });
    const withoutNotes = await call('inspect_workspace', { ...a, hasNotes: false });
    expect(withoutNotes.records.map((entry: any) => entry.id)).toEqual([second.id]);

    vi.stubGlobal('location', new URL('https://folio.test'));
    vi.stubGlobal('DOMParser', undefined);
    vi.stubGlobal('fetch', vi.fn(async (input: URL) => {
      if (input.origin !== 'https://folio.test') throw Error('Unexpected external formatter request');
      return new Response(await readFile(input.pathname === '/formatter.wasm'
        ? 'formatter/target/wasm32-unknown-unknown/release/folio_formatter.wasm'
        : 'public' + input.pathname));
    }));
    const formats = ['bibtex', 'gbt7714', 'gbt2025', 'apa', 'acm'] as const;
    const selection = { ...a, citekeys: [second.citekey, citekey] };
    const exports = await Promise.all(formats.map((format) =>
      call('export_citations', { ...selection, format })));
    expect(exports[0].content).toContain('@misc{ref中文网页-,');
    expect(exports[0].content).toContain('title = {{中文网页}}');
    expect(exports[0].content).toContain('language = {chinese}');
    expect(exports[0].content).toContain('author = {{上海活字}}');
    expect(exports[0].content).toContain('url = {https://shanghaitype.org/%E4%B8%AD%E6%96%87}');
    const win = new Window();
    vi.stubGlobal('DOMParser', win.DOMParser);
    try {
      const { runtimeAPI } = await import('../extension/runtime/api.ts');
      const xml = (await readFile('public/styles/apa.csl', 'utf8'))
        .replace('<title>APA Style 7th edition</title>', '<title>Custom APA</title>');
      const installed = await runtimeAPI('/styles', { xml });
      expect(installed.ok).toBe(true);
      const invalid = await runtimeAPI('/styles', {
        xml: xml.replace(/(<bibliography\b[^>]*>)[\s\S]*?(<\/bibliography>)/, '$1<layout><text macro="absent-test-macro"/></layout>$2'),
      });
      expect(invalid.ok).toBe(false);
      const custom = await installed.json();
      expect(custom.id).toMatch(/^custom-[a-f0-9]{64}$/);
      expect(custom.label).toBe('Custom APA');
      const catalog = await call('list_citation_styles', a);
      expect(catalog.styles).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'gbt2015' }),
        expect.objectContaining({ id: 'gbt2025' }),
        expect.objectContaining({ id: custom.id, version: custom.version }),
      ]));
      const formatted = await call('export_citations', { ...selection, format: 'text', styleId: custom.id });
      expect(formatted.content).toContain('Round-trip evidence');
      expect(formatted.citationStyle.id).toBe(custom.id);
      const rich = await runtimeAPI('/export', { paperIds: [second.id, id], format: 'rtf', style: 'apa' });
      expect(rich.ok).toBe(true);
      expect((await rich.json()).content).toContain('\\i ');
      for (const [index, format] of formats.entries()) {
        const expected = await runtimeAPI('/export', {
          paperIds: [second.id, id],
          format: format === 'bibtex' ? 'bibtex' : 'txt',
          style: format === 'gbt7714' ? 'gbt2015' : format,
        });
        expect(expected.ok).toBe(true);
        expect(exports[index]).toEqual({ format, ...await expected.json() });
        expect(exports[index].content).toContain('Round-trip evidence');
      }
    } finally {
      win.close();
    }
    await expect(call('export_citations', { ...b, citekeys: [citekey], format: 'bibtex' }))
      .rejects.toThrow(/not in this workspace/i);
    await expect(call('export_citations', { ...a, citekeys: [citekey, citekey], format: 'bibtex' }))
      .rejects.toThrow(/once/i);

    const updates = [
      {
        reference: { citekey },
        note: { mode: 'append', markdown: '    Verbatim indented excerpt, p. 8.' },
        links: [{ name: 'Source [PDF]', url: 'https://example.test/paper?q=(result)&page=8' }],
        attachments: [{ ...records[0].attachments[0], name: 'another-page.png' }],
        categories: ['Academic draft'],
      },
      { reference: { id: second.id }, categories: ['academic draft'] },
    ];
    const receipt = await call('update_references', { ...a, updates });
    expect(receipt).toMatchObject({ updated: 2, records: [
      { id, notesChanged: true, attachmentCount: 2, attachmentsAdded: 1, categoryAssignmentsAdded: 1 },
      { id: second.id, notesChanged: false, categoryAssignmentsAdded: 1 },
    ] });
    expect(await call('update_references', { ...a, updates }))
      .toMatchObject({ updated: 0, revision: receipt.revision });
    await expect(call('inspect_workspace', { ...a, revision: page.revision }))
      .rejects.toThrow(/changed between pages/i);
    const updated = await call('inspect_workspace', {
      ...a, query: citekey, includeNotes: true, includeAttachments: true,
    });
    expect(updated.records[0].notes).toContain('\n\n    Verbatim indented excerpt, p. 8.');
    expect(updated.records[0].notes).toContain('https://example.test/paper?q=(result)&amp;page=8');
    expect(updated.records[0].attachments).toHaveLength(2);
    const unchanged = await store.read();
    await expect(call('update_references', { ...a, updates: [
      { reference: { id: second.id }, categories: ['Rolled back'] },
      { reference: { id }, note: { mode: 'replace', markdown: 'New notes', expectedNotesUpdatedAt: result.records[0].notesUpdatedAt } },
    ] })).rejects.toThrow(/notes have changed/i);
    expect(await store.read()).toEqual(unchanged);
    await expect(call('update_references', { ...b, updates }))
      .rejects.toThrow(/not in this workspace/i);
    await call('update_references', { ...a, updates: [{
      reference: { id },
      note: { mode: 'replace', markdown: 'Verified original excerpt.', expectedNotesUpdatedAt: updated.records[0].notesUpdatedAt },
    }] });
    expect((await call('inspect_workspace', { ...a, noteContains: '待补' })).total).toBe(0);
    expect((await call('inspect_workspace', { ...a, category: 'Academic draft' })).total).toBe(2);

    const original = (await call('inspect_workspace', { ...a, query: citekey, includeNotes: true, includeAttachments: true })).records[0];
    const correction = {
      ...a,
      updates: [{
        reference: { id },
        metadata: {
          expectedUpdatedAt: original.updatedAt,
          source: { url: 'https://example.test/record', note: 'Publisher date and title' },
          changes: { title: 'Corrected title', issuedDate: '2026-09-10' },
        },
      }],
    };
    const beforePreview = await store.read();
    const preview = await call('update_references', { ...correction, mode: 'preview' });
    expect(preview.records[0].metadataCorrection.fields).toEqual(expect.arrayContaining([
      { key: 'title', before: 'Round-trip evidence', after: 'Corrected title' },
    ]));
    expect(await store.read()).toEqual(beforePreview);
    await expect(call('update_references', { ...correction, mode: 'apply' })).rejects.toThrow(/preview/i);
    const apply = { ...correction, mode: 'apply', previewToken: preview.previewToken };
    expect((await call('update_references', apply)).updated).toBe(1);
    await expect(call('update_references', apply)).rejects.toThrow(/preview/i);
    const corrected = (await call('inspect_workspace', {
      ...a, query: citekey, includeNotes: true, includeAttachments: true, includeMetadataHistory: true,
    })).records[0];
    expect(corrected.csl.title).toBe('Corrected title');
    expect(corrected.notes).toBe(original.notes);
    expect(corrected.attachments).toEqual(original.attachments);
    expect(corrected.categories).toEqual(original.categories);
    expect(corrected.metadataCorrections[0].source).toEqual(correction.updates[0].metadata.source);

    const before = await store.read();
    const received = hostA.requests.length;
    const wrong = await socketRequest(socketFile(dir, a), {
      type: 'call', method: 'import_references',
      params: { ...a, workspaceId: b.workspaceId, records },
    });
    expect(wrong.error).toMatch(/authorized/i);
    expect(hostA.requests).toHaveLength(received);
    const tooMany: any = await bounded('overlimit import', client.callTool({
      name: 'import_references', arguments: { ...a, records: Array.from({ length: 26 }, () => records[0]) },
    }));
    expect(tooMany.isError).toBe(true);
    expect(await store.read()).toEqual(before);

    await stop(hostA.child);
    const disconnected: any = await bounded('disconnected inspect', client.callTool({ name: 'inspect_workspace', arguments: a }));
    expect(disconnected.isError).toBe(true);
    expect(JSON.stringify(disconnected.content)).toMatch(/disconnect/i);
    expect((await call('inspect_workspace', b)).total).toBe(0);
  } finally {
    await bounded('MCP close', client.close());
    for (const child of children) await stop(child);
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

test('原生主机拒绝错误的扩展来源及非私有 socket 目录', async () => {
  const dir = await mkdtemp('/tmp/folio-mcp-deny-');
  const children: ChildProcessWithoutNullStreams[] = [];
  try {
    const badOrigin = spawn(process.execPath, ['server/browser-native-host.mjs', 'chrome-extension://wrong/'], {
      cwd: process.cwd(), env: { ...process.env, FOLIO_BRIDGE_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    children.push(badOrigin);
    let error = '';
    badOrigin.stderr.on('data', (chunk) => { error += String(chunk); });
    await bounded('wrong origin exit', once(badOrigin, 'exit'));
    expect(badOrigin.exitCode).not.toBe(0);
    expect(error).toMatch(/origin/i);

    await chmod(dir, 0o755);
    const invalidDir = spawn(process.execPath, ['server/browser-native-host.mjs', origin], {
      cwd: process.cwd(), env: { ...process.env, FOLIO_BRIDGE_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    children.push(invalidDir);
    let denied = '';
    invalidDir.stderr.on('data', (chunk) => { denied += String(chunk); });
    const exited = once(invalidDir, 'exit');
    invalidDir.stdin.write(frame({ type: 'hello', installationId: randomUUID(), workspaceId: 'w', workspaceName: 'W' }));
    await bounded('invalid directory exit', exited);
    expect(invalidDir.exitCode).not.toBe(0);
    expect(denied).toMatch(/private/i);
  } finally {
    for (const child of children) await stop(child);
    await rm(dir, { recursive: true, force: true });
  }
}, 10_000);
