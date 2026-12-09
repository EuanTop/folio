import { randomUUID } from 'node:crypto';
import { lstat, unlink } from 'node:fs/promises';
import net from 'node:net';
import {
  EXTENSION_ORIGIN,
  MAX_RECORDS,
  REQUEST_LIMIT,
  RESPONSE_LIMIT,
  bridgeDirectory,
  callSocket,
  encode,
  messages,
  sealSocket,
  socketPath,
  socketStat,
  validTarget,
} from './browser-bridge.mjs';

process.umask(0o077);
const peers = new Set();
const pending = new Map();
let active;
let server;

function stop() {
  for (const socket of peers) socket.destroy();
  server?.close();
}

function reply(socket, body) {
  if (!socket.destroyed) socket.end(encode(body, RESPONSE_LIMIT));
}

async function handle(socket) {
  peers.add(socket);
  let requestId;
  socket.setTimeout(85_000, () => socket.destroy());
  socket.on('close', () => {
    peers.delete(socket);
    if (requestId) pending.delete(requestId);
  });
  // One call per private connection. Keep the read side alive until its browser response.
  try {
    for await (const request of messages(socket, REQUEST_LIMIT)) {
      if (request.type === 'describe' && !requestId) {
        reply(socket, { result: active });
        return;
      }
      if (
        requestId ||
        request.type !== 'call' ||
        ![
          'import_references',
          'inspect_workspace',
          'export_citations',
          'list_citation_styles',
          'update_references',
        ].includes(request.method) ||
        !request.params ||
        request.params.installationId !== active.installationId ||
        request.params.workspaceId !== active.workspaceId
      )
        throw new Error('The request does not match this authorized Folio workspace.');
      if (
        request.method === 'import_references' &&
        (!Array.isArray(request.params.records) ||
          request.params.records.length < 1 ||
          request.params.records.length > MAX_RECORDS)
      )
        throw new Error('Import 1 to ' + MAX_RECORDS + ' references per call.');
      if (pending.size >= 16) throw new Error('The Folio bridge is busy.');
      requestId = randomUUID();
      const frame = encode(
        { type: 'request', id: requestId, method: request.method, params: request.params },
        REQUEST_LIMIT,
      );
      pending.set(requestId, socket);
      process.stdout.write(frame);
    }
  } catch (error) {
    if (!socket.destroyed) reply(socket, { error: error.message });
  }
}

function listen(file) {
  return new Promise((resolve, reject) => {
    const listener = net.createServer((socket) => {
      void handle(socket);
    });
    listener.maxConnections = 32;
    listener.once('error', reject);
    listener.listen(file, () => {
      listener.off('error', reject);
      listener.on('error', () => {
        stop();
        process.stdin.destroy();
      });
      resolve(listener);
    });
  });
}

async function register(hello) {
  if (
    !validTarget(hello) ||
    typeof hello.workspaceName !== 'string' ||
    !hello.workspaceName.length ||
    hello.workspaceName.length > 1024
  )
    throw new Error('Invalid Folio authorization.');
  const dir = await bridgeDirectory();
  const file = socketPath(dir, hello);
  active = {
    installationId: hello.installationId,
    workspaceId: hello.workspaceId,
    workspaceName: hello.workspaceName,
  };
  try {
    server = await listen(file);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    const stale = await socketStat(file);
    try {
      await callSocket(file, { type: 'describe' });
      throw new Error('This Folio workspace is already connected.');
    } catch (probeError) {
      if (probeError.code !== 'ECONNREFUSED') throw probeError;
    }
    const current = await lstat(file);
    if (current.ino !== stale.ino || current.dev !== stale.dev)
      throw new Error('Folio connection changed. Reconnect the workspace.');
    await unlink(file);
    server = await listen(file);
  }
  await sealSocket(file);
}

async function run() {
  // Chromium supplies the allowed extension origin as the first host argument.
  if (process.argv[2] !== EXTENSION_ORIGIN) throw new Error('Unexpected native host origin.');
  for await (const message of messages(process.stdin, RESPONSE_LIMIT)) {
    if (!active) {
      if (message.type !== 'hello') throw new Error('Expected Folio workspace authorization.');
      await register(message);
    } else if (message.type === 'response' && typeof message.id === 'string') {
      const socket = pending.get(message.id);
      if (socket) {
        pending.delete(message.id);
        reply(
          socket,
          message.error ? { error: String(message.error) } : { result: message.result },
        );
      }
    } else throw new Error('Unexpected native message.');
  }
}
process.stdout.on('error', () => {
  stop();
  process.stdin.destroy();
});
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    stop();
    process.stdin.destroy();
  });
try {
  await run();
} catch (error) {
  // Never write diagnostics to stdout, which carries Chromium's binary-framed protocol.
  console.error('Folio native host:', error.message);
  process.exitCode = 1;
} finally {
  stop();
  process.stdin.destroy();
}
