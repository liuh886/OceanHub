# OceanHub 内部情报地图 v1（三图层 + AIS 长效跟踪）

Status: 已上线并完成生产验证（2026-12-22）
Date: 2026-12-22
Owner: OceanHub 产品 / 技术文档
Scope: 内部情报地图（完全对内）

---

## 1. 目标

- 在 OceanHub 既有机会地图上叠加三层内部情报：**船舶与物探公司动态（Layer 1）**、**市场信息 / 机会地图（Layer 2）**、**跟踪项目 / ITT（Layer 3）**。
- 用同一张地图同屏观察“我方与对手船队运力 / 客户与档期 → 区域市场机会窗口 → 我方正在跟踪的 ITT”。
- 建立可持续累积的 AIS mini DB：定时采集目标船队公开船位与轨迹，近 30 天窗口可回放，支持后续精准定位或付费历史数据源替换。
- 保持内部数据边界：全部数据留在本地私有 bundle 与 gitignored SQLite，不进入公开静态构建。

## 2. 非目标

- 不设 partner / public 导出，不将内部情报地图作为伙伴分享通道；伙伴分享能力独立建设。
- 不在 `225_Strategy` 中重复抄录 ITT 明细；Layer 3 直接读取 ITTer → OceanHub Canonical ITT 数据。
- 不将内部 AIS / 竞对数据写入 public `storytelling-map` 或公共静态构建。
- 不替代既有 4 个 BD 视图（Pre-ITT Timeline、Partner Capability Pack、历史授标画像、16:9 汇报）。
- 不新增 Supabase 数据表；生产通道复用现有 `om_layers` / `om_map_features` 的审核与 RLS，仅新增 `oc-intel-*` 禁止公开/伙伴发布的约束迁移。
- 无坐标时不补造点位；不把公开 AIS 当作精确定位或权威仲裁依据。

## 3. 三图层定义与字段映射

### 3.1 Layer 1：船舶与物探公司动态

SSOT：`225_Strategy/_竞争对手/*.md`（含 BGP 自身基准与 `_二线与区域玩家观察.md`），由 `225_Strategy/_资料/build_oceanhub_map.py` 编译到 `_资料/oceanhub_map_layers.json`（`schema_version: 1.2`，`audience: internal_only`）。

当前规模：**72 条 = 46 条公司事件卡 + 26 条船队活动**，另叠加 AIS 轨迹与最新船位。

#### 3.1.1 公司事件卡 `layer_company_events`（46 条，覆盖 14 家公司）

来源：`_竞争对手/*.md` 中 `## 公开事件卡片（Event Cards · OceanHub 地图源）` 下的 `> [!info] YYYY-MM-DD | 标题` 块。

| 字段 | 说明 / 枚举 |
| --- | --- |
| `event_id` | 唯一去重键，如 `EVT-TGS-20261203-01` |
| `company` | 公司名（按公司着色） |
| `is_self_benchmark` | 是否我方基准（BGP 高亮放大） |
| `is_tier2_tracker` | 是否二线跟踪（点更小） |
| `date` / `title` | 事件日期与标题 |
| `event_type` | `contract_award` / `multi_client` / `obn` / `fleet_move` / `wind_ccs` / `corporate` |
| `status` | `announced` / `active` / `completed` / `delayed` / `confirmed` 等（以契约与样本为准） |
| `related_opp_id` | 可选，反向关联 Layer 2 机会 |
| `region` / `location` / `lat` / `lng` / `geo_precision` | 区域、位置与坐标精度（`basin` / `port` / `country` 等） |
| `client` / `vessels` / `specs` / `summary` / `signal` | 业务内容与判断信号 |
| `source` / `source_file` | 证据来源与知识库源文件 |

渲染：地图点（按公司着色，自身基准较大、二线跟踪较小）；tooltip / 详情抽屉展示事件证据与 `source` / `source_file`。

#### 3.1.2 船队活动 `layer_fleet_activity`（26 条）

来源：知识库船队活动卡 / 区域市场卡片编译结果。

| 字段 | 说明 / 枚举 |
| --- | --- |
| `id` | 活动唯一键 |
| `company` / `entity_role` | 公司；`self_benchmark` / `competitor` |
| `vessels` | 船名列表 |
| `vessel_role` | `streamer` / `obn` / `source` / `csem` / `das` |
| `status` | `active` / `mobilizing` / `upcoming_2027` / `repair` |
| `region` / `country` / `basin_or_field` | 区域、国家、盆地 / 油田 |
| `client` / `survey_type` / `area_sqkm` / `window` | 客户、作业类型、面积、窗口 |
| `lat` / `lon` | 活动点位（无坐标不生成点） |
| `source_file` / `source_id` | 来源文件与来源编号 |

渲染：船队活动点；开关与计数归入 Layer 1 船队图层。

#### 3.1.3 AIS 轨迹与最新船位 `fleet_tracks_30d`

来源：`.private/ais/fleet_tracking.sqlite` 经 `scripts/ais_tracker.py export` 导出，写入 `fleet_tracks_30d.json` 与 intel bundle。

| 字段 | 说明 |
| --- | --- |
| `window_days` | 默认 30 |
| `vessels[].vessel_key` / `name` / `company` | 船只主键与归属 |
| `entity_role` / `vessel_role` / `status` | 与 Layer 1 船队活动对齐 |
| `imo` / `mmsi` / `callsign` / `flag` / `vessel_type` | 身份与船型信息 |
| `latest_position` | `observed_at / lat / lon / sog / cog / source_provider / source_url / within_window` |
| `track` | GeoJSON `MultiLineString`，按 12 小时断段后的近 30 天轨迹 |
| `window_point_count` / `first_seen_in_window` / `last_seen_in_window` | 窗口内点数与首末观测时间 |
| `collect_status` | 最近采集状态（成功 / 无 MMSI / 错误等） |

渲染：轨迹线（按公司着色）+ 最新船位点（仅 `within_window !== false` 时绘制）。

### 3.2 Layer 2：市场信息 / 机会地图

SSOT：`225_Strategy/_区域市场/*.md` 中 `> [!tip] OPP-ID | 标题` 卡片，编译到 `layer_market_opportunities`。

当前规模：**29 条**。

| 字段 | 说明 / 枚举 |
| --- | --- |
| `opp_id` | 机会编号（唯一键） |
| `opp_type` | `active_tender` / `pre_itt_ep` / `licensing_round` / `psc_commitment` / `multi_client_prefund` / `national_program` / `ccs_storage` / `frontier_seismic` 等 |
| `status` | `open` / `upcoming` / `active` / `closed` |
| `priority` | `P0` / `P1` / `P2` |
| `title` / `region` / `country` / `location` | 标题与地理 |
| `lat` / `lng` / `geo_precision` | 坐标与精度 |
| `agency` / `survey_type` / `area_sqkm` / `budget_usd_m` | 业主 / 机构、作业类型、面积、预算（百万美元） |
| `window` / `deadline` | 窗口与截止 |
| `summary` / `bgp_angle` | 摘要与我方切入角度 |
| `source` / `source_file` | 证据来源与源文件 |

兼容规则：前端 `normalizeMarketOpportunity` 优先读取 v1.2 字段；缺失时回退到 v1.1 字段（`id` / `basin_or_block` / `operator` / `opportunity_type` / `lon` / `source_id`）。地图点按 `priority`（P0 / P1 / P2 / 其他）着色。

### 3.3 Layer 3：跟踪项目 / ITT

SSOT：`ITTer` → OceanHub Canonical ITT 数据（现有 ITT 管线），当前 **15 条**内部标案。Layer 3 直接复用 OceanHub 既有 ITT 图层与详情，不在 `225_Strategy` 中重复；以 `country` / `lat` / `lon` 与 Layer 1/2 同屏叠加。知识库 JSON 中 `layer_tracked_itts` 仅保留衔接说明（`render_mode: direct_join_in_oceanhub`）。

---

## 4. 数据流

```text
Vault 225_Strategy
  _竞争对手/*.md + _区域市场/*.md
        │  build_oceanhub_map.py（校验唯一键/坐标/YAML）
        ▼
  _资料/oceanhub_map_layers.json  (schema 1.2, internal_only)
        │
        │                                   ITTer
        │                                     │ OceanHub Canonical ITT 导出
        │                                     ▼
        │                     .private/itt-extraction/opportunity-bundle.json
        │                                     │
        ├── ais_tracker.py sync-kb ──► .private/ais/fleet_tracking.sqlite
        │        collect ──► VesselFinder 公开页 / 公开 ml3+track 接口
        │        export ──► .private/ais/fleet_tracks_30d.json
        │                └► .private/itt-extraction/intel-map-bundle.json
        │                                     │
        └──────────────► scripts/serve-private-opportunity-bundle.mjs
                         (127.0.0.1:8787)
                         /intel-map-bundle.json
                         /opportunity-bundle.json
                                      │
                                      ▼
               src/lib/opportunity-map/intelLayers.ts
               （归一化 v1.1/v1.2 → GeoJSON sources）
                                      │
                                      ▼
               atlas-map-component（MapLibre layers）
               轨迹线 / 船位点 / 船队活动点 / 公司事件点 / 市场机会点 / ITT 图层
```

- 私有 bundle 目录 `.private/itt-extraction/` 与 `.private/ais/` 均 gitignored，不提交、不进入公开静态构建。
- bundle 服务仅绑定 loopback，只暴露两个 JSON 路径；前端仅接受 HTTPS 或 loopback HTTP。
- 地图左侧提供三个情报图层开关与计数（船舶动态 / 市场机会 / ITT），tooltip 与详情抽屉展示证据与来源。

### 4.1 生产通道（认证成员可读，复用现有表）

```text
.private/itt-extraction/intel-map-bundle.json
        │  npm run intel:prepare-import
        ▼
.private/itt-extraction/intel-map-import/
  manifest.json + layers/*.layer.json + features/*.geojson
        │  /manage/ 工作台：upsert_layer → import_features → admin review(internal)
        ▼
Supabase om_layers + om_map_features（reviewed + internal, oc-intel-*）
        │  RLS：仅 om_private.is_member() 的登录成员可读；匿名/普通注册不可读
        │  数据库约束：oc-intel-* 禁止 public/partner
        ▼
src/lib/opportunity-map/client.ts（?data=supabase）
  自动识别保留图层，重建同一 IntelMapBundle 与六类 MapLibre 图层
```

- 保留图层 ID：`oc-intel-company-events` / `oc-intel-fleet-activity` / `oc-intel-ais-tracks` / `oc-intel-ais-latest` / `oc-intel-market`。这些图层不进入普通“业务图层”勾选列表。
- `?intel=` URL 调试加载仅限 `?data=local` 本地预览；生产模式不再从 URL 加载内部 bundle，避免绕过授权通道。
- 迁移 `20261222090000_oceanhub_intel_layers_internal_only.sql` 只增加内部情报层仅允许 `internal` 的 CHECK 约束，不新增表。导入步骤详见 `docs/ops/intel-supabase-delivery.md`。

## 5. AIS 采集与规则

### 5.1 mini DB

- 路径：`.private/ais/fleet_tracking.sqlite`（SQLite，WAL，gitignored）。
- 表：`vessels`（目标船与身份/采集状态）、`vessel_identifiers`（IMO / MMSI / 呼号等标识及置信度）、`fleet_activities`（KB 船队活动快照）、`ais_positions`（位置点，含 `observed_at`、`fetched_at`、`lat/lon`、`sog/cog`、`source_provider`、`source_url`、`raw_json`）。
- 去重：`ais_positions` 以 `(vessel_key, observed_at, lat, lon)` 唯一约束；同一轨迹段内连续相同坐标不重复追加。

### 5.2 身份匹配与目标船

- `sync-kb` 从 `layer_fleet_activity` 导入活动并抽取目标船，过滤 `TBD` / `UNKNOWN` / `N/A` 占位名，以归一化船名生成 `vessel_key`。
- 采集时按船名及别名提示做候选检索，进入公开船舶详情页解析 IMO / MMSI / 呼号 / 船旗等，并写入 `vessel_identifiers` 与 `identity_confidence`；匹配结果需人工复核（尤其改名、同名或区域二线船只）。
- 当前目标船 **37 艘**，采集成功 **37/37**；最近一次定时运行后私有仓快照约 **6,996** 个窗口内位置点（此前验收时约 6,685 点，持续累积中）。

### 5.3 采集与轨迹窗口

- 公开源：VesselFinder 公开船舶页及其公开 `ml3/track` 二进制接口（与详情页 / 地图前端同一公开数据）。
- 每次采集约获取近 24 小时轨迹；通过持续定时运行 `collect` 累积历史。
- `export` 仅输出最近 30 天窗口（`--window-days` 默认 30）的轨迹；AIS 中断超过 **12 小时**断开轨迹段；少于 2 点的段不生成线。
- 活动状态派生：最近一次 AIS 观测超过 **28 天**未更新 → `activity_status: "suspected_standby"`（疑似 standby / 非活动），否则 `active`；同时输出 `last_seen_age_days` 与 `standby_threshold_days: 28`。该字段只作派生提示，不改写知识库原始 `status`；前端以橙色虚线轨迹与琥珀描边船位点提示，tooltip / 详情展示状态与距今未更新天数。
- 无坐标不补造点位；最新船位带 `within_window` 标记，超出窗口不绘制在地图上。
- 采集失败记录到 `last_collect_status`，单船失败不中止整批。
- 定时采集：`.github/workflows/ais-collect.yml`（GitHub Actions，每日 UTC 01:30 / 13:30 加手动触发）从私有数据仓读取知识库快照，将 SQLite/近 30 天轨迹/内部 bundle 写回私有数据仓，不进入公开仓库或公共 artifact；未配置 Secrets 时安全跳过。配置说明见 `docs/ops/ais-collection.md`。

## 6. Map Atlas 支持边界

- 复用 `storytelling-map` Map Atlas 的渲染思路与配方模式：`lines` 画轨迹、`symbols` / `circle` 画船位与事件、`polygons`、样式 token、图例，以及 1920×1080 同源导出思路。
- OceanHub 继续使用已 vendor 的 `atlas-map-component`；内部图层以声明式 GeoJSON source + layer spec 传入。
- 内部 AIS / 竞对数据不进入 public `storytelling-map` 或公共静态构建；Map Atlas 仅提供通用渲染与导出能力。

## 7. 与既有 BD 视图的关系

§7.2 的 4 个 BD 视图全部保留：

1. Pre-ITT Timeline（早期窗口雷达）
2. Partner Capability Pack（伙伴定向清单）
3. 同海域 / 同业主历史授标画像
4. 16:9 内部汇报模式

内部情报地图是对地图图层的重构与增强，不替代上述 BD 视图，不改变伙伴可见性规则，也不新增 Supabase 表；生产通道复用现有 `om_layers` / `om_map_features` 并增加保留图层仅内部约束。

## 8. 验收口径

| 项目 | 验收标准 / 当前结果 |
| --- | --- |
| Layer 1 公司事件 | 46 条事件卡，14 家公司，事件类型枚举合法，全部有坐标；自身基准 / 二线跟踪标记正确 |
| Layer 1 船队活动 | 26 条，状态 / 船型角色枚举合法 |
| Layer 1 AIS | 37 艘目标船，近 30 天窗口导出；当前 37/37 采集成功、约 6,996 点（2026-12-22 最新快照）；>12h 断段、无坐标不补造 |
| Layer 2 市场机会 | 29 条，v1.2 字段完整，兼容 v1.1 旧字段 |
| Layer 3 ITT | 15 条内部标案，直接来自 OceanHub Canonical ITT，不在 225 重复 |
| ITTer 导出 | 15 条 ITT 导出 0 errors |
| OceanHub 构建检查 | `npm run check` 0 errors；`npm run build` 25 pages 成功 |
| 本地预览 | 三图层地图加载、三开关独立切换、五类对象 tooltip / 详情、standby 提示与静态模式防泄漏已通过 Playwright 验收；`npm run test:intel-map` 为可提交合成回归，并覆盖模拟实时 Supabase 通道（从 `oc-intel-*` 要素重建图层，不请求 bundle URL） |
| 生产通道代码 | `npm run intel:prepare-import` 对本机真实 bundle 校验产出 5 层 / 175 要素（46+26+37+37+29）；`npm run test:intel-import` 覆盖导入 Payload 与还原契约；保留图层 `oc-intel-*` 受数据库 CHECK 约束禁止 public/partner |
| 生产通道上线 | 迁移 `20261222090000_oceanhub_intel_layers_internal_only` 已应用生产；5 层 175 要素经 `om_write_layer`/`om_write_features`/`om_review_layer` 导入为 `reviewed/internal`；生产 RLS 验证匿名 0、普通用户 0、成员 5/175；匿名 REST 返回 `[]` |
| 生产 ITT | 15 条新包已对账导入为 `reviewed/internal`（预检 5 新增 / 10 更新 / 0 冲突）；旧拆分重复记录 1 条标记 `rejected/internal` 保留审计；生产旧编号 opportunityId 已绑定回 ITTer 台账 |
| 生产页面验收 | main `fb1bdba` 经 `Validate OceanHub`（PR #54/#55 与 main）→ `Deploy validated OceanHub artifact` 部署并验证 Pages；真实 owner 会话生产 `?data=supabase` 显示 72 船队/26 事件卡+37 AIS 艘/6,996 点、29 市场机会、15 ITT，六类图层齐全、无控制台错误；匿名实时模式情报区隐藏且不创建情报图层；`npm run test:deployed` 通过 |
| AIS 自动化 | `.github/workflows/ais-collect.yml` 已合并到 main，私有数据仓 `liuh886/OceanHub-intel-data` 已配置（private）并预置 KB/历史 DB；手动触发 run `50864394929` 成功，私有仓更新提交 `216047a` |
| AIS 单元测试 | `python -m unittest discover -s tests -p "test_ais_tracker.py" -v` 12 tests OK（含二进制解码、断段、30 天窗口、28 天 standby 边界、私有 hints 加载、watchlist 删除/改名/降级与静默日志） |
| Supabase 本地 SQL CI | `npm run test:supabase-local`：6 个迁移 + `oceanhub_access.sql` + `oceanhub_incremental_import.sql` + `oceanhub_intel_layers.sql` 全部通过（本机 PostgreSQL 16，无 Docker；`ci.yml` 已接入 PostgreSQL 16 并运行该测试）。
| 自审加固 | 2026-12-22：公开源码移除船名 hints 与硬编码公司颜色（改私有 `ais/search_hints.json` + 动态色板）；Actions 使用 `--quiet` 防日志泄漏；退出登录清除图例；补全本地 bundle HTML 转义与在途请求取消；无坐标船舶元数据生产往返保留；本地 bundle 服务校验 loopback Host；导入构建器先校验后清理且仅允许 `.private/` 输出。 |
| 可见性 | 完全对内；私有 bundle 不被 Git 跟踪、不进入公开静态构建；静态模式不请求内部 bundle、不创建内部图层；实时模式仅认证成员经 RLS 读取 reviewed/internal 保留图层；伙伴分享走独立授权 |

## 9. 风险与后续

- **公开源精度与可用性**：VesselFinder 公开页与 `ml3/track` 接口非正式 SLA，可能限流、改版或延迟；轨迹为公开 AIS 派生，不能当作精确定位。需监控采集失败率与字段变更，保留失败记录。
- **身份人工复核**：船名变更、同名船、缩写/占位名会造成误匹配；`vessel_identifiers` 与置信度需提供人工复核清单，必要时锁定 IMO/MMSI。
- **付费 provider 适配**：精确定位与更完整历史轨迹可替换为付费历史 API；`ais_tracker.py` 采集层按 provider adapter 思路扩展，保持 DB 与导出字段不变。
- **定时任务**：GitHub Actions 定时工作流已落地并手动实跑成功（run `50864394929`，私有仓 `216047a`）；需观察首个自然 cron 运行并配置失败告警。本机仍可手动或 Task Scheduler 运行 `sync-kb` / `collect` / `export`。
- **数据保留与备份**：明确 SQLite 与私有 bundle 的保留周期、清理策略和本机备份方式。
- **跨层关联**：`related_opp_id`（Layer 1 事件 → Layer 2 机会）与 ITT 的关联展示可按需增强，避免自动推断造成误关联。
- **后续运维**：按 12 小时 cron 持续采集并刷新内部情报图层（生产 Supabase 图层当前由管理员按 `docs/ops/intel-supabase-delivery.md` 流程刷新，未自动同步）；将当前 GitHub Secret token 轮换为仅私有数据仓权限的细粒度 PAT；按需更新私有仓 `ais/oceanhub_map_layers.json` 知识库快照。核心上线阻塞项已全部关闭。
