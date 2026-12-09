"""Package the validated extension and a source snapshot, excluding user data."""
import json
from pathlib import Path
import re
import zipfile
from release_files import source_files, audit_bytes

root = Path(__file__).resolve().parent.parent
built = root / 'artifacts/folio-connector'
version = json.loads((root / 'package.json').read_text())['version']
manifest = json.loads((built / 'manifest.json').read_text())
assert manifest['version'] == version
for name in ['package-lock.json', 'extension/package.json', 'extension/package-lock.json']:
    obj = json.loads((root / name).read_text())
    assert obj['version'] == version, name
    if 'packages' in obj:
        assert obj['packages']['']['version'] == version, name
assert not any(re.search(r'localhost|127\.0\.0\.1', p) for p in manifest['host_permissions'])
assert (built / 'formatter.wasm').stat().st_size > 1000
assert len(list((built / 'styles').glob('*.csl'))) == 8
assert len(list((built / 'styles').glob('locales-*.xml'))) == 2
for file in built.rglob('*'):
    if file.suffix not in {'.js', '.html'}:
        continue
    text = file.read_text()
    # Hono contains an unused in-memory Request URL fallback; it does not fetch localhost.
    text = text.replace('`http://localhost${', '`internal-request${')
    assert not re.search(r'http://(?:localhost|127\.0\.0\.1)|后台服务恢复后可同步|Obsidian|node:fs', text), file.name

files = source_files(root)

output = root / f'artifacts/Folio-{version}.zip'
prefix = f'Folio-{version}'
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    archive.writestr(prefix + '/INSTALL.txt', f'''Folio {version}

无需启动 Node、本机后台或终端服务。

已在本机加载 Folio：打开 arc://extensions，点击 Folio 的重新加载，确认版本 {version}。
新安装：解压此文件，开启浏览器扩展开发者模式，加载本包的 folio-connector 文件夹。
不要加载 source 文件夹；它仅供开发者阅读和构建。
关闭旧 Folio 页面，再打开扩展。保留原安装路径，避免卸载导致浏览器暂存数据丢失。

0.2 文献保留在原项目 .folio-data。设置 → 文献库 → 从旧版 Folio 迁移，选择整个文件夹。
旧待收藏队列自动恢复。PDF、笔记和 ID 可从旧目录导入，原文件保留；凭据不随文献导入。

Agent 桥接尚未启用；Notion 真实账号授权和首次同步需安装后验收。
''')
    for path in sorted(built.rglob('*')):
        if path.is_file():
            archive.write(path, prefix + '/folio-connector/' + path.relative_to(built).as_posix())
    for path in sorted(files):
        content = path.read_bytes()
        audit_bytes(path.relative_to(root), content)
        archive.write(path, prefix + '/source/' + path.relative_to(root).as_posix())
with zipfile.ZipFile(output) as archive:
    assert archive.testzip() is None
    names = archive.namelist()
    assert not any('/.folio-data/' in p or '/node_modules/' in p or '/.cache/' in p for p in names)
print(json.dumps({'file': str(output), 'version': version, 'files': len(names), 'bytes': output.stat().st_size,
                  'browser_runtime_without_localhost_service': True}, ensure_ascii=False))
