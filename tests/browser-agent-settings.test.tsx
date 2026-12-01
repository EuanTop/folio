// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AgentSettings } from '../src/AgentSettings.tsx';
import { api } from '../src/api.ts';

vi.mock('../extension/runtime/platform.ts', () => ({
  extensionAPI: () => (globalThis as any).browser,
}));
vi.mock('../src/api.ts', () => ({ api: vi.fn() }));

let host: HTMLDivElement, root: Root;
let state: any, requestPermission: ReturnType<typeof vi.fn>, reload: ReturnType<typeof vi.fn>, send: ReturnType<typeof vi.fn>;
const id = '7de4fc75-9f1e-4aa4-b138-7c64b59bfe05';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('navigator', { language: 'en-US' });
  state = { enabled: true, connected: false, workspaceId: 'w', installationId: id, needsReload: true, message: '' };
  requestPermission = vi.fn(async () => true);
  reload = vi.fn();
  send = vi.fn(async (message: any) => {
    if (message.type === 'folio-agent-status') return state;
    if (message.type === 'folio-agent-configure') {
      state = { ...state, ...message.choice, connected: true, needsReload: false };
      return state;
    }
    throw Error('Unexpected message');
  });
  vi.stubGlobal('browser', {
    runtime: { id: 'fixture-extension', sendMessage: send, reload },
    permissions: { request: requestPermission },
  });
  vi.mocked(api).mockResolvedValue({ workspaces: [{ id: 'w', name: 'Fixture workspace', color: 'blue', createdAt: '2026' }] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')]
  .find((b) => b.textContent?.includes(name));

test('授权已保存但原生接口不可用时明确提供重新加载', async () => {
  await act(async () => root.render(<AgentSettings notify={() => {}} />));
  const reloadButton = button('Reload Folio extension');
  expect(reloadButton).toBeDefined();
  expect(button('Reconnect')).toBeUndefined();
  expect(host.querySelector('select')?.disabled).toBe(true);
  await act(() => reloadButton!.click());
  expect(reload).toHaveBeenCalledOnce();
});

test('主机不存在时提示注册，重新连接不重复请求已授予权限', async () => {
  state = { ...state, needsReload: false, message: 'Specified native messaging host not found.' };
  await act(async () => root.render(<AgentSettings notify={() => {}} />));
  expect(host.textContent).toContain('Check the native host registration');
  await act(async () => button('Reconnect')!.click());
  expect(requestPermission).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledWith({ type: 'folio-agent-configure', choice: { workspaceId: 'w', enabled: true } });
});

test('首次启用拒绝权限时不保存授权', async () => {
  state = { ...state, enabled: false, workspaceId: '', needsReload: false };
  requestPermission.mockResolvedValue(false);
  await act(async () => root.render(<AgentSettings notify={() => {}} />));
  const select = host.querySelector('select')!;
  await act(() => {
    select.value = 'w';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => button('Enable agent access')!.click());
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(send.mock.calls.some(([message]) => message.type === 'folio-agent-configure')).toBe(false);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('permission was not granted');
});
