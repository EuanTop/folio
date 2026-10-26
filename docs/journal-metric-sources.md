# Folio 期刊指标数据源调研

核对日期：2026-10-25。结论：IF、JCR 和中科院分区可以通过第三方接口或本地表接入，无须将 Clarivate 付费 API 作为唯一入口。以下核对了项目自己的说明和许可。实际访问 easyScholar `/open/getPublicationRank` 查询 Nature、不附带密钥时，接口返回 HTTP 200、业务码 40005“密钥不能为空”：接口可达，但未使用有效密钥完成指标查询，尚不能据此保证当前配额和指标覆盖。未将第三方全量指标表打包到 Folio。

## 本次接入状态

已独立实现 easyScholar 在线适配器、本地 CSV / TSV / JSON 导入、表头自动识别、ISSN 匹配、同刊缓存、后台补齐、来源/年度/学科展示及 MCP / CLI 调用。设置提供连接验证与导入预览。使用 csv-parse 7.0.3（核对 npm 当前稳定版后精确锁定）。

没有有效个人密钥，因此在线验证的成功流程使用受控响应测试，不能声称已连接用户的 easyScholar 账号。真实接口的无密钥响应已核对。本地导入与指标写入在临时隔离文献库经过 API、CLI/MCP 和共享服务测试；没有向当前个人库写入虚构指标或未经核对的全量指标表。

## 推荐顺序

1. **easyScholar 开放接口**：优先实现的在线来源。其公开说明介绍了供 Zotero 插件使用的期刊查询接口及个人密钥；Green Frog 提供了现成的使用案例。实际可用字段、配额和年份需要用用户自己的密钥核验。数据来源应标为 easyScholar 转引，而不是声称 Folio 直接连接了 Clarivate。
2. **本地 CSV / JSON 指标表**：优先实现的离线来源。ShowJCR 展示了按年度组织 JCR、中科院分区及 CCF 表的方式；可参考数据格式，支持用户自行导入有权使用的表。按 ISSN / eISSN 匹配，缺少 ISSN 时再做规范化期刊名和别名匹配。
3. **期刊官网**：用于部分期刊 IF 的补充核验；覆盖和页面结构不统一，不适合单独承担全量查询。
4. **Justscience 等网页来源**：已有历史插件案例，但当前接口稳定性和接入条件尚未核实，暂不作为主来源。

## 可参考的项目

| 项目 | 已确认的用途 | 对 Folio 的价值 | 源码许可 |
| --- | --- | --- | --- |
| [Green Frog / zotero-updateifsE](https://github.com/redleafnew/zotero-updateifsE) | 从 easyScholar 获取 IF、JCR、中科院分区等 | 在线接入、批量更新和字段映射的参考案例 | AGPL-3.0；独立实现 Folio 适配器 |
| [zotero-style](https://github.com/MuiseDestiny/zotero-style) | 出版物等级及 easyScholar 字段展示 | 指标列和字段选择的参考；README 的部分年份是历史数据，不代表实时最新值 | AGPL-3.0；独立实现 |
| [ShowJCR](https://github.com/hitfyd/ShowJCR) | 本地 CSV / SQLite 查询 JCR、中科院分区、CCF 等年度数据 | 离线索引、同刊多年度、多学科分区 | GPL-3.0；参考格式，独立实现 |
| [EasyPubMed](https://github.com/naivenaive/EasyPubMed) | 在 PubMed 显示 IF、JCR、中科院分区及 IF 趋势 | 期刊匹配、指标展示和数据更新的参考 | MIT；数据使用条件单独核对 |
| [journal-metrics-userscript](https://github.com/char1eslu/journal-metrics-userscript) | 读取本地 JSON，按 ISSN、刊名和别名显示 IF / JCR / CAS | 更接近轻量 Folio 所需的数据层结构 | 原创源码 MIT，作者明确区分数据权限 |
| [zotero-updateifs](https://github.com/redleafnew/zotero-updateifs) | 从 Justscience 页面更新指标 | 证明第三方网页接入路径存在；当前可用性未实测 | README 声明 MPL |

`zotero-publication-rankings` 也值得参考匹配和插件化来源管理，但其已列出的主要数据是 SJR、CORE、ABS、FT50 等；SJR 分区不能填进 JCR 字段。该仓库 README 与 GitHub 许可识别存在不一致，复用前需核对具体文件许可，不作为当前直接依赖。

## 建议的 Folio 实现

- 设置中集中管理“期刊指标”：连接 easyScholar，或导入本地指标表；首次验证成功后后台批量补齐，新增收藏按需更新。
- 按期刊与指标年度缓存，而不是每篇论文都重新查询。优先 ISSN / eISSN；刊名匹配有歧义时提示确认，不默认选第一条。
- 保留指标年度、发行版年份、来源、来源链接、抓取时间和学科。数据表更新时间不能代替指标年度；第三方没有提供年度时标注未知，不猜年份。
- 同刊多个学科的分区分别存储；列表使用明确的汇总规则，详情显示各学科原值。中科院大类、小类和 Top 标记分开保留。
- 用户或 Agent 手动更新的有来源指标不被后台静默覆盖。网络失败保留已有值，区分未配置、限流、失败、未匹配和不适用。
- 保持应用源码 MIT；第三方服务和数据按各自条件使用。已公开可下载不代表可以把全量数据重新标为 MIT 分发。

## 原始依据

- [easyScholar：如何在 Zotero 上联动](https://www.easyscholar.cc/blogs/10007)
- [easyScholar：Zotero 7 设置](https://www.easyscholar.cc/blogs/10009)
- [easyScholar 开放接口入口](https://www.easyscholar.cc/console/user/open)
- [Green Frog README](https://github.com/redleafnew/zotero-updateifsE#readme)
- [ShowJCR 数据来源和表结构](https://github.com/hitfyd/ShowJCR#readme)
- [EasyPubMed README](https://github.com/naivenaive/EasyPubMed#readme)
- [journal-metrics-userscript 的数据与许可说明](https://github.com/char1eslu/journal-metrics-userscript#data-sources-and-local-data)
- [OpenAlex source 属性](https://help.openalex.org/data/sources/attributes/)：其两年平均被引指标单独命名，不冒充 JCR IF。
