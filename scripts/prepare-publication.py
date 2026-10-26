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
    'pending': ['public_repository_and_CI', 'public_support_and_privacy_contacts',
                'hosted_privacy_policy', 'developer_account_registration_and_2SV',
                'real_product_screenshots', 'store_ID_and_broker_allowlist',
                'store_identity_acceptance_and_first_sync', 'dependency_notice_review'],
}
report_file = root / 'artifacts/prepublication-report.json'
report_file.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
bundle = root / f'artifacts/Folio-{version}-publication-preparation.zip'
instructions = f'''# Folio {version} 开源与商店准备包

本包是待发布材料，不表示仓库已经公开或已提交 Google 审核。

- Folio-{version}-source.zip：解压后的 folio/ 是独立源码根目录；包含 README、CONTRIBUTING、SECURITY、CI 和 docs/store/。应用代码 MIT，第三方文件保留各自许可。
- Folio-{version}-chrome-web-store.zip：专用商店草稿上传包，manifest 在根目录。不要用源代码包或旧的混合安装包代替它。
- prepublication-report.json：校验值、文件数量与未完成事项。
- store-icon-128.png：当前应用图标；真实商店截图尚未制作。

不要卸载目前已连接成功的开发版。商店若使用不同扩展 ID，会使用独立数据库；先导出元数据并单独备份附件，再进行迁移。

下一步：
1. 在 https://chrome.google.com/webstore/devconsole/ 注册开发者账号、核实费用并完成两步验证。注册及付款由账号本人操作。
2. 恢复 GitHub 发布权限，准备目标仓库 EuanTop/folio；本次未创建或公开仓库。
3. 确定可公开的支持/隐私联系方式，完成并托管 docs/privacy-policy.md。
4. 按 docs/store/publishing.md 取得商店草稿 ID，配置并部署云端精确允许列表，再验收正式身份和首次同步。
5. 补齐真实产品截图并复核第三方许可归属，再提交审核。

构建与验证流程见源码 CONTRIBUTING.md，具体已完成检查及边界见 docs/verification.md。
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
