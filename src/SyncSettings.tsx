import { text } from '../core/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { ArrowSquareOutIcon, CheckCircleIcon, CloudArrowUpIcon } from '@phosphor-icons/react';
import { api } from './api.ts';
import { NOTION_OAUTH_BROKER } from '../core/notion-oauth-config.ts';
import { requestNotionPermissions } from '../extension/runtime/broker.ts';
type Provider = 'notion';
export function SyncSettings({
  notify,
  onRestore,
}: {
  notify: (s: string) => void;
  onRestore: (v: any) => void;
}) {
  const [status, setStatus] = useState<any>(null),
    [provider, setProvider] = useState<Provider | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [conflict, setConflict] = useState<any>(null);
  const [oauth, setOAuth] = useState<boolean | null>(null),
    [waiting, setWaiting] = useState(false),
    [pages, setPages] = useState<{ id: string; name: string }[]>([]),
    [pageCursor, setPageCursor] = useState<string | null>(null),
    [query, setQuery] = useState(''),
    [selectedPage, setSelectedPage] = useState('');
  const authWindow = useRef<Window | null>(null);
  const [authProgress, setAuthProgress] = useState<{
    stage?: string;
    message?: string;
    expiresAt?: number;
  }>({});
  const [diagnostic, setDiagnostic] = useState<{ state: string; message: string } | null>(null);
  const load = async () => {
    const data = await api('/sync');
    setStatus(data);
    return data;
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
    api('/sync/notion/connection')
      .then(async (v) => {
        setOAuth(v.oauthReady);
        setAuthProgress(v);
        if (v.attempt === 'pending') setWaiting(true);
        if (v.attempt === 'failed')
          setError(
            v.message ||
              text(
                '上次授权未完成，请重新连接。',
                'Authorization did not finish. Please reconnect.',
              ),
          );
        if (v.attempt === 'complete') {
          await load();
          await findPages('');
        }
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    setError(
      provider === 'notion' && authProgress.stage === 'failed'
        ? authProgress.message ||
            text('上次授权未完成，请重新连接。', 'Authorization did not finish. Please reconnect.')
        : '',
    );
    setConflict(null);
    if (provider === 'notion' && status?.config.notion.hasToken) void findPages('');
  }, [provider]);
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = authProgress.expiresAt || Date.now() + 600_000;
    const poll = async () => {
      if (stopped) return;
      if (Date.now() >= deadline) {
        setWaiting(false);
        setError(
          text(
            '授权尚未完成，请重新连接 Notion。',
            'Authorization is incomplete. Reconnect Notion.',
          ),
        );
        return;
      }
      try {
        const info = await api('/sync/notion/connection');
        if (stopped) return;
        setOAuth(info.oauthReady);
        setAuthProgress(info);
        if (!info.oauthReady) {
          setWaiting(false);
          setError(
            text(
              'Notion 账号连接尚未开通，需要项目方完成配置。',
              'Notion account connection is not configured for this installation.',
            ),
          );
          return;
        }
        if (info.attempt === 'failed') {
          setWaiting(false);
          setError(
            info.message ||
              text(
                '授权未完成或已过期，请重新连接。',
                'Authorization did not finish or has expired. Please reconnect.',
              ),
          );
          return;
        }
        if (info.attempt === 'complete') {
          setWaiting(false);
          authWindow.current?.close();
          await load();
          await findPages('');
          return;
        }
      } catch (e) {
        if (stopped) return;
        setWaiting(false);
        setError((e as Error).message);
        return;
      }
      // A closed popup can mean Notion has finished. The callback and its
      // confirmation can arrive later, so only backend status or the deadline
      // ends polling. The user can explicitly cancel waiting at any time.
      if (!stopped) timer = setTimeout(() => void poll(), 1500);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting]);
  async function findPages(search: string, append = false) {
    setBusy(true);
    setError('');
    try {
      const result = await api('/sync/notion/pages', {
        query: search,
        ...(append && pageCursor ? { cursor: pageCursor } : {}),
      });
      setPages((p) => (append ? [...p, ...result.pages] : result.pages));
      setPageCursor(result.cursor);
      if (!append) setSelectedPage('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function authorize() {
    if (busy || waiting) return;
    if (!oauth) {
      setError(
        text(
          'Notion 账号连接尚未开通，需要项目方注册并发布授权服务。你无需申请 Token。',
          'Notion account connection is unavailable in this installation. You do not need to obtain a token.',
        ),
      );
      return;
    }
    setBusy(true);
    setError('');
    let popup: Window | null = null;
    try {
      // Both browser UI calls must stay in the original click's call stack.
      const permission = requestNotionPermissions();
      popup = window.open('about:blank', 'folio-notion', 'width=720,height=780');
      authWindow.current = popup;
      await permission;
      if (!popup)
        throw Error(
          text(
            '请允许 Folio 打开 Notion 授权窗口后重试',
            'Allow Folio to open the Notion authorization window, then retry.',
          ),
        );
      const result = await api('/sync/notion/oauth/start', {});
      setAuthProgress({
        stage: 'waiting',
        message: text('等待你在 Notion 完成授权…', 'Waiting for authorization in Notion…'),
        expiresAt: result.expiresAt,
      });
      popup.location.assign(result.url);
      setWaiting(true);
    } catch (e) {
      popup?.close();
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function sync(p: Provider, direction = 'sync') {
    await run(async () => {
      const result = await api('/sync/run/' + p, {
        direction,
        ...(direction === 'sync' ? {} : { expectedRemoteHash: conflict?.remoteHash ?? '' }),
      });
      if (result.conflict) {
        setProvider(p);
        setConflict(result.conflict);
      } else {
        setConflict(null);
        onRestore({ library: await api('/library') });
        notify(
          result.job.warnings.length
            ? text('同步完成，请查看提醒', 'Sync completed. Review the warnings.')
            : text('同步完成', 'Sync complete'),
        );
      }
      await load();
    });
  }
  if (!status)
    return (
      <section>
        <h3>{text('同步存储', 'Sync')}</h3>
        <p className={error ? 'error' : 'muted'}>
          {error || text('正在读取连接…', 'Loading connection…')}
        </p>
      </section>
    );
  const cfg = provider ? status.config[provider] : null;
  const job = provider ? status.jobs.find((j: any) => j.provider === provider) : null;
  return (
    <section className="sync-settings">
      <h3>{text('同步存储', 'Sync')}</h3>
      <div className="provider-cards">
        {(['notion'] as const).map((p) => {
          const c = status.config[p];
          return (
            <button
              key={p}
              className={'provider-card ' + (provider === p ? 'selected' : '')}
              onClick={() => setProvider(p)}
            >
              <div className="provider-title">
                <CloudArrowUpIcon size={21} />
                <strong>Notion</strong>
                {c.enabled && <CheckCircleIcon className="connected-icon" size={17} />}
              </div>
              <span>
                {c.enabled
                  ? c.parentPageName || text('已连接', 'Connected')
                  : text('设置连接', 'Set up connection')}
              </span>
            </button>
          );
        })}
      </div>
      {provider && (
        <div className="connection-wizard">
          <header>
            <strong>Notion</strong>
            <button
              className="text-button"
              onClick={() => {
                setProvider(null);
                setConflict(null);
                setError('');
              }}
            >
              {text('收起', 'Collapse')}
            </button>
          </header>
          {cfg.enabled ? (
            <>
              <div className="connected-location">
                <CheckCircleIcon size={20} />
                <span>{cfg.parentPageName || text('已连接页面', 'Connected page')}</span>
                <button
                  className="text-button"
                  onClick={() =>
                    run(async () => {
                      setStatus(await api('/sync/config/' + provider, { enabled: false }));
                      if (provider === 'notion') await findPages('');
                    })
                  }
                >
                  {text('更换位置', 'Change location')}
                </button>
              </div>
              <label className="sync-auto">
                <input
                  type="checkbox"
                  checked={cfg.auto}
                  disabled={busy}
                  onChange={(e) =>
                    run(async () =>
                      setStatus(await api('/sync/config/' + provider, { auto: e.target.checked })),
                    )
                  }
                />{' '}
                {text('自动同步', 'Automatic sync')}
              </label>
              <div className="detail-actions">
                <button className="button primary" disabled={busy} onClick={() => sync(provider)}>
                  {busy ? text('同步中…', 'Syncing…') : text('立即同步', 'Sync now')}
                </button>
                <button
                  className="button quiet"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      setStatus(await api('/sync/disconnect/' + provider, {}));
                      notify(
                        text('连接已断开，远端数据保留', 'Disconnected. Remote data was retained.'),
                      );
                    })
                  }
                >
                  {text('断开连接', 'Disconnect')}
                </button>
              </div>
            </>
          ) : provider === 'notion' ? (
            <>
              {!cfg.hasToken && (
                <div className="connection-step">
                  <span className="step-index">1</span>
                  <div>
                    <h4>{text('连接 Notion 账号', 'Connect your Notion account')}</h4>
                    <p>
                      {text(
                        '如浏览器提示站点访问，请先允许；随后在 Notion 中选择可访问的页面。',
                        'Allow browser access if prompted, then select the pages to share in Notion.',
                      )}
                    </p>
                    <button
                      className="button primary"
                      disabled={busy || waiting}
                      onClick={authorize}
                    >
                      <ArrowSquareOutIcon size={16} />
                      {waiting
                        ? text('等待授权完成…', 'Waiting for authorization…')
                        : text('连接 Notion', 'Connect Notion')}
                    </button>
                    {oauth === false && (
                      <p className="micro muted">
                        {text(
                          '账号连接服务尚未开通，需由 Folio 项目方完成配置。',
                          'The service for connecting accounts is not configured.',
                        )}
                      </p>
                    )}
                    {waiting && (
                      <p className="micro muted" role="status" aria-live="polite">
                        {authProgress.message ||
                          text('正在确认 Notion 授权结果…', 'Checking Notion authorization…')}
                      </p>
                    )}
                    {waiting && (
                      <button
                        className="text-button"
                        onClick={() => {
                          setWaiting(false);
                          authWindow.current?.close();
                          void api('/sync/notion/oauth/cancel', {}).catch((e) =>
                            setError(e.message),
                          );
                        }}
                      >
                        {text('取消等待', 'Stop waiting')}
                      </button>
                    )}
                  </div>
                </div>
              )}
              {cfg.hasToken && (
                <div className="connected-location">
                  <CheckCircleIcon size={18} />
                  <span>{text('Notion 账号已授权', 'Notion account authorized')}</span>
                  <button className="text-button" disabled={busy || waiting} onClick={authorize}>
                    {text('重新授权', 'Reauthorize')}
                  </button>
                </div>
              )}
              {(cfg.hasToken || pages.length > 0) && (
                <div className="connection-step">
                  <span className="step-index">2</span>
                  <div>
                    <h4>{text('选择存储页面', 'Choose a storage page')}</h4>
                    <form
                      className="page-search"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void findPages(query);
                      }}
                    >
                      <input
                        aria-label={text('搜索 Notion 页面', 'Search Notion pages')}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={text('搜索已授权页面', 'Search authorized pages')}
                      />
                      <button className="button" disabled={busy}>
                        {text('搜索', 'Search')}
                      </button>
                    </form>
                    <div className="page-options">
                      {pages.map((page) => (
                        <label key={page.id}>
                          <input
                            type="radio"
                            name="notion-page"
                            checked={selectedPage === page.id}
                            onChange={() => setSelectedPage(page.id)}
                          />
                          {page.name}
                        </label>
                      ))}
                      {!pages.length && !busy && (
                        <p className="muted micro">
                          {text(
                            '没有可访问页面。请在 Notion 中授权一个页面后刷新。',
                            'No accessible pages. Share a page with Folio in Notion, then refresh.',
                          )}
                        </p>
                      )}
                    </div>
                    {pageCursor && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => findPages(query, true)}
                      >
                        {text('更多页面', 'More pages')}
                      </button>
                    )}
                    <button
                      className="button primary"
                      disabled={busy || !selectedPage}
                      onClick={() =>
                        run(async () => {
                          setStatus(
                            await api('/sync/notion/select-page', { pageId: selectedPage }),
                          );
                          notify(text('存储页面已连接', 'Storage page connected'));
                        })
                      }
                    >
                      {text('使用此页面', 'Use this page')}
                    </button>
                  </div>
                </div>
              )}
              <p className="micro muted">
                {text(
                  '保存文献、指标、笔记和恢复快照；PDF 文件仍需单独备份。',
                  'Syncs references, metrics, notes, and recovery snapshots. Back up PDF attachments separately.',
                )}
              </p>
            </>
          ) : null}
          {job && (
            <div className="sync-job micro muted" aria-live="polite">
              {
                (
                  {
                    running: text('同步中', 'Syncing'),
                    done: text('已同步', 'Synced'),
                    failed: text('同步失败', 'Sync failed'),
                    conflict: text('待解决冲突', 'Conflict to resolve'),
                  } as any
                )[job.status]
              }{' '}
              · {new Date(job.finishedAt || job.startedAt).toLocaleString()}
              {job.error && <p className="error">{job.error}</p>}
              {job.warnings?.length > 0 && (
                <details>
                  <summary>
                    {text(`${job.warnings.length} 项提醒`, `Warnings: ${job.warnings.length}`)}
                  </summary>
                  {job.warnings.map((w: string, i: number) => (
                    <p key={i}>{w}</p>
                  ))}
                </details>
              )}
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {provider === 'notion' && error && (
        <div className="detail-actions">
          <button
            className="button quiet"
            disabled={busy}
            onClick={() =>
              run(async () => {
                setDiagnostic(null);
                setDiagnostic(await api('/sync/notion/diagnostics'));
              })
            }
          >
            {text('检查连接', 'Check connection')}
          </button>
          <a
            className="text-button"
            href={NOTION_OAUTH_BROKER + '/metadata'}
            target="_blank"
            rel="noreferrer"
          >
            {text('在浏览器检查服务', 'Check the service in your browser')}
          </a>
        </div>
      )}
      {diagnostic && (
        <p className={diagnostic.state === 'ready' ? 'micro muted' : 'error'} role="status">
          {diagnostic.message}
        </p>
      )}
      {conflict && provider && (
        <div className="sync-conflict">
          <strong>{text('两边存在不同内容', 'The local and remote libraries differ')}</strong>
          <p>
            {text(
              `本地 ${conflict.localPapers} 篇，远端 ${conflict.remotePapers} 篇。恢复前会备份本地数据。`,
              `Local references: ${conflict.localPapers}. Remote references: ${conflict.remotePapers}. Folio backs up local data before restoring.`,
            )}
          </p>
          <button
            className="button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  text(
                    '使用本地文献库作为远端最新版本？',
                    'Replace the remote library with the local version?',
                  ),
                )
              )
                void sync(provider, 'push');
            }}
          >
            {text('使用本地版本', 'Use local version')}
          </button>
          <button
            className="button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  text(
                    '使用远端快照替换本地元数据？',
                    'Replace local metadata with the remote snapshot?',
                  ),
                )
              )
                void sync(provider, 'pull');
            }}
          >
            {text('恢复远端版本', 'Restore remote version')}
          </button>
        </div>
      )}
    </section>
  );
}
