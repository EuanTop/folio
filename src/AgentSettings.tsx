import { useEffect, useState } from 'react';
import { text } from '../core/locale.ts';
import type { Workspace } from '../core/model.ts';
import { extensionAPI } from '../extension/runtime/platform.ts';
import { api } from './api.ts';

interface AgentStatus {
  enabled: boolean;
  workspaceId: string;
  installationId: string;
  connected: boolean;
  needsReload: boolean;
  message: string;
}
export function AgentSettings({ notify }: { notify: (text: string) => void }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selected, setSelected] = useState('');
  const [state, setState] = useState<AgentStatus>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const runtime = extensionAPI()?.runtime;
    if (!runtime?.id) {
      setError(
        text('请在 Folio 浏览器扩展中打开设置。', 'Open Settings in the Folio browser extension.'),
      );
      return;
    }
    const refresh = async (first: boolean) => {
      try {
        const next = (await runtime.sendMessage({ type: 'folio-agent-status' })) as AgentStatus;
        if (active && next) {
          setState(next);
          if (first || next.enabled) setSelected(next.workspaceId);
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    };
    void api('/connector/library')
      .then((data) => {
        if (active) setWorkspaces(data.workspaces);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    void refresh(true);
    const timer = setInterval(() => void refresh(false), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  async function configure(enabled: boolean) {
    const browser = extensionAPI();
    setBusy(true);
    setError('');
    try {
      if (
        enabled &&
        !state?.enabled &&
        !(await browser.permissions.request({ permissions: ['nativeMessaging'] }))
      )
        throw Error(text('未授予本机通信权限。', 'Native Messaging permission was not granted.'));
      const next = (await browser.runtime.sendMessage({
        type: 'folio-agent-configure',
        choice: { workspaceId: selected, enabled },
      })) as AgentStatus;
      setState(next);
      notify(
        enabled
          ? text('已保存工作空间授权。', 'Workspace access saved.')
          : text('本机 Agent 已停用。', 'Local agent access disabled.'),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h3>{text('本机 Agent', 'Local agent')}</h3>
      <p className="micro muted">
        {text(
          '允许本机 Agent 读取所选空间的条目、笔记及附件清单，并导入文献、分类和引用依据。已在多个空间共享的文献会同步显示新增笔记和附件。',
          'Allow a local agent to read references, notes and attachment details in one workspace, and to import references, categories and evidence. Notes and attachments on shared references are visible in all their workspaces.',
        )}
      </p>
      <label>
        {text('授权工作空间', 'Authorized workspace')}
        <select
          value={selected}
          disabled={busy || state?.enabled}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">{text('选择工作空间', 'Choose a workspace')}</option>
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </label>
      <button
        className="button"
        disabled={!state || busy || !selected}
        onClick={() => void configure(!state?.enabled)}
      >
        {state?.enabled
          ? text('停用 Agent 访问', 'Disable agent access')
          : text('启用 Agent 访问', 'Enable agent access')}
      </button>
      {state?.enabled && state.needsReload && (
        <button className="button quiet" onClick={() => extensionAPI().runtime.reload()}>
          {text('重新加载 Folio 扩展', 'Reload Folio extension')}
        </button>
      )}
      {state?.enabled && !state.connected && !state.needsReload && (
        <button className="button quiet" disabled={busy} onClick={() => void configure(true)}>
          {text('重新连接', 'Reconnect')}
        </button>
      )}
      {state?.enabled && (
        <p role="status" className="micro">
          {state.connected
            ? text('已连接本机桥接。', 'Connected to the local bridge.')
            : state.needsReload
              ? text(
                  '浏览器已授权。请重新加载一次 Folio，让新的后台进程取得本机通信接口。',
                  'Permission granted. Reload Folio once to make Native Messaging available to its new background worker.',
                )
              : text('等待本机桥接。', 'Waiting for the local bridge.')}{' '}
          {state.message}
          {/native messaging host not found/i.test(state.message) &&
            text(
              ' 请检查此浏览器的本机主机注册，安装后点击“重新连接”。',
              ' Check the native host registration for this browser, then reconnect.',
            )}
        </p>
      )}
      {state?.enabled && (
        <p className="micro muted">
          {text('安装 ID', 'Installation ID')} <code>{state.installationId}</code>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
