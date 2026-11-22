import { text } from '../core/locale.ts';
import { runtimeAPI, initializeRuntime } from '../extension/runtime/api.ts';
export const sessionInfo = {
  dataDirectory: text('当前浏览器 · IndexedDB', 'Current browser · IndexedDB'),
  id: 'browser',
};
export function configureAPI(_origin: string, _token: string) {}
export async function initializeAPI() {
  await initializeRuntime();
}
export async function api<T = any>(route: string, body?: unknown, method?: string): Promise<T> {
  const response = await runtimeAPI(route, body, method),
    result = await response.json();
  if (!response.ok)
    throw Error(result.error || text('操作未完成', 'The operation did not finish.'));
  return result;
}
export async function openAttachment(id: string, name = 'attachment') {
  const viewer = window.open('about:blank', '_blank');
  if (viewer) {
    viewer.opener = null;
    viewer.document.body.textContent = text('正在打开附件…', 'Opening attachment…');
  }
  try {
    const r = await runtimeAPI('/attachments/' + encodeURIComponent(id));
    if (!r.ok) throw Error(text('附件暂时无法打开', 'The attachment is temporarily unavailable.'));
    const blob = await r.blob(),
      url = URL.createObjectURL(blob);
    if (viewer && blob.type === 'application/pdf') viewer.location.href = url;
    else {
      viewer?.close();
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (e) {
    viewer?.close();
    throw e;
  }
}
export function download(content: string, name: string, mime = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type: mime })),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
