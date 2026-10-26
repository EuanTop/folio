import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { EXTENSION_ORIGIN, CONNECTOR_PROTOCOL } from '../core/extension-identity.ts';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const equal = (a: string, b: string) => {
  const aa = Buffer.from(a),
    bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
};
const SessionSchema = z.object({
  id: z.string().uuid(),
  instanceId: z.string().uuid(),
  origin: z.literal(EXTENSION_ORIGIN),
  protocol: z.literal(CONNECTOR_PROTOCOL),
  name: z.string(),
  hash: z.string(),
  createdAt: z.string(),
});
type Session = z.infer<typeof SessionSchema>;
export class ConnectorSessions {
  private clients: Session[] = [];
  private ready: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private retries = new Map<string, { token: string; clientId: string; expires: number }>();
  constructor(
    private directory: string,
    private clock = Date.now,
  ) {
    this.ready = this.load();
  }
  private async load() {
    try {
      this.clients = z
        .array(SessionSchema)
        .parse(
          JSON.parse(await readFile(path.join(this.directory, 'extension-sessions.json'), 'utf8')),
        );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  private mutation<T>(fn: () => Promise<T>) {
    const task = this.queue
      .catch(() => {})
      .then(async () => {
        await this.ready;
        return fn();
      });
    this.queue = task;
    return task;
  }
  private async save() {
    await mkdir(this.directory, { recursive: true });
    const file = path.join(this.directory, 'extension-sessions.json'),
      temp = file + '.' + randomUUID() + '.tmp';
    await writeFile(temp, JSON.stringify(this.clients, null, 2), { mode: 0o600 });
    await rename(temp, file);
  }
  issue(origin: string, input: unknown) {
    if (origin !== EXTENSION_ORIGIN) throw Error('请从已安装的 Folio 扩展连接');
    const data = z
      .object({
        instanceId: z.string().uuid(),
        nonce: z.string().regex(/^[a-f0-9]{64}$/),
        consent: z.literal(true),
      })
      .parse(input);
    return this.mutation(async () => {
      for (const [key, value] of this.retries)
        if (value.expires <= this.clock()) this.retries.delete(key);
      const retryKey = data.instanceId + ':' + data.nonce,
        previous = this.retries.get(retryKey);
      if (previous && this.clients.some((c) => c.id === previous.clientId))
        return { token: previous.token, clientId: previous.clientId, protocol: CONNECTOR_PROTOCOL };
      if (this.retries.size >= 100) throw Error('连接请求过多，请稍后重试');
      const token = 'folio_app2_' + randomBytes(32).toString('hex'),
        clientId = randomUUID();
      const client: Session = {
        id: clientId,
        instanceId: data.instanceId,
        origin: EXTENSION_ORIGIN,
        protocol: CONNECTOR_PROTOCOL,
        name: 'Folio 浏览器应用',
        hash: digest(token),
        createdAt: new Date(this.clock()).toISOString(),
      };
      const before = this.clients;
      this.clients = [...this.clients.filter((c) => c.instanceId !== data.instanceId), client];
      try {
        await this.save();
      } catch (e) {
        this.clients = before;
        throw e;
      }
      this.retries.set(retryKey, { token, clientId, expires: this.clock() + 60_000 });
      return { token, clientId, protocol: CONNECTOR_PROTOCOL };
    });
  }
  async authorize(token: string, origin: string, route: string) {
    await this.ready;
    if (
      (origin !== '' && origin !== EXTENSION_ORIGIN) ||
      !route.startsWith('/api/') ||
      route === '/api/session' ||
      !token.startsWith('folio_app2_')
    )
      return false;
    // Chromium may omit Origin on an extension GET. The bearer identifies its
    // persisted, origin-bound session; any explicit foreign Origin is rejected.
    return this.clients.some((c) => c.origin === EXTENSION_ORIGIN && equal(c.hash, digest(token)));
  }
  async current(token: string, origin: string) {
    await this.ready;
    if (!(await this.authorize(token, origin, '/api/connector/current'))) throw Error('连接已断开');
    const c = this.clients.find((c) => equal(c.hash, digest(token)));
    if (!c) throw Error('连接已断开');
    return { id: c.id, name: c.name, createdAt: c.createdAt };
  }
  async list() {
    await this.ready;
    return this.clients.map(({ hash, instanceId, ...c }) => c);
  }
  revoke(id: string) {
    return this.mutation(async () => {
      const before = this.clients;
      this.clients = this.clients.filter((c) => c.id !== id);
      try {
        await this.save();
      } catch (e) {
        this.clients = before;
        throw e;
      }
      for (const [key, value] of this.retries) if (value.clientId === id) this.retries.delete(key);
      return { revoked: true };
    });
  }
}
