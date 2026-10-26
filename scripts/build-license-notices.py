"""Bundle license texts from the installed pinned dependency graph, never credentials."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

root = Path(__file__).resolve().parent.parent
out = root / 'extension/public/licenses'
out.mkdir(parents=True, exist_ok=True)
mit_terms = (root / 'LICENSE').read_text().split('Permission is hereby granted', 1)[1]
mit_terms = 'Permission is hereby granted' + mit_terms
zero_bsd = '''Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
'''
sections = ['Folio dependency notices\n\nThis conservative inventory includes production npm dependencies (including legacy tools), selected WXT runtime packages, and the resolved WASM Cargo graph. Not every listed package is included in every compiled entrypoint. CSL and font notices remain separate.\n']
inventory = []


def add(kind, name, version, license_name, directory, metadata):
    if re.search(r'\b(?:A?GPL|SSPL|UNLICENSED)\b', license_name, re.I):
        raise ValueError('License needs manual review: ' + name)
    paths = sorted(p for p in directory.iterdir() if p.is_file() and re.match(r'^(licen[sc]e|copying|notice|unlicense)(\.|$|-)', p.name, re.I))
    texts = [(p.name, p.read_text(errors='replace')) for p in paths]
    provenance = 'package-license-file'
    supplements = {'wxt': 'wxt.txt', '@wxt-dev/browser': 'wxt.txt', '@nodable/entities': 'nodable-entities.txt'}
    if not texts and name in supplements:
        texts = [(supplements[name], (root / 'licenses/upstream' / supplements[name]).read_text())]
        provenance = 'upstream-supplement'
    if not texts and name in {'@citation-js/date', '@citation-js/name'} and license_name == 'MIT':
        texts = [('MIT terms; original package has no standalone license', mit_terms)]
        provenance = 'package-metadata-and-standard-terms; review-attribution'
    if not texts and name == 'roman-numerals-rs' and license_name == '0BSD OR CC0-1.0':
        texts = [('0BSD alternative', zero_bsd)]
        provenance = 'package-metadata-and-standard-terms; review-attribution'
    if not texts:
        raise ValueError('Missing license text: ' + name + '@' + version)
    attribution = {k: metadata[k] for k in ['author', 'authors', 'repository', 'homepage'] if metadata.get(k)}
    section = f'\n\n===== {kind}: {name}@{version} =====\nDeclared license: {license_name}\nAttribution: {json.dumps(attribution, ensure_ascii=False)}\nNotice source: {provenance}\n'
    for filename, content in texts:
        section += f'\n--- {filename} ---\n{content}\n'
    sections.append(section)
    inventory.append({'kind': kind, 'name': name, 'version': version, 'license': license_name,
                      'noticeSource': provenance, 'noticeSha256': hashlib.sha256(section.encode()).hexdigest()})


seen = set()
for base in [root, root / 'extension']:
    lock = json.loads((base / 'package-lock.json').read_text())
    for relative, entry in sorted(lock['packages'].items()):
        if not relative or (entry.get('dev') and not relative.endswith(('/wxt', '/@wxt-dev/browser'))):
            continue
        directory = base / relative
        package = json.loads((directory / 'package.json').read_text())
        name, version = package['name'], package['version']
        assert version == entry['version'], name
        if (name, version) in seen:
            continue
        seen.add((name, version))
        add('npm', name, version, package.get('license', entry.get('license', 'UNKNOWN')), directory, package)

env = os.environ.copy()
cached = root / '.cache/cargo'
if not env.get('CARGO_HOME') and cached.is_dir():
    env['CARGO_HOME'] = str(cached)
cargo = Path.home() / '.cargo/bin/cargo'
rustc = Path.home() / '.cargo/bin/rustc'
if rustc.exists():
    env['RUSTC'] = str(rustc)
result = subprocess.run([str(cargo) if cargo.exists() else 'cargo', 'metadata', '--locked', '--offline',
                         '--format-version', '1', '--filter-platform', 'wasm32-unknown-unknown',
                         '--manifest-path', 'formatter/Cargo.toml'], cwd=root, env=env, capture_output=True, text=True, check=True)
metadata = json.loads(result.stdout)
resolved = {node['id'] for node in metadata['resolve']['nodes']}
for package in sorted(metadata['packages'], key=lambda p: (p['name'], p['version'])):
    if package['id'] in resolved and package['source']:
        add('cargo', package['name'], package['version'], package['license'] or 'UNKNOWN',
            Path(package['manifest_path']).parent, package)

(out / 'THIRD_PARTY_DEPENDENCIES.txt').write_text('\n'.join(sections))
(out / 'dependency-inventory.json').write_text(json.dumps(inventory, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'dependencyNotices': len(inventory), 'metadataAttributionReview': [p['name'] for p in inventory if 'review-attribution' in p['noticeSource']]}))
