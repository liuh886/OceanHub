# OceanHub 收敛工程 · 落地任务板

> 方案：[`docs/prd/oceanhub-convergence.md`](../docs/prd/oceanhub-convergence.md)
> P0 盘点：[`docs/prd/convergence-p0-inventory.md`](../docs/prd/convergence-p0-inventory.md)
> 数据/内容基础：[`docs/prd/convergence-data-foundation.md`](../docs/prd/convergence-data-foundation.md)
> 公开市场读模型：[`docs/prd/public-market-read-model.md`](../docs/prd/public-market-read-model.md)
> 功能分支：`feat/oceanhub-convergence-p0-p1`

## 产品三步演进与 PRD 阶段映射

| 阶段 | 技术重点 | 对应 PRD 阶段 | 本轮目标 |
| --- | --- | --- | --- |
| 第一阶段 · 产品工程 | Astro/TypeScript、MapLibre、Design System、Supabase 权限、CI/CD | P0 基线、P1 外壳、PR-02/03 | 三入口导航、Atlas `/atlas/` 入口、能力库问题检索、地图运行时/会话模块拆分、PWA 私有路径绕过、远端构建部署 |
| 第二阶段 · 数据工程 | 实体与事件模型、PostGIS、历史数据体系、自动化采集、数据质量治理、来源与版本、内容生产流程 | P2 市场读模型、P3 船位、P4 ITT、P5 内容规范、PR-04 | 公开市场白名单读模型与可撤回测试、统一实体 ID/来源版本契约、历史数据与内容标准任务化 |
| 第三阶段 · 智能分析 | 分析服务、时空分析、趋势与异常、自然语言查询、AI 辅助研究、自动报告、证据追溯 | P6 之后 | 仅在数据资产与证据链稳定后启动；不提前扩张产品边界 |

## 三个时间积累型基础（越早越好）

- [x] **历史数据起点**：AIS 定时采集已积累 SQLite/私有仓历史（2026-12-22 快照 8,230 点，持续增长）；生产内部图层已可刷新。
- [ ] **统一行业实体体系**：定义 company / vessel / project / country / basin / capability 的稳定 ID、别名、来源与版本契约；先在文档/迁移中落地最小实体注册表，再接入市场/船位/ITT。
- [ ] **高质量专题内容标准**：Atlas 与能力专题统一“来源、更新时间、负责人/审阅、专业判断、适用边界”字段，并在构建时校验；现有 Atlas/能力内容先补规范化元数据。

## P0 · 基线、库存与发布边界

- [x] 路由/受众/许可 P0 盘点：`docs/prd/convergence-p0-inventory.md`。
- [x] 确认当前生产基线 `b39abc5`、内部数据/ITT/AIS 通道与 RLS 边界。
- [x] 确认当前没有可发布真实公开市场事件；公开市场模型只能使用合成测试数据，真实数据须逐条审核。
- [ ] 公开事件首批来源许可与个人 ITT 归属清单需负责人确认（见 P0 文档 §7；不阻塞工程骨架）。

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
- [ ] **A1 Staging 脚本**：在 OceanHub 新增 `scripts/stage-europe-atlas.mjs`：从 storytelling-map 的 `atlas-output/{europe-tz,europe-geothermal,cee-ukraine-energy}` 读取新构建；统一复制 hashed `assets/` 到 `public/europe-atlas/assets/`；把 HTML 的 `./assets/` 改写为 `../assets/`；保留 OceanHub 返回合集链接；复制 `data/`（含 `map.json`、带 hash 栅格/投影变体与按需 JSON）；刷新 `europe-atlas/*.jpg`；提供 `--check` 供 CI 检测展示页漂移。
- [ ] **A2 重新构建并发布三图**：用当前 storytelling-map 引擎重新 build/export `europe-geothermal`、`europe-tz`、`cee-ukraine-energy`，运行 staging 脚本更新 `public/europe-atlas/`，保持旧路由与原子页 URL 不变。
- [ ] **A3 文案与界面同步**：更新 `/atlas/` 与 `/europe-atlas/` 的交互提示，使其匹配新版设置面板、投影、风格和图层开关；保留“问题 → 地图 → 结论 → 方法/许可/边界”的结构。
- [ ] **A4 Atlas 浏览器回归**：新增（或并入现有测试）Playwright 检查：三张静态图 HTTP 200、`window.__atlas.ready === true`、预期图层数、图例开关改变 MapLibre layer visibility、0 page/console error、无外部请求/瓦片；保留 `/europe-atlas/{tz,geothermal,cee-ukraine}/` 与 `/atlas/` 路由检查。
- [ ] **A5 纳入 CI**：把 staging `--check`、Atlas 浏览器回归接入 `npm run ci`；确认 `/atlas/` 预览图、静态链接与 PWA 缓存版本（必要时 bump SW/缓存名使新资源生效）。
- [ ] **A6 线上复验**：收敛分支合并部署后复验 `https://liuh886.github.io/OceanHub/atlas/`、`/europe-atlas/` 及三张交互页均 200 且图层正常。
- [ ] **A7 周报链路修复与验证**：修复 `report:atlas` 默认 seed 的 Node 24 TS 模块解析（补 `.ts` 扩展名/改用构建产物/文档要求 `--bundle`），跑通一次 `npm run report:atlas -- --qa`，确认与新版 storytelling-map CLI 兼容。
- [ ] **A8 文档收口**：更新 `docs/prd/opportunity-atlas-report.md` 中 deck.gl 旧表述、组件同步边界与 Europe Atlas 升级/验证记录；本次不改变 Supabase/RLS、业务数据边界与静态公开包范围。

## P2 · 市场情报（公开白名单）

- [x] PR-04 公开市场读模型迁移/视图/RLS/许可/撤回与本地 SQL 测试：`supabase/migrations/20261223090000_public_market_read_model.sql`、`supabase/tests/public_market_read_model.sql`（7 migrations / 4 tests 通过；视图为 `om_public_market_events` / `om_public_market_detail`，未覆盖旧表、未写生产）。
- [ ] 公开市场事件 repository/详情与地图事件视图（待 P0 来源许可与 UI 评审后再接真实数据）。
- [ ] 地图首页切换评审（先原地图灰度，达到 P2 门槛后再切根首页）。

## P3 · 船位情报

- [ ] 最新船位/单船轨迹/时间轴/缺口/跨经线/过期语义；逐源许可与授权范围确认。
- [ ] 与现有私有 AIS mini DB 及生产内部图层对接；保持公开/内部边界。

## P4 · ITT 跟踪

- [ ] `my_itt_report` / `my_itt_detail` 本人归属与行级权限、版本/历史、第二账号与撤权测试。
- [ ] 周汇报（截至时刻、7 天窗口、未来到期、逾期未关闭、需要决策、里程碑与变更依据）与 16:9 冻结。

## P5 · Atlas / 能力内容

- [ ] 三篇 Atlas 专题文章与三篇能力专题按“问题 → 定位观察 → 边界/方法/来源”完成编辑审阅。
- [ ] 内容集合/构建校验（slug、语言、负责人、审阅日期、来源、关联 ID、旧锚点、反向链接）。
- [ ] 跨产品合成验收故事：公开事件 → Atlas → 能力/案例 → 返回原筛选与视口。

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
