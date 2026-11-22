// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { CredentialSetup } from '../src/CredentialSetup.tsx';
import { SyncSettings } from '../src/SyncSettings.tsx';
import { PROVIDER_SETUP, type SetupProvider } from '../core/provider-setup.ts';
import { api } from '../src/api.ts';
vi.mock('../extension/runtime/platform.ts', () => ({
  extensionAPI: () => (globalThis as any).browser,
}));
vi.mock('../src/api.ts', () => ({
  api: vi.fn(async (route: string) => {
    if (route === '/sync')
      return {
        config: {
          notion: { enabled: false, hasToken: false },
          obsidian: { enabled: false, hasToken: false },
        },
        jobs: [],
      };
    if (route === '/sync/notion/connection') return { oauthReady: false, attempt: 'idle' };
    throw Error('Unexpected request');
  }),
}));
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('navigator', { language: 'zh-CN' });
  vi.stubGlobal('browser', { permissions: { request: vi.fn(async () => true) } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
test.each(['easyscholar'] as SetupProvider[])(
  '%s 首先提供真实外部入口，点击后进入凭据步骤，验证前不误报连接成功',
  async (provider) => {
    const onConnect = vi.fn();
    const render = (value = '', busy = false) => (
      <CredentialSetup
        provider={provider}
        value={value}
        onChange={() => {}}
        onConnect={onConnect}
        busy={busy}
      />
    );
    await act(() => root.render(render()));
    const link = host.querySelector('a')!;
    expect(link.href).toBe(PROVIDER_SETUP[provider].url);
    expect(link.target).toBe('_blank');
    expect(link.className).toContain('primary');
    expect(host.querySelector('input')).toBeNull();
    // Suppress real navigation in the DOM test; the production anchor keeps its native default action.
    link.addEventListener('click', (event) => event.preventDefault());
    await act(() => link.click());
    expect(host.querySelectorAll('ol li')).toHaveLength(PROVIDER_SETUP[provider].steps.length);
    expect(host.querySelector('input')?.type).toBe('password');
    expect(host.textContent).toContain('打开配置页面不会自动完成连接');
    let submit = host.querySelector('button.button.primary') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await act(() => root.render(render('isolated-test-secret')));
    submit = host.querySelector('button.button.primary') as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    await act(() => submit.click());
    expect(onConnect).toHaveBeenCalledTimes(1);
    await act(() => root.render(render('isolated-test-secret', true)));
    expect((host.querySelector('button.button.primary') as HTMLButtonElement).disabled).toBe(true);
  },
);
test('已有密钥可直接跳过平台步骤，仍保留重新打开平台的入口', async () => {
  await act(() =>
    root.render(
      <CredentialSetup
        provider="easyscholar"
        value=""
        onChange={() => {}}
        onConnect={() => {}}
        busy={false}
      />,
    ),
  );
  const existing = [...host.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('我已有'),
  )!;
  await act(() => existing.click());
  expect(host.querySelector('input')).not.toBeNull();
  expect(host.querySelector('a')?.href).toBe(PROVIDER_SETUP.easyscholar.url);
});
test('Notion 仅提供账号 OAuth，不要求用户创建或粘贴令牌；项目未开通时明确提示', async () => {
  await act(async () => {
    root.render(<SyncSettings notify={() => {}} onRestore={() => {}} />);
  });
  const notion = [...host.querySelectorAll('button.provider-card')].find((b) =>
    b.textContent?.includes('Notion'),
  ) as HTMLButtonElement;
  await act(() => notion.click());
  const connect = host.querySelector('button.button.primary') as HTMLButtonElement;
  expect(connect.textContent).toContain('连接 Notion');
  expect(connect.disabled).toBe(false);
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect([...host.querySelectorAll('a')].some((a) => a.href.includes('profile/integrations'))).toBe(
    false,
  );
  await act(() => connect.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('你无需申请 Token');
});
test('Notion 窗口关闭后继续确认回调，收到完成状态才展示存储页面', async () => {
  vi.useFakeTimers();
  const previous = vi.mocked(api).getMockImplementation()!;
  let started = false,
    complete = false,
    confirmations = 0;
  const popup = {
    closed: false,
    location: { assign: vi.fn() },
    close: vi.fn(),
  };
  const opened = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  vi.mocked(api).mockImplementation(async (route) => {
    if (route === '/sync')
      return {
        config: {
          notion: { enabled: false, hasToken: complete },
          obsidian: { enabled: false, hasToken: false },
        },
        jobs: [],
      };
    if (route === '/sync/notion/connection') {
      if (started && confirmations++ > 0) complete = true;
      return { oauthReady: true, attempt: complete ? 'complete' : started ? 'pending' : 'idle' };
    }
    if (route === '/sync/notion/oauth/start') {
      started = true;
      popup.closed = true;
      return { url: 'https://api.notion.com/v1/oauth/authorize?state=isolated-test' };
    }
    if (route === '/sync/notion/pages')
      return { pages: [{ id: 'isolated-page', name: '研究文献' }], cursor: null };
    throw Error('Unexpected request');
  });
  try {
    await act(async () => root.render(<SyncSettings notify={() => {}} onRestore={() => {}} />));
    const notion = [...host.querySelectorAll('button.provider-card')].find((button) =>
      button.textContent?.includes('Notion'),
    ) as HTMLButtonElement;
    await act(() => notion.click());
    await act(() => (host.querySelector('button.button.primary') as HTMLButtonElement).click());
    expect(host.textContent).toContain('等待授权完成');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    expect(host.textContent).toContain('Notion 账号已授权');
    expect(host.textContent).toContain('研究文献');
    expect(popup.close).toHaveBeenCalledOnce();
  } finally {
    opened.mockRestore();
    vi.mocked(api).mockImplementation(previous);
    vi.useRealTimers();
  }
});
test.each([true, false])('点击中请求权限，等待决定后才开始 OAuth；允许=%s', async (granted) => {
  const previous = vi.mocked(api).getMockImplementation()!;
  let resolvePermission!: (allowed: boolean) => void;
  const decision = new Promise<boolean>((resolve) => {
    resolvePermission = resolve;
  });
  let clicking = false;
  const request = vi.fn(() => {
    expect(clicking).toBe(true);
    return decision;
  });
  vi.stubGlobal('browser', { permissions: { request } });
  const popup = { close: vi.fn(), location: { assign: vi.fn() } };
  const opened = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  const start = vi.fn();
  vi.mocked(api).mockImplementation(async (route, ...args) => {
    if (route === '/sync/notion/connection') return { oauthReady: true, attempt: 'idle' };
    if (route === '/sync/notion/oauth/start') {
      start();
      return {
        url: 'https://api.notion.com/v1/oauth/authorize?state=test',
        expiresAt: Date.now() + 600_000,
      };
    }
    return previous(route, ...args);
  });
  try {
    await act(async () => root.render(<SyncSettings notify={() => {}} onRestore={() => {}} />));
    await act(() => (host.querySelector('.provider-card') as HTMLButtonElement).click());
    await act(() => {
      clicking = true;
      (host.querySelector('button.button.primary') as HTMLButtonElement).click();
      clicking = false;
    });
    expect(request).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
    await act(async () => resolvePermission(granted));
    if (granted) {
      expect(start).toHaveBeenCalledOnce();
      expect(popup.location.assign).toHaveBeenCalledOnce();
      expect(host.textContent).toContain('等待授权完成');
    } else {
      expect(start).not.toHaveBeenCalled();
      expect(popup.close).toHaveBeenCalledOnce();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('未允许站点访问');
      expect((host.querySelector('button.button.primary') as HTMLButtonElement).disabled).toBe(
        false,
      );
    }
  } finally {
    opened.mockRestore();
    vi.mocked(api).mockImplementation(previous);
  }
});

test('English browser shows English credential onboarding', async () => {
  vi.stubGlobal('navigator', { language: 'en-US' });
  await act(() =>
    root.render(
      <CredentialSetup
        provider="easyscholar"
        value=""
        onChange={() => {}}
        onConnect={() => {}}
        busy={false}
      />,
    ),
  );
  expect(host.textContent).toContain('Get an API key');
  expect(host.textContent).toContain('I have a key');
});
