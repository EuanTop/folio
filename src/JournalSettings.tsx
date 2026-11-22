import { text } from '../core/locale.ts';
import { useEffect, useState } from 'react';
import {
  CheckCircleIcon,
  KeyIcon,
  UploadSimpleIcon,
  ArrowsClockwiseIcon,
} from '@phosphor-icons/react';
import { api } from './api.ts';
import { CredentialSetup } from './CredentialSetup.tsx';
export function JournalSettings({ notify }: { notify: (text: string) => void }) {
  const [status, setStatus] = useState<any>(null),
    [mode, setMode] = useState<'online' | 'local' | null>(null),
    [key, setKey] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [file, setFile] = useState<{ text: string; source: string } | null>(null),
    [year, setYear] = useState(''),
    [preview, setPreview] = useState<any>(null);
  const load = async () => {
    const next = await api('/journal-metrics');
    setStatus(next);
    return next;
  };
  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (status?.job.state !== 'running') return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api('/journal-metrics');
        if (!stopped) {
          setStatus(next);
          if (next.job.state === 'running') timer = setTimeout(() => void poll(), 1500);
        }
      } catch (e) {
        if (!stopped) setError((e as Error).message);
      }
    };
    timer = setTimeout(() => void poll(), 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [status?.job.state]);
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
  const body = () => ({ ...file, ...(year ? { year: Number(year) } : {}) });
  const later = () => setTimeout(() => void load().catch((e) => setError(e.message)), 500);
  return (
    <section className="journal-settings">
      <h3>{text('期刊指标', 'Journal metrics')}</h3>
      <div className="provider-cards">
        <button
          className={'provider-card ' + (mode === 'online' ? 'selected' : '')}
          onClick={() => {
            setMode(mode === 'online' ? null : 'online');
            setError('');
          }}
        >
          <div className="provider-title">
            <KeyIcon size={21} />
            <strong>easyScholar</strong>
            {status?.connected && <CheckCircleIcon className="connected-icon" size={17} />}
          </div>
          <span>
            {status?.connected
              ? text('已连接 · 自动补齐', 'Connected · Automatic updates')
              : text('设置连接 · 获取密钥', 'Set up connection · Get an API key')}
          </span>
        </button>
        <button
          className={'provider-card ' + (mode === 'local' ? 'selected' : '')}
          onClick={() => {
            setMode(mode === 'local' ? null : 'local');
            setError('');
          }}
        >
          <div className="provider-title">
            <UploadSimpleIcon size={21} />
            <strong>{text('本地指标表', 'Local metrics table')}</strong>
          </div>
          <span>
            {status?.localCount
              ? text(`${status.localCount} 种期刊`, `Journals: ${status.localCount}`)
              : text('导入 CSV / JSON', 'Import CSV / JSON')}
          </span>
        </button>
      </div>
      {mode === 'online' && (
        <div className="connection-wizard">
          {status?.connected ? (
            <div className="connected-location">
              <CheckCircleIcon size={20} />
              <span>{text('easyScholar 已连接', 'easyScholar connected')}</span>
              <button
                className="text-button"
                disabled={busy || status.job.state === 'running'}
                onClick={() =>
                  void run(async () => {
                    setStatus(await api('/journal-metrics/disconnect', {}));
                    notify(
                      text(
                        '连接已断开，已有指标保留',
                        'Disconnected. Existing metrics were retained.',
                      ),
                    );
                  })
                }
              >
                {text('断开', 'Disconnect')}
              </button>
            </div>
          ) : (
            <CredentialSetup
              provider="easyscholar"
              value={key}
              onChange={setKey}
              busy={busy}
              onConnect={() =>
                void run(async () => {
                  setStatus(await api('/journal-metrics/connect', { secretKey: key }));
                  setKey('');
                  notify(
                    text(
                      '已连接，正在后台补齐期刊指标',
                      'Connected. Journal metrics are updating in the background.',
                    ),
                  );
                  later();
                })
              }
            />
          )}
        </div>
      )}
      {mode === 'local' && (
        <div className="connection-wizard">
          <label className="button file-label">
            <UploadSimpleIcon size={16} />
            {text('选择指标表', 'Select a metrics file')}
            <input
              type="file"
              accept=".csv,.json,.tsv"
              disabled={busy}
              onChange={(e) => {
                const selected = e.target.files?.[0];
                e.target.value = '';
                if (!selected) return;
                setPreview(null);
                setFile(null);
                void run(async () => {
                  if (selected.size > 20_000_000)
                    throw Error(
                      text('指标表最大 20 MB', 'The metrics file must be 20 MB or smaller.'),
                    );
                  const next = { text: await selected.text(), source: selected.name };
                  setFile(next);
                  setYear('');
                  setPreview(await api('/journal-metrics/preview', next));
                });
              }}
            />
          </label>
          {file && (
            <>
              <p className="micro">
                {file.source}
                {preview ? text(` · ${preview.count} 条记录`, ` · Records: ${preview.count}`) : ''}
              </p>
              <details className="data-location">
                <summary>{text('补充指标年度', 'Supply a metrics year')}</summary>
                <label className="field">
                  {text(
                    '仅用于表内未注明年度的值',
                    'Applies only to values with no year in the source',
                  )}
                  <input
                    type="number"
                    min="1900"
                    max="2200"
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    placeholder={text('以数据源注明年度为准', 'Use the year stated in the source')}
                  />
                </label>
              </details>
              {preview && (
                <>
                  <p className="micro muted">
                    {preview.years.length
                      ? text(
                          `已识别年度：${preview.years.join('、')}`,
                          `Detected years: ${preview.years.join(', ')}`,
                        )
                      : text(
                          '年度未注明，将保留待确认标记',
                          'Unknown years will remain unconfirmed',
                        )}
                  </p>
                  <button
                    className="button primary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        setStatus(await api('/journal-metrics/import', body()));
                        setFile(null);
                        setPreview(null);
                        notify(
                          text(
                            '指标表已导入，正在匹配文献',
                            'Metrics imported. Matching references now.',
                          ),
                        );
                        later();
                      })
                    }
                  >
                    {text('导入并补齐', 'Import and match')}
                  </button>
                </>
              )}
            </>
          )}
          <p className="micro muted">
            {text(
              '自动识别常见 IF、JCR、中科院分区列名，优先按 ISSN 匹配。',
              'Recognizes common IF, JCR, and CAS column names and matches by ISSN first.',
            )}
          </p>
        </div>
      )}
      {(status?.connected || status?.localCount > 0) && (
        <div className="detail-actions">
          <button
            className="button quiet"
            disabled={busy || status.job.state === 'running'}
            onClick={() =>
              void run(async () => {
                setStatus(await api('/journal-metrics/refresh', {}));
                later();
              })
            }
          >
            <ArrowsClockwiseIcon
              size={16}
              className={status.job.state === 'running' ? 'spin' : ''}
            />
            {status.job.state === 'running'
              ? text(
                  `补齐中 ${status.job.updated + status.job.failed}/${status.job.total}`,
                  `Updating ${status.job.updated + status.job.failed}/${status.job.total}`,
                )
              : text('更新期刊指标', 'Update journal metrics')}
          </button>
          {status.job.state === 'done' && (
            <span className="micro muted">
              {text(`已更新 ${status.job.updated} 篇`, `Updated: ${status.job.updated}`)}
              {status.job.failed
                ? text(` · ${status.job.failed} 篇未完成`, ` · Incomplete: ${status.job.failed}`)
                : ''}
            </span>
          )}
        </div>
      )}
      {status?.job.failed > 0 && <p className="micro muted">{status.job.message}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
