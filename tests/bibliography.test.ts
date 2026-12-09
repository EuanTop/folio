import { test, expect } from 'vitest';
import { PaperSchema, STYLES } from '../core/model.ts';
import { formatBibliography, exportRTF } from '../core/format.ts';
import { parseReferences, structuredExport } from '../core/import-export.ts';
const paper = PaperSchema.parse({
  id: 'paper-wang',
  title: 'A reproducible study of vector fonts',
  type: 'article-journal',
  authors: [
    { family: 'Wang', given: 'Yizhi' },
    { family: 'Lian', given: 'Zhouhui' },
  ],
  year: 2021,
  containerTitle: 'ACM Transactions on Graphics',
  volume: '40',
  issue: '6',
  pages: '1-13',
  doi: '10.1234/example',
  citekey: 'wang2021vector',
  createdAt: '2026-10-25',
  updatedAt: '2026-10-25',
});
test.each(STYLES)('$label 离线生成参考列表', async ({ id }) => {
  const result = await formatBibliography([paper], id);
  expect(result.entries).toHaveLength(1);
  expect(result.text).toMatch(/2021/);
  expect(result.text).toMatch(/Wang/i);
  expect(result.text).toMatch(/ACM/);
  if (id === 'gbt2015') {
    expect(result.text).toMatch(/\[J(?:\/OL)?\]/);
    expect(result.text).toContain('[1]');
  }
  if (id === 'ieee') expect(result.text).toContain('[1]');
});
test('中文会议文献 GB/T 标识', async () => {
  const result = await formatBibliography(
    [
      {
        ...paper,
        title: '矢量字体生成研究',
        authors: [{ family: '王', given: '明' }],
        type: 'paper-conference',
        language: 'zh-CN',
      },
    ],
    'gbt2015',
  );
  expect(result.text).toContain('王');
  expect(result.text).toMatch(/\[C(?:\/OL)?\]/);
});
test('格式化 HTML 不执行文献标题中的标记', async () => {
  const result = await formatBibliography(
    [{ ...paper, title: '<script>alert(1)</script>' }],
    'ieee',
  );
  expect(result.html).not.toContain('<script>');
  expect(result.html).toContain('&lt;script&gt;');
});
test('BibTeX 引用键、标题和 DOI 往返', () => {
  const text = structuredExport([paper], 'bibtex');
  expect(text).toContain('@article{wang2021vector');
  const imported = parseReferences(text)[0];
  expect(imported.title).toBe(paper.title);
  expect(imported.doi).toBe(paper.doi);
  expect(imported.citekey).toBe(paper.citekey);
});
test('BibTeX 保留中文标题、学校、出版说明和作者，并标明中文', () => {
  const thesis = PaperSchema.parse({
    ...paper,
    citekey: '王2026字体-1',
    type: 'thesis',
    itemType: 'thesis',
    genre: "Master's thesis",
    title: '中文字体：设计与实践',
    publisher: '北京师范大学',
    authors: [{ family: '王', given: '小明' }],
    extraCSL: { howpublished: '校内出版 & 论文存档' },
  });
  const text = structuredExport([thesis], 'bibtex');
  expect(text).toContain('@mastersthesis{王2026字体-1,');
  expect(text).toContain('author = {王, 小明}');
  expect(text).toContain('title = {{中文字体：设计与实践}}');
  expect(text).toContain('school = {北京师范大学}');
  expect(text).toContain('howpublished = {校内出版 \\& 论文存档}');
  expect(text).toContain('language = {chinese}');
  expect(parseReferences(text)[0]).toMatchObject({ title: thesis.title, citekey: thesis.citekey });
});
test.each([
  [
    'ref上海活字',
    '上海活字 — 印刷活字设计的「稳、整、匀」',
    'shanghaitype.org/徐学成档案/%E6%96%87%E7%AB%A0?题=印刷#索引',
    '上海活字',
  ],
  [
    'justfont',
    '「簡單即美」背後的不簡單：解密凝書體 - justfont blog',
    'blog.justfont.com/2019/06/creation-process-of-creamfont',
    'justfont',
  ],
  [
    'refReusingShapes',
    'Reusing Shapes: Components — Glyphs Handbook',
    'handbook.glyphsapp.com/components',
    'Glyphs Handbook',
  ],
  [
    'refNewin',
    'New in FontLab 8: Build & assemble - FontLab 8',
    'help.fontlab.com/fontlab/8/whats-new/build-assemble',
    'FontLab',
  ],
] as const)('BibTeX 网页 %s 无署名时使用站点名', (citekey, title, path, site) => {
  const webpage = PaperSchema.parse({
    ...paper,
    type: 'webpage',
    itemType: 'webpage',
    citekey,
    title,
    url: 'https://' + path,
    authors: [],
    publisher: '',
    containerTitle: '',
  });
  const text = structuredExport([webpage], 'bibtex');
  expect(text).toContain(`@misc{${citekey},`);
  expect(text).toContain(`author = {{${site}}}`);
  expect(text).toContain('url = {' + new URL(webpage.url).href + '}');
  expect(text).not.toContain('%25E6');
  expect(JSON.parse(structuredExport([webpage], 'json'))[0].author).toBeUndefined();
  if (citekey === 'refNewin') expect(text).toContain('Build \\& assemble');
});
test('BibTeX 优先使用已有作者或出版方，并区分日文和中文标题', () => {
  const webpage = PaperSchema.parse({
    ...paper,
    type: 'webpage',
    title: '日本語の書体',
    url: 'https://example.org/',
    publisher: '出版机构',
    authors: [{ given: 'José', family: 'García' }],
  });
  const text = structuredExport([webpage], 'bibtex');
  expect(text).toContain('author = {García, José}');
  expect(text).not.toContain('language = {chinese}');
  expect(structuredExport([{ ...webpage, authors: [] }], 'bibtex')).toContain(
    'author = {{出版机构}}',
  );
});
test.each(['ris', 'json'] as const)('%s 导出再导入', (format) => {
  const p = parseReferences(structuredExport([paper], format))[0];
  expect(p.title).toBe(paper.title);
  expect(p.year).toBe(2021);
});
test('BibTeX protects scientific names and preserves dates and article IDs', () => {
  const title = 'FontCLIP: A semantic typography model';
  const data = {
    ...paper,
    title,
    pages: '',
    number: 'e15043',
    issuedDate: '2024-04-30',
    accessedDate: '2026-12-09',
    url: 'https://example.test/字体',
  };
  const bibtex = structuredExport([data], 'bibtex');
  expect(bibtex).toContain('title = {{FontCLIP:');
  expect(bibtex).toContain('eid = {e15043}');
  expect(bibtex).not.toContain('pages = {e15043}');
  expect(bibtex).not.toContain('articleno =');
  expect(bibtex).toContain('date = {2024-04-30}');
  expect(bibtex).toContain('urldate = {2026-12-09}');
  expect(bibtex).not.toContain('howpublished');
  expect(parseReferences(bibtex)[0]).toMatchObject({
    number: 'e15043',
    issuedDate: '2024-04-30',
    accessedDate: '2026-12-09',
  });
  expect(
    structuredExport([{ ...data, type: 'thesis', genre: '', publisher: '天津美术学院' }], 'bibtex'),
  ).toContain('school = {天津美术学院}');
});
test('BibTeX rejects unstable or case-conflicting citation keys', () => {
  expect(() => structuredExport([{ ...paper, citekey: 'bad key' }], 'bibtex')).toThrow(/bad key/);
  expect(() =>
    structuredExport([paper, { ...paper, id: 'other', citekey: 'Wang2021vector' }], 'bibtex'),
  ).toThrow(/Conflicting BibTeX keys/);
});
test('RTF 转义 Unicode、花括号与反斜杠', () => {
  const result = exportRTF('中文{test}\\');
  expect(result).toContain('\\u20013?');
  expect(result).toContain('\\{test\\}\\\\');
});

test('缺失卷期不产生孤立标点', async () => {
  const result = await formatBibliography(
    [{ ...paper, type: 'paper-conference', volume: '', issue: '' }],
    'gbt2015',
  );
  expect(result.text).not.toContain(':.');
});
