import { Resvg } from '@resvg/resvg-js';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
const source = new URL('../assets/folio-mark.svg', import.meta.url);
const svg = await readFile(source, 'utf8');
const output = new URL('../extension/public/icons/', import.meta.url);
await mkdir(output, { recursive: true });
for (const size of [16, 32, 48, 128])
  await writeFile(
    new URL(size + '.png', output),
    new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng(),
  );
await copyFile(source, new URL('../public/favicon.svg', import.meta.url));
console.log('Folio shared icons generated');
