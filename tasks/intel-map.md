# 内部情报地图三图层与 AIS 长效跟踪 — 任务记录

> 日期：2026-12-22
> 规格：[`docs/prd/intel-map-v1.md`](../docs/prd/intel-map-v1.md)
> 知识库契约：`D:\Documents\zhihaol\200_Area\225_Strategy\_资料\OceanHub情报地图数据契约_v1.md`
> 上级计划：[`tasks/convergence.md`](convergence.md) · 早期计划归档：[`tasks/archive/task.md`](archive/task.md)

## 已完成

### M0 · 知识库数据契约与编译（v1.1 / v1.2）

- [x] 落地 `225_Strategy` 数据契约 v1，补充 2026-12-22 v1.1（公司事件卡 `EVT-*`）与 v1.2（供需分离双卡片 `EVT-*` / `OPP-*`）升级。
- [x] 恢复知识库源文件路径 `_竞争对手/` 与 `_区域市场/`。
- [x] `_资料/build_oceanhub_map.py` 校验 YAML、`event_id` / `opp_id` 唯一性与经纬度合法性，生成 `oceanhub_map_layers.json`（`schema_version: 1.2`，`audience: internal_only`）。
- [x] 当前数据：公司事件 46 条（14 家公司）、船队活动 26 条、市场机会 29 条；Layer 1 合计 72 条。

### M1 · 本地私有 bundle 与 AIS mini DB

- [x] 新增 `scripts/ais_tracker.py`（仅标准库）：`sync-kb` / `collect` / `export` 三个命令。
- [x] SQLite `.private/ais/fleet_tracking.sqlite`（gitignored）：`vessels`、`vessel_identifiers`、`fleet_activities`、`ais_positions` 表与唯一约束。
- [x] AIS 采集：VesselFinder 公开船舶页 + 公开 `ml3/track` 接口；当前 37/37 艘目标船采集成功，最新快照约 6,996 个窗口内位置点（持续累积）。
- [x] 导出规则：近 30 天窗口；AIS 中断 >12h 断段；无坐标不补造；最新船位带 `within_window`。
- [x] 私有 bundle：`.private/itt-extraction/intel-map-bundle.json`（KB 三图层 + AIS 轨迹）与 `.private/itt-extraction/opportunity-bundle.json`（Layer 3 ITT，当前 15 条）。
- [x] `scripts/serve-private-opportunity-bundle.mjs` 仅 loopback 提供 `/intel-map-bundle.json` 与 `/opportunity-bundle.json`。
- [x] 内部数据边界：`.private/` 全程 gitignored，不进入公开静态构建。

### M2 · 前端三图层

- [x] `src/lib/opportunity-map/intelLayers.ts` 归一化 KB v1.1 / v1.2，构建 GeoJSON sources。
- [x] 渲染 Layer 1 公司事件点 / 船队活动点 / AIS 轨迹线与最新船位点、Layer 2 市场机会点、Layer 3 既有 ITT 图层。
- [x] 左侧三个情报图层开关与计数；tooltip / 详情抽屉展示证据与来源。
- [x] 复用已 vendor 的 `atlas-map-component` 与 Map Atlas 渲染配方思路（lines / symbols / circle / 样式 token / 图例）。

### M3 · 验收

- [x] ITTer 15 条 ITT 导出 0 errors。
- [x] OceanHub `npm run check` 0 errors；`npm run build` 25 pages 成功。
- [x] 本地预览三图层地图加载验证。
- [x] 文档：更新 `OceanHub.PRD.md`、`ITT.PRD.md` 衔接段，新增 `docs/prd/intel-map-v1.md` 与本文。
- [x] 三图层开关逐一切换，核对计数与地图要素一致（Layer 1 = 72 + AIS 37 船，Layer 2 = 29，Layer 3 = 15）。
- [x] 核对 tooltip / 详情抽屉的证据、来源与 `source_file` 展示，无控制台 / 页面错误。
- [x] 验证 AIS 轨迹断段（>12h）、窗口外最新船位不绘制、无坐标数据不出现伪造点位。
- [x] 检查 1920×1080 汇报视图与 4 个既有 BD 视图无回归。
- [x] 记录 QA 截图 / 结果（`.private/itt-20261222/`）并更新规格验收状态。
- [x] 新增可提交合成浏览器回归 `npm run test:intel-map` 并接入 `ci.yml`。
- [x] `npm run test:supabase-local`：6 个 Supabase 迁移与 3 份访问/增量导入/内部情报层 SQL 测试通过（本机 PostgreSQL 16，无 Docker）；`ci.yml` 已接入 PostgreSQL 16 并运行该测试。
- [x] AIS 疑似 standby 阈值调整为 >28 天；前端元信息、橙色虚线/琥珀描边、tooltip/详情提示同步。
- [x] 新增 `.github/workflows/ais-collect.yml` 与 `docs/ops/ais-collection.md`；纳入 CI policy governed workflows。
- [x] 内部情报生产通道：复用现有 `om_layers` / `om_map_features`，保留 `oc-intel-*` 图层与数据库仅 internal 约束（迁移 `20261222090000_oceanhub_intel_layers_internal_only.sql`）；新增 `scripts/build-intel-map-import.mjs`、`scripts/test-intel-import.mjs`；实时模式自动从授权图层重建三图层，`?intel=` 仅限本地预览。
- [x] 本机生成生产导入载荷 `.private/itt-extraction/intel-map-import/`：5 层 / 175 要素（46+26+37+37+29），已通过生产校验规则；交付说明 `docs/ops/intel-supabase-delivery.md`。
- [x] `npm run test:intel-map` 增加模拟实时 Supabase 通道回归：认证成员从 `oc-intel-*` features 重建图层、保留图层不进入业务图层列表、不请求 bundle URL。
- [x] 新增只读 ITT 生产对账脚本 `scripts/reconcile-itt-export.mjs` 与 `docs/ops/itt-production-reconciliation.md`；基于旧生产快照与当前 15 条导出生成 `.private/itt-20261222/reconciliation.md`：同编号 10 条（标题相近 1 / 表述差异大 9）、仅导出新增 5 条、仅生产旧记录 1 条。
- [x] 生产 Supabase 迁移已应用（`20261222090000`）；5 个 `oc-intel-*` 图层 / 175 要素已导入并审核为 `reviewed / internal`；生产 RLS 验证匿名 0、普通用户 0、成员 5/175。
- [x] 生产 ITT 对账导入完成：ITTer 10 条同编号 opportunity_id 绑定生产现有 ID，保留生产已确认的 closed 状态；预检 5 新增 / 10 更新 / 0 冲突；15 条已审核为 `reviewed / internal`，旧拆分重复记录 1 条标记 `rejected / internal`。
- [x] 自审加固：细项见 `docs/prd/intel-map-v1.md` 验收表“自审加固”（`--quiet`、私有 hints、动态公司颜色、退出登录清图例、XSS 转义、请求取消、无坐标船往返、Host 校验、导入输出仅 `.private/` 且先校验后清理）。

## 待办

### 上线准备（已完成，详见 `docs/prd/intel-map-v1.md` §9 / 交付说明）

- [x] 配置 GitHub Secrets：`OCEANHUB_AIS_DATA_REPO`（`liuh886/OceanHub-intel-data`，private）与 `OCEANHUB_AIS_DATA_TOKEN`；KB 快照存入私有仓 `ais/oceanhub_map_layers.json`（因 95 KB 超过 Secret 大小限制）；手动触发 `Scheduled AIS fleet collection` run `50864394929` 成功，私有仓更新提交 `216047a`。
- [x] 提交/推送（PR #54/#55/#56 → main `3de6914`）并在 Pages 部署后用真实 owner 会话验收生产 `?data=supabase`：Layer 1 72 条 + AIS 37 艘/8,230 点、Layer 2 29、Layer 3 15；匿名实时模式隐藏情报区；`npm run test:deployed` 通过；定时采集最新快照已同步刷新到生产内部图层。
- [x] 跑通远端 `Validate OceanHub`（PR + main）、`Deploy validated OceanHub artifact` 与 Pages `build-info.json` revision 校验。
- [x] 确认 Vault 知识库源文件（`_竞争对手/`、`_区域市场/`）更新流程与 `oceanhub_map_layers.json` 重新导出节奏（已固化至 `docs/ops/intel-supabase-delivery.md` §6）；细粒度 PAT 撤销与 Deploy Key 复核转入 `tasks/p6-closure.md` §1 跟踪。

### 后续优化

- [ ] 本机可选 Task Scheduler 与失败告警（若未启用 GitHub Action）。
- [ ] 身份人工复核：输出待复核匹配清单（同名 / 改名 / 置信度低），支持人工确认或锁定 IMO/MMSI。
- [ ] Provider 适配：为精确定位 / 付费历史轨迹 API 抽象采集 adapter，保持 DB 与导出契约不变。
- [ ] 公开源监控：跟踪 VesselFinder 页面与接口变化、采集成功率与限流。
- [ ] 数据保留：明确 SQLite 与私有 bundle 的保留周期、清理与备份策略。
- [ ] 跨层关联增强：`related_opp_id`（Layer 1 → Layer 2）与 ITT 的同屏联动展示。
- [ ] Map Atlas 内部导出：评估基于内部数据生成 1920×1080 同源汇报图，严格不进入 public storytelling-map。

## 相关文件

- 规格：`docs/prd/intel-map-v1.md`
- 前端：`src/lib/opportunity-map/intelLayers.ts`、`src/lib/opportunity-map/client.ts`
- 生产通道：`scripts/build-intel-map-import.mjs`、`docs/ops/intel-supabase-delivery.md`、`supabase/migrations/20261222090000_oceanhub_intel_layers_internal_only.sql`
- AIS：`scripts/ais_tracker.py`、`.private/ais/fleet_tracking.sqlite`、`docs/ops/ais-collection.md`
- 私有 bundle 服务：`scripts/serve-private-opportunity-bundle.mjs`
- 定时采集：`.github/workflows/ais-collect.yml`
- 回归：`npm run test:intel-map`、`npm run test:intel-import`、`tests/test_ais_tracker.py`、`npm run test:supabase-local`
- 知识库：`D:\Documents\zhihaol\200_Area\225_Strategy\_资料\oceanhub_map_layers.json`
