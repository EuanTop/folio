import {
  ITEM_TYPES,
  TYPE_GROUPS,
  BIBLIO_FIELDS,
  itemDefinition,
  itemSource,
  authorName,
} from '../core/item-types.ts';
import { ItemIcon } from './ItemIcon.tsx';
import { ConnectorSettings } from './ConnectorSettings.tsx';
import { lazy, Suspense, Fragment } from 'react';
const NoteEditor = lazy(() => import('./NoteEditor.tsx').then((m) => ({ default: m.NoteEditor })));
import { metricDisplay } from '../core/metric-display.ts';
import { SyncSettings } from './SyncSettings.tsx';
import { AgentSettings } from './AgentSettings.tsx';
import { JournalSettings } from './JournalSettings.tsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  XIcon,
  CopyIcon,
  DownloadSimpleIcon,
  CheckIcon,
  SpinnerGapIcon,
  UploadSimpleIcon,
  ArrowSquareOutIcon,
  PaperclipIcon,
  ArrowsClockwiseIcon,
  CaretDownIcon,
} from '@phosphor-icons/react';
import { api, download, sessionInfo, openAttachment } from './api.ts';
import { importLegacyDirectory } from '../extension/runtime/migration.ts';
import { STYLES, type Paper, type Library } from '../core/model.ts';

export function Modal({
  title,
  children,
  onClose,
  wide = false,
  detail = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  detail?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement;
    const el = ref.current;
    const elements = () => [
      ...el!.querySelectorAll<HTMLElement>('button:not([disabled]),input,select,textarea,a[href]'),
    ];
    (
      el?.querySelector<HTMLElement>(
        'input:not([type=checkbox]):not([type=file]),textarea,select',
      ) || elements()[0]
    )?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
      if (e.key === 'Tab') {
        const a = elements();
        const target = e.shiftKey ? a[a.length - 1] : a[0];
        if (
          (e.shiftKey && document.activeElement === a[0]) ||
          (!e.shiftKey && document.activeElement === a[a.length - 1])
        ) {
          e.preventDefault();
          target?.focus();
        }
      }
    };
    document.addEventListener('keydown', trap, true);
    return () => {
      document.removeEventListener('keydown', trap, true);
      prev?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={'modal ' + (detail ? 'modal-detail' : wide ? 'modal-wide' : '')}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label="关闭" onClick={onClose}>
            <XIcon size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
export function NameDialog({
  title,
  initial = '',
  onSave,
  onClose,
}: {
  title: string;
  initial?: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onSave(name.trim());
            onClose();
          } catch (e) {
            setError(String((e as Error).message));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          名称
          <input
            autoFocus
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder="输入名称"
            required
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="button quiet" onClick={onClose}>
            取消
          </button>
          <button className="button primary" disabled={busy || !name.trim()}>
            {busy ? '保存中…' : '保存'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
type Bibliography = {
  style: string;
  entries: { html: string; text: string }[];
  text: string;
  html: string;
};
export function ExportPanel({
  ids,
  isDemo = false,
  onClose,
  notify,
}: {
  ids: string[];
  isDemo?: boolean;
  onClose: () => void;
  notify: (message: string) => void;
}) {
  const [style, setStyle] = useState(localStorage.getItem('folio-style') || 'gbt2015');
  const [data, setData] = useState<Bibliography | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [format, setFormat] = useState('txt');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    setData(null);
    localStorage.setItem('folio-style', style);
    api<Bibliography>('/format', { paperIds: ids, style })
      .then((x) => {
        if (active) setData(x);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [style, ids.join(',')]);
  async function copy() {
    if (!data) return;
    try {
      if (navigator.clipboard.write && window.ClipboardItem)
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([data.html], { type: 'text/html' }),
            'text/plain': new Blob([data.text], { type: 'text/plain' }),
          }),
        ]);
      else await navigator.clipboard.writeText(data.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      notify('剪贴板暂不可用，请下载参考列表');
    }
  }
  async function save() {
    try {
      const result = await api('/export', { paperIds: ids, style, format });
      const ext = format === 'bibtex' ? 'bib' : format;
      download(
        result.content,
        `Folio-${style}.${ext}`,
        format === 'html'
          ? 'text/html;charset=utf-8'
          : format === 'rtf'
            ? 'application/rtf'
            : 'text/plain;charset=utf-8',
      );
      notify('已导出参考列表');
    } catch (e) {
      notify((e as Error).message);
    }
  }
  return (
    <section className="export-panel" role="dialog" aria-label="导出参考文献">
      <header>
        <h3>
          导出参考文献 <span>{ids.length} 篇</span>
        </h3>
        <button className="icon-button small" aria-label="关闭导出" onClick={onClose}>
          <XIcon size={17} />
        </button>
      </header>
      {isDemo && <p className="sample-export-note">公开文献示例 · 引用前请核对原始来源。</p>}
      <label className="style-picker">
        <span className="sr-only">参考文献样式</span>
        <select value={style} onChange={(e) => setStyle(e.target.value)}>
          {STYLES.map((s) => (
            <option value={s.id} key={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <CaretDownIcon size={15} />
      </label>
      <div className="bibliography-preview" aria-busy={busy}>
        {busy ? (
          <div className="loading">
            <SpinnerGapIcon className="spin" />
            正在排版
          </div>
        ) : error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : (
          data?.entries.map((entry, index) => (
            <div
              key={index}
              className="reference-entry"
              dangerouslySetInnerHTML={{ __html: entry.html }}
            />
          ))
        )}
      </div>
      <footer>
        <label className="format-select">
          <span className="sr-only">下载格式</span>
          <select aria-label="下载格式" value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="txt">TXT</option>
            <option value="html">HTML</option>
            <option value="rtf">RTF</option>
            <option value="bibtex">BibTeX</option>
            <option value="ris">RIS</option>
            <option value="json">CSL-JSON</option>
          </select>
        </label>
        <div className="button-group">
          <button
            className="button square"
            aria-label="下载参考列表"
            disabled={busy || !!error}
            onClick={save}
          >
            <DownloadSimpleIcon size={19} />
          </button>
          <button className="button primary" disabled={!data || busy} onClick={copy}>
            {copied ? <CheckIcon size={18} /> : <CopyIcon size={18} />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      </footer>
    </section>
  );
}
function authorsText(paper: Partial<Paper>) {
  return (paper.authors || [])
    .map((a) => (a.literal ? '@' + a.literal : `${a.family}, ${a.given}`))
    .join('; ');
}
function parseAuthors(value: string) {
  return value
    .split(/[;；\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      if (x.startsWith('@')) return { literal: x.slice(1).trim(), family: '', given: '' };
      const parts = x.split(',').map((s) => s.trim());
      return parts.length > 1
        ? { family: parts[0], given: parts.slice(1).join(', ') }
        : { family: x, given: '' };
    });
}
export function PaperForm({
  paper,
  workspaceId,
  isDemo = false,
  categoryIds,
  onSaved,
  onClose,
}: {
  paper?: Paper;
  workspaceId: string;
  isDemo?: boolean;
  categoryIds: string[];
  onSaved: (result: any) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState(paper || isDemo ? 'manual' : 'doi');
  const [identifier, setIdentifier] = useState('');
  const [draft, setDraft] = useState<Partial<Paper>>(
    paper || { title: '', authors: [], year: null, type: 'article-journal' },
  );
  const [authors, setAuthors] = useState(authorsText(paper || {}));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const field = (key: keyof Paper, value: unknown) =>
    setDraft((prev) => ({ ...prev, [key]: value }));
  async function resolve() {
    setBusy(true);
    setError('');
    try {
      const result = await api('/resolve', { identifier });
      setDraft(result);
      setAuthors(authorsText(result));
      setMode('manual');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      let result;
      if (mode === 'import') {
        if (!importFile) throw new Error('请选择 BibTeX、RIS 或 CSL-JSON 文件');
        result = await api('/import', { text: await importFile.text(), workspaceId, categoryIds });
      } else {
        const value = { ...draft, authors: parseAuthors(authors) };
        result = paper
          ? await api(
              '/papers/' + paper.id,
              { paper: value, expectedUpdatedAt: paper.updatedAt },
              'PATCH',
            )
          : await api('/papers', { paper: value, workspaceId, categoryIds });
      }
      onSaved(result);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const definition = itemDefinition(draft);
  const relevantFields = BIBLIO_FIELDS.filter((f) =>
    (definition.fields as readonly string[]).includes(f.key),
  );
  const updateMetric = (name: 'citations' | 'impactFactor' | 'jcr' | 'cas', values: any) => {
    const metrics = { citations: null, impactFactor: null, jcr: null, cas: null, ...draft.metrics };
    if (values.value === '' || values.value === null) metrics[name] = null;
    else
      metrics[name] = { ...metrics[name], ...values, updatedAt: new Date().toISOString() } as any;
    field('metrics', metrics);
  };
  return (
    <Modal title={paper ? '编辑文献信息' : '添加文献'} onClose={onClose} wide>
      <form onSubmit={save}>
        {!paper && (
          <div className="segmented">
            {(
              [
                ['doi', 'DOI / arXiv'],
                ['manual', '手动填写'],
                ['import', '导入文件'],
              ] as const
            ).map(([id, name]) => (
              <button
                type="button"
                key={id}
                className={mode === id ? 'active' : ''}
                onClick={() => {
                  setMode(id);
                  setError('');
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        {mode === 'doi' ? (
          <div className="doi-form">
            <label className="field">
              DOI 或 arXiv 编号
              <input
                autoFocus
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="10.… / 2312.12142"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    resolve();
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="button primary"
              disabled={!identifier.trim() || busy}
              onClick={resolve}
            >
              {busy ? <SpinnerGapIcon className="spin" /> : null}获取文献信息
            </button>
          </div>
        ) : mode === 'import' ? (
          <label className="drop-input">
            <UploadSimpleIcon size={30} />
            <strong>{importFile?.name || '选择文献文件'}</strong>
            <span>BibTeX、RIS、CSL-JSON</span>
            <input
              type="file"
              accept=".bib,.ris,.json"
              onChange={(e) => setImportFile(e.target.files?.[0] || null)}
            />
          </label>
        ) : (
          <div className="form-fields">
            <label className="field full">
              标题
              <input
                autoFocus
                required
                value={draft.title || ''}
                onChange={(e) => field('title', e.target.value)}
              />
            </label>
            <label className="field full">
              作者
              <input
                value={authors}
                onChange={(e) => setAuthors(e.target.value)}
                placeholder="姓, 名; @机构名称"
              />
            </label>
            <div className="field-row">
              <label className="field">
                年份
                <input
                  type="number"
                  min="1000"
                  max="2200"
                  value={draft.year ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      year: e.target.value ? Number(e.target.value) : null,
                      issuedDate: '',
                    }))
                  }
                />
              </label>
              <label className="field">
                文献类型
                <select
                  value={definition.id}
                  onChange={(e) => {
                    const selected = ITEM_TYPES.find((t) => t.id === e.target.value)!;
                    setDraft((prev) => ({ ...prev, itemType: selected.id, type: selected.csl }));
                  }}
                >
                  {TYPE_GROUPS.map((group) => (
                    <optgroup label={group} key={group}>
                      {ITEM_TYPES.filter((t) => t.group === group).map((t) => (
                        <option value={t.id} key={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            </div>
            <label className="field full">
              {definition.id === 'bookSection'
                ? '书名'
                : definition.id === 'webpage'
                  ? '网站 / 平台'
                  : definition.id === 'journalArticle'
                    ? '期刊'
                    : definition.id === 'conferencePaper'
                      ? '论文集 / 会议'
                      : '所属出版物 / 平台'}
              <input
                value={draft.containerTitle || ''}
                onChange={(e) => field('containerTitle', e.target.value)}
              />
            </label>
            <div className="field-row">
              <label className="field">
                DOI
                <input value={draft.doi || ''} onChange={(e) => field('doi', e.target.value)} />
              </label>
              <label className="field">
                引用键
                <input
                  value={draft.citekey || ''}
                  onChange={(e) => field('citekey', e.target.value)}
                  placeholder="自动生成"
                />
              </label>
            </div>
            {relevantFields.length > 0 && (
              <div className="field-row type-fields">
                {relevantFields.map((f) => (
                  <label className="field" key={f.key}>
                    {f.label}
                    <input
                      value={String(draft[f.key] || '')}
                      onChange={(e) => field(f.key, e.target.value)}
                    />
                  </label>
                ))}
              </div>
            )}
            {definition.fields.includes('recipient' as never) && (
              <label className="field">
                收件人
                <input
                  value={draft.recipient || ''}
                  onChange={(e) => field('recipient', e.target.value)}
                />
              </label>
            )}
            <details>
              <summary>更多出版字段</summary>
              <div className="field-row">
                <label className="field">
                  出版日期
                  <input
                    type="date"
                    value={draft.issuedDate || ''}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        issuedDate: e.target.value,
                        year: e.target.value ? Number(e.target.value.slice(0, 4)) : prev.year,
                      }))
                    }
                  />
                </label>
                <label className="field">
                  访问日期
                  <input
                    type="date"
                    value={draft.accessedDate || ''}
                    onChange={(e) => field('accessedDate', e.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                出版者 / 学校 / 机构
                <input
                  value={draft.publisher || ''}
                  onChange={(e) => field('publisher', e.target.value)}
                />
              </label>
              <label className="field">
                编者
                <input
                  value={authorsText({ authors: draft.editors })}
                  onChange={(e) => field('editors', parseAuthors(e.target.value))}
                />
              </label>
              <label className="field">
                译者
                <input
                  value={authorsText({ authors: draft.translators })}
                  onChange={(e) => field('translators', parseAuthors(e.target.value))}
                />
              </label>
              {!relevantFields.some((f) => f.key === 'publisherPlace') && (
                <label className="field">
                  出版地
                  <input
                    value={draft.publisherPlace || ''}
                    onChange={(e) => field('publisherPlace', e.target.value)}
                  />
                </label>
              )}
            </details>
            <details>
              <summary>更多字段与指标</summary>
              <label className="field">
                原文链接
                <input
                  type="url"
                  value={draft.url || ''}
                  onChange={(e) => field('url', e.target.value)}
                />
              </label>
              <div className="field-row">
                {(['volume', 'issue', 'pages'] as const).map((key, i) => (
                  <label className="field" key={key}>
                    {['卷', '期', '页码'][i]}
                    <input value={draft[key] || ''} onChange={(e) => field(key, e.target.value)} />
                  </label>
                ))}
              </div>
              {(['citations', 'impactFactor', 'jcr', 'cas'] as const).map((key, i) => {
                const metric = draft.metrics?.[key];
                return (
                  <div className="metric-edit" key={key}>
                    <label className="field">
                      {['被引次数', '影响因子', 'JCR 分区', '中科院分区'][i]}
                      {key === 'jcr' || key === 'cas' ? (
                        <select
                          value={metric?.value || ''}
                          onChange={(e) =>
                            updateMetric(key, {
                              value: e.target.value,
                              source: key === 'jcr' ? 'JCR' : '中科院分区表',
                              year: new Date().getFullYear() - 1,
                            })
                          }
                        >
                          <option value="">—</option>
                          {(key === 'jcr'
                            ? ['Q1', 'Q2', 'Q3', 'Q4']
                            : ['1区', '2区', '3区', '4区']
                          ).map((q) => (
                            <option key={q}>{q}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          min="0"
                          step={key === 'citations' ? '1' : '0.1'}
                          value={metric?.value ?? ''}
                          onChange={(e) =>
                            updateMetric(key, {
                              value: e.target.value === '' ? '' : Number(e.target.value),
                              source: metric?.source || '手动录入',
                              ...(key === 'impactFactor'
                                ? { year: new Date().getFullYear() - 1 }
                                : {}),
                            })
                          }
                        />
                      )}
                    </label>
                    <label className="field">
                      来源
                      <input
                        disabled={!metric}
                        value={metric?.source || ''}
                        onChange={(e) =>
                          updateMetric(key, { value: metric!.value, source: e.target.value })
                        }
                      />
                    </label>
                    <label className="field small-field">
                      年度
                      <input
                        type="number"
                        disabled={!metric}
                        value={metric?.year ?? ''}
                        onChange={(e) =>
                          updateMetric(key, { value: metric!.value, year: Number(e.target.value) })
                        }
                      />
                    </label>
                  </div>
                );
              })}
            </details>
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          <button className="button quiet" type="button" onClick={onClose}>
            取消
          </button>
          {mode !== 'doi' && (
            <button
              className="button primary"
              disabled={
                busy ||
                (mode === 'manual' && !draft.title?.trim()) ||
                (mode === 'import' && !importFile)
              }
            >
              {busy ? '保存中…' : mode === 'import' ? '导入' : '保存'}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  );
}
export function AssignDialog({
  library,
  workspaceId,
  ids,
  onSaved,
  onClose,
}: {
  library: Library;
  workspaceId: string;
  ids: string[];
  onSaved: (result: any) => void;
  onClose: () => void;
}) {
  const categories = library.categories.filter((c) => c.workspaceId === workspaceId);
  const membership = library.memberships.find(
    (m) => m.workspaceId === workspaceId && m.paperId === ids[0],
  );
  const [selected, setSelected] = useState(ids.length === 1 ? membership?.categoryIds || [] : []);
  const [error, setError] = useState('');
  return (
    <Modal title="设置分类" onClose={onClose}>
      <div className="category-checks">
        {categories.map((c) => (
          <label key={c.id}>
            <input
              type="checkbox"
              checked={selected.includes(c.id)}
              onChange={() =>
                setSelected((p) =>
                  p.includes(c.id) ? p.filter((id) => id !== c.id) : [...p, c.id],
                )
              }
            />
            {c.name}
          </label>
        ))}
        {!categories.length && <p className="muted">先在顶部新增分类。</p>}
      </div>
      <p className="muted micro">保存将替换所选文献的分类；不选择时归入“未分类”。</p>
      {error && <p className="error">{error}</p>}
      <footer>
        <button className="button quiet" onClick={onClose}>
          取消
        </button>
        <button
          className="button primary"
          onClick={async () => {
            try {
              const r = await api('/memberships', {
                workspaceId,
                paperIds: ids,
                categoryIds: selected,
              });
              onSaved(r);
              onClose();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          保存
        </button>
      </footer>
    </Modal>
  );
}
export function PaperDetail({
  paper,
  onClose,
  onEdit,
  onRefresh,
  notify,
}: {
  paper: Paper;
  onClose: () => void;
  onEdit: () => void;
  onRefresh: (result: any) => void;
  notify: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function attach(file: File) {
    const form = new FormData();
    form.append('file', file);
    try {
      onRefresh(await api('/attachments/' + paper.id, form));
      notify('附件已保存');
    } catch (e) {
      notify((e as Error).message);
    }
  }
  return (
    <Modal title="文献详情" onClose={onClose} detail>
      <div className="paper-detail">
        <div className="eyebrow">
          <ItemIcon paper={paper} size={16} />
          {itemDefinition(paper).label}
          {paper.year ? ` · ${paper.year}` : ''}
        </div>
        <h2>{paper.title}</h2>
        <div className="paper-detail-grid">
          <div className="paper-information">
            <dl className="bibliographic-fields">
              <dt>作者</dt>
              <dd>
                <div className="detail-author-list">
                  {paper.authors.map((a, i) => (
                    <span key={i}>{authorName(a)}</span>
                  ))}
                </div>
              </dd>
              <dt>{itemSource(paper).label}</dt>
              <dd>{itemSource(paper).value || '待补充'}</dd>
              <dt>出版信息</dt>
              <dd>
                {[
                  paper.year ? String(paper.year) : '',
                  paper.volume ? `卷 ${paper.volume}` : '',
                  paper.issue ? `期 ${paper.issue}` : '',
                  paper.pages ? `页 ${paper.pages}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || '待补充'}
              </dd>
              {paper.publisher && paper.publisher !== itemSource(paper).value && (
                <>
                  <dt>出版者</dt>
                  <dd>{paper.publisher}</dd>
                </>
              )}
              {BIBLIO_FIELDS.filter((f) => paper[f.key]).map((f) => (
                <Fragment key={f.key}>
                  <dt>{f.label}</dt>
                  <dd>{paper[f.key]}</dd>
                </Fragment>
              ))}
              {paper.editors.length > 0 && (
                <>
                  <dt>编者</dt>
                  <dd>{paper.editors.map(authorName).join('; ')}</dd>
                </>
              )}
              {paper.translators.length > 0 && (
                <>
                  <dt>译者</dt>
                  <dd>{paper.translators.map(authorName).join('; ')}</dd>
                </>
              )}
              {paper.issuedDate && (
                <>
                  <dt>出版日期</dt>
                  <dd>{paper.issuedDate}</dd>
                </>
              )}
              {paper.accessedDate && (
                <>
                  <dt>访问日期</dt>
                  <dd>{paper.accessedDate}</dd>
                </>
              )}
              {paper.recipient && (
                <>
                  <dt>收件人</dt>
                  <dd>{paper.recipient}</dd>
                </>
              )}
              <dt>DOI</dt>
              <dd>{paper.doi || '—'}</dd>
              <dt>引用键</dt>
              <dd>{paper.citekey}</dd>
            </dl>
            <div className="detail-actions">
              <button className="button" onClick={onEdit}>
                编辑信息
              </button>
              {paper.url && (
                <a className="button" href={paper.url} target="_blank" rel="noreferrer">
                  <ArrowSquareOutIcon size={16} />
                  原文
                </a>
              )}
              <button
                className="button quiet"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    onRefresh(await api('/metrics/' + paper.id, {}));
                    notify('被引量已更新');
                  } catch (e) {
                    notify((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <ArrowsClockwiseIcon size={16} className={busy ? 'spin' : ''} />
                更新被引
              </button>
              {paper.type === 'article-journal' && (
                <button
                  className="button quiet"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      onRefresh(await api('/journal-metrics/papers/' + paper.id, {}));
                      notify('期刊指标已更新');
                    } catch (e) {
                      notify((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  更新期刊指标
                </button>
              )}
            </div>
            <div className="detail-metrics">
              {(['citations', 'impactFactor', 'jcr', 'cas'] as const).map((key) => {
                const display = metricDisplay(paper, key);
                return (
                  <div className="detail-metric" key={key}>
                    <span>
                      {
                        {
                          citations: '被引次数',
                          impactFactor: '影响因子',
                          jcr: 'JCR 分区',
                          cas: '中科院分区',
                        }[key]
                      }
                    </span>
                    <strong title={display.hint}>{display.label}</strong>
                    {display.state !== 'not-applicable' && <small>{display.hint}</small>}
                  </div>
                );
              })}
            </div>
            {paper.journalMetrics && (
              <details>
                <summary>期刊指标来源与学科</summary>
                {paper.journalMetrics.values.map((value, index) => (
                  <p className="micro" key={index}>
                    {{ impactFactor: 'IF', jcr: 'JCR', cas: '中科院' }[value.metric]} ·{' '}
                    {value.value} · {value.year || '年度待确认'}
                    {value.scope === 'broad' ? ' · 大类' : value.scope === 'small' ? ' · 小类' : ''}
                    {value.category ? ' · ' + value.category : ''}
                    <span className="muted"> · {value.source || paper.journalMetrics!.source}</span>
                  </p>
                ))}
                {paper.journalLookup?.state === 'failed' && (
                  <p className="error">{paper.journalLookup.message}</p>
                )}
              </details>
            )}
            {paper.abstract && (
              <details>
                <summary>摘要</summary>
                <p className="abstract">{paper.abstract}</p>
              </details>
            )}
            <section className="attachments">
              <h4>附件</h4>
              {paper.attachments.map((file) => (
                <button
                  className="attachment-link"
                  key={file.id}
                  onClick={() =>
                    void openAttachment(file.id, file.name).catch((e) => notify(e.message))
                  }
                >
                  <PaperclipIcon size={16} />
                  {file.name}
                  <ArrowSquareOutIcon size={14} />
                </button>
              ))}
              <label className="button quiet file-label">
                <UploadSimpleIcon size={16} />
                添加附件
                <input
                  type="file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void attach(file);
                  }}
                />
              </label>
            </section>
          </div>
          <Suspense fallback={<p className="muted micro">正在载入笔记…</p>}>
            <NoteEditor key={paper.id} paper={paper} onRefresh={onRefresh} />
          </Suspense>
        </div>
      </div>
    </Modal>
  );
}
export function Settings({
  onClose,
  notify,
  onRestore,
}: {
  onClose: () => void;
  notify: (s: string) => void;
  onRestore: (result: any) => void;
}) {
  return (
    <Modal title="设置" onClose={onClose} wide>
      <div className="settings">
        <SyncSettings notify={notify} onRestore={onRestore} />
        <JournalSettings notify={notify} />
        <section>
          <h3>文献库</h3>
          <button
            className="button"
            onClick={async () => {
              try {
                onRestore(await api('/demo', {}));
                notify('示例空间已准备好，可从侧栏选择');
                onClose();
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            载入示例空间
          </button>
          <details className="data-location">
            <summary>数据存储位置</summary>
            <p className="path-text">{sessionInfo.dataDirectory}</p>
          </details>
          <div className="detail-actions">
            <button
              className="button"
              onClick={async () =>
                download(
                  JSON.stringify(await api('/backup'), null, 2),
                  'folio-library.json',
                  'application/json',
                )
              }
            >
              备份元数据
            </button>
            <label className="button file-label">
              恢复备份
              <input
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (!window.confirm('恢复会替换当前元数据，现有元数据会自动备份。继续？')) return;
                  try {
                    onRestore(await api('/restore', JSON.parse(await file.text())));
                    notify('备份已恢复');
                    onClose();
                  } catch (err) {
                    notify((err as Error).message);
                  }
                }}
              />
            </label>
          </div>
          <p className="micro muted">元数据备份不含附件文件；附件保存在当前浏览器中。</p>
          <details className="data-location">
            <summary>从旧版 Folio 迁移</summary>
            <p className="micro muted">
              选择旧版的 .folio-data 文件夹，导入文献、笔记与附件。原文件保留；Notion 需要重新授权。
            </p>
            <label className="button file-label">
              选择旧文献库文件夹
              <input
                type="file"
                multiple
                {...({ webkitdirectory: '' } as any)}
                onChange={async (e) => {
                  const files = Array.from(e.target.files || []);
                  if (!files.length) return;
                  try {
                    const result = await importLegacyDirectory(files);
                    onRestore(result);
                    notify(
                      result.missing
                        ? `文献已导入，${result.missing} 个附件文件未找到，请检查原文件夹`
                        : '旧版文献、笔记和附件已导入',
                    );
                  } catch (error) {
                    notify((error as Error).message);
                  }
                  e.target.value = '';
                }}
              />
            </label>
          </details>
        </section>
        <ConnectorSettings notify={notify} />
        <AgentSettings notify={notify} />
        <section className="about">
          <strong>folio</strong>
          <span>0.3.3 · MIT</span>
          <a href="https://citationstyles.org/" target="_blank" rel="noreferrer">
            CSL styles · CC BY-SA 3.0
          </a>
        </section>
      </div>
    </Modal>
  );
}
