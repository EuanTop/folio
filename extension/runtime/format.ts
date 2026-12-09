import { STYLES, toCSL, type Paper } from '../../core/model.ts';
import { bibliographyWarnings, citationKeyProblems } from '../../core/citation-export.ts';
import {
  builtinCitationStyles,
  parseCustomCitationStyle,
  type CustomCitationStyle,
} from '../../core/citation-style.ts';
import { getValue, updateValue } from './store.ts';

const styleKey = 'citation-styles';
const customStyles = () => getValue<CustomCitationStyle[]>(styleKey, []);
const describe = ({ id, label, version, fingerprint }: CustomCitationStyle) => ({
  id,
  label,
  version,
  fingerprint,
});

export async function listCitationStyles() {
  return [...builtinCitationStyles, ...(await customStyles()).map(describe)];
}

export async function importCitationStyle(xml: string) {
  const style = await parseCustomCitationStyle(xml);
  // Exercise the same parser used for exports before persisting the style.
  await formatEntries([], style);
  const all = await updateValue<CustomCitationStyle[]>(styleKey, [], (existing) => {
    if (existing.some((entry) => entry.id === style.id)) return existing;
    return [...existing, style];
  });
  const conflict =
    all.some((entry) => entry.cslId === style.cslId && entry.id !== style.id) ||
    STYLES.some(
      (entry) =>
        style.cslId === 'http://www.zotero.org/styles/' + entry.file ||
        style.cslId === 'https://www.zotero.org/styles/' + entry.file,
    );
  return { ...describe(style), conflict };
}

async function xmlFile(name: string) {
  const response = await fetch(new URL('/styles/' + name, location.origin));
  if (!response.ok) throw Error('排版资源未找到');
  return response.text();
}

async function resolveCitationStyle(id: string) {
  const builtin = STYLES.find((style) => style.id === id);
  if (builtin)
    return {
      ...builtinCitationStyles.find((style) => style.id === id)!,
      xml: await xmlFile(builtin.file + '.csl'),
      locale: builtin.locale,
    };
  const custom = (await customStyles()).find((style) => style.id === id);
  if (!custom) throw Error('不支持的参考样式');
  return { ...describe(custom), xml: custom.xml, locale: custom.locale };
}
let engine: Promise<any> | undefined;
async function wasm() {
  return (engine ??= (async () => {
    const r = await fetch(new URL('/formatter.wasm', location.origin));
    if (!r.ok) throw Error('离线排版引擎未找到，请重新加载 Folio');
    return (await WebAssembly.instantiate(await r.arrayBuffer(), {})).instance.exports;
  })().catch((e) => {
    engine = undefined;
    throw e;
  }));
}
function safeHTML(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const e of [...doc.body.querySelectorAll('*')]) {
    if (!['A', 'SPAN', 'I', 'B', 'EM', 'STRONG', 'SUB', 'SUP', 'BR'].includes(e.tagName)) {
      e.replaceWith(...e.childNodes);
      continue;
    }
    const inline = e.tagName === 'SPAN' ? (e as HTMLElement).style : undefined;
    const fontStyle = inline?.fontStyle;
    const fontWeight = inline?.fontWeight;
    const fontVariant = inline?.fontVariant;
    for (const a of [...e.attributes])
      if (!(e.tagName === 'A' && a.name === 'href' && /^https?:\/\//i.test(a.value)))
        e.removeAttribute(a.name);
    const styles = [
      fontStyle && /^(italic|oblique|normal)$/.test(fontStyle) ? 'font-style:' + fontStyle : '',
      fontWeight && /^(bold|normal|[1-9]00)$/.test(fontWeight) ? 'font-weight:' + fontWeight : '',
      fontVariant === 'small-caps' ? 'font-variant:small-caps' : '',
    ].filter(Boolean);
    if (styles.length) e.setAttribute('style', styles.join(';'));
  }
  return doc.body.innerHTML;
}
async function formatEntries(papers: Paper[], style: Pick<CustomCitationStyle, 'xml' | 'locale'>) {
  const payload = {
    items: papers.map(toCSL).map(({ custom, ...item }) => item),
    style: style.xml,
    locales: await Promise.all(['en-US', 'zh-CN'].map((l) => xmlFile('locales-' + l + '.xml'))),
    locale: style.locale,
  };
  const e = await wasm(),
    bytes = new TextEncoder().encode(JSON.stringify(payload)),
    ptr = e.alloc(bytes.length);
  let result: any;
  try {
    new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
    const out = e.format_json(ptr, bytes.length),
      len = e.result_len();
    try {
      result = JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer, out, len)));
    } finally {
      e.dealloc(out, len);
    }
  } finally {
    e.dealloc(ptr, bytes.length);
  }
  if (result.error) throw Error(result.error);
  const entries: { id: string; text: string; html: string }[] = result.entries;
  return { entries, text: entries.map((entry) => entry.text).join('\n\n') };
}
async function bibliography(papers: Paper[], styleId: string) {
  if (!papers.length) throw Error('请先选择论文');
  const { xml, locale, ...style } = await resolveCitationStyle(styleId);
  return {
    ...(await formatEntries(papers, { xml, locale })),
    style: style.label,
    citationStyle: style,
  };
}
export async function formatBibliographyText(papers: Paper[], styleId: string) {
  const { text, citationStyle } = await bibliography(papers, styleId);
  return { text, citationStyle };
}
export async function formatBibliography(papers: Paper[], styleId: string) {
  const result = await bibliography(papers, styleId);
  const entries = result.entries.map((entry) => ({ ...entry, html: safeHTML(entry.html) }));
  return {
    ...result,
    entries,
    warnings: bibliographyWarnings(papers),
    keyProblems: citationKeyProblems(papers),
    html: `<div class="csl-bib-body">${entries.map((entry) => `<div class="csl-entry">${entry.html}</div>`).join('\n')}</div>`,
  };
}
function rtfText(text: string) {
  return Array.from(text)
    .map((c) =>
      c === '\n'
        ? '\\par\n'
        : /[\\{}]/.test(c)
          ? '\\' + c
          : c.charCodeAt(0) > 127
            ? Array.from({ length: c.length }, (_, i) => {
                const n = c.charCodeAt(i);
                return '\\u' + (n > 32767 ? n - 65536 : n) + '?';
              }).join('')
            : c,
    )
    .join('');
}

export function exportRTF(entries: { html: string }[]) {
  function render(node: Node): string {
    if (node.nodeType === 3) return rtfText(node.textContent || '');
    const content = Array.from(node.childNodes, render).join('');
    if (node.nodeType !== 1) return content;
    const el = node as HTMLElement;
    const tag = el.tagName;
    const { fontStyle, fontWeight, fontVariant } = el.style;
    const controls = [
      tag === 'I' || tag === 'EM' || /italic|oblique/.test(fontStyle)
        ? '\\i'
        : fontStyle === 'normal'
          ? '\\i0'
          : '',
      tag === 'B' || tag === 'STRONG' || /^(bold|[6-9]00)$/.test(fontWeight)
        ? '\\b'
        : fontWeight === 'normal'
          ? '\\b0'
          : '',
      fontVariant === 'small-caps' ? '\\scaps' : '',
      tag === 'SUP' ? '\\super' : tag === 'SUB' ? '\\sub' : '',
    ].join('');
    if (tag === 'BR') return '\\line ';
    return controls ? '{' + controls + ' ' + content + '}' : content;
  }
  const body = entries
    .map(({ html }) => render(new DOMParser().parseFromString(html, 'text/html').body))
    .join('\\par\n\\par\n');
  return '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\uc1\n' + body + '}';
}
