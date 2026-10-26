import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
const rustupCargo = path.join(homedir(), '.cargo/bin/cargo');
const cargo = existsSync(rustupCargo) ? rustupCargo : 'cargo';
const rustc = path.join(homedir(), '.cargo/bin/rustc');
const child = spawn(
  cargo,
  ['build', '--locked', '--release', '--manifest-path', 'formatter/Cargo.toml'],
  {
    stdio: 'inherit',
    env: { ...process.env, ...(existsSync(rustc) ? { RUSTC: rustc } : {}) },
  },
);
child.on('exit', (code) => process.exit(code ?? 1));
