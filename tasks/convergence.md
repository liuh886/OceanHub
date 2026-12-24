# OceanHub 收敛工程 · 落地任务板

> 方案：[`docs/prd/oceanhub-convergence.md`](../docs/prd/oceanhub-convergence.md)
> P0 盘点：[`docs/prd/convergence-p0-inventory.md`](../docs/prd/convergence-p0-inventory.md)
> 数据/内容基础：[`docs/prd/convergence-data-foundation.md`](../docs/prd/convergence-data-foundation.md)
> 公开市场读模型：[`docs/prd/public-market-read-model.md`](../docs/prd/public-market-read-model.md)
> 集成状态：P0–P5 已合入 `main` 并上线生产（PR #58–#67）；当前处于 P6 收口阶段。

## 产品三步演进与 PRD 阶段映射

| 阶段 | 技术重点 | 对应 PRD 阶段 | 本轮目标 |
| --- | --- | --- | --- |
| 第一阶段 · 产品工程 | Astro/TypeScript、MapLibre、Design System、Supabase 权限、CI/CD | P0 基线、P1 外壳、PR-02/03 | 三入口导航、Atlas `/atlas/` 入口、能力库问题检索、地图运行时/会话模块拆分、PWA 私有路径绕过、远端构建部署 |
| 第二阶段 · 数据工程 | 实体与事件模型、PostGIS、历史数据体系、自动化采集、数据质量治理、来源与版本、内容生产流程 | P2 市场读模型、P3 船位、P4 ITT、P5 内容规范、PR-04 | 公开市场白名单读模型与可撤回测试、统一实体 ID/来源版本契约、历史数据与内容标准任务化 |
| 第三阶段 · 智能分析 | 分析服务、时空分析、趋势与异常、自然语言查询、AI 辅助研究、自动报告、证据追溯 | P6 之后 | 仅在数据资产与证据链稳定后启动；不提前扩张产品边界 |

## 三个时间积累型基础（越早越好）

- [x] **历史数据起点**：AIS 定时采集已积累 SQLite/私有仓历史（2026-12-22 快照 8,230 点，持续增长）；生产内部图层已可刷新。
- [x] **统一行业实体体系（最小基础）**：`20261224090000_entity_source_foundation.sql` 落地 `om_entities`/`om_entity_aliases`/`om_source_batches`、审批与审计 RPC、公开白名单视图及 SQL 测试（`docs/prd/entity-source-foundation.md`）；已回填内部实体 127 个 / 别名 202 条（全部 `is_public=false`），37 艘船 148 条标识符别名完成复核并提升为 `verified`。
- [x] **高质量专题内容标准（首批）**：新增 `atlasTopics`/`capabilityTopics` 内容集合与构建时 schema 校验、3 篇 Atlas + 3 篇能力专题样稿、`scripts/check-content-contracts.mjs`；已接入 `npm run ci`；六篇样稿完成编辑审阅（`docs/prd/convergence-editorial-review.md`）。

## P0 · 基线、库存与发布边界

- [x] 路由/受众/许可 P0 盘点：`docs/prd/convergence-p0-inventory.md`。
- [x] 确认当前生产基线 `b39abc5`、内部数据/ITT/AIS 通道与 RLS 边界。
- [x] 确认当前没有可发布真实公开市场事件；公开市场模型只能使用合成测试数据，真实数据须逐条审核。
- [x] 首批来源许可与个人 ITT 归属清单已复核：公开市场采用美国 Federal Register 官方公开源；AIS 已确认许可仅限内部留存、不可分发（2026-12-24 启用手动采集门禁），公开船位关闭；15 条 ITT 完成 owner 分配与第二账号隔离验证（见 `docs/prd/convergence-license-and-ownership.md` 与 P0 文档 §7）。

## P1 · 产品外壳与导航

- [x] 顶栏收敛为三入口（机会地图 / Atlas 专题图 / Solutions and Capabilities）+ 账户区；旧入口移至页脚/移动抽屉；保留旧路由。
- [x] `/atlas/` 主题与地区索引 + 欧洲合集入口（保留 `/europe-atlas/` 与静态交互页）。
- [x] 能力库问题搜索、专题入口、锚点目录、跳过链接；保留稳定 capability IDs 与旧锚点。
- [x] PWA 私有路径/查询绕过缓存（`/manage/`、`/review/`、`data=supabase/local` 等）。
- [x] 产品工程验收：`npm run ci`、`npm run test:convergence`、导航/旧路由/PWA 及全部既有浏览器回归通过。
- [x] PR-03 前端地图运行时拆分：`runtime/workspaceState.ts`（视口/URL/筛选/历史）、`runtime/mapRuntime.ts`（单 MapLibre 实例/相机/销毁）、`runtime/session.ts`（generation/AbortController/账户切换清理）；PR-02 回归补充同名多源重复事件、缺坐标不补点、切层不重建地图、退出/切换账户/过期会话清理。

### P1-addon · Atlas 静态图版与 Map Atlas 引擎同步（2026-12-23 诊断）

诊断结论：

- `src/lib/opportunity-map/atlas-map-component.{js,d.ts}` 与 storytelling-map 源文件逐字节一致，本次 storytelling-map 升级**不需要同步组件**；后续仅当 `atlas-engine/src/engine/component` 变化时再运行 `node atlas-engine/scripts/sync-oceanhub-component.mjs`。
- 机会地图本地/线上均可加载 `om-*` 图层，`npm run test:opportunity-map`、`npm run test:intel-map` 通过；`runtime/mapRuntime.ts` 拆分未导致图层失效。
- `public/europe-atlas/{assets,tz,geothermal,cee-ukraine}` 仍是 2026-12-19 旧引擎构建（固定文件名 `assets/engine.js`），图层与开关目前正常，但缺少新版 Map Atlas 的 4 投影、9 风格设置面板、延迟加载和内容哈希。
- 线上 `/OceanHub/atlas/` 404 是因为本收敛分支尚未提交/部署；本地构建后 `/atlas/` 与三张静态交互页均 200，链接和预览图正常。`/atlas/` 按 PRD 保持静态索引，不强制嵌入地图。
- 独立遗留问题：`npm run report:atlas` 不带 `--bundle` 时，Node 24 动态导入 `src/data/opportunity-map/seed.ts` 会因 `bdViews` 无扩展名报 `ERR_MODULE_NOT_FOUND`，与 storytelling-map 升级无关，需单独修复模块解析。

任务：

- [x] **A0 诊断**：核对 vendored 组件哈希一致；本地构建/线上检查 Europe Atlas、`/atlas/`、`/opportunity-map/`；运行 `test:opportunity-map`、`test:intel-map`、`test:opportunity-atlas-report` 并记录上述结论。
- [x] **A1 Staging 脚本**：新增 `scripts/stage-europe-atlas.mjs`，支持源/展示漂移检查、manifest-only 回退与 `staging-manifest.json`；`--check` 已通过。
- [x] **A2 重新构建并发布三图（静态资源已 staged）**：已从 storytelling-map 最新 `atlas-output/{europe-tz,europe-geothermal,cee-ukraine-energy}` 更新 `public/europe-atlas/`（hashed assets、投影/栅格变体、预览图、数据），旧路由保持；待合并部署后线上复验（A6）。
- [x] **A3 文案与界面同步**：`/atlas/` 与 `/europe-atlas/` 提示已更新为 4 投影 / 9 风格 / 设置面板 / 图层开关。
- [x] **A4 Atlas 浏览器回归**：新增 `scripts/test-atlas-interactive.mjs`（三图 ready、4 projections、9 styles、图层开关与 0 错误）和 `scripts/test-atlas-assets.mjs`；均已通过。
- [x] **A5 纳入 CI**：`check:content`/`check:atlas-staging` 接入 `npm run ci`；`test:atlas-assets`、`test:atlas-interactive`、`test:public-market`、`test:itt-report` 接入 `ci.yml`；Service Worker 升级 `v1.4.0` 并覆盖 `/itt/` 私有路径。
- [x] **A6 线上复验**：第二分支合并部署 main `7b19d10` 后，生产 `/atlas/`、`/europe-atlas/` 及三张交互页均 200；生产运行 `test:convergence`、`test:atlas-assets`、`test:atlas-interactive` 均通过（4 投影/9 风格/图层开关正常）。
- [x] **A7 周报链路修复与验证**：修复 `report:atlas` 默认 seed 的 Node 24 TS 模块解析；`npm run report:atlas -- --as-of 2026-12-04 --qa` QA 33/33，`test:opportunity-atlas-report` 3/3 通过。
- [x] **A8 文档收口**：更新 `docs/prd/opportunity-atlas-report.md` 的组件同步边界、新版引擎设置与 Europe Atlas staging 说明；未改变 Supabase/RLS 与数据边界。

## P2 · 市场情报（公开白名单）

- [x] PR-04 公开市场读模型迁移/视图/RLS/许可/撤回与本地 SQL 测试：`supabase/migrations/20261223090000_public_market_read_model.sql`、`supabase/tests/public_market_read_model.sql`（7 migrations / 4 tests 通过；视图为 `om_public_market_events` / `om_public_market_detail`，未覆盖旧表、未写生产）。
- [x] 公开市场只读适配器：`src/lib/opportunity-map/publicMarket.ts` + `scripts/test-public-market.mjs`（10/10：白名单字段、未知日期/缺坐标、不补造位置、拒绝内部/撤回行、REST 安全约束）；尚未接入公开 UI（当前无已批准真实事件）。
- [x] 公开市场界面预览：新增 `/market/`，使用 `createPublicMarketFetcher` 读取 `om_public_market_events`，分别展示已定位 / 仅区域 / 未知日期，来源与关联专题可点击，读取失败显式报错且不静默切样例；`?sample=1` 仅展示明确标注的合成样例（北海水深/过渡带 → Atlas TZ 专题 → 过渡带能力专题跨产品路径）。
- [x] 地图首页切换：根 `/` 已渲染机会地图组件，`/opportunity-map/` 兼容并统一 canonical；旧首页完整保留于 `/overview/` 回退入口；`test:convergence` 已断言根地图、overview 回退与 `/market/` 200。
- [x] 公开市场读模型迁移 `20261223090000` 已应用到生产 Supabase（仅白名单视图结构，当前真实公开事件 0 条）；生产匿名读取返回 `[]`。
- [x] 首批真实公开事件来源许可与编辑审核发布：来源为 Federal Register 官方文档（美国联邦政府作品，公有领域）；已发布 8 条经核对的事件（DOI/BOEM 4 条、NMFS 海洋地球物理调查公告 4 条），全部为 region 粒度、无坐标，匿名 API 已返回 8 条（详见 `docs/prd/convergence-license-and-ownership.md`）。
- [x] 公开市场持续采集管线：新增 `scripts/federal-register-market-events.mjs`、离线测试（7 项）与 `.github/workflows/market-collect.yml`，定时从 Federal Register 官方 API 生成 BOEM/NMFS 海洋能源与地球物理调查**待编辑审核草案**并写入私有数据仓 `market/`；不自动发布、不猜坐标，按文档号去重（详见 `docs/ops/public-market-collection.md`）。

## P3 · 船位情报

- [x] 前端船位时间轴：`src/lib/opportunity-map/vesselTimeline.ts` + 既有 AIS 详情面板集成（24h/7d/30d、截止滑块、缺口段、越界/过期/无信号、明确不可据此判断闲置/停租/未来运力）；`test:intel-map` 合成回归通过。
- [x] 授权 AIS 开放数据历史积累试点：新增 `scripts/ais_opendata.py`、9 项离线测试与 `.github/workflows/ais-opendata-collect.yml`，基于 Fintraffic Digitraffic 公开 AIS（CC BY 4.0）每 12 小时采集芬兰水域 offshore/subsea/survey 关键词候选船（首次快照 951 个在线目标筛出 5 艘），写入私有历史库 `ais/opendata_tracking.sqlite` 并导出 30 天带署名/许可元数据历史；与按需手动触发的 VesselFinder 采集完全隔离，不公开点位（2026-12-23 工作流运行 `51163717357` 成功，在线 961 → 筛选 5 艘，私有仓提交 `54dfc81`；详见 `docs/ops/ais-opendata-collection.md`）。
- [x] 逐源公开/再分发许可复核（2026-12-23）：VesselFinder Terms of Use §5.2/5.3/7.4/8/9 禁止系统性采集、归档/构建数据集以及未经书面许可的再分发或公开显示。决定：公开船位视图与比较模式保持关闭、无公开点位；`.github/workflows/ais-collect.yml` 已移除定时触发并增加 `OCEANHUB_AIS_COLLECT_ENABLED=true` 门禁；2026-12-24 负责人确认已取得许可（仅限内部留存、不可分发）并启用该变量，定时触发已调整为每 2 天一次（`15 3 */2 * *` UTC）；PostGIS/受控单船历史查询随授权来源替换一并接入（详见 `docs/prd/convergence-license-and-ownership.md`）。

## P4 · ITT 跟踪

- [x] 个人归属基础：`20261224091000_personal_itt_report.sql`（`om_itt_assignments`、仅本人 RLS、服务端管理员分配/撤销、`om_my_itt_report` / `om_my_itt_detail` 本人隔离与 7 天窗口/逾期/缺日期/币种口径、审计）及 SQL 测试；迁移已应用到生产，尚未分配真实 owner。
- [x] `/itt/` 周汇报页：统一账号登录、未来 7 天/逾期/需决策/缺日期、里程碑与变更详情、16:9 冻结演示、退出清理与无私有缓存；`scripts/test-itt-report.mjs` 通过。
- [x] `20261224091000_personal_itt_report.sql` 已应用到生产 Supabase（迁移记录与函数/表已核对；owner 无归属时返回安全空报告）。
- [x] 真实 owner 归属清单、分配与第二账号实测：15 条 `reviewed/internal` ITT 逐条分配至当前活跃 owner（15 条 active assignment / 15 条审计事件，1 条 `rejected/internal` 旧合并记录排除）；生产 owner 报告返回 `unique_itt=15`，第二账号返回 `unique_itt=0`（详见 `docs/prd/convergence-license-and-ownership.md`）。

## P5 · Atlas / 能力内容

- [x] 内容集合与构建校验：`src/content.config.ts` 新增 `atlasTopics` / `capabilityTopics` schema；`scripts/check-content-contracts.mjs` 校验 slug/语言/负责人/审阅日期/来源/关联 ID/旧锚点/禁止私有字段，已接入 `npm run ci`。
- [x] 首批 3 篇 Atlas 专题与 3 篇能力专题样稿及独立路由（`/atlas/<slug>/`、`/capabilities/topics/<slug>/`）；`/atlas/` 与 `/capabilities/` 已加专题入口，原有锚点和搜索保留。
- [x] 跨产品合成验收路径：`/market/?sample=1` 合成北海浅水事件链接 `/atlas/europe-tz-shallow-water/` 与 `/capabilities/topics/transition-zone-survey/`；`test:public-market-ui` 覆盖样例/空态/错误态与关联链接。
- [x] 6 篇样稿的编辑审阅签字：逐篇核对图面统计、标准与案例引用、边界措辞及关联 ID，修正 CEE 图 3D 区块计数表述；审阅记录见 `docs/prd/convergence-editorial-review.md`（OceanHub Editorial 在产品负责人授权下完成，AI 辅助核对；不代表外部人类专家意见）。

## P6 · 放量试运行、运营固化与冗余清理

> 执行看板：[`tasks/p6-closure.md`](p6-closure.md)

- [x] 文档权威对齐与运维收口：`README.md` 已同步至 2026-12-23 收敛版现状；`docs/ops/intel-supabase-delivery.md` 已补充 KB 定期同步节奏与凭据轮换规范。
- [ ] 真实业务闭环：在 `ITTer` 源台账补齐 13 条活跃 ITT 缺失的截止日期并增量重导，完成首期 `/itt/` 16:9 真实周报试跑。
- [ ] 公开市场数据源扩展与周度审阅：固化 Federal Register 草案周审节奏，并评估接入 1–2 个欧洲/北海合规免版权官方源。
- [ ] 验收基线与旧入口治理：补齐 390px 移动端与带网络配置的性能实测；待连续两轮发布稳定后评估 `/overview/`、`/scope/`、`/partners/`、`/respond/`、`/briefcase/` 去留。

## 当前验证命令

```powershell
npm run ci
npm run test:intel-map
npm run test:opportunity-map
npm run test:oceanhub-backend
npm run test:supabase-local
npm run test:deployed   # 需先部署到 Pages 或设置 OCEANHUB_TEST_BASE_URL
```

## 约束

- 公共仓库只提交代码、公开内容与合成样例；内部 KB/AIS/ITT/私有 bundle 绝不进入公开构建、公共 API、日志或 artifacts。
- 不新增第四个工作台；不开放专题制图器；不在首期做全球实时 AIS、团队 CRM、在线 Wiki 或全站框架替换。
- 任何越权/数据泄漏优先关闭对应通道，不回退到更宽权限版本。
