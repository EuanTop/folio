# Notion 账号授权与项目部署

用户流程只有：**点击连接 Notion → 在 Notion 登录并选择页面 → 返回 Folio 选择存储位置**。用户不需要创建内部连接、申请或复制 Token。手动 Token 页面和 `connect-token` API 已移除。

当前状态：独立实现了 Folio 公共 OAuth 服务、回调、发起方校验、自动确认、凭据保存和刷新，并通过隔离测试。Folio 公共应用的 Client ID 已接入，Client Secret 通过官方 cf CLI 写入 Cloudflare Secret；上传所用的临时私密文件已删除，密钥不进入代码或扩展。线上 `/metadata` 返回 HTTP 200、`ready: true`。0.2 本地 API 曾验证可以发起真实 Notion OAuth；0.3 由扩展发起授权并持久化等待状态，授权域名、应用编号、回调和随机 state 正确。真实用户同意、换取令牌、选择存储页面和首次同步仍待在浏览器验收；`ready` 只表示配置存在，不证明应用密钥已获 Notion 验证。界面不引导普通用户申请令牌。

当前项目服务 origin 为 `https://folio-notion-oauth.euan-9b2.workers.dev`，Notion 注册所需 Redirect URI 为 `https://folio-notion-oauth.euan-9b2.workers.dev/callback`。这些是项目服务地址，不是最终用户手动填写的设置。发行配置已启用这个 origin；更换部署账号或域名后应更新实际注册信息。

## 为什么 SyncNos 可以直接连接

SyncNos 的项目方已经注册自己的 Notion OAuth 应用，使用公开回调页面和 Cloudflare 换令牌代理。客户端可以发起授权，是因为项目基础设施已经就绪，不是每位用户都创建了内部连接。

参考依据：

- https://github.com/chiimagnus/SyncNos/blob/main/PRIVACY.md
- https://github.com/chiimagnus/SyncNos/tree/main/cloudflare-workers/syncnos-notion-oauth
- https://developers.notion.com/guides/get-started/public-connections
- https://developers.notion.com/guides/get-started/authorization

Folio 参考同类架构并独立实现，没有复用 SyncNos 源码、client ID、回调或代理服务。

## 项目维护者一次性开通

这不是每位普通用户的操作：

1. 在 Notion 开发者门户注册 **Folio 公共连接**，选择适合发行的安装范围，配置读取、插入与更新内容权限。登记项目授权服务的 HTTPS `/callback` 地址。
2. 使用项目 Cloudflare 账号部署 `cloudflare/notion-oauth/index.ts`。独立项目配置为同目录 `cloudflare.config.ts`，使用官方 `cf` CLI；内部 Worker 构建由 Wrangler 完成。工具版本锁定在该目录的 package.json / package-lock.json，不改变 Folio 主应用的运行环境。当前 cf 工具要求 Node 22.23 或受支持的更高版本。
3. 在授权服务目录安装依赖并登录。OAuth 请求需要 `account:read`、`user:read`、`workers_scripts:write`、`workers_kv:write`；通用 `workers:write` 不等于脚本发布权限。检查并复用已有的 Worker / KV。示例命令：

   ```sh
   cd cloudflare/notion-oauth
   npm ci
   npx cf auth login --no-browser --scopes account:read user:read workers_scripts:write workers_kv:write
   npx cf kv namespaces list
   npx cf kv namespaces create --title folio-notion-oauth-handoffs
   ```

   配置运行环境：`CLOUDFLARE_ACCOUNT_ID`、`FOLIO_NOTION_KV_NAMESPACE`、`FOLIO_NOTION_PUBLIC_ORIGIN`、`FOLIO_NOTION_CLIENT_ID`。这些是项目部署标识，不是最终用户填写的设置。未登记 Notion 应用前可以部署服务取得地址，但 `/metadata` 必须仍返回 `ready: false`。

   先执行 `npx cf deploy --dry-run` 验证构建与绑定，再执行 `npx cf deploy --prebuilt`。在 Notion 登记该服务的 `/callback`，将真实 client ID 写入环境，按 `npx cf workers secrets update --help` 的当前参数将 `NOTION_CLIENT_SECRET` 存入云端 secret，并再次部署。secret 不写入源码、扩展、命令历史或聊天；不要将它作为公开的文本变量。
4. 将已部署的公开服务 origin 写入 `core/notion-oauth-config.ts`，随发行版提供，用户无需填写服务地址。本机开发也可通过 `FOLIO_NOTION_OAUTH_BROKER` 覆盖该公共地址。
5. 检查服务 `/metadata` 返回就绪；在真实浏览器完成授权、页面选择、首次同步、取消和重新授权验收后，才将账号连接标记为已上线。

正式配置与注册必须使用 Folio 项目身份。当前仓库中的占位配置并不是已运行的云端服务。

## 数据流

- Folio 扩展生成随机 verifier，把 SHA-256 challenge 交给项目授权服务，获得授权 URL。
- 用户在 Notion 页面完成授权；Notion 回调 Folio 云端服务，该服务短期保存一次性 code 与 challenge，随后跳转到不含 code 的结果页。
- Folio 扩展提交 ticket 和 verifier；校验通过后，云端服务使用自己的 client secret 与 Notion 换取令牌。扩展的受信任存储保存令牌，界面只收到完成状态。
- OAuth 等待可取消，最多五分钟；授权窗口关闭之前先确认结果，避免用户完成后关闭窗口被误判为失败。
- 令牌刷新也通过项目服务完成；项目服务不接收文献正文、笔记或附件。普通用户数据同步由浏览器扩展直接请求 Notion API。

0.3.1 及以前版本曾用 KV 短期保存授权 code；0.3.2 已改用下述单流程协调与加密交接。KV 是最终一致的，跨区域确认可能短暂延迟；Notion 授权 code 自身一次性，交换结果不明确时要求重新授权，不盲目重试。项目没有声称测试覆盖了生产环境的分布式一致性。

## 维护者直接模式

仅供本机开发验证：显式将 `FOLIO_NOTION_OAUTH_BROKER` 设为空字符串，并在服务端私有环境配置 `FOLIO_NOTION_CLIENT_ID`、`FOLIO_NOTION_CLIENT_SECRET` 和已登记的 `FOLIO_NOTION_REDIRECT_URI`，可以直接完成 OAuth。它也无需最终用户复制 Token，但项目 secret 不应分发给普通用户。发行版使用上述项目授权服务。

## 0.3.1 浏览器连接修复（已发布）

授权服务代码已为 Folio 固定扩展来源增加精确匹配的 CORS 响应及 JSON POST 的 OPTIONS 预检；不返回通配来源或允许 Cookie 凭据。陌生浏览器来源会被拒绝。扩展主动检查授权服务站点权限，错误区分权限不足、超时、网络失败、HTTP 错误和非 JSON 拦截页。设置中的“检查连接”直接从插件检查 metadata，输出不包含 ticket、verifier 或令牌。

普通标签页显示 ready: true 只说明该浏览器能导航到服务，不等同于插件已经获得站点访问权限或 OAuth 已完成。真实账号授权仍需要用户确认。2026-10-26 获得用户明确授权后，修复已发布到现有 Worker。线上验证 metadata 为 ready:true、OPTIONS 预检返回 204、授权发起 POST 返回 200 且包含正确的 Notion 应用和回调地址、错误响应保留精确来源头、陌生来源返回 403。真实账号授权与首次同步仍待用户确认。

## 0.3.2：授权后卡住的根因与修复

已在实际 Cloudflare workerd 运行时复现：令牌请求使用了浏览器支持、Workers 不支持的 `redirect: error`，在发出 Notion 请求前抛出 TypeError；扩展又吞掉确认错误，导致两个页面都显示等待。改用 `redirect: manual`，拒绝携带应用凭据跟随跳转。

授权状态改由每个流程的 SQLite Durable Object 协调，不再轮询可能返回缓存旧值的 KV。回调立即交换授权码，等待、交换中、已就绪、已交付及失败均为持久状态。结果用 AES-GCM 加密短时暂存，只有持有原 verifier 的插件可接收；插件先保存本地，再发送 ack 清理活动凭据。同一 verifier 可在确认前重试接收，不重复交换 Notion 授权码。原 KV 资源保留，但新流程不读取其中的授权状态。

回调页按真实状态显示结果，不再使用固定的“正在确认”。插件显示失败原因；取消、过期、无效应用凭据和无效授权码立即终止等待，瞬时网络错误最多自动重试三次。回调交换中断时不盲目重放一次性授权码。

`node scripts/check-oauth-runtime.mjs` 使用实际 workerd 和 SQLite Durable Objects，隔离 Notion 响应，验证成功交接、响应丢失重试、重复回调、ack、错误状态及拒绝跟随跳转。`tests/browser-runtime.test.ts` 另覆盖从插件发起到回调、保存授权、读取页面和选择存储位置的闭环。真实用户的一次性授权码已经过期，更新后需要重新进行一次账号授权；上述测试不能冒充真实账号同步成功。

## 0.3.3：浏览器站点访问权限

Chrome 可以保留扩展声明但用户尚未授予的 host_permissions。打开服务网页成功不代表扩展已获站点访问。连接按钮直接调用 permissions.request 请求授权服务和 api.notion.com；必须在点击事件原始调用栈中、任何 await 之前调用。授权服务检测保持只读，不擅自触发权限提示。用户允许后继续连接，拒绝或浏览器策略禁止时停止并给出明确说明；不要求所有网站权限，不修改浏览器配置文件。

依据：[Chrome permissions API](https://developer.chrome.com/docs/extensions/reference/api/permissions#method-request)。

## 商店身份预备

`FOLIO_ADDITIONAL_EXTENSION_IDS` 是维护者部署配置中的逗号分隔精确 Chrome 扩展 ID；worker 转成对应 chrome-extension 来源加入 CORS 允许列表，默认开发 ID 保留。未配置时不允许额外来源，无效值、通配符和网页地址不会加入。商店草稿上传后才有真实 ID；配置后必须重新构建/部署并验证，不可把本地单测当成生产已更新。
