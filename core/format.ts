import sanitizeHtml from 'sanitize-html';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLES, toCSL, type Paper } from './model.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export async function formatBibliography(papers: Paper[], styleId: string) {
  const style = STYLES.find((s) => s.id === styleId);
  if (!style) throw new Error('不支持的参考样式');
  if (!papers.length) throw new Error('请先选择论文');
  const binary =
    process.env.FOLIO_FORMATTER ||
    path.join(
      root,
      'formatter/target/release/folio-formatter' + (process.platform === 'win32' ? '.exe' : ''),
    );
  const payload = {
    // Folio's round-trip subtype extension is not a CSL formatting variable.
    items: papers.map(toCSL).map(({ custom, ...item }) => item),
    style: path.join(root, 'public/styles', style.file + '.csl'),
    locales: ['en-US', 'zh-CN'].map((l) =>
      path.join(root, 'public/styles', 'locales-' + l + '.xml'),
    ),
    locale: style.locale,
  };
  const entries = await new Promise<{ html: string; text: string }[]>((resolve, reject) => {
    const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('参考列表生成超时'));
    }, 15000);
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', () => {
      clearTimeout(timer);
      reject(new Error('请先运行 npm run setup:formatter 构建排版引擎'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code) reject(new Error(stderr || '参考列表生成失败'));
      else {
        try {
          resolve(JSON.parse(stdout).entries);
        } catch {
          reject(new Error('排版引擎返回异常'));
        }
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
  for (const entry of entries)
    entry.html = sanitizeHtml(entry.html, {
      allowedTags: ['a', 'span', 'i', 'b', 'em', 'strong', 'sub', 'sup', 'br'],
      allowedAttributes: { a: ['href', 'title'], span: ['style'] },
      allowedSchemes: ['http', 'https'],
      allowedStyles: {
        span: {
          'font-style': [/^(?:italic|normal)$/],
          'font-weight': [/^(?:bold|normal|[1-9]00)$/],
          'font-variant': [/^small-caps$/],
        },
      },
      disallowedTagsMode: 'escape',
      nonTextTags: [],
    });
  return {
    style: style.label,
    entries,
    text: entries.map((e) => e.text).join('\n\n'),
    html: `<div class="csl-bib-body">${entries.map((e) => `<div class="csl-entry">${e.html}</div>`).join('\n')}</div>`,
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
