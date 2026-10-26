import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const rustBin = path.join(homedir(), '.cargo/bin');
const cargo = existsSync(path.join(rustBin, 'cargo')) ? path.join(rustBin, 'cargo') : 'cargo';
const cached = path.join(root, '.cache/cargo');
const env = { ...process.env };
if (!env.CARGO_HOME && existsSync(cached)) env.CARGO_HOME = cached;
if (existsSync(path.join(rustBin, 'rustc'))) env.RUSTC = path.join(rustBin, 'rustc');
const result = spawnSync(
  cargo,
  [
    'build',
    '--locked',
    '--release',
    '--target',
    'wasm32-unknown-unknown',
    '--lib',
    '--manifest-path',
    'formatter/Cargo.toml',
  ],
  { cwd: root, env, stdio: 'inherit' },
);
if (result.status !== 0)
  throw Error('浏览器排版引擎构建失败；请安装 Rust 的 wasm32-unknown-unknown target');
const target = path.join(root, 'extension/public');
const notices = spawnSync(process.env.PYTHON || 'python3', ['scripts/build-license-notices.py'], {
  cwd: root,
  env,
  stdio: 'inherit',
});
if (notices.status !== 0) throw Error('第三方依赖许可通知生成失败');
await mkdir(target, { recursive: true });
await cp(
  path.join(root, 'formatter/target/wasm32-unknown-unknown/release/folio_formatter.wasm'),
  path.join(target, 'formatter.wasm'),
);
await cp(path.join(root, 'public/styles'), path.join(target, 'styles'), { recursive: true });
await cp(path.join(root, 'THIRD_PARTY_NOTICES.md'), path.join(target, 'THIRD_PARTY_NOTICES.md'));
await cp(path.join(root, 'LICENSE'), path.join(target, 'LICENSE'));
await mkdir(path.join(target, 'licenses'), { recursive: true });
await cp(
  path.join(root, 'node_modules/@fontsource-variable/inter/LICENSE'),
  path.join(target, 'licenses/Inter-OFL.txt'),
);
const hayagriva = path.join(env.CARGO_HOME || path.join(homedir(), '.cargo'), 'registry/src');
const { readdir } = await import('node:fs/promises');
for (const registry of await readdir(hayagriva)) {
  for (const license of ['LICENSE-MIT', 'LICENSE-APACHE']) {
    const file = path.join(hayagriva, registry, 'hayagriva-0.10.1', license);
    if (existsSync(file))
      await cp(file, path.join(target, 'licenses/Hayagriva-' + license + '.txt'));
  }
}
