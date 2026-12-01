"""Explicit source allowlist shared by release packaging. Never export a workspace wholesale."""
from pathlib import Path
import re

ROOT_FILES = {
    'README.md', 'README.en.md', 'AGENTS.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
    'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'package.json',
    'package-lock.json', 'tsconfig.json', '.env.example', '.gitignore',
    '.prettierignore', '.prettierrc.json',
}
SOURCE_DIRS = [
    'core', 'src', 'server', 'scripts', 'tests', 'docs', 'assets', 'data', 'public',
    'formatter/src', 'extension/entrypoints', 'extension/runtime',
    'extension/public', 'cloudflare/notion-oauth', '.github', 'licenses',
]
EXTRA_FILES = [
    'skills/folio/SKILL.md', 'skills/folio/scripts/export-backup.mjs',
    'formatter/Cargo.toml', 'formatter/Cargo.lock', 'extension/package.json',
    'extension/package-lock.json', 'extension/tsconfig.json', 'extension/wxt.config.ts',
    'extension/connection.ts', 'extension/extract.ts', 'extension/icons.ts',
]
EXCLUDED_PARTS = {
    'node_modules', '.cache', '.folio-data', 'target', '.output', '.wxt',
    '.wrangler', '.cloudflare', '__pycache__', '.git', 'qa',
}
SOURCE_EXTENSIONS = {
    '.ts', '.tsx', '.js', '.mjs', '.py', '.md', '.json', '.toml', '.lock', '.rs',
    '.css', '.svg', '.png', '.html', '.txt', '.xml', '.csl', '.yml', '.yaml',
}


def source_files(root: Path):
    files = {root / name for name in ROOT_FILES if (root / name).is_file() and not (root / name).is_symlink()}
    for name in SOURCE_DIRS:
        for path in (root / name).rglob('*'):
            relative = path.relative_to(root)
            if any(p in EXCLUDED_PARTS for p in relative.parts):
                continue
            if any(p.startswith('.') and p != '.github' for p in relative.parts):
                continue
            if path.is_symlink() or not path.is_file() or path.name.startswith('.env'):
                continue
            if path.suffix.lower() in SOURCE_EXTENSIONS:
                files.add(path)
    files.update(root / name for name in EXTRA_FILES if (root / name).is_file())
    # Copies of generated dependency notices are built again from pinned packages.
    files.discard(root / 'extension/public/licenses/THIRD_PARTY_DEPENDENCIES.txt')
    files.discard(root / 'extension/public/licenses/dependency-inventory.json')
    return sorted(files)


def audit_bytes(path: Path, content: bytes):
    # Deliberately report only a path, never the matched credential.
    patterns = [rb'(?:secret_|ntn_)[A-Za-z0-9]{35,}',
                rb'gh[pousr]_[A-Za-z0-9]{30,}',
                rb'github_pat_[A-Za-z0-9_]{40,}',
                rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----']
    if any(re.search(pattern, content) for pattern in patterns):
        raise ValueError('Possible credential in ' + str(path))
