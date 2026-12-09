import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { STYLES } from './model.ts';
import sources from '../public/styles/sources.json';

export const MAX_CSL_BYTES = 256_000;
export type CitationStyle = { id: string; label: string; version: string; fingerprint: string };
export type CustomCitationStyle = CitationStyle & { xml: string; cslId: string; locale: string };

export const builtinCitationStyles: CitationStyle[] = STYLES.map(({ id, label, file }) => {
  const fingerprint = sources.styles.find(({ name }) => name === file)?.sha256;
  if (!fingerprint) throw Error('Missing citation style source: ' + file);
  return { id, label, version: fingerprint.slice(0, 12), fingerprint };
});

function macroReferences(root: unknown): Set<string> {
  const references = new Set<string>();
  const pending = [root];
  for (let i = 0; i < pending.length; i++) {
    const node = pending[i];
    if (!node || typeof node !== 'object') continue;
    for (const [key, value] of Object.entries(node)) {
      if (key === '@_macro' && typeof value === 'string') references.add(value);
      else if (value && typeof value === 'object') pending.push(value);
    }
  }
  return references;
}

function validateMacros(style: Record<string, unknown>) {
  const macros = new Map<string, Set<string>>();
  for (const node of Array.isArray(style.macro) ? style.macro : []) {
    const name: unknown = node?.['@_name'];
    if (typeof name !== 'string' || !name || macros.has(name))
      throw Error('Invalid or duplicate CSL macro name.');
    macros.set(name, macroReferences(node));
  }
  for (const reference of macroReferences(style)) {
    if (!macros.has(reference)) throw Error('Undefined CSL macro: ' + reference);
  }
  const checked = new Set<string>(),
    pending = new Set<string>();
  function visit(name: string) {
    if (checked.has(name)) return;
    if (pending.has(name)) throw Error('Circular CSL macro: ' + name);
    pending.add(name);
    for (const dependency of macros.get(name)!) visit(dependency);
    pending.delete(name);
    checked.add(name);
  }
  for (const name of macros.keys()) visit(name);
}

export async function parseCustomCitationStyle(xml: string): Promise<CustomCitationStyle> {
  const bytes = new TextEncoder().encode(xml);
  if (bytes.length > MAX_CSL_BYTES) throw Error('CSL file exceeds 256 KB.');
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true)
    throw Error('Invalid CSL XML.');
  const { style } = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    parseTagValue: false,
    isArray: (name) => name === 'link' || name === 'macro',
  }).parse(xml);
  if (
    !style ||
    typeof style !== 'object' ||
    Array.isArray(style) ||
    !('bibliography' in style) ||
    style.info?.link?.some((link: Record<string, string>) => link['@_rel'] === 'independent-parent')
  )
    throw Error('Choose an independent CSL style that defines a bibliography.');
  validateMacros(style);
  const { id, title, updated } = style.info ?? {};
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    id.length > 500 ||
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 250
  )
    throw Error('The CSL style needs a title and ID.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const fingerprint = Array.from(digest, (part) => part.toString(16).padStart(2, '0')).join('');
  const locale =
    typeof style['@_default-locale'] === 'string' ? style['@_default-locale'] : 'en-US';
  if (!['en', 'en-US', 'zh', 'zh-CN'].includes(locale))
    throw Error('Offline CSL imports support en-US and zh-CN locales.');
  return {
    id: 'custom-' + fingerprint,
    label: title.trim(),
    version:
      typeof updated === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?$/u.test(updated)
        ? updated.slice(0, 10) + ' · ' + fingerprint.slice(0, 12)
        : fingerprint.slice(0, 12),
    fingerprint,
    xml,
    cslId: id.trim(),
    locale: locale === 'en' ? 'en-US' : locale === 'zh' ? 'zh-CN' : locale,
  };
}
