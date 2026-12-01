import { chmod, lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTENSION_ORIGIN, HOST_NAME } from '../server/browser-bridge.mjs';

const support = path.join(os.homedir(), 'Library', 'Application Support');
// Dia on macOS uses Chromium's Chrome-compatible host registry even when the
// active profile lives in Dia/User Data. Only Folio's extension ID is allowed.
const defaultDirectory = path.join(support, 'Google', 'Chrome', 'NativeMessagingHosts');
const argv = process.argv.slice(2);
if (argv.includes('--help')) {
  console.log(
    'Usage: node scripts/install-dia-native-host.mjs [--manifest-dir /absolute/path/to/NativeMessagingHosts]',
  );
  process.exit(0);
}
if (process.platform !== 'darwin') throw new Error('This installer targets Dia on macOS.');
if (argv.length && !(argv.length === 2 && argv[0] === '--manifest-dir' && path.isAbsolute(argv[1])))
  throw new Error('Use --help to see the installer options.');
const directory = path.normalize(argv[1] || defaultDirectory);
if (path.basename(directory) !== 'NativeMessagingHosts')
  throw new Error('Choose the NativeMessagingHosts directory used by Dia.');
const hostFile = fileURLToPath(new URL('../server/browser-native-host.mjs', import.meta.url));
const launcherDirectory = path.join(support, 'Folio', 'NativeMessaging');
const launcher = path.join(launcherDirectory, HOST_NAME);
const manifest = path.join(directory, HOST_NAME + '.json');
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";

async function writeAtomic(file, value, mode) {
  const temporary = file + '.' + randomUUID();
  try {
    await writeFile(temporary, value, { flag: 'wx', mode });
    await chmod(temporary, mode);
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

await mkdir(launcherDirectory, { recursive: true, mode: 0o700 });
const owner = await lstat(launcherDirectory);
if (!owner.isDirectory() || owner.uid !== process.getuid() || (owner.mode & 0o077) !== 0)
  throw new Error('The Folio native launcher directory must be private and owned by this user.');
await mkdir(directory, { recursive: true, mode: 0o700 });
const target = await lstat(directory);
if (!target.isDirectory() || target.uid !== process.getuid() || (target.mode & 0o022) !== 0)
  throw new Error('Choose a user-owned manifest directory that other users cannot modify.');
await writeAtomic(
  launcher,
  '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(hostFile) + ' "$@"\n',
  0o700,
);
await writeAtomic(
  manifest,
  JSON.stringify(
    {
      name: HOST_NAME,
      description: 'Folio opt-in browser workspace bridge',
      path: launcher,
      type: 'stdio',
      allowed_origins: [EXTENSION_ORIGIN],
    },
    null,
    2,
  ) + '\n',
  0o600,
);
console.log('Installed Folio native host:', manifest);
console.log('MCP command:', process.execPath);
console.log('MCP argument:', fileURLToPath(new URL('../server/browser-mcp.mjs', import.meta.url)));
