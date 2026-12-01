import { categoryName, text, uiLocale, workspaceName } from '../../../core/locale.ts';
import '@fontsource-variable/inter';
import './style.css';
import { icons } from '../../icons.ts';
import { appURL, type AppRoute } from '../../connection.ts';
import { runtimeAPI, initializeRuntime } from '../../runtime/api.ts';
import { migratePending } from '../../runtime/migration.ts';
class ConnectionError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
async function request(_endpoint: string, route: string, _token: string, body?: unknown) {
  const r = await runtimeAPI(route, body),
    data = await r.json();
  if (!r.ok) throw new ConnectionError(data.error, r.status);
  return data;
}
const $ = (id: string) => document.getElementById(id)!;
const button = (id: string) => $(id) as HTMLButtonElement;
const setIcon = (node: Element, name: string) => {
  node.innerHTML = icons[name as keyof typeof icons] || icons.FileText;
};
document.documentElement.lang = text('zh-CN', 'en');
if (uiLocale() === 'en') {
  for (const node of document.querySelectorAll<HTMLElement>('[data-en-text]')) {
    node.textContent = node.dataset.enText!;
  }
  for (const node of document.querySelectorAll<HTMLElement>('[data-en-label]')) {
    node.setAttribute('aria-label', node.dataset.enLabel!);
  }
}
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
function saveButton(label = text('收藏文献', 'Save reference'), busy = false) {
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
    journalArticle: [text('期刊论文', 'Journal article'), 'Article'],
    conferencePaper: [text('会议论文', 'Conference paper'), 'PresentationChart'],
    preprint: [text('预印本', 'Preprint'), 'FileArrowUp'],
    thesis: [text('学位论文', 'Thesis'), 'GraduationCap'],
    book: [text('图书', 'Book'), 'BookOpen'],
    computerProgram: [text('软件', 'Software'), 'Code'],
    dataset: [text('数据集', 'Dataset'), 'Database'],
    webpage: [text('网页', 'Web page'), 'Globe'],
  };
  const [label, icon] = types[paper?.itemType] || [text('文献', 'Reference'), 'FileText'];
  setIcon($('paper-icon'), icon);
  $('paper-type').textContent = paper?.title
    ? [label, paper.year].filter(Boolean).join(' · ')
    : text('Folio 随时可用', 'Folio is ready');
  $('title').textContent =
    paper?.title || text('这个页面无需收藏', 'No reference found on this page');
  $('title').title = paper?.title || '';
  $('authors').textContent =
    (paper?.authors || [])
      .slice(0, 3)
      .map((a: any) => a.literal || [a.given, a.family].filter(Boolean).join(' '))
      .join(', ') + (paper?.authors?.length > 3 ? text(' 等', ' et al.') : '');
  $('metadata').textContent = paper?.title
    ? paper.containerTitle || paper.publisher || ''
    : text('仍可打开文献库和设置', 'Your library and settings are still available');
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
    label.append(input, document.createTextNode(categoryName(c)));
    $('categories').append(label);
  }
  button('save').classList.remove('saved');
  saveButton(online ? text('收藏文献', 'Save reference') : text('暂存文献', 'Queue reference'));
}
async function showLibrary() {
  const select = $('workspace') as HTMLSelectElement;
  select.replaceChildren();
  for (const w of library.workspaces) {
    const o = document.createElement('option');
    o.value = w.id;
    o.textContent = workspaceName(w);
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
  $('retry-label').textContent = text(
    `同步 ${pending.length} 条待收藏文献`,
    `Retry queued references (${pending.length})`,
  );
}
async function load() {
  button('connect').disabled = true;
  try {
    await initializeRuntime();
    await migratePending();
    current = { endpoint: 'browser', token: '' };
    library = await request('browser', '/connector/library', '');
    online = true;
    connection(text('浏览器文献库', 'Browser library'), 'ready');
    status();
    await showLibrary();
  } catch {
    view(false);
    connection(text('打开 Folio', 'Open Folio'));
    $('setup-caption').textContent = text(
      '文献库和设置，始终在这里',
      'Your library and settings are always here',
    );
    $('connect-label').textContent = text('打开 Folio', 'Open Folio');
  } finally {
    button('connect').disabled = false;
  }
}
async function open(route: AppRoute, returnToSource = false) {
  try {
    const response = await browser.runtime.sendMessage({
      type: 'open-folio',
      route,
      returnToSource,
    });
    if (response?.opened) return;
  } catch {
    // The background worker may no longer be able to focus its previous library tab.
  }
  try {
    await browser.tabs.create({ url: appURL(() => browser.runtime.getURL('/app.html'), route) });
  } catch {
    status(
      text(
        '无法打开 Folio 标签页，请重新打开收藏弹窗。',
        'Could not open the Folio tab. Please reopen the popup.',
      ),
      'error',
    );
  }
}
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
  $('retry-label').textContent = text(
    `同步 ${list.length} 条待收藏文献`,
    `Retry queued references (${list.length})`,
  );
  saveButton(text('已暂存', 'Queued'));
  status(text('收藏未完成，请重试。', 'The reference is queued. Please retry.'), 'error');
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
  saveButton(text('正在收藏…', 'Saving…'), true);
  status();
  try {
    await browser.storage.local.set({ workspaceId: value.workspaceId, categorySelection });
    if (!online || !current) {
      await queue(value);
      return;
    }
    const result = await request(current.endpoint, '/connector/capture', current.token, value);
    void browser.runtime.sendMessage({ type: 'folio-resume' }).catch(() => {});
    button('save').classList.add('saved');
    saveButton(text('已收藏', 'Saved'));
    const workspace = library.workspaces.find((w: any) => w.id === value.workspaceId);
    const destination = workspace ? workspaceName(workspace) : '';
    status(
      result.result.duplicate
        ? text('已收藏，分类已更新', 'Already saved. Categories updated.')
        : text(`已收藏到 ${destination}`, `Saved to ${destination}`),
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
        status(
          text(
            '收藏尚未保存，请保持此窗口并重试。',
            'The reference was not saved. Keep this window open and retry.',
          ),
          'error',
        );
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
    $('retry-label').textContent = text(
      `重试 ${failed.length} 条待收藏文献`,
      `Retry queued references (${failed.length})`,
    );
    status(
      failed.length ? error : text('待收藏文献已全部保存', 'All queued references were saved'),
      failed.length ? 'offline' : 'success',
    );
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
