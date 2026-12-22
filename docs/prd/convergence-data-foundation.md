# OceanHub 数据与内容基础标准（第二阶段工作底稿）

日期：2026-12-22  
定位：支撑“产品工程 → 数据工程 → 智能分析”渐进演进的三项长期基础；本文件先固化契约，避免后续跨源关联和智能分析返工。当前实现状态以文末清单为准，未标完成的项不视为已上线。

## 1. 统一行业实体体系

原则：**一个现实对象一个稳定主键；外部标识只作别名/交叉引用，不作为主展示名。**

| 实体 | 建议稳定 ID | 外部标识/别名 | 当前已有基础 | 缺口 |
| --- | --- | --- | --- | --- |
| 公司 | `company:<slug>` | 英文/中文名、股票代码、曾用名、官网域名 | `om_organizations`（org_id/name/name_norm/org_type） | 统一注册表、公司别名与来源、与供应商/业主/竞争者角色分离 |
| 船舶 | `vessel:<slug>`（优先 IMO 稳定绑定） | IMO、MMSI、呼号、曾用名、船旗 | AIS SQLite `vessels` / `vessel_identifiers`、`vessel_key` | 人工复核状态、IMO 优先合并、跨源别名表与版本 |
| 项目/ITT | `project:<source_system>:<source_id>`；对外展示可用 ITT `opp_id` | ITTer `PUB-/INV-`、OceanHub `public_ref`、业务 `source_ref` | ITTer ledger + `om_opportunities`（public_ref/opportunity_id） | 个人归属/权限、统一跨系统 ID、状态历史与归档策略 |
| 国家/地区 | `country:<ISO 3166-1 alpha-2>` | ISO numeric、名称多语言 | `om_countries` | 公开/内部国家档案分层、白名单字段 |
| 海域/盆地 | `basin:<slug>` | 名称别名、所属区域、几何边界 | KB 自由文本 `basin_or_field` / `offshore_area` | 规范词典与可定位几何/区域边界，禁止用国家中心代替项目点 |
| 技术能力 | 沿用 `src/data/capabilities.ts` 的稳定 capability id | 中英文标签、别名、领域词 | capability vocabulary + 能力库 + 参考案例关联 | 别名/多语言检索、内容集合校验、发布审阅字段 |
| 市场事件 | `event:<source_system>:<source_id>`，或合并后稳定 `event_id` | 多源记录、源 URL、发布日期/发生日期 | 公开市场读模型（本轮新增，见 `supabase/migrations/20261223090000_public_market_read_model.sql`） | 多源合并/拆分审计、历史版本、事件→专题/能力关系 |

落地要求：

- 新增表/接口统一使用实体 ID；自由文本名称仅作显示与检索。
- 同一来源记录必须可幂等重放（来源 ID + 版本/SHA），合并多源时保留每条来源与合并依据。
- 旧记录归属不清（尤其个人 ITT、船名匹配）先隔离/待复核，不得批量指派给第一个账号或默认公司。

## 2. 持续积累的历史数据与版本

原则：**历史只追加、撤回不删除、可见性随版本审计。**

| 数据域 | 历史载体 | 最小字段/规则 | 当前状态 |
| --- | --- | --- | --- |
| AIS 船位 | 私有 SQLite `ais_positions` + 私有数据仓 git 历史 | `vessel_key, observed_at, lat, lon, sog, cog, source_provider, source_url, fetched_at`；唯一键去重；乱序补录不覆盖较新点；超时断段；30 天窗口仅供前端回放 | 已有采集与每日快照历史；公开再分发许可未确认 |
| 市场事件 | 新 `om_market_events`（白名单） | `source_id/event_id`、发生日及精度、发布日、核验日、公开摘要、许可/审批/撤回、来源 URL、关联主题 | 本轮新增读模型；生产已发布 8 条 Federal Register 公开事件（2026-12-23；另有 1 条编辑决定不发布） |
| ITT/项目状态 | ITTer `data/ledger.json` events[] + 生产 `om_opportunity_events` | 事件类型/发生日/记录时间/变更字段；设为追加记录；个人汇报按 `as_of` 冻结 | 共享台账已有事件；个人归属已分配，历史快照待后续 |
| 授标/历史业绩 | Geotech 台账 + Atlas/案例内容；未来统一 `award` 历史 | 项目、中标方、日期、金额币种、来源与版本；缺值不填 0 | 分散在台账/数据文件，待统一事件化 |
| 来源批次/版本 | 建议 `om_ingest_batches` | batch_id、来源、源版本/SHA、开始/结束、成功/拒绝/重复/隔离数、最后成功时间；异常批次不覆盖上次成功版本 | 本轮先在各导入脚本/文档保留；未建统一表 |

质量与隔离：

- 缺坐标、缺日期、未知截止日必须显式保留“未知”，不得用国家中心、抓取日期或 0 冒充。
- 任何覆盖式更新前保留旧版本/审计；撤回、权限撤销立即从对应读通道隐藏。
- 连续采集失败/过期要在界面显示“上次成功时间/数据延迟”，严禁静默切回样例数据。

## 3. 来源许可与可见性边界

- 每个来源记录：许可/授权依据、审批人/时间、允许的受众（public/partner/internal/personal）、是否允许再分发与历史留存。
- 公开市场只从独立白名单视图/表输出批准字段；**禁止将内部 `oc-intel-*` 或内部 bundle 过滤字段后直接公开**。
- 船位默认仅授权内部；逐源确认展示、留存、再分发；无许可不提供公开点位。
- 规则：未审核、已撤回、受限许可、内部研判、私人字段不进入公开 API/构建/索引/离线缓存/日志。
- 详细当前台账见 `docs/prd/convergence-p0-inventory.md` §4；变更必须同步更新台账与对应迁移/测试。

## 4. 高质量专题内容标准

每篇 Atlas 专题与每个能力专题在发布前必须满足：

- 元数据：`slug`、标题（中/英）、语言、负责人/审阅人、更新时间、来源列表（标题/机构/URL/许可/访问日期）、关联 ID（能力/事件/案例/其他专题）。
- 正文结构：一个主问题 → 2–3 个定位观察 → 边界/不适用条件 → 方法/数据年份与局限 → 许可与来源 → 关联能力/案例。
- 专业判断与事实分栏；未知/不确定显式说明；不得把示意几何/候选区写成官方边界、资产坐标或已授标。
- 构建时校验：重复 slug/ID、孤立链接、缺失图片、未授权资源、私有字段、旧锚点映射；文章过审才发布。
- 现有 Atlas 三图与能力词表可继续服务，但新增长文/专题需走内容集合与审阅字段，不能只靠页面硬编码。

## 5. 三阶段演进检查点

1. **产品工程（当前）**：导航/Atlas/能力入口、地图运行时与会话拆分、PWA 私有缓存隔离、CI/CD 与回退。
2. **数据工程（下一阶段主线）**：公开市场白名单读模型 + 实体注册表/别名 + 来源批次与历史版本 + 内容集合校验；先合成数据对平，再逐源批准公开样本。
3. **智能分析（后置）**：仅在实体/历史/证据链稳定后，提供时空趋势、异常、自然语言查询、AI 辅助研究与自动报告；每项输出必须带来源与版本，不能反推未授权私人数据。

## 6. 近期实现清单（按优先级）

- [x] 明确实体/来源/历史/内容标准（本文件）。
- [x] 公开市场事件表/白名单视图/RLS/可撤回测试（本轮 PR-04；物理对象 `om_market_events` 与 `om_public_market_events` / `om_public_market_detail` 视图，旧表未改动）。
- [x] 实体注册表、别名与来源批次最小迁移（`20261224090000_entity_source_foundation.sql`：`om_entities`/`om_entity_aliases`/`om_source_batches`，服务端 RPC + 审计 + 白名单视图；见 `docs/prd/entity-source-foundation.md`）；已回填内部实体 127 个 / 别名 202 条（全部 `is_public=false`），37 艘船 148 条 vessel 别名复核为 `verified`；与 `om_organizations` 的进一步合并待后续。
- [ ] 统一导入批次/版本记录与隔离策略；回填来源版本。
- [x] 内容集合 schema 与构建校验（`src/content.config.ts` 的 `atlasTopics`/`capabilityTopics` + `scripts/check-content-contracts.mjs`，首批 3+3 样稿；编辑审阅已完成，见 `docs/prd/convergence-editorial-review.md`）。
- [x] 个人 ITT 归属/行级权限与周报 API/UI 实现与本地 SQL/浏览器测试（`20261224091000_personal_itt_report.sql`、`/itt/`；迁移已应用到生产；15 条 `reviewed/internal` 记录已逐条分配至活跃 owner，拒绝记录排除，owner 报告 15 条、第二账号 0 条；见 `docs/prd/convergence-license-and-ownership.md`）。
