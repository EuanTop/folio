import { STYLES, toCSL, type Paper } from '../../core/model.ts';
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
    for (const a of [...e.attributes])
      if (!(e.tagName === 'A' && a.name === 'href' && /^https?:\/\//i.test(a.value)))
        e.removeAttribute(a.name);
  }
  return doc.body.innerHTML;
}
async function formatEntries(papers: Paper[], styleId: string) {
  const style = STYLES.find((s) => s.id === styleId);
  if (!style) throw Error('不支持的参考样式');
  if (!papers.length) throw Error('请先选择论文');
  const xml = async (name: string) => {
    const r = await fetch(new URL('/styles/' + name, location.origin));
    if (!r.ok) throw Error('排版资源未找到');
    return r.text();
  };
  const payload = {
    items: papers.map(toCSL).map(({ custom, ...item }) => item),
    style: await xml(style.file + '.csl'),
    locales: await Promise.all(['en-US', 'zh-CN'].map((l) => xml('locales-' + l + '.xml'))),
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
  return { style: style.label, entries, text: entries.map((entry) => entry.text).join('\n\n') };
}
export async function formatBibliographyText(papers: Paper[], styleId: string) {
  return (await formatEntries(papers, styleId)).text;
}
export async function formatBibliography(papers: Paper[], styleId: string) {
  const result = await formatEntries(papers, styleId);
  const entries = result.entries.map((entry) => ({ ...entry, html: safeHTML(entry.html) }));
  return {
    ...result,
    entries,
    html: `<div class="csl-bib-body">${entries.map((entry) => `<div class="csl-entry">${entry.html}</div>`).join('\n')}</div>`,
  };
}
export function exportRTF(text: string) {
  return (
    '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\uc1\n' +
    Array.from(text)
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
      .join('') +
    '}'
  );
}
