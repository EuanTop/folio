export class RemoteError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request(url: string, init: RequestInit = {}, attempt = 0): Promise<Response> {
  const response = await fetch(url, {
    ...init,
    redirect: 'error',
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(25000)])
      : AbortSignal.timeout(25000),
  });
  // Only a 429 guarantees that a mutation was rejected. Never blindly retry an ambiguous POST.
  if (
    (response.status === 429 ||
      (response.status >= 500 && (!init.method || init.method === 'GET'))) &&
    attempt < 3
  ) {
    const delay = Math.min(
      15000,
      Math.max(400, Number(response.headers.get('retry-after') || 0) * 1000 || 700 * 2 ** attempt),
    );
    await new Promise<void>((resolve, reject) => {
      const signal = init.signal;
      const done = () => {
        signal?.removeEventListener('abort', abort);
        resolve();
      };
      const timer = setTimeout(done, delay);
      const abort = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        reject(signal?.reason || Error('请求已取消'));
      };
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
    });
    return request(url, init, attempt + 1);
  }
  if (!response.ok)
    throw new RemoteError(
      response.status,
      `同步服务返回 ${response.status}${response.status === 401 || response.status === 403 ? '，请检查连接凭据与页面授权' : ''}`,
    );
  return response;
}
export const rich = (text: string) =>
  Array.from({ length: Math.ceil(text.length / 1800) }, (_, i) => ({
    type: 'text',
    text: { content: text.slice(i * 1800, (i + 1) * 1800) },
  }));
export const textOf = (parts: any[] = []) =>
  parts.map((p) => p.plain_text ?? p.text?.content ?? '').join('');
