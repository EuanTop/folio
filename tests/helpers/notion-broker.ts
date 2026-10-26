import { OAuthFlow, type BrokerEnv } from '../../cloudflare/notion-oauth/index.ts';
import type { FlowState } from '../../cloudflare/notion-oauth/flow.ts';
import broker from '../../cloudflare/notion-oauth/index.ts';
import { EXTENSION_ORIGIN } from '../../core/extension-identity.ts';
export function brokerEnvironment(origin = 'https://folio-auth.example') {
  const maps = new Map<string, Map<string, unknown>>(),
    instances = new Map<string, OAuthFlow>();
  const env: BrokerEnv = {
    PUBLIC_ORIGIN: origin,
    NOTION_CLIENT_ID: 'test-client',
    NOTION_CLIENT_SECRET: 'project-private-secret',
    AUTH_FLOWS: {
      getByName(id) {
        if (!instances.has(id)) {
          const map = maps.get(id) || new Map();
          maps.set(id, map);
          const state: FlowState = {
            storage: {
              get: async <T>(k: string) => structuredClone(map.get(k)) as T | undefined,
              put: async (k, v) => {
                map.set(k, structuredClone(v));
              },
              setAlarm: async () => {},
              deleteAll: async () => map.clear(),
            },
            blockConcurrencyWhile: (fn) => fn(),
          };
          instances.set(id, new OAuthFlow(state, env));
        }
        return { fetch: (r: Request) => instances.get(id)!.fetch(r) };
      },
    },
  };
  const send = (route: string, body?: unknown, headers: Record<string, string> = {}) =>
    broker.fetch(
      new Request(origin + route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', Origin: EXTENSION_ORIGIN, ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  return { env, maps, instances, send };
}
