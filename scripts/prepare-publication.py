"""Build separate source and store archives without modifying the installed extension."""
import hashlib
import json
import zipfile
from pathlib import Path
from release_files import source_files, audit_bytes, EXCLUDED_PARTS

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'package.json').read_text())['version']
built = root / 'artifacts/folio-connector'
manifest = json.loads((built / 'manifest.json').read_text())
assert manifest['version'] == version
assert manifest['manifest_version'] == 3
assert len(manifest['description']) <= 132
assert not any(p in {'<all_urls>', '*://*/*', 'https://*/*'} for p in manifest['host_permissions'])
assert (built / 'formatter.wasm').is_file()
assert (built / 'licenses/THIRD_PARTY_DEPENDENCIES.txt').is_file()
for name in ['package-lock.json', 'extension/package.json', 'extension/package-lock.json']:
    data = json.loads((root / name).read_text())
    assert data['version'] == version, name
    if 'packages' in data:
        assert data['packages']['']['version'] == version, name


def write_entry(archive, name, content):
    info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o100644 << 16
    archive.writestr(info, content)


source_zip = root / f'artifacts/Folio-{version}-source.zip'
files = source_files(root)
with zipfile.ZipFile(source_zip, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for path in files:
        relative = path.relative_to(root)
        content = path.read_bytes()
        audit_bytes(relative, content)
        assert not any(p in EXCLUDED_PARTS for p in relative.parts)
        write_entry(archive, f'folio/{relative.as_posix()}', content)

store_zip = root / f'artifacts/Folio-{version}-chrome-web-store.zip'
store_manifest = {k: v for k, v in manifest.items() if k != 'key'}
with zipfile.ZipFile(store_zip, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(built.rglob('*')):
        if path.is_symlink():
            raise ValueError('Symlink is not allowed in store package')
        if not path.is_file():
            continue
        relative = path.relative_to(built).as_posix()
        content = (json.dumps(store_manifest, ensure_ascii=False, indent=2) + '\n').encode() if relative == 'manifest.json' else path.read_bytes()
        audit_bytes(Path(relative), content)
        assert path.suffix not in {'.map', '.zip', '.pem', '.log'}
        write_entry(archive, relative, content)

artifacts = []
for path in [source_zip, store_zip]:
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        if path == store_zip:
            assert 'manifest.json' in names
            assert 'key' not in json.loads(archive.read('manifest.json'))
            assert not any(n.startswith(('source/', 'server/', '.cache/')) for n in names)
        artifacts.append({'filename': path.name, 'files': len(names), 'bytes': path.stat().st_size,
                          'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
report = {
    'version': version, 'targetRepository': 'EuanTop/folio', 'artifacts': artifacts,
    'sourceAllowlist': True, 'credentialPatternScan': 'passed; not a guarantee of absence',
    'manifestAtStoreZipRoot': True, 'localDevelopmentKeyRemovedFromStoreZip': True,
    'installedExtensionUnchangedByPackaging': True,
    'uploadedToStore': False, 'submittedForReview': False,
    'dependencyNoticeCount': len(json.loads((built / 'licenses/dependency-inventory.json').read_text())),
}
report_file = root / 'artifacts/prepublication-report.json'
report_file.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
bundle = root / f'artifacts/Folio-{version}-publication-preparation.zip'
instructions = f'''# Folio {version}

本包包含源码与 Chrome Web Store 格式的扩展构建产物。

- Folio-{version}-source.zip：独立源码，开发环境和构建方式见其中的 CONTRIBUTING.md。
- Folio-{version}-chrome-web-store.zip：编译后的扩展，manifest 位于 ZIP 根目录，不包含固定开发公钥。
- prepublication-report.json：版本、文件数量、SHA-256 和打包检查结果。
- store-icon-128.png：扩展图标。

从源码安装见 https://github.com/EuanTop/folio#快速开始 。
不同扩展 ID 使用独立的浏览器数据库。更换安装身份前请导出元数据并单独备份附件。
本地产物不代表已上传商店或通过商店审核。
'''
with zipfile.ZipFile(bundle, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for path in [source_zip, store_zip, report_file]:
        write_entry(archive, path.name, path.read_bytes())
    write_entry(archive, 'README.md', instructions.encode())
    write_entry(archive, 'store-icon-128.png', (built / 'icons/128.png').read_bytes())
with zipfile.ZipFile(bundle) as archive:
    assert archive.testzip() is None
report['preparationBundle'] = bundle.name
print(json.dumps(report, ensure_ascii=False, indent=2))
