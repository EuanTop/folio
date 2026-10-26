export const AUTH_LIFETIME_MS = 10 * 60_000;
export const AUTH_MESSAGES: Record<string, string> = {
  auth_expired: '本次授权已过期，请重新连接 Notion。',
  auth_cancelled: '你已取消 Notion 授权，可以重新连接。',
  flow_missing: '本次授权记录已失效，请重新连接 Notion。',
  invalid_verifier: '授权校验不匹配，请从发起连接的 Folio 页面重新授权。',
  already_delivered: '本次授权已被接收，请返回原来的 Folio 页面。',
  notion_client_invalid: 'Notion 拒绝了 Folio 的应用凭据，需要项目维护者更新云端应用密钥。',
  notion_code_invalid: 'Notion 返回授权码已失效，请重新连接。',
  notion_unavailable: 'Notion 授权接口暂时不可用，请稍后重新连接。',
  exchange_interrupted: '换取授权时连接中断，结果无法确认。请重新连接，不会重复使用旧授权码。',
  response_invalid: 'Notion 返回的授权结果不完整，请重新连接。',
};
export function authMessage(code: string) {
  return AUTH_MESSAGES[code] || '本次 Notion 授权未完成，请重新连接。';
}
