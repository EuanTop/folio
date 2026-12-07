# 使用 Folio

[返回项目首页](../README.md)

## 打开文献库

完成 [安装](../README.md#快速开始) 后，在浏览器工具栏中找到 Folio，右键选择「打开 Folio 文献库」。

想先熟悉界面，可以在「设置 → 文献库 → 载入示例空间」体验内置的公开论文示例。示例与个人文献隔离，不参与 Notion 同步；重置示例不会修改个人文献。

## 收藏与整理

在论文网页打开 Folio 弹窗，检查识别出的信息后保存。也可以在文献库中手动添加条目，或导入 BibTeX、RIS 和 CSL-JSON 文件。

用工作空间区分研究项目，在空间内建立分类。一篇文献可以属于多个分类；移除分类不会删除其中的文献。DOI 和 arXiv 标识符用于识别重复条目。

## 笔记与附件

打开文献详情后，可以撰写 Markdown 笔记、添加附件，并单独导出笔记。内容保存在当前浏览器中。

## 生成参考文献

选择需要引用的文献，打开导出面板，选择排版样式，然后复制或导出结果。

- 内置样式：GB/T 7714-2015、APA、IEEE、ACM、Chicago、Harvard、MLA。
- 排版结果：TXT、HTML、RTF。
- 文献交换：BibTeX、RIS、CSL-JSON。
- 笔记导出：Markdown。

排版引擎与样式随扩展提供，可以离线使用。引用前请核对条目的作者、年份、题名及出版信息。

## 学术指标

在设置中连接 easyScholar，或导入自己有权使用的 CSV、TSV、JSON 期刊指标表。easyScholar 需要你自己的开放接口密钥。

指标保留来源与更新时间，未知值保持空白，查询失败保留已有值。字段与匹配规则见 [期刊指标](journal-metric-sources.md)。

## Notion 同步

在「设置 → 同步存储 → Notion」连接账号，授权后选择存储页面。文献和笔记由扩展直接与 Notion 同步。更多操作和冲突处理说明见 [Notion 同步](sync.md)。

## 备份与恢复

文献、分类、笔记和附件保存在当前浏览器 Profile 的 IndexedDB 中，不会随浏览器账号自动转移。

「备份元数据」包含文献、笔记、分类和附件记录，**不包含 PDF 或其他附件的文件内容**。附件需另行备份。卸载扩展、切换 Profile 或清除浏览器数据前，请先导出并确认备份完整。

恢复元数据前，Folio 会保留当前元数据备份。备份不携带账号连接凭据。Notion 同步也不上传 PDF，不能代替完整的附件备份。

## 更新扩展

获取新版本源码并重新构建后，在浏览器扩展管理页点击 Folio 的「重新加载」，再关闭并重新打开 Folio 页面。保持原安装路径与扩展身份，更新前先备份。

## 通过 MCP 导入到 Dia

在 macOS 的 Folio 源码目录中运行以下命令。先按上节更新 Dia 的已解压扩展，保持原来的安装路径和浏览器配置。

```sh
node scripts/install-dia-native-host.mjs
codex mcp add folio-browser -- "$(command -v node)" "$PWD/server/browser-mcp.mjs"
```

本机主机清单默认注册到 macOS 用户目录下的 `Library/Application Support/Google/Chrome/NativeMessagingHosts`。Dia 在本机从这个兼容目录发现主机。

在目标 Dia 配置的 Folio「设置 → Agent」中选择工作空间并启用。首次授予本机通信权限后，若扩展提示重载，在设置中重载一次。其他支持标准输入输出的 MCP 客户端可使用安装器打印的 Node 绝对路径和脚本参数。关闭工作空间的 Agent 连接即可停止访问。

同一 macOS 用户下，Codex、Antigravity 和 Gemini CLI 可以同时访问已启用的工作空间。保持对应的 Dia 配置运行。每个客户端分别注册一次 MCP，工作空间授权由这些客户端共享。在 Folio 源码目录中，按所使用的客户端运行：

```sh
# Antigravity
agy mcp add folio-browser "$(command -v node)" "$PWD/server/browser-mcp.mjs"
# Gemini CLI
gemini mcp add --scope user folio-browser "$(command -v node)" "$PWD/server/browser-mcp.mjs"
```

将仓库的 `skills/folio` 目录链接到各客户端的全局 skill 目录，所有客户端就能使用同一版说明。MCP 注册和 skill 安装分别提供工具和操作说明。

- `list_connections` 返回已授权的浏览器安装及工作空间标识。
- `import_references` 接收两个标识和一批文献。每条含 `csl`、`categories`，可附 `note` 和 `attachments`。附件含文件名、MIME 类型及 Base64 内容。单批最多 25 条，整条请求须小于 750,000 个 UTF-8 字节。按回执处理被跳过的条目。
- `inspect_workspace` 会先在扩展内筛选，再分页返回结果。`query` 匹配题名、作者、DOI 或引用键的子串，`category` 接收分类名称或 ID。`hasNotes` 按是否有非空白笔记筛选，`noteContains` 查找 Markdown 笔记中的字词，例如「待补」。多个条件同时生效。`lightweight: true` 返回题名、作者、年份、DOI、引用键、分类名及证据状态，适合大文献库。用 `includeNotes` 和 `includeAttachments` 回读完整笔记和附件著录。继续分页时保持筛选条件，传入 `nextOffset` 和 `revision`。
- `export_citations` 接收同一工作空间内的 1–500 个精确 `citekeys` 和 `format`。支持 `bibtex`、`gbt7714`（GB/T 7714-2015 顺序编码）、`apa`（APA 7）和 `acm`，结果的 `content` 字段与界面相应的 BibTeX 或 TXT 导出一致。缺少引用键或键有歧义时会报错。
- `update_references` 接收最多 25 项 `updates`。每项的 `reference` 使用 `{ id }` 或 `{ citekey }`。`categories` 按名称追加分类，缺少的分类会在当前工作空间创建。`note: { mode: "append", markdown }` 追加 Markdown。`note: { mode: "replace", markdown, expectedNotesUpdatedAt }` 用于替换原文或清除「待补」标记，其中 `expectedNotesUpdatedAt` 取自轻量回读或包含完整笔记的回读，并原样传入。`links` 接收 `{ name, url }`，将 HTTP(S) 来源链接写入笔记。`attachments` 与导入接口使用相同的图片格式。分类属于当前工作空间，共享文献的笔记和附件也会在该文献所属的其他工作空间显示。整批更新同时成功或回滚，回执提供分类、笔记版本和附件数量。单批请求须小于 750,000 个 UTF-8 字节。

`npm run mcp` 仍连接本机独立文件库。Dia 日常收藏、笔记与排版无需启动 MCP。
