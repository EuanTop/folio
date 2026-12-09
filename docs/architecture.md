# Folio 架构

Folio 的核心是浏览器扩展：React 界面、扩展后台任务、IndexedDB 文献库，以及本地 WebAssembly 参考文献排版器。收藏、整理、笔记和导出在浏览器内完成。

## 组件

| 组件 | 职责 |
| --- | --- |
| `src/` | 文献列表、详情、Markdown 笔记、导出与设置界面 |
| `extension/entrypoints/` | 扩展页面、收藏弹窗与 Service Worker |
| `extension/runtime/` | 浏览器存储、元数据查询、附件、授权与同步 |
| `core/` | 文献模型、分类规则、解析、导入导出与指标规则 |
| `formatter/` | Rust / Hayagriva 排版适配器，编译为浏览器 WASM |
| `cloudflare/notion-oauth/` | 可选的 Notion OAuth 授权交换与刷新服务 |

## 存储与写入

当前浏览器 Profile 中扩展 origin 的 IndexedDB 是主文献库。文献页和收藏弹窗通过同一组领域操作读写数据。

工作空间包含一层分类，文献可以属于多个分类。示例空间与个人文献隔离。笔记使用独立版本保护；指标保留来源、更新时间与适用年度，未知值保持为空。

IndexedDB 事务负责并发控制和原子提交。事务内不等待网络；网络结果在后续事务中应用，并检查预期版本。收藏先提交本地数据，再补充远程元数据。

账号设置与授权凭据和文献内容隔离。文献备份不包含授权凭据；附件 Blob 保存在浏览器本地，元数据备份只包含附件记录。

## 离线排版

Hayagriva 编译为 WebAssembly，接收文献数据、CSL 样式和语言文件，在浏览器内生成参考文献。内置样式及语言文件随扩展打包。用户导入的独立 CSL 样式按内容版本存入浏览器，导出时按所选版本加载。

JavaScript 与 WASM 均随包提供，不加载远程可执行代码。扩展 CSP 允许实例化本地 WASM。

## 元数据与指标

扩展按需请求 Crossref、arXiv、OpenAlex、Semantic Scholar 和 easyScholar。查询失败保留本地文献及已有指标。期刊指标也可由用户导入本地表，匹配与来源规则见 [期刊指标](journal-metric-sources.md)。

## Notion 授权与同步

Notion 是可选同步目标。Cloudflare 授权服务保管应用密钥，处理授权码交换与令牌刷新；文献和笔记由扩展直接请求 Notion API。

授权流程由单流程 Durable Object 协调。临时令牌交接加密保存，扩展持有发起证明才能领取；扩展保存成功后发送确认，服务清理活动凭据。

同步保存任务检查点、基准哈希和失败状态。重试先读远端，读取失败不被解释为空库。两端同时变化时提示冲突，恢复前保留本地备份。

浏览器按事件唤醒 Service Worker。持久状态保存在存储中，任务正确性不依赖后台进程一直存活；浏览器关闭期间不承诺同步。

## 本机工具

浏览器 MCP 入口为 `server/browser-mcp.mjs`。Dia 扩展通过 Native Messaging 连接本机进程，每条连接绑定当前配置和一个已授权的工作空间。本机 MCP 通过当前系统用户的私有 Unix 套接字发送请求，扩展负责完成分类、文献、笔记和附件的写入。安装与工具用法见[使用指南](usage.md#通过-mcp-导入到-dia)。

原有 `server/mcp.ts` 和 CLI 继续使用 `FOLIO_DATA_DIR` 指定的文件文献库。

## 开发检查

构建、类型检查和测试命令见 [贡献指南](../CONTRIBUTING.md)。存储、授权、同步与导入导出的修改需要覆盖失败场景和数据完整性。
