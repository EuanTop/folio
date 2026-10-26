import { cp, readFile, rename, rm } from 'node:fs/promises';
const destination = new URL('../artifacts/folio-connector/', import.meta.url);
const staging = new URL('../artifacts/folio-connector-staging/', import.meta.url);
const previous = new URL('../artifacts/folio-connector-previous/', import.meta.url);
const source = new URL('../extension/.output/chrome-mv3/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'));
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
if (manifest.version !== pkg.version) throw Error('构建版本不一致，保留现有安装目录');
if (manifest.host_permissions.some((p) => /localhost|127\.0\.0\.1/.test(p)))
  throw Error('发行包仍要求本机后台，拒绝发布');
await rm(staging, { recursive: true, force: true });
await cp(source, staging, {
  recursive: true,
});
await rm(previous, { recursive: true, force: true });
let hadPrevious = false;
try {
  await rename(destination, previous);
  hadPrevious = true;
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
try {
  await rename(staging, destination);
} catch (e) {
  if (hadPrevious) await rename(previous, destination);
  throw e;
}
await rm(previous, { recursive: true, force: true });
console.log(`Ready: artifacts/folio-connector · ${manifest.version}`);
