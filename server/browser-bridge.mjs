import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, readdir } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export const HOST_NAME = 'org.euantop.folio_agent';
export const EXTENSION_ORIGIN = 'chrome-extension://nbjfnfllcfomebcjocplcafoaldbofhb/';
export const REQUEST_LIMIT = 750_000;
export const RESPONSE_LIMIT = 8 * 1024 * 1024;
export const MAX_RECORDS = 25;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const directory = () =>
  process.env.FOLIO_BRIDGE_DIR || path.join('/tmp', 'folio-agent-' + process.getuid());

export async function bridgeDirectory() {
  if (process.platform === 'win32')
    throw new Error('The Folio browser bridge requires Unix sockets.');
  const dir = directory();
  if (!path.isAbsolute(dir))
    throw new Error('The Folio socket directory must be an absolute path.');
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700)
    throw new Error('The Folio socket directory must be private and owned by the current user.');
  return dir;
}

export function validTarget({ installationId, workspaceId }) {
  return (
    typeof installationId === 'string' &&
    UUID.test(installationId) &&
    typeof workspaceId === 'string' &&
    workspaceId.length > 0 &&
    workspaceId.length <= 256 &&
    !/[\x00-\x1f]/.test(workspaceId)
  );
}

export function socketPath(dir, target) {
  if (!validTarget(target)) throw new Error('Invalid browser installation or workspace ID.');
  const hash = createHash('sha256')
    .update(JSON.stringify([target.installationId, target.workspaceId]))
    .digest('hex');
  return path.join(dir, hash.slice(0, 40) + '.sock');
}

export async function socketStat(file) {
  const stat = await lstat(file);
  if (!stat.isSocket() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600)
    throw new Error('The Folio connection must be a private socket owned by the current user.');
  return stat;
}

export async function sealSocket(file) {
  await chmod(file, 0o600);
  await socketStat(file);
}

export async function discoverSockets() {
  const dir = await bridgeDirectory();
  return (await readdir(dir))
    .filter((name) => /^[a-f0-9]{40}\.sock$/.test(name))
    .map((name) => path.join(dir, name));
}

export function encode(message, limit) {
  const json = Buffer.from(JSON.stringify(message));
  if (json.length > limit)
    throw new Error('Folio message exceeds its size limit. Reduce the batch or inspect page size.');
  const buffer = Buffer.allocUnsafe(4 + json.length);
  buffer.writeUInt32LE(json.length, 0);
  json.copy(buffer, 4);
  return buffer;
}

// Native Messaging frames and private socket frames use the same byte length prefix on macOS.
export async function* messages(stream, limit) {
  const header = Buffer.alloc(4);
  let value = header;
  let used = 0;
  // The request handler may still need to write its error reply after a rejected frame.
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    let pos = 0;
    while (pos < chunk.length) {
      const copied = chunk.copy(value, used, pos, pos + value.length - used);
      used += copied;
      pos += copied;
      if (used !== value.length) continue;
      if (value === header) {
        const size = header.readUInt32LE();
        if (!size || size > limit) throw new Error('Invalid Folio message size.');
        value = Buffer.allocUnsafe(size);
      } else {
        let message;
        try {
          message = JSON.parse(value.toString('utf8'));
        } catch {
          throw new Error('Invalid JSON in Folio message.');
        }
        if (message === null || typeof message !== 'object' || Array.isArray(message))
          throw new Error('Invalid Folio message.');
        value = header;
        yield message;
      }
      used = 0;
    }
  }
  if (used || value !== header) throw new Error('Incomplete Folio message.');
}

export async function callSocket(file, request) {
  await socketStat(file);
  const frame = encode(request, REQUEST_LIMIT);
  const socket = net.connect(file);
  socket.setTimeout(request.type === 'describe' ? 1500 : 90_000, () =>
    socket.destroy(
      new Error('Folio did not respond. Inspect the workspace before retrying a write.'),
    ),
  );
  socket.once('connect', () => socket.write(frame));
  try {
    for await (const reply of messages(socket, RESPONSE_LIMIT)) {
      if (reply.error) throw new Error(String(reply.error));
      return reply.result;
    }
    throw new Error('Folio disconnected. Inspect the workspace before retrying a write.');
  } finally {
    socket.destroy();
  }
}
