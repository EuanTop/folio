<p align="center">
  <img src="assets/readme-banner.svg" alt="Folio — Your research, in one place." width="100%">
</p>

<p align="center">
  <strong>从第一篇收藏，到最后一条参考文献。</strong><br>
  在浏览器里收藏论文、整理文献、记录想法，离线生成参考文献。
</p>

<p align="center">
  <a href="https://github.com/EuanTop/folio/actions/workflows/ci.yml"><img src="https://github.com/EuanTop/folio/actions/workflows/ci.yml/badge.svg" alt="Build and tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/version-0.4.0-1761ff" alt="Version 0.4.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1761ff" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="README.en.md">English</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="docs/usage.md">使用指南</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a> ·
  <a href="https://github.com/EuanTop/folio/issues">反馈问题</a>
</p>

---

读论文时，收藏、笔记和引用应该连在一起。**Folio 是一款本地优先的开源文献管理扩展**，把这条工作流放进你已经在用的浏览器。

文献、Markdown 笔记和附件保存在当前浏览器中，收藏、整理和参考文献排版可以离线完成。安装后即可使用本地文献库；需要与 Notion 协作时，再按需连接。

## 核心能力

| 能力 | 你可以做什么 |
| :--- | :--- |
| **随手收藏** | 从扩展弹窗保存论文网页与选中文本，支持 DOI、arXiv 信息识别和手动录入。 |
| **按课题整理** | 用工作空间区分研究项目，用分类组织阅读线索；一篇文献可以属于多个分类。 |
| **边读边记** | 为文献撰写 Markdown 笔记、保存附件，笔记可单独导出。 |
| **离线生成参考文献** | 内置 7 种排版样式，支持 TXT、HTML、RTF，以及 BibTeX、RIS、CSL-JSON 导入导出。 |
| **查看学术指标** | 查询被引数据，接入 easyScholar 或导入期刊指标表；保留来源和更新时间，未知指标留空。 |
| **按需同步 Notion** | 通过 OAuth 连接你授权的页面，同步文献、笔记和元数据快照。 |

### 从阅读到写作

1. **收藏** — 浏览论文网页，打开 Folio 扩展，确认信息后保存。
2. **整理** — 放入对应课题的工作空间与分类，补充笔记和附件。
3. **引用** — 选择文献和排版样式，复制参考文献或导出到写作工具。

内置 **GB/T 7714-2015、GB/T 7714-2025、APA、IEEE、ACM、Chicago、Harvard 和 MLA**，也可以导入本地独立 CSL 样式。排版引擎与样式随扩展提供，断网也能生成参考文献。

## 快速开始

当前版本 **0.4.0**，通过源码构建安装，适用于 Chrome、Arc 和 Dia 等 Chromium 浏览器。界面和内置示例根据浏览器语言显示简体中文或英文。

### 1. 构建扩展

准备 Node.js ≥ 22.12（建议 24）、Python ≥ 3.11 和 Rust 工具链，然后执行：

```sh
git clone https://github.com/EuanTop/folio.git
cd folio
npm ci
npm --prefix extension ci
rustup target add wasm32-unknown-unknown
npm run build
```

### 2. 加载到浏览器

1. 打开浏览器的扩展管理页，例如 `chrome://extensions`、`arc://extensions` 或 `dia://extensions`。
2. 开启「开发者模式」，点击「加载已解压的扩展程序」。
3. 选择刚刚构建得到的 **`folio/artifacts/folio-connector`** 文件夹。
4. 在扩展图标的右键菜单中选择「打开 Folio 文献库」。

安装完成后，日常使用直接打开扩展即可。想先看看效果，可以在「设置 → 文献库 → 载入示例空间」体验内置的公开论文示例。

完整的开发环境与测试命令见 [贡献指南](CONTRIBUTING.md)。

## Folio Skill

开源仓库提供 [英文 Folio Skill](skills/folio/SKILL.md)。将整个 `skills/folio` 目录安装到 Agent 的技能目录。macOS 的 [Dia 工作空间 MCP](docs/usage.md#通过-mcp-导入到-dia) 支持批量导入文献、分类、原文笔记与附件。Skill 还包括从 Folio 导出引用和核对出版方元数据的步骤。脚本在本仓库内运行，可从已导出的 Folio 元数据备份选取文献。

## 数据由你保管

- **本地保存**：文献库保存在当前浏览器中，不随浏览器账号自动同步。
- **按需联网**：元数据、学术指标查询和 Notion 同步需要联网，本地整理、笔记与引用导出可离线使用。
- **开放格式**：支持 BibTeX、RIS、CSL-JSON 和 Markdown，便于与其他工具交换资料。
- **主动备份**：元数据备份和 Notion 同步均不包含 PDF 文件，附件需另行备份。卸载扩展或清除浏览器数据前，请先导出。

更多说明：[备份与恢复](docs/usage.md#备份与恢复) · [Notion 同步](docs/sync.md) · [隐私说明](docs/privacy-policy.md)

## 文档与开发

| 文档 | 内容 |
| :--- | :--- |
| [使用指南](docs/usage.md) | 收藏、整理、笔记、引用与备份 |
| [贡献指南](CONTRIBUTING.md) | 开发环境、构建、测试与提交规范 |
| [架构说明](docs/architecture.md) | 浏览器运行时、数据模型与演进方向 |
| [Notion OAuth](docs/notion-oauth.md) | 独立部署授权服务与 Fork 配置 |
| [更新日志](CHANGELOG.md) | 各版本变更 |

Folio 使用 **React + TypeScript + WXT** 构建扩展界面与运行时，使用 **IndexedDB** 存储文献，使用 **Rust / Hayagriva + WebAssembly** 在浏览器内排版参考文献。

## 一起完善 Folio

欢迎提交 [Bug 反馈](https://github.com/EuanTop/folio/issues/new?template=bug_report.yml)、[功能建议](https://github.com/EuanTop/folio/issues/new) 和 [Pull Request](https://github.com/EuanTop/folio/pulls)。网页识别、引用格式、导入兼容性和使用文档，都是可以参与改进的方向。

提交前请阅读 [贡献指南](CONTRIBUTING.md)。报告安全问题请参阅 [安全政策](SECURITY.md)。

## 许可与致谢

应用源码采用 [MIT License](LICENSE)。感谢 Hayagriva、WXT、Citation.js，以及所使用的 CSL 样式、语言文件、字体和图标项目；第三方资源遵循各自许可，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。
