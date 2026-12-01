import { text } from '../../core/locale.ts';
import { extractReference } from '../extract.ts';
import { appURL, type AppRoute } from '../connection.ts';
import { createAgentBridge } from '../runtime/agent-bridge.ts';
import { runtimeAPI, resumeTasks, store } from '../runtime/api.ts';
import { migratePending } from '../runtime/migration.ts';
export default defineBackground(() => {
  const agent = createAgentBridge(store);
  const resumeAgent = () => {
    void agent.resume().catch(() => {});
  };
  browser.permissions.onRemoved.addListener(({ permissions }) => {
    if (permissions?.includes('nativeMessaging')) void agent.permissionRemoved().catch(() => {});
  });
  async function openApp(route: AppRoute = 'library') {
    const url = appURL(() => browser.runtime.getURL('/app.html'), route);
    let tabs: any[] = [];
    try {
      tabs = await browser.tabs.query({ url: browser.runtime.getURL('/app.html') + '*' });
    } catch {}
    const tab = tabs.find((t) => t.id);
    let openedId: number | undefined;
    if (tab) {
      openedId = tab.id;
      await browser.tabs.update(tab.id, { active: true, ...(tab.url !== url ? { url } : {}) });
      if (tab.windowId) await browser.windows.update(tab.windowId, { focused: true });
    } else openedId = (await browser.tabs.create({ url })).id;
    return { opened: true, tabId: openedId };
  }
  async function registerMenus() {
    await browser.contextMenus.removeAll();
    browser.contextMenus.create({
      id: 'folio-library',
      title: text('打开 Folio 文献库', 'Open Folio Library'),
      contexts: ['action', 'page', 'selection', 'link'],
    });
    browser.contextMenus.create({
      id: 'folio-settings',
      title: text('Folio 设置', 'Folio Settings'),
      contexts: ['action', 'page', 'selection', 'link'],
    });
  }
  browser.runtime.onInstalled.addListener(() => {
    void browser.storage.local.remove([
      'token',
      'endpoint',
      'clientId',
      'webOrigin',
      'pairing',
      'captureDraft',
    ]);
    void registerMenus();
    void migratePending();
  });
  const resume = () => {
    resumeAgent();
    void migratePending()
      .then(resumeTasks)
      .catch(() => {});
  };
  browser.runtime.onStartup.addListener(() => {
    void registerMenus();
    resume();
  });
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === 'folio-resume') resume();
  });
  void browser.alarms.create('folio-resume', { periodInMinutes: 5 });
  resume();
  browser.contextMenus.onClicked.addListener((info) => {
    if (info.menuItemId === 'folio-library') void openApp('library');
    if (info.menuItemId === 'folio-settings') void openApp('settings');
  });
  browser.runtime.onMessage.addListener(async (message, sender) => {
    if (sender.id && sender.id !== browser.runtime.id) throw Error('此请求不属于 Folio');
    if (message.type === 'folio-agent-status' || message.type === 'folio-agent-configure') {
      if (sender.url?.split('#')[0] !== browser.runtime.getURL('/app.html'))
        throw Error('Open Folio settings to manage agent access.');
      return message.type === 'folio-agent-status'
        ? agent.status()
        : agent.configure(message.choice);
    }
    if (message.type === 'open-folio') {
      const [source] = await browser.tabs.query({ active: true, currentWindow: true });
      const opened = await openApp(
        ['library', 'settings', 'connect'].includes(message.route) ? message.route : 'library',
      );
      if (message.returnToSource && source?.id && /^https?:/.test(source.url || ''))
        await browser.storage.local.set({
          onboardingV2: { sourceTabId: source.id, sourceUrl: source.url, appTabId: opened.tabId },
        });
      return opened;
    }
    if (message.type === 'folio-resume') {
      resume();
      return { scheduled: true };
    }
    if (message.type === 'folio-api') {
      if (!sender.url?.startsWith(browser.runtime.getURL('/'))) throw Error('仅限 Folio 页面');
      const response = await runtimeAPI(message.route, message.body, message.method);
      return { ok: response.ok, data: await response.json() };
    }
    if (message.type !== 'extract-paper') return;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/.test(tab.url || '')) return { unavailable: true };
    try {
      const results = await browser.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractReference,
      });
      return results[0]?.result || { unavailable: true };
    } catch {
      return { unavailable: true };
    }
  });
});
