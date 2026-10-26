# Notion OAuth 与独立部署

普通用户从 Folio 设置中连接 Notion，完成授权后选择存储页面。下面的配置面向自行部署的维护者和 Fork 作者。

## 授权服务

扩展生成随机 verifier，并将其 SHA-256 challenge 提交给授权服务。Notion 回调服务后，由服务使用应用密钥交换令牌。临时交接状态由 Durable Object 协调；令牌加密暂存，只有持有原 verifier 的扩展可以领取。

扩展先将连接凭据保存到受信任存储，再发送确认以清理服务端活动凭据。等待、取消、过期和失败状态持久化，不依赖后台进程一直存活。令牌刷新也通过授权服务完成。

文献、笔记和附件不发送给授权服务；文献同步由扩展直接调用 Notion API。

## 部署自己的服务

1. 在 Notion 开发者门户注册公共连接，配置所需的读取、插入与更新权限，并登记部署服务的 HTTPS `/callback` 地址。
2. 在 `cloudflare/notion-oauth/` 安装锁定版本的依赖，配置自己的 Cloudflare 账号和资源。配置文件为 `cloudflare.config.ts`；该目录工具要求 Node ≥ 22.23。
3. 配置 `CLOUDFLARE_ACCOUNT_ID`、`FOLIO_NOTION_KV_NAMESPACE`、`FOLIO_NOTION_PUBLIC_ORIGIN` 和 `FOLIO_NOTION_CLIENT_ID`。将 `NOTION_CLIENT_SECRET` 保存到部署平台的 Secret 管理中。
4. 执行构建预检查，再部署服务：

   ```sh
   cd cloudflare/notion-oauth
   npm ci
   npx cf deploy --dry-run
   npx cf deploy --prebuilt
   ```

5. 将服务 origin 配置到 `core/notion-oauth-config.ts`，并同步更新 `extension/wxt.config.ts` 中的精确站点权限。Notion 登记的回调地址必须与实际服务一致。
6. 检查 `/metadata`，再使用自己的账号和测试页面检查连接、页面选择、同步、取消与重新授权。

`/metadata` 的 `ready` 仅表示必要配置存在。它不表示账号已完成授权或已成功同步。

应用密钥不得放入源码、扩展、普通文本变量或命令历史。Fork 应注册自己的 Notion 应用并部署自己的授权服务。

## 扩展来源与站点权限

服务只允许精确匹配的扩展来源，不使用通配 CORS。`FOLIO_ADDITIONAL_EXTENSION_IDS` 接受逗号分隔的 Chrome 扩展 ID，用于增加允许的来源；不接受网页地址或通配符。

更换扩展身份时，需要同步配置允许列表。不同扩展 ID 对应不同浏览器数据库，测试身份应与日常使用的数据分开。

连接按钮在用户点击时请求授权服务与 `api.notion.com` 的站点权限。拒绝权限后停止连接，并提供重试说明。能在普通标签页访问服务，不等于扩展已经获得站点权限。

## 开发检查

- `npm test` 覆盖授权协议、扩展状态和同步行为。
- `node scripts/check-oauth-runtime.mjs` 使用 workerd / SQLite Durable Objects 和隔离的 Notion 响应检查交接、重试、确认与错误处理。
- `python3 scripts/check-oauth-live.py` 使用无效诊断授权码检查已配置服务的错误链路；不会验证真实账号授权成功。

这些检查不代替使用自己的测试账号进行端到端操作。
