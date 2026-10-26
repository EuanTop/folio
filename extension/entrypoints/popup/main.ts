import '@fontsource-variable/inter';
import './style.css';
import { icons } from '../../icons.ts';
import { runtimeAPI, initializeRuntime } from '../../runtime/api.ts';
import { migratePending } from '../../runtime/migration.ts';
class ConnectionError extends Error {
  status = 400;
}
async function request(_endpoint: string, route: string, _token: string, body?: unknown) {
  const r = await runtimeAPI(route, body),
    data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
const $ = (id: string) => document.getElementById(id)!;
const button = (id: string) => $(id) as HTMLButtonElement;
const setIcon = (node: Element, name: string) => {
  node.innerHTML = icons[name as keyof typeof icons] || icons.FileText;
};
for (const n of document.querySelectorAll('[data-icon]')) setIcon(n, n.getAttribute('data-icon')!);
let paper: any,
  library: any,
  current: { endpoint: string; token: string } | null = null,
  online = false;
let categorySelection: Record<string, string[]> = {};
function status(message = '', tone = '') {
  $('status').hidden = !message;
  $('status').textContent = message;
  $('status').dataset.tone = tone;
}
function view(ready: boolean) {
  $('setup').hidden = ready;
  $('main').hidden = !ready;
}
function saveButton(label = '收藏文献', busy = false) {
  $('save-label').textContent = label;
  button('save').disabled = busy || !paper?.title || !library?.workspaces.length;
  button('save').classList.toggle('is-busy', busy);
}
function connection(label: string, state = '') {
  $('connection-label').textContent = label;
  $('connection-dot').className = 'status-dot ' + state;
}
function renderPaper() {
  const types: Record<string, [string, string]> = {
    journalArticle: ['期刊论文', 'Article'],
    conferencePaper: ['会议论文', 'PresentationChart'],
    preprint: ['预印本', 'FileArrowUp'],
    thesis: ['学位论文', 'GraduationCap'],
    book: ['图书', 'BookOpen'],
    computerProgram: ['软件', 'Code'],
    dataset: ['数据集', 'Database'],
    webpage: ['网页', 'Globe'],
  };
  const [label, icon] = types[paper?.itemType] || ['文献', 'FileText'];
  setIcon($('paper-icon'), icon);
  $('paper-type').textContent = paper?.title
    ? [label, paper.year].filter(Boolean).join(' · ')
    : 'Folio 随时可用';
  $('title').textContent = paper?.title || '这个页面无需收藏';
  $('title').title = paper?.title || '';
  $('authors').textContent =
    (paper?.authors || [])
      .slice(0, 3)
      .map((a: any) => a.literal || [a.given, a.family].filter(Boolean).join(' '))
      .join(', ') + (paper?.authors?.length > 3 ? ' 等' : '');
  $('metadata').textContent = paper?.title
    ? paper.containerTitle || paper.publisher || ''
    : '仍可打开文献库和设置';
}
function renderCategories() {
  const ws = ($('workspace') as HTMLSelectElement).value;
  $('categories').replaceChildren();
  for (const c of library.categories.filter((c: any) => c.workspaceId === ws)) {
    const label = document.createElement('label');
    label.className = 'category';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'category';
    input.value = c.id;
    input.checked = Boolean(categorySelection[ws]?.includes(c.id));
    label.append(input, document.createTextNode(c.name));
    $('categories').append(label);
  }
  button('save').classList.remove('saved');
  saveButton(online ? '收藏文献' : '暂存文献');
}
async function showLibrary() {
  const select = $('workspace') as HTMLSelectElement;
  select.replaceChildren();
  for (const w of library.workspaces) {
    const o = document.createElement('option');
    o.value = w.id;
    o.textContent = w.name;
    select.append(o);
  }
  const saved = await browser.storage.local.get(['workspaceId', 'pending', 'categorySelection']);
  categorySelection = (saved.categorySelection as Record<string, string[]>) || {};
  if (library.workspaces.some((w: any) => w.id === saved.workspaceId))
    select.value = String(saved.workspaceId);
  renderCategories();
  view(true);
  const pending = (saved.pending as any[]) || [];
  $('retry').hidden = !pending.length;
  $('retry-label').textContent = `同步 ${pending.length} 条待收藏文献`;
}
async function load() {
  button('connect').disabled = true;
  try {
    await initializeRuntime();
    await migratePending();
    current = { endpoint: 'browser', token: '' };
    library = await request('browser', '/connector/library', '');
    online = true;
    connection('浏览器文献库', 'ready');
    status();
    await showLibrary();
  } catch {
    view(false);
    connection('打开 Folio');
    $('setup-caption').textContent = '文献库和设置，始终在这里';
    $('connect-label').textContent = '打开 Folio';
  } finally {
    button('connect').disabled = false;
  }
}
const open = (route: 'library' | 'settings' | 'connect', returnToSource = false) =>
  browser.runtime.sendMessage({ type: 'open-folio', route, returnToSource });
$('settings').onclick = () => void open('settings');
$('open-settings').onclick = () => void open('settings');
$('open-library').onclick = () => void open('library');
$('connect').onclick = () => void open('connect', true);
$('workspace').onchange = renderCategories;
const captureKey = (x: any) =>
  [x.workspaceId, x.paper.doi || x.paper.arxivId || x.paper.url || x.paper.title].join(':');
async function queue(value: any) {
  const saved = await browser.storage.local.get('pending'),
    list = (saved.pending as any[]) || [],
    existing = list.find((x) => captureKey(x) === captureKey(value));
  if (existing)
    existing.categoryIds = [...new Set([...existing.categoryIds, ...value.categoryIds])];
  else list.push(value);
  await browser.storage.local.set({ pending: list });
  $('retry').hidden = false;
  $('retry-label').textContent = `同步 ${list.length} 条待收藏文献`;
  saveButton('已暂存');
  status('收藏未完成，请重试。', 'error');
}
$('save').onclick = async () => {
  if (!paper?.title || !library?.workspaces.length) return;
  const value = {
    paper,
    workspaceId: ($('workspace') as HTMLSelectElement).value,
    categoryIds: [
      ...document.querySelectorAll<HTMLInputElement>('input[name="category"]:checked'),
    ].map((i) => i.value),
  };
  categorySelection[value.workspaceId] = value.categoryIds;
  await browser.storage.local.set({ workspaceId: value.workspaceId, categorySelection });
  saveButton('正在收藏…', true);
  status();
  try {
    if (!online || !current) {
      await queue(value);
      return;
    }
    const result = await request(current.endpoint, '/connector/capture', current.token, value);
    void browser.runtime.sendMessage({ type: 'folio-resume' }).catch(() => {});
    button('save').classList.add('saved');
    saveButton('已收藏');
    status(
      result.result.duplicate
        ? '已收藏，分类已更新'
        : '已收藏到 ' + library.workspaces.find((w: any) => w.id === value.workspaceId)?.name,
      'success',
    );
  } catch (e) {
    if (e instanceof ConnectionError && e.status >= 400 && e.status < 500 && e.status !== 429) {
      status(e.message, 'error');
      saveButton();
    } else {
      try {
        await queue(value);
      } catch {
        status('收藏尚未保存，请保持此窗口并重试。', 'error');
        saveButton();
      }
    }
  } finally {
    button('save').classList.remove('is-busy');
    button('save').disabled = !paper?.title || !library?.workspaces.length;
  }
};
$('retry').onclick = async () => {
  if (!current) {
    await open('connect');
    return;
  }
  button('retry').disabled = true;
  try {
    const saved = await browser.storage.local.get('pending'),
      failed = [];
    let error = '';
    for (const value of (saved.pending as any[]) || []) {
      try {
        await request(current.endpoint, '/connector/capture', current.token, value);
      } catch (e) {
        failed.push(value);
        error = (e as Error).message;
      }
    }
    await browser.storage.local.set({ pending: failed });
    $('retry').hidden = !failed.length;
    $('retry-label').textContent = `重试 ${failed.length} 条待收藏文献`;
    status(failed.length ? error : '待收藏文献已全部保存', failed.length ? 'offline' : 'success');
  } finally {
    button('retry').disabled = false;
  }
};
window.addEventListener('keydown', (e) => {
  if (
    e.key === 'Enter' &&
    !(e.target instanceof HTMLInputElement) &&
    !$('main').hidden &&
    !button('save').disabled
  ) {
    e.preventDefault();
    button('save').click();
  }
});
void (async () => {
  try {
    paper = await browser.runtime.sendMessage({ type: 'extract-paper' });
  } catch {}
  renderPaper();
  await load();
})();
