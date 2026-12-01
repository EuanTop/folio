import { referenceLabel } from './reference-labels.ts';
import { categoryName, text, workspaceName } from '../core/locale.ts';
import { ItemIcon } from './ItemIcon.tsx';
import { itemDefinition, authorName, itemSource } from '../core/item-types.ts';
import { metricDisplay } from '../core/metric-display.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MagnifyingGlassIcon,
  PlusIcon,
  SidebarSimpleIcon,
  GearSixIcon,
  FolderSimpleIcon,
  FileTextIcon,
  BezierCurveIcon,
  TextAaIcon,
  DotsThreeIcon,
  CaretUpDownIcon,
  CheckIcon,
  CopyIcon,
  DownloadSimpleIcon,
  TrashIcon,
  ArrowSquareOutIcon,
  XIcon,
  SpinnerGapIcon,
  ArrowClockwiseIcon,
} from '@phosphor-icons/react';
import { filterPapers, type Library, type Paper } from '../core/model.ts';
import { api, initializeAPI } from './api.ts';
import {
  AssignDialog,
  ExportPanel,
  Modal,
  NameDialog,
  PaperDetail,
  PaperForm,
  Settings,
} from './components.tsx';

type Dialog =
  | {
      type: 'workspace' | 'category' | 'renameWorkspace' | 'renameCategory';
      id?: string;
      name?: string;
    }
  | { type: 'add' | 'edit' | 'detail'; paper?: Paper }
  | { type: 'assign'; ids: string[] }
  | { type: 'settings' }
  | null;
type Context = {
  x: number;
  y: number;
  kind: 'paper' | 'category' | 'workspace';
  id: string;
} | null;
export default function App() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [fatal, setFatal] = useState('');
  const [workspaceId, setWorkspaceId] = useState(localStorage.getItem('folio-workspace') || '');
  const [collapsed, setCollapsed] = useState(localStorage.getItem('folio-sidebar') === 'collapsed');
  const [categories, setCategories] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [sort, setSort] = useState<{
    key: 'added' | 'year' | 'citations' | 'partition' | 'if';
    direction: number;
  }>({ key: 'added', direction: -1 });
  const [partition, setPartition] = useState<'jcr' | 'cas'>(
    localStorage.getItem('folio-partition') === 'cas' ? 'cas' : 'jcr',
  );
  const [dialog, setDialog] = useState<Dialog>(() =>
    location.hash === '#/settings' ? { type: 'settings' } : null,
  );
  useEffect(() => {
    const route = () => setDialog(location.hash === '#/settings' ? { type: 'settings' } : null);
    window.addEventListener('hashchange', route);
    return () => window.removeEventListener('hashchange', route);
  }, []);
  const openSettings = () => {
    location.hash = '/settings';
    setDialog({ type: 'settings' });
  };
  const closeSettings = () => {
    history.replaceState(null, '', location.pathname + '#/library');
    setDialog(null);
  };
  const [context, setContext] = useState<Context>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [columns, setColumns] = useState<string[]>(
    JSON.parse(localStorage.getItem('folio-columns') || '["year","citations","partition","if"]'),
  );
  const [columnMenu, setColumnMenu] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const revisionRef = useRef(-1);
  useEffect(() => {
    revisionRef.current = library?.revision ?? -1;
  }, [library?.revision]);
  const previousWorkspace = useRef('');
  const categoryKey = useRef('');
  const notify = (message: string) => {
    setToast(message);
  };
  const apply = (result: any) => {
    if (result.library)
      setLibrary((prev) =>
        prev && prev.revision > result.library.revision ? prev : result.library,
      );
  };
  useEffect(() => {
    let active = true;
    initializeAPI()
      .then(() => api<Library>('/library'))
      .then((db) => {
        if (active) setLibrary((prev) => (prev && prev.revision >= db.revision ? prev : db));
      })
      .catch((e) => setFatal(e.message));
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void api<Library | null>('/library?after=' + revisionRef.current)
        .then((db) => {
          if (active && db)
            setLibrary((prev) => (prev && prev.revision >= db.revision ? prev : db));
        })
        .catch(() => {});
    };
    const updates = new BroadcastChannel('folio-library');
    updates.onmessage = (event) => {
      if (event.data?.revision > revisionRef.current) refresh();
    };
    document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, 2500);
    return () => {
      active = false;
      clearInterval(timer);
      updates.close();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const workspace = library?.workspaces.find((w) => w.id === workspaceId) || library?.workspaces[0];
  const workspaceCategories =
    library?.categories.filter((c) => c.workspaceId === workspace?.id) || [];
  useEffect(() => {
    if (!workspace) return;
    if (workspaceId !== workspace.id) setWorkspaceId(workspace.id);
    const all = [...workspaceCategories.map((c) => c.id), 'uncategorized'];
    if (previousWorkspace.current !== workspace.id) {
      const saved = localStorage.getItem('folio-filter-' + workspace.id);
      let filter: string[];
      try {
        const value: unknown = saved ? JSON.parse(saved) : 'all';
        filter = Array.isArray(value)
          ? value.filter((id): id is string => typeof id === 'string')
          : all;
      } catch {
        filter = all;
      }
      setCategories(filter.filter((id) => all.includes(id)));
      setSelected([]);
      setQuery('');
      setExportOpen(false);
      previousWorkspace.current = workspace.id;
      localStorage.setItem('folio-workspace', workspace.id);
    } else if (categoryKey.current !== all.join(',')) {
      const previous = categoryKey.current.split(',');
      setCategories((prev) =>
        previous.every((id) => prev.includes(id)) ? all : prev.filter((id) => all.includes(id)),
      );
    }
    categoryKey.current = all.join(',');
  }, [workspace?.id, workspaceCategories.map((c) => c.id).join(',')]);
  const rows = useMemo(() => {
    if (!library || !workspace) return [];
    return filterPapers(library, workspace.id, categories, query).sort((a, b) => {
      const value = (p: Paper) =>
        sort.key === 'year'
          ? p.year
          : sort.key === 'citations'
            ? p.metrics.citations?.value
            : sort.key === 'if'
              ? p.metrics.impactFactor?.value
              : sort.key === 'partition'
                ? p.metrics[partition]?.value
                : p.createdAt;
      const x = value(a),
        y = value(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y))) * sort.direction
      );
    });
  }, [library, workspace?.id, categories, query, sort, partition]);
  useEffect(() => {
    const ids = new Set(rows.map((p) => p.id));
    setSelected((prev) => prev.filter((id) => ids.has(id)));
  }, [rows.map((p) => p.id).join(',')]);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable]')) return;
      if (e.key === 'Escape') {
        setContext(null);
        setExportOpen(false);
        setColumnMenu(false);
        setSelected([]);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'a' && !dialog) {
        e.preventDefault();
        setSelected(rows.map((p) => p.id));
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [rows, dialog]);
  function setFilter(next: string[]) {
    setCategories(next);
    if (workspace) {
      const isAll = ['uncategorized', ...workspaceCategories.map((c) => c.id)].every((id) =>
        next.includes(id),
      );
      localStorage.setItem('folio-filter-' + workspace.id, JSON.stringify(isAll ? 'all' : next));
    }
  }
  function toggleCategory(id: string) {
    setFilter(categories.includes(id) ? categories.filter((x) => x !== id) : [...categories, id]);
  }
  function togglePaper(id: string, e?: { shiftKey: boolean }) {
    if (e?.shiftKey && selected.length) {
      const start = rows.findIndex((p) => p.id === selected[selected.length - 1]),
        end = rows.findIndex((p) => p.id === id);
      setSelected([
        ...new Set([
          ...selected,
          ...rows.slice(Math.min(start, end), Math.max(start, end) + 1).map((p) => p.id),
        ]),
      ]);
    } else
      setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function openContext(e: React.MouseEvent, kind: NonNullable<Context>['kind'], id: string) {
    e.preventDefault();
    if (kind === 'paper' && !selected.includes(id)) setSelected([id]);
    setContext({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 226)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 250)),
      kind,
      id,
    });
  }
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      notify((e as Error).message);
    }
  };
  async function removePapers() {
    if (!workspace || !selected.length) return;
    const ids = [...selected];
    if (
      !window.confirm(
        text(
          `从“${workspaceName(workspace)}”移除 ${ids.length} 篇文献？其他工作空间和原始记录将保留。`,
          `Remove ${ids.length} selected references from “${workspaceName(workspace)}”? The original records and other workspaces will be retained.`,
        ),
      )
    )
      return;
    apply(await api('/remove', { workspaceId: workspace.id, paperIds: ids }));
    setSelected([]);
    setContext(null);
    setExportOpen(false);
    notify(
      text(
        '已从当前空间移除，元数据仍在备份和文献库中',
        'Removed from this workspace. The original records remain in the library.',
      ),
    );
  }
  async function demo(reset = false) {
    setDemoBusy(true);
    try {
      const r = await api('/demo', { reset });
      apply(r);
      setWorkspaceId(r.result.id);
      notify(
        reset
          ? text('示例已重置，个人文献未修改', 'Sample reset. Personal references are unchanged.')
          : text('示例空间已载入', 'Sample workspace loaded'),
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setDemoBusy(false);
    }
  }
  const setColumn = (key: string) => {
    const next = columns.includes(key) ? columns.filter((c) => c !== key) : [...columns, key];
    setColumns(next);
    localStorage.setItem('folio-columns', JSON.stringify(next));
  };
  const columnCount = columns.length;
  if (fatal)
    return (
      <main className="startup">
        <div className="wordmark">folio</div>
        <h2>{text('暂时无法连接文献库', 'The library is temporarily unavailable')}</h2>
        <p>{fatal}</p>
        <button className="button primary" onClick={() => location.reload()}>
          <ArrowClockwiseIcon />
          {text('重新连接', 'Reconnect')}
        </button>
      </main>
    );
  if (!library || !workspace)
    return (
      <main className="startup">
        <div className="wordmark">folio</div>
        <SpinnerGapIcon className="spin" size={24} />
      </main>
    );
  const allCategoryIds = [...workspaceCategories.map((c) => c.id), 'uncategorized'];
  const workspacePaperCount = library.memberships.filter(
    (m) => m.workspaceId === workspace.id,
  ).length;
  const visibleSelected = selected.filter((id) => rows.some((p) => p.id === id));
  return (
    <div
      className={'app ' + (collapsed ? 'sidebar-collapsed' : '')}
      onClick={() => {
        if (context) setContext(null);
      }}
    >
      {!collapsed && (
        <aside className="sidebar">
          <div className="sidebar-brand">
            <span className="wordmark">
              folio<span className="brand-dot">.</span>
            </span>
            <button
              className="icon-button"
              aria-label={text('隐藏工作空间侧栏', 'Hide workspace sidebar')}
              title={text('隐藏侧栏', 'Hide sidebar')}
              onClick={() => {
                setCollapsed(true);
                localStorage.setItem('folio-sidebar', 'collapsed');
              }}
            >
              <SidebarSimpleIcon size={19} />
            </button>
          </div>
          <div className="sidebar-label">{text('工作空间', 'Workspaces')}</div>
          <nav aria-label={text('工作空间', 'Workspaces')}>
            {library.workspaces.map((w, i) => (
              <button
                key={w.id}
                className={'workspace-item ' + (workspace.id === w.id ? 'active' : '')}
                onClick={() => {
                  setWorkspaceId(w.id);
                  setContext(null);
                }}
                onContextMenu={(e) => openContext(e, 'workspace', w.id)}
              >
                <span className={'workspace-symbol ' + w.color}>
                  {i === 0 ? (
                    <BezierCurveIcon size={21} />
                  ) : i === 1 ? (
                    <FileTextIcon size={21} />
                  ) : (
                    <FolderSimpleIcon size={21} />
                  )}
                </span>
                <span>{workspaceName(w)}</span>
                {w.isDemo && (
                  <small className="workspace-demo-badge">{text('示例', 'Sample')}</small>
                )}
                {w.id === 'workspace-default' && (
                  <small
                    className="default-workspace-badge"
                    title={text(
                      '首次创建的默认工作空间，可重命名',
                      'Your original workspace. You can rename it.',
                    )}
                  >
                    {text('默认', 'Default')}
                  </small>
                )}
              </button>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <button className="text-button blue" onClick={() => setDialog({ type: 'workspace' })}>
              <PlusIcon size={19} />
              {text('新建工作空间', 'New workspace')}
            </button>
            <button
              className="icon-button"
              title={text('设置', 'Settings')}
              aria-label={text('设置', 'Settings')}
              onClick={openSettings}
            >
              <GearSixIcon size={21} />
            </button>
          </div>
        </aside>
      )}
      <main className="main">
        <header className="topbar">
          <div className="workspace-heading">
            {collapsed && (
              <button
                className="collapsed-brand"
                aria-label={text('Folio · 展开工作空间侧栏', 'Folio · Expand workspace sidebar')}
                title={text('展开侧栏', 'Expand sidebar')}
                onClick={() => {
                  setCollapsed(false);
                  localStorage.setItem('folio-sidebar', 'expanded');
                }}
              >
                <span className="wordmark">
                  folio<span className="brand-dot">.</span>
                </span>
                <SidebarSimpleIcon size={18} />
              </button>
            )}
            <h1>{workspaceName(workspace)}</h1>
            {workspace.isDemo && (
              <span className="workspace-demo-badge">{text('公开示例', 'Public sample')}</span>
            )}
          </div>
          <div className="top-actions">
            {collapsed && (
              <button
                className="icon-button"
                aria-label={text('设置', 'Settings')}
                title={text('设置', 'Settings')}
                onClick={openSettings}
              >
                <GearSixIcon size={21} />
              </button>
            )}
            <label className="search">
              <MagnifyingGlassIcon size={21} />
              <input
                ref={searchRef}
                aria-label={text('搜索当前空间文献', 'Search references in this workspace')}
                placeholder={text(
                  '搜索文献标题、作者或关键词',
                  'Search by title, author, or keyword',
                )}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <button
                  aria-label={text('清空搜索', 'Clear search')}
                  className="icon-button small"
                  onClick={() => setQuery('')}
                >
                  <XIcon size={15} />
                </button>
              ) : (
                <kbd>⌘ K</kbd>
              )}
            </label>
            <button className="button black" onClick={() => setDialog({ type: 'add' })}>
              <PlusIcon size={19} />
              {text('添加文献', 'Add reference')}
            </button>
          </div>
        </header>
        {workspace.isDemo && (
          <div className="demo-notice">
            <span>
              {text(
                '深度学习文献 · 公开来源 · 不参与云同步',
                'Deep learning references · Public sources · Excluded from sync',
              )}
            </span>
            <button
              className="text-button"
              disabled={demoBusy}
              onClick={() => {
                if (
                  window.confirm(
                    text(
                      '重置此示例空间？示例修改将恢复，个人文献不受影响。',
                      'Reset this sample workspace? Sample changes will be discarded. Personal references are unaffected.',
                    ),
                  )
                )
                  void demo(true);
              }}
            >
              {text('重置示例', 'Reset sample')}
            </button>
          </div>
        )}
        <div className="category-toolbar">
          <div className="category-scroll" aria-label={text('分类筛选', 'Category filter')}>
            {workspaceCategories.map((cat) => (
              <button
                key={cat.id}
                className={'category-chip ' + (categories.includes(cat.id) ? 'checked' : '')}
                aria-pressed={categories.includes(cat.id)}
                onClick={() => toggleCategory(cat.id)}
                onContextMenu={(e) => openContext(e, 'category', cat.id)}
              >
                <span className="chip-check">
                  {categories.includes(cat.id) && <CheckIcon size={11} weight="bold" />}
                </span>
                {categoryName(cat)}
              </button>
            ))}
            <button
              className={'category-chip ' + (categories.includes('uncategorized') ? 'checked' : '')}
              aria-pressed={categories.includes('uncategorized')}
              onClick={() => toggleCategory('uncategorized')}
            >
              <span className="chip-check">
                {categories.includes('uncategorized') && <CheckIcon size={11} weight="bold" />}
              </span>
              {text('未分类', 'Uncategorized')}
            </button>
            <span className="toolbar-divider" />
            <button
              className="text-button"
              onClick={() => setFilter(allCategoryIds)}
              title={text(
                '显示全部分类及未分类文献',
                'Show all categories and uncategorized references',
              )}
              aria-label={text('全选分类', 'Select all categories')}
            >
              {text('全选', 'Select all')}
            </button>
            <button className="text-button blue" onClick={() => setDialog({ type: 'category' })}>
              <PlusIcon size={17} />
              {text('新增分类', 'New category')}
            </button>
          </div>
          <div className="columns-control">
            <button
              className="icon-button"
              aria-label={text('显示列设置', 'Column settings')}
              title={text('显示列', 'Columns')}
              onClick={() => setColumnMenu(!columnMenu)}
            >
              <DotsThreeIcon size={22} />
            </button>
            {columnMenu && (
              <div className="column-menu">
                <h4>{text('显示指标', 'Visible metrics')}</h4>
                {(
                  [
                    ['year', text('年份', 'Year')],
                    ['citations', text('被引', 'Citations')],
                    ['partition', text('分区', 'Quartile')],
                    ['if', 'IF'],
                  ] as const
                ).map(([id, name]) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={columns.includes(id)}
                      onChange={() => setColumn(id)}
                    />
                    {name}
                  </label>
                ))}
                <label className="field">
                  {text('分区来源', 'Quartile source')}
                  <select
                    value={partition}
                    onChange={(e) => {
                      setPartition(e.target.value as 'jcr' | 'cas');
                      localStorage.setItem('folio-partition', e.target.value);
                    }}
                  >
                    <option value="jcr">JCR</option>
                    <option value="cas">{text('中科院', 'CAS')}</option>
                  </select>
                </label>
              </div>
            )}
          </div>
        </div>
        <div className="table-scroll">
          <table className="paper-table">
            <colgroup>
              <col className="select-col" />
              <col />
              {columns.includes('year') && <col className="year-col" />}
              {columns.includes('citations') && <col className="citation-col" />}
              {columns.includes('partition') && <col className="partition-col" />}
              {columns.includes('if') && <col className="if-col" />}
            </colgroup>
            <thead>
              <tr>
                <th className="checkbox-cell">
                  <input
                    type="checkbox"
                    aria-label={text('选择当前筛选的全部文献', 'Select all matching references')}
                    checked={!!rows.length && rows.every((p) => selected.includes(p.id))}
                    ref={(el) => {
                      if (el)
                        el.indeterminate =
                          selected.length > 0 && !rows.every((p) => selected.includes(p.id));
                    }}
                    onChange={(e) => setSelected(e.target.checked ? rows.map((p) => p.id) : [])}
                  />
                </th>
                <th className="title-header">
                  <span>
                    {query ? text(`${rows.length} 篇结果`, `${rows.length} results`) : ''}
                  </span>
                </th>
                {(
                  [
                    ['year', text('年份', 'Year')],
                    ['citations', text('被引', 'Citations')],
                    [
                      'partition',
                      partition === 'jcr'
                        ? text('分区 · JCR', 'Quartile · JCR')
                        : text('分区 · 中科院', 'Quartile · CAS'),
                    ],
                    ['if', 'IF'],
                  ] as const
                )
                  .filter(([key]) => columns.includes(key))
                  .map(([key, label]) => (
                    <th key={key}>
                      <button
                        title={
                          key === 'if'
                            ? text(
                                '影响因子，来源与年度见详情',
                                'Impact factor. See details for the source and year.',
                              )
                            : key === 'partition'
                              ? text(
                                  '分区来源与年度见详情',
                                  'See details for the quartile source and year.',
                                )
                              : key === 'citations'
                                ? text(
                                    '被引次数，来源与更新时间见详情',
                                    'See details for the citation source and update time.',
                                  )
                                : text('按年份排序', 'Sort by year')
                        }
                        className={sort.key === key ? 'sort-active' : ''}
                        onClick={() =>
                          setSort((prev) => ({
                            key,
                            direction: prev.key === key ? -prev.direction : -1,
                          }))
                        }
                      >
                        {label}
                        <CaretUpDownIcon size={13} />
                      </button>
                    </th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((paper, index) => {
                const checked = selected.includes(paper.id);
                const metric = (key: 'citations' | 'impactFactor' | 'jcr' | 'cas') =>
                  paper.metrics[key];
                const tooltip = (key: 'citations' | 'impactFactor' | 'jcr' | 'cas') => {
                  const m = metric(key);
                  return m
                    ? `${m.source}${m.year ? ` · ${m.year}` : ''} · ${text('更新', 'Updated')} ${m.updatedAt.slice(0, 10)}`
                    : text('暂无已核实数据', 'No verified data');
                };
                return (
                  <tr
                    key={paper.id}
                    className={checked ? 'selected' : ''}
                    onClick={(e) => togglePaper(paper.id, e)}
                    onContextMenu={(e) => openContext(e, 'paper', paper.id)}
                  >
                    <td className="checkbox-cell">
                      <input
                        type="checkbox"
                        aria-label={text('选择 ', 'Select ') + paper.title}
                        checked={checked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => togglePaper(paper.id)}
                      />
                    </td>
                    <td className="paper-main">
                      <div className="paper-main-inner">
                        <span
                          className={'paper-thumbnail type-' + itemDefinition(paper).id}
                          title={referenceLabel(itemDefinition(paper).label)}
                        >
                          <ItemIcon paper={paper} />
                        </span>
                        <div className="paper-copy">
                          <button
                            className="paper-title"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDialog({ type: 'detail', paper });
                            }}
                          >
                            {paper.title}
                          </button>
                          <div className="paper-metadata">
                            <div className="meta-row">
                              <span className="meta-label">{text('作者', 'Authors')}</span>
                              <span className="meta-authors">
                                {paper.authors.slice(0, 3).map((a, i) => (
                                  <span key={i}>{authorName(a)}</span>
                                ))}
                                {paper.authors.length > 3 && (
                                  <span className="author-more">+{paper.authors.length - 3}</span>
                                )}
                                {!paper.authors.length && text('待补充', 'Missing')}
                              </span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-label">
                                {referenceLabel(itemSource(paper).label)}
                              </span>
                              <span className="meta-venue" title={itemSource(paper).value}>
                                {itemSource(paper).value || text('待补充', 'Missing')}
                              </span>
                            </div>
                            {(paper.volume || paper.issue || paper.pages) && (
                              <div className="meta-row meta-publication">
                                <span className="meta-label">
                                  {text('卷页', 'Volume and pages')}
                                </span>
                                <span>
                                  {[
                                    paper.volume ? `${text('卷', 'Vol.')} ${paper.volume}` : '',
                                    paper.issue ? `${text('期', 'No.')} ${paper.issue}` : '',
                                    paper.pages ? `${text('页', 'pp.')} ${paper.pages}` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    {columns.includes('year') && (
                      <td className="metric-cell">{paper.year ?? '—'}</td>
                    )}
                    {columns.includes('citations') && (
                      <td
                        className={'metric-cell ' + (!metric('citations') ? 'missing' : '')}
                        title={metricDisplay(paper, 'citations').hint}
                      >
                        {metricDisplay(paper, 'citations').label}
                      </td>
                    )}
                    {columns.includes('partition') && (
                      <td
                        className={'metric-cell ' + (!metric(partition) ? 'missing' : '')}
                        title={metricDisplay(paper, partition).hint}
                      >
                        {metricDisplay(paper, partition).label}
                      </td>
                    )}
                    {columns.includes('if') && (
                      <td
                        className={'metric-cell ' + (!metric('impactFactor') ? 'missing' : '')}
                        title={metricDisplay(paper, 'impactFactor').hint}
                      >
                        {metricDisplay(paper, 'impactFactor').label}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <div className="empty-state">
            <FolderSimpleIcon size={42} weight="light" />
            <h2>
              {workspacePaperCount
                ? text('这里还没有文献', 'No references here yet')
                : text('收藏你的第一条文献', 'Save your first reference')}
            </h2>
            <p>
              {query
                ? text('试试其他关键词', 'Try a different search')
                : workspacePaperCount
                  ? text(
                      '选择其他分类，或添加文献到这里',
                      'Choose another category or add a reference here',
                    )
                  : text(
                      '通过收藏插件、DOI 或文献文件添加',
                      'Add a reference from the extension, a DOI, or a bibliography file',
                    )}
            </p>
            <div className="detail-actions">
              <button className="button" onClick={() => setDialog({ type: 'add' })}>
                <PlusIcon size={17} />
                {text('添加文献', 'Add reference')}
              </button>
              {!workspacePaperCount && !query && (
                <button className="button quiet" disabled={demoBusy} onClick={() => demo()}>
                  {demoBusy ? text('载入中…', 'Loading…') : text('体验示例', 'Try the sample')}
                </button>
              )}
            </div>
          </div>
        )}
        <div className="library-footer">
          <span>{text(`${rows.length} 篇`, `${rows.length} references`)}</span>
          {rows.length > 0 && (
            <button
              className="text-button tiny"
              onClick={() => setSort({ key: 'added', direction: -1 })}
            >
              {text('按添加时间', 'Sort by date added')}
            </button>
          )}
        </div>
        {visibleSelected.length > 0 && (
          <div className="selection-toolbar">
            <button
              className="icon-button small"
              aria-label={text('取消选择', 'Clear selection')}
              onClick={() => {
                setSelected([]);
                setExportOpen(false);
              }}
            >
              <XIcon size={16} />
            </button>
            <span>
              {text(`${visibleSelected.length} 篇`, `${visibleSelected.length} references`)}
            </span>
            <span className="toolbar-divider" />
            <button
              className="text-button blue"
              onClick={() => {
                setExportOpen(!exportOpen);
                setContext(null);
              }}
            >
              <CopyIcon size={17} />
              {text('导出参考文献', 'Export references')}
            </button>
            <button
              className="icon-button"
              title={text('设置分类', 'Set categories')}
              aria-label={text('设置所选文献分类', 'Set categories for selected references')}
              onClick={() => setDialog({ type: 'assign', ids: visibleSelected })}
            >
              <FolderSimpleIcon size={19} />
            </button>
            <button
              className="icon-button"
              title={text('移出当前空间', 'Remove from this workspace')}
              aria-label={text('移出当前工作空间', 'Remove from the current workspace')}
              onClick={() => run(removePapers)}
            >
              <TrashIcon size={18} />
            </button>
          </div>
        )}
        {exportOpen && visibleSelected.length > 0 && (
          <ExportPanel
            ids={visibleSelected}
            isDemo={Boolean(workspace.isDemo)}
            onClose={() => setExportOpen(false)}
            notify={notify}
          />
        )}
      </main>
      {context && (
        <>
          <div className="context-backdrop" onClick={() => setContext(null)} />
          <div role="menu" className="context-menu" style={{ left: context.x, top: context.y }}>
            {context.kind === 'paper' ? (
              <>
                <button
                  role="menuitem"
                  onClick={() => {
                    setExportOpen(true);
                    setContext(null);
                  }}
                >
                  <CopyIcon />
                  {text('导出参考文献', 'Export references')}
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setDialog({ type: 'assign', ids: visibleSelected });
                    setContext(null);
                  }}
                >
                  <FolderSimpleIcon />
                  {text('设置分类', 'Set categories')}
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setDialog({
                      type: 'detail',
                      paper: library.papers.find((p) => p.id === context.id),
                    });
                    setContext(null);
                  }}
                >
                  <FileTextIcon />
                  {text('查看详情', 'View details')}
                </button>
                <div className="menu-divider" />
                <button role="menuitem" className="danger" onClick={() => run(removePapers)}>
                  <TrashIcon />
                  {text('移出当前空间', 'Remove from this workspace')}
                </button>
              </>
            ) : context.kind === 'category' ? (
              <>
                <button
                  role="menuitem"
                  onClick={() => {
                    setDialog({
                      type: 'renameCategory',
                      id: context.id,
                      name: library.categories.find((c) => c.id === context.id)?.name,
                    });
                    setContext(null);
                  }}
                >
                  {text('重命名分类', 'Rename category')}
                </button>
                <button
                  role="menuitem"
                  className="danger"
                  onClick={() =>
                    run(async () => {
                      if (
                        window.confirm(
                          text(
                            '删除这个分类？论文仍会保留在当前空间。',
                            'Delete this category? Its references will stay in this workspace.',
                          ),
                        )
                      ) {
                        apply(await api('/categories/' + context.id, undefined, 'DELETE'));
                        notify(
                          text('分类已删除，论文已保留', 'Category deleted. References retained.'),
                        );
                      }
                      setContext(null);
                    })
                  }
                >
                  {text('删除分类', 'Delete category')}
                </button>
              </>
            ) : (
              <button
                role="menuitem"
                onClick={() => {
                  setDialog({
                    type: 'renameWorkspace',
                    id: context.id,
                    name: library.workspaces.find((w) => w.id === context.id)?.name,
                  });
                  setContext(null);
                }}
              >
                {text('重命名工作空间', 'Rename workspace')}
              </button>
            )}
          </div>
        </>
      )}
      {dialog?.type === 'workspace' && (
        <NameDialog
          title={text('新建工作空间', 'New workspace')}
          onClose={() => setDialog(null)}
          onSave={async (name) => {
            const result = await api('/workspaces', { name });
            apply(result);
            setWorkspaceId(result.result.id);
          }}
        />
      )}
      {dialog?.type === 'category' && (
        <NameDialog
          title={text('新增分类', 'New category')}
          onClose={() => setDialog(null)}
          onSave={async (name) => {
            const result = await api('/categories', { name, workspaceId: workspace.id });
            apply(result);
            setFilter([...categories, result.result.id]);
          }}
        />
      )}
      {(dialog?.type === 'renameCategory' || dialog?.type === 'renameWorkspace') && (
        <NameDialog
          title={
            dialog.type === 'renameCategory'
              ? text('重命名分类', 'Rename category')
              : text('重命名空间', 'Rename workspace')
          }
          initial={dialog.name}
          onClose={() => setDialog(null)}
          onSave={async (name) => {
            apply(
              await api(
                (dialog.type === 'renameCategory' ? '/categories/' : '/workspaces/') + dialog.id,
                { name },
                'PATCH',
              ),
            );
          }}
        />
      )}
      {(dialog?.type === 'add' || dialog?.type === 'edit') && (
        <PaperForm
          paper={dialog.type === 'edit' ? dialog.paper : undefined}
          workspaceId={workspace.id}
          isDemo={Boolean(workspace.isDemo)}
          categoryIds={
            categories.length === 1 && categories[0] !== 'uncategorized' ? categories : []
          }
          onClose={() => setDialog(null)}
          onSaved={(result) => {
            apply(result);
            notify(
              result.result?.duplicate
                ? text('已收藏，分类已合并', 'Already saved. Categories merged.')
                : text('已保存', 'Saved'),
            );
          }}
        />
      )}
      {dialog?.type === 'assign' && (
        <AssignDialog
          library={library}
          workspaceId={workspace.id}
          ids={dialog.ids}
          onClose={() => setDialog(null)}
          onSaved={(r) => {
            apply(r);
            notify(text('分类已更新', 'Categories updated'));
          }}
        />
      )}
      {dialog?.type === 'detail' && dialog.paper && (
        <PaperDetail
          paper={library.papers.find((p) => p.id === dialog.paper!.id) || dialog.paper}
          onClose={() => setDialog(null)}
          onEdit={() =>
            setDialog({
              type: 'edit',
              paper: library.papers.find((p) => p.id === dialog.paper!.id) || dialog.paper,
            })
          }
          onRefresh={apply}
          notify={notify}
        />
      )}
      {dialog?.type === 'settings' && (
        <Settings onClose={closeSettings} notify={notify} onRestore={apply} />
      )}
      {toast && (
        <div className="toast" role="status">
          <CheckIcon size={17} />
          {toast}
        </div>
      )}
    </div>
  );
}
