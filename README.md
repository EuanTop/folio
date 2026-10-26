# Folio

浏览器内运行的文献管理插件。文献、分类、Markdown 笔记和附件保存在当前浏览器 Profile 的 IndexedDB；普通使用无需安装 Node/Rust，也无需启动本机服务。应用源码 MIT。

当前版本：0.3.3。源码以 MIT 许可开放，暂未上架 Chrome Web Store。项目结构、贡献方式与独立部署见 [CONTRIBUTING.md](CONTRIBUTING.md)。

源码仓库：[EuanTop/folio](https://github.com/EuanTop/folio)。问题反馈请使用仓库 Issues，并先删除令牌、私人页面地址及个人文献内容。未来商店发布的准备资料保留在 [docs/store/](docs/store/publishing.md)，不影响当前源码安装。

## 安装或更新

本机安装目录为 `artifacts/folio-connector`。在 Arc 的 `arc://extensions` 或 Chrome 的 `chrome://extensions` 开启开发者模式，选择“加载已解压的扩展程序”并选中该文件夹。

已加载同一路径的 Folio：点击扩展卡片的“重新加载”，确认版本显示 **0.3.3**，再关闭并重新打开 Folio 页面。不要先卸载，以保留浏览器里旧版暂存的收藏。

下载发行 ZIP 时，先解压，加载其中的 `folio-connector` 文件夹；不要选择 ZIP、`source`、项目根目录或 `extension` 源码目录。首次安装和日常使用都不需要执行终端命令。`npm start` 只显示安装提示，不启动服务器。

## 0.3 的功能与边界

- 文献库、工作空间、一层多归属分类、网页收藏、去重、笔记与附件都在扩展内读写同一份数据库，离线可用。
- GB/T 7714-2015、ACM、IEEE、APA、Chicago、Harvard、MLA 随包提供。Hayagriva 0.10.1 编译成 WASM，不请求本机端口或在线排版服务。支持 TXT/HTML/RTF/BibTeX/RIS/CSL-JSON；笔记可单独导出 Markdown。
- DOI/arXiv 元数据、被引指标、easyScholar 与本地指标表在浏览器内处理。未知指标保持空值，查询失败保留旧指标；人工修改受到保护。
- Notion 为可选 OAuth 连接。项目 Cloudflare 服务只参与授权交换与刷新，文献和笔记由扩展直接请求 Notion。普通用户不注册应用、不粘贴 Notion Token。
- 浏览器管理扩展后台任务。电脑重启后不需启动本机服务；关闭浏览器期间不承诺同步。授权等待、同步任务和一致性哈希持久保存；重试先读远端，冲突不自动覆盖。
- **Obsidian 已移除。Agent Native Messaging 桥接尚未启用。** 设置明确说明此状态；旧版 Node CLI/MCP 只操作旧 JSON 库，不能当作浏览器文献库的 Agent 入口。

## 从 0.2 迁移

旧版主库保留在 `.folio-data/library.json`，PDF 保留在 `.folio-data/attachments`。安装包不包含个人文献或账号凭据。

1. 更新扩展后，旧版浏览器待收藏队列会提交到 IndexedDB。成功后才清空原队列，并留下恢复副本。
2. 在 Folio **设置 → 文献库 → 从旧版 Folio 迁移**，选择旧版项目中的整个 `.folio-data` 文件夹。macOS 文件选择窗口可按 ⌘⇧G 输入完整路径。
3. 导入保留文献/空间/分类 ID、笔记和附件，并合并浏览器中已经恢复的收藏。相同 ID 内容冲突时停止，保留当前库；导入期间发生并发修改也会停止。
4. 原文件不会删除。Notion 与 easyScholar 需在扩展中重新连接；凭据不混入文献备份。

“备份元数据”包含文献、笔记、分类与附件记录，不含 PDF 字节。附件应另行备份；Notion 同步不上传 PDF。备份恢复前会保留当前元数据，且不会导出连接凭据。

## 开发与验证

开发建议 Node 24 LTS、Python ≥3.11、Rust 与 `wasm32-unknown-unknown` target；这不是普通用户安装的要求。浏览器构建最低支持 Node 22.12；可选云端部署工具要求至少 Node 22.23。

```sh
npm ci
npm --prefix extension ci
rustup target add wasm32-unknown-unknown
npm run setup:formatter
npm run build
npm run typecheck
npm test
npm run release:prepare
```

`npm run build` 构建浏览器 WASM、离线 CSL、扩展资源，检查版本与权限，最后更新固定安装目录。`npm run dev` 启动 WXT 开发构建。`server/` 和 `core/store.ts` 中的 Node 路径保留为旧版本数据工具与隔离回归测试，不是 0.3 的运行依赖。

验证覆盖断网收藏/笔记/导出、IndexedDB 并发与回滚、附件、旧库导入、待收藏恢复、Notion 授权状态恢复、同步失败不写远端，以及七种 WASM 样式在 37 种类型上的原引擎文本一致性。2026-10-26 用户确认 0.3.3 的 Notion 连接成功；商店正式身份、其他账号、浏览器重启和首次同步仍需验收，不能以模拟测试代替。

商店身份若与当前开发 ID 不同，将使用独立数据库。保留旧扩展，先导出元数据并单独备份附件，再安装/迁移商店版；不要先卸载旧版。

许可证与来源见 `THIRD_PARTY_NOTICES.md`、随包 `licenses/` 和 `styles/sources.json`。架构目标及尚未完成的 Agent 部分见 `docs/architecture.md`。
