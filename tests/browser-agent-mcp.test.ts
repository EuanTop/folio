import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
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
  vi.stubGlobal('navigator', { language: 'zh-CN' });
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
    expect(tools).toEqual(expect.arrayContaining(['list_connections', 'import_references', 'inspect_workspace']));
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
      csl: { title: 'Round-trip evidence', type: 'article', DOI: '10.1234/mcp' },
      categories: ['Source', 'Evidence'],
      note: 'Claim and exact original text, PDF p. 5.',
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
