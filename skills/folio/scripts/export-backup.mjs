import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { PaperSchema } from '../../../core/model.ts';
import { structuredExport } from '../../../core/import-export.ts';

const { values, positionals } = parseArgs({
  options: {
    backup: { type: 'string' },
    format: { type: 'string', default: 'bibtex' },
    style: { type: 'string' },
  },
  allowPositionals: true,
});
const { backup, format, style } = values;
const structuredFormats = ['bibtex', 'ris', 'json'];
const renderedFormats = ['txt', 'html'];

if (!backup || positionals.length === 0) {
  throw new Error('Provide --backup and at least one existing Folio paper ID or citation key.');
}
if (![...structuredFormats, ...renderedFormats].includes(format)) {
  throw new Error('Use --format bibtex, ris, json, txt, or html.');
}
if (renderedFormats.includes(format) && !style) {
  throw new Error('Provide --style for a formatted bibliography.');
}

const snapshot = JSON.parse(await readFile(backup, 'utf8'));
if (snapshot?.schemaVersion !== 1 || !Array.isArray(snapshot.papers)) {
  throw new Error('Expected a Folio metadata backup with schemaVersion 1 and a papers array.');
}

const selected = positionals.map((idOrKey) => {
  const matches = snapshot.papers.filter(
    (paper) => paper?.id === idOrKey || paper?.citekey === idOrKey,
  );
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one record for ${idOrKey}; found ${matches.length}.`);
  }
  return PaperSchema.parse(matches[0]);
});
if (new Set(selected.map((paper) => paper.id)).size !== selected.length) {
  throw new Error('The same record was selected more than once.');
}
if (format === 'bibtex') {
  const keys = selected.map((paper) => paper.citekey);
  if (keys.some((key) => !key) || new Set(keys).size !== keys.length) {
    throw new Error('Selected records must have distinct, nonempty citation keys.');
  }
}

let output;
if (structuredFormats.includes(format)) {
  output = structuredExport(selected, format);
} else {
  const { formatBibliography } = await import('../../../core/format.ts');
  const rendered = await formatBibliography(selected, style);
  output = format === 'html' ? rendered.html : rendered.text;
}
process.stdout.write(output.endsWith('\n') ? output : output + '\n');
