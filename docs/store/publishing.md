# 开源与 Chrome Web Store 发布准备

状态：Chrome Web Store 上架已暂缓（2026-10-27），以下材料作为后续参考保留，不代表已上传商店或提交审核。源码发布目标为 `EuanTop/folio`。应用代码沿用 MIT；第三方文件保留原许可。

## 可重复产物

完成 CONTRIBUTING.md 中的构建后运行 `npm run release:prepare`：

- `Folio-0.3.3-source.zip`：独立的干净源码目录，包含文档、测试与 CI；不包含私有数据、缓存、个人截图或生成的 WASM。
- `Folio-0.3.3-chrome-web-store.zip`：只有编译后的扩展，manifest 位于 ZIP 根目录；去掉本地开发 key，让商店分配其正式身份。
- `prepublication-report.json`：版本、文件数量、SHA-256 与仍待完成的发布事项。它不是 Google 审核通过证明。

旧的 `Folio-0.3.3.zip` 是本地安装发行包，不能直接上传商店。

## 身份与数据

先在 Google 开发者后台创建未发布草稿，取得真实 item ID 与公钥。不要猜测商店 ID 会等于当前开发 ID。将实际 ID 配置为 OAuth 服务的 `FOLIO_ADDITIONAL_EXTENSION_IDS` 后测试精确来源、预检与真实账号连接；现有开发 ID 保留可用。服务代码支持以逗号分隔的显式 ID，拒绝通配符。

若要以正式身份进行本地验收，使用后台提供的公钥单独构建/加载测试目录；不要直接替换当前安装目录的开发公钥。不同 ID 对应不同本地数据库，商店安装不会自动读入旧 ID 的数据。保留旧扩展，先导出元数据并单独保存附件，再在商店版导入；不要先卸载旧版。当前没有跨扩展 ID 的一键 PDF 迁移，应作为发布前已知限制披露。

## 待维护者补齐

- 若未来决定上架，需完成 Google 开发者账号注册、注册费用、联系邮箱验证及两步验证。费用以本人后台显示为准。
- 发布者显示名称、可公开的支持/隐私联系地址。不能默认公开 GitHub 资料里的私人邮箱。
- 创建 `EuanTop/folio` 并设置私密安全漏洞报告；建立稳定公开的隐私政策 URL，补全政策草稿并再次核对数据声明。
- 检查 Notion 集成的名称、图标、权限和对其他账号的可用性；本人的成功连接不证明所有新用户均可用。
- 使用无私人数据的真实产品画面制作至少一张 1280×800 商店截图；128×128 图标已在构建中。440×280 和 1400×560 推广图是可选材料。不得把个人文献截图或模拟的产品画面当成真实截图提交。
- 商店正式身份下确认：收藏、离线排版、导入导出、账号连接、页面选择、首次同步、浏览器重启、断网失败保留本地数据。
- 复核第三方通知生成报告；没有随 npm 包分发许可证文本的依赖会保留 metadata/author 和声明许可的完整通用条款，需在正式公开发行前复核对应版权归属。

## 发布顺序

1. 检查干净源码包，创建公开仓库，推送该目录并运行 CI；不得把上级毕业论文项目或个人 `.folio-data` 推上去。
2. 发布隐私政策和支持入口，填完商店文案及权限/数据用途说明。
3. 上传专用商店 ZIP，保留未发布草稿，取得 ID 并完成云端允许列表和验收。
4. 用正式 ID 修订版本号并重打最终商店包。提交审核与自动发布选项由维护者在看过最终材料后决定。

提交审核之前可以继续使用当前开发版。暂不启用自动商店提交或云端生产部署的 GitHub 工作流。

## 官方依据（2026-10-26 核对）

- [准备扩展、ZIP 根目录与版本](https://developer.chrome.com/docs/webstore/prepare)
- [商店详情及图片](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)
- [隐私与权限字段](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [开发者注册](https://developer.chrome.com/docs/webstore/register)
- [开发者计划政策](https://developer.chrome.com/docs/webstore/program-policies/policies)
- [开发版与商店 ID、公钥](https://developer.chrome.com/docs/extensions/reference/manifest/key)
- [远程代码要求](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code)
