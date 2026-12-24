# 机会地图（Opportunity Map）PRD v0.1 — 全球机会沙盘

> **历史归档（2026-12-24）**：本页保留 2026-12-04 早期设计草案。现行方案与进度见 [`docs/prd/oceanhub-convergence.md`](../oceanhub-convergence.md)、[`tasks/convergence.md`](../../../tasks/convergence.md) 及 [`tasks/p6-closure.md`](../../../tasks/p6-closure.md)；2026-12-12 阶段计划已归档至 [`tasks/archive/task.md`](../../../tasks/archive/task.md) 和 [`tasks/archive/opportunity-map-todo.md`](../../../tasks/archive/opportunity-map-todo.md)。

- 状态：**草案，待确认后进入开发**
- 日期：2026-12-04
- 归属：OceanHub 产品主线之一，与 Decision Scoper / EOI Studio 并行
- 关系：本文件是 `OceanHub.PRD.v0.2-draft-2026-12-04` 中“全球 ITT 机会地图”主线的前端与数据落地设计，不替代总 PRD
- 目标读者：实现这套系统的工程师 / 架构师
- 一句话：**一个平面、连续缩放、以国家为抽屉的全球机会沙盘。先让机会被看见，再让市场信息有地方沉淀。**

---

## 0. 已锁定的产品决策

以下来自 2026-12-04 的需求确认，开发中不再反复讨论：

| # | 决策 | 对实现的影响 |
|---|---|---|
| 1 | **平面地图**，不做 3D 地球 / 地形 | MapLibre GL JS 平面视图；禁用旋转与俯仰，北向上；连续缩放 |
| 2 | **复用现有 Astro 站点**（GitHub Pages） | 新路由 `/opportunity-map/`，沿用 Layout、主题、CI 与 GitHub Actions |
| 3 | **非公开数据放 Supabase** | 表、RLS、视图按 Supabase Postgres 设计；公开站点只放脱敏/样例数据 |
| 4 | **真实数据上线前先做用户系统** | v0.1 不做登录；v0.2 接 Supabase Auth + `om_memberships`，只有符合条件用户可看最新内容 |
| 5 | **v0.1 以前端为主** | 先做可交互地图 + 数据契约 + 表设计；解析器、抓取、审核后置 |
| 6 | **国家/区域是一切市场信息的聚合容器** | `om_market_intel` 可扩展记录模型，新增信息类型不改表结构 |
| 7 | **ITT 是第一个记录类型，不是唯一** | 主表叫 `om_opportunities`，`record_type` 区分 tender / lead / award 等 |

---

## 1. 产品定位

### 1.1 要解决的问题

业务机会散落在甲方门户、邮件、PDF、周报和人的记忆里。用户需要一张**一眼看到全局**的沙盘：

- 今天全球哪里有机会？
- 这个机会多大、什么类型、什么时候截止？
- 这个国家的市场是什么状态、谁在场上、有哪些规则和壁垒？
- 我能不能进、该找谁？

### 1.2 不是什么

- 不是投标门户，不解决“如何中标”。
- 不是文档管理系统，不把 PDF 原文当主界面。
- 不是 CRM，不做销售流程管理。
- 不是又一个公开 ITT 列表站：**视觉体验与空间上下文是差异化**。

### 1.3 设计原则

1. **先看见，再筛选。** 打开即见全球分布，不需要先搜索。
2. **点 = 机会。** 设施、区块、组织是独立图层，不混进机会层。
3. **诚实数据。** 坐标、金额、截止时间、置信度、可见性、来源都是显式字段；缺就留空。
4. **国家是抽屉，不是终点。** 点国家看到市场全貌，点机会看到单条详情。
5. **沙盘可扩展。** v0.1 两层（国家市场 + 机会），后续加设施、区块、用户库、竞争对手图层不改架构。
6. **前端不猜数据。** 所有内容通过明确的 repository 契约读取，静态种子与 Supabase 实现可切换。

---

## 2. 用户与阶段

| 阶段 | 用户 | 数据 | 访问方式 |
|---|---|---|---|
| v0.1 | 产品/业务内部原型评审 | 种子数据（明确标注 `is_sample`），仅公开/脱敏内容 | 公开 GitHub Pages |
| v0.2 | 符合条件的内部分析人员 | Supabase 中的 `public` + `internal` 数据 | Supabase Auth 登录 + RLS |
| v0.3 | 授权伙伴（按业务范围） | `partner` 可见数据 | 伙伴账号 + 行级/字段级授权 |
| 暂不做 | 公开访客 | 仅样例数据 | — |

核心角色：

- **分析人员**：浏览、筛选、收藏视图、维护市场情报。
- **审核人员**：复核解析结果与情报置信度。
- **管理员**：成员、权限、来源目录。
- **伙伴（后续）**：只看被授权的机会与市场信息。

---

## 3. v0.1 范围

### 3.1 必须交付（Must）

- 新路由 `/opportunity-map/`，全屏平面地图。
- 世界视图、连续缩放（0–16 级；移动端用 0 级适配全球视野）、平移、键盘操作；不做 3D。
- 国家底色图层：市场阶段 / 机会密度两种模式，可关闭。
- 国家点击 → 右侧市场抽屉：摘要、统计、市场情报、在场组织、机会列表、来源。
- 机会点：聚类、按类别族图标、按规模大小、按生命周期着色、按位置置信度区分；点击 → 详情卡。
- 仅国家级位置的机会：不画假点，画国家气泡聚合。
- 筛选：业务类别、生命周期、规模、位置置信度、国家/区域、文本搜索；多条件组合，地图与列表同步。
- 图层开关：国家底色、机会点、国家气泡；预留后续图层位置。
- 动态流：临近截止、最近更新、关注项，点击可定位。
- 深链：URL 可还原国家、机会、筛选与视图；浏览器前进/后退可用。
- 数据契约 + repository 抽象 + 种子数据。
- Supabase 表结构、索引、RLS、`om_map_index` 视图的**迁移草案**（设计完成，不在 v0.1 部署）。
- Playwright 产品契约测试 + CI 接入；现有测试不回归。

### 3.2 明确不做（Won't）

- 真实数据抓取、解析器、复核队列。
- 登录、用户系统、伙伴门户。
- 3D 地球、地形、倾斜摄影。
- 矢量切片服务器（3000 条不需要）。
- 竞争对手市场份额、排名。
- 投标文件生成、中标预测。
- 移动端原生 App。

---

## 4. 核心体验

### 4.1 打开即见全球

用户进入 `/opportunity-map/`，看到世界地图、国家底色和机会点分布；左侧筛选/动态栏，底部图例与统计。首屏不要求登录。

### 4.2 点国家看市场

点击国家 → 右侧抽屉：

- 国家名、区域、市场阶段。
- 机会数、已知金额合计、临近截止数。
- 市场摘要（`summary_zh`）。
- 市场情报卡片：监管、本地化、进入壁垒、项目管道、关键客户、风险等。
- 在场组织：甲方、竞争对手、伙伴（按角色分组）。
- 该国家的机会列表，按截止时间/规模排序。
- 每张卡片可展开来源与置信度。

### 4.3 点机会看详情

点击机会点或列表项 → 详情卡：

- 标题、甲方、国家/海域、业务类别、规模档、金额（有则显示，无则注明“未披露”）。
- 生命周期与截止时间；`closing_soon` 实时计算。
- 位置置信度：精确 / 近似 / 仅国家，并显示依据。
- 来源名称与链接（无链接则显示“内部线索”）。
- 关联组织：甲方、竞争对手、伙伴。
- 分享链接、复制引用。

### 4.4 筛选与搜索

- 左侧栏多选筛选，实时更新地图、列表、统计。
- 搜索按标题、甲方、国家、类别匹配。
- “清除全部”一键复位。
- 筛选状态写入 URL，可分享、可回退。

### 4.5 动态流

按时间排序的机会变化：

- 临近截止（`deadline_at` ≤ 14 天，实时计算）。
- 最近更新（`updated_at`）。
- 关注项（`lifecycle='watch'`）。

点击条目：地图飞向对应位置并打开详情。

### 4.6 深链

示例：

```
/opportunity-map/?sel=CN&opp=OH-OPP-2026-0001&cat=wind,ccus&status=tender
```

- `sel`：打开哪个国家的市场抽屉（只影响抽屉，不缩小地图）。
- `country`：国家筛选列表（逗号分隔），与 `sel` 分离，避免“点开国家后刷新把其他国家的机会筛掉”。
- `opp`：打开哪条机会。
- 兼容早期链接 `?country=CN&opp=...`：当 `sel` 缺失且同时带 `opp` 时，单值 `country` 仍会打开国家抽屉。

打开后恢复国家抽屉、机会详情与筛选；关闭抽屉时 URL 同步清理。

---

## 5. 信息架构与页面

```
┌────────────────────────────────────────────────────────────────────┐
│ 现有站点 Nav（固定）                                                │
├───────────────┬────────────────────────────────────┬───────────────┤
│ 左栏 320px    │                                    │ 右抽屉 400px  │
│ ┌───────────┐ │                                    │ ┌───────────┐ │
│ │ 搜索      │ │            地图画布                │ │ 国家画像  │ │
│ │ 筛选      │ │      （国家底色 + 机会点）          │ │ 或机会详情│ │
│ │ 动态流    │ │                                    │ │           │ │
│ └───────────┘ │                                    │ └───────────┘ │
├───────────────┴────────────────────────────────────┴───────────────┤
│ 图例 / 统计 / 数据状态（种子 or Supabase）                          │
└────────────────────────────────────────────────────────────────────┘
```

- 桌面：左栏常驻，右抽屉按需滑出。
- 平板：左栏可折叠。
- 手机（≤768px）：地图全屏；左栏变底部抽屉；右抽屉全屏覆盖；图层与图例收进“图层”按钮。
- 地图控件：缩放、比例尺、全屏、复位、图层；不提供旋转/俯仰按钮。

---

## 6. 地图规格

### 6.1 引擎与底图

- **MapLibre GL JS**（开源 WebGL，无 Mapbox token）。
- 平面投影（Mercator）；`minZoom=0`、`maxZoom=16`；`dragRotate=false`、`pitchWithRotate=false`、`touchPitch=false`。移动端初始缩放由可见容器宽度计算，保证打开即见全球。
- 底图样式按主题切换：
  - 深色：CARTO Dark Matter
  - 浅色：CARTO Positron
- 底图 URL 做成配置，后续可替换为自托管 PMTiles 或国内合规底图。
- 必须保留 CARTO / OpenStreetMap 署名。

### 6.2 数据源

| 数据 | 来源 | 说明 |
|---|---|---|
| 国家边界 | Natural Earth 110m（`world-atlas` TopoJSON） | 构建时打包；按 ISO numeric 与国家数据 join |
| 国家市场 | `om_countries` + 聚合 | 客户端聚合机会与情报 |
| 机会点 | `om_map_index`（v0.1 种子） | 轻量字段，不含详情 |
| 国家气泡 | 按国家聚合的 `country` 置信度机会 | 不画假坐标 |
| 后续图层 | `om_map_features` | 设施、区块、用户库；默认关闭且需权限 |

### 6.3 视觉编码

| 维度 | 编码 | 规则 |
|---|---|---|
| 国家底色 | 市场阶段（默认）/ 机会密度 | `core` / `active` / `emerging` / `watch` / 无数据透明 |
| 机会点形状 | 业务类别族（5 类） | 采集、调查、能源、服务、其他 |
| 机会点大小 | 规模档 | S / M / L / XL 四档半径 |
| 机会点颜色 | 生命周期 | watch 灰蓝、tender 青、bidding 蓝、submitted 紫、awarded 绿、closed 灰、cancelled 红 |
| 机会点透明度 | 位置置信度 | exact 1.0、approx 0.72 |
| 机会点描边 | 临近截止 | `closing_soon` 琥珀色描边 |
| 国家气泡 | 仅国家级机会 | 大小 = 数量；不显示具体点 |
| 聚类 | 点聚合 | 缩放变化时动态聚合，显示数量 |
| 选中 | 环 / 高亮 | 国家描边、机会外环 |

视觉冗余要求：状态不能只靠颜色，图例与详情卡必须同时给出文字。

### 6.4 交互

- 悬停国家：高亮 + 名称/机会数/金额提示。
- 悬停机会：标题/甲方/截止提示。
- 点击国家：打开市场抽屉。
- 点击机会：打开详情卡。
- 点击聚类：放大到该聚类范围。
- 点击空白：关闭抽屉（保留视图）。
- 双击：放大；`Shift` + 双击：缩小。
- 键盘：`+/-` 缩放、方向键平移、`Esc` 关闭抽屉。
- 减少动态效果：`prefers-reduced-motion` 时禁用飞行动画。

### 6.5 性能预算

- 3000 条机会假设下：首屏可交互 < 2 秒（4G 模拟，目标值，以实测校准）。
- 地图轻量索引 < 300 KB gzip。
- 聚类与筛选在客户端完成；筛选通过 `setFilter`，不重建地图。
- 3000 条以内不上服务端聚合；3 万条时切服务端聚合/矢量切片，字段与接口不改。
- 页面 JS 总预算目标 < 800 KB gzip（含 MapLibre）。

---

## 7. 数据模型（Supabase / Postgres）

### 7.1 设计原则

1. **一条记录 = 一个有来源、有日期、有置信度的断言。** 没有来源的内部线索也要有 `source_note` 与置信度。
2. **国家画像不是固定列，而是可扩展情报流。** 新增“竞争对手份额”“本地化要求”等类型，只加 `intel_type`，不改表。
3. **机会与组织解耦。** 甲方、竞争对手、伙伴都放 `om_organizations`，通过 `om_opportunity_organizations` 关联角色。
4. **可见性是一等字段。** 所有内容表都有 `visibility`（`public` / `internal` / `partner`）。
5. **状态不重复存储。** 生命周期一个字段；`closing_soon` 由截止时间实时计算。
6. **不编造坐标。** `location_confidence='country'` 时 `lat/lon` 必须为 `null`，地图用国家质心画气泡。

### 7.2 关系图

```
om_countries 1 ──< om_opportunities >── 1 om_organizations
      │                 │                      │
      │                 │                      │
      ├──< om_market_intel >───────────────────┘
      │                 │
      │                 ├──< om_opportunity_organizations >── om_organizations
      │                 ├──< om_opportunity_events
      │                 └── 1 om_sources
      │
      └──< om_organization_presence >── om_organizations

om_memberships (auth) ──< om_saved_views
om_map_features (future layers)
```

### 7.3 枚举

```sql
create type visibility as enum ('public', 'internal', 'partner');
create type market_stage as enum ('core', 'active', 'emerging', 'watch', 'none');
create type org_type as enum ('client', 'competitor', 'partner', 'regulator', 'operator', 'epc', 'government', 'other');
create type presence_strength as enum ('dominant', 'active', 'emerging', 'watch');
create type record_type as enum ('tender', 'pre_tender', 'lead', 'framework', 'award');
create type lifecycle as enum ('watch', 'identified', 'tender', 'bidding', 'submitted', 'awarded', 'closed', 'cancelled');
create type business_category as enum (
  'seismic', 'geotech_site', 'pipeline_cable', 'wind',
  'ccus', 'positioning_rental', 'usv', 'offshore_eng', 'other'
);
create type location_confidence as enum ('exact', 'approx', 'country');
create type size_tier as enum ('S', 'M', 'L', 'XL');
create type size_source as enum ('published', 'estimated', 'unknown');
create type review_status as enum ('auto', 'pending_review', 'reviewed', 'rejected');
create type source_type as enum ('internal', 'portal', 'email', 'partner', 'public_report', 'news', 'database');
create type reliability as enum ('high', 'medium', 'low');
create type intel_type as enum (
  'market_stage', 'regulation', 'local_content', 'entry_barrier',
  'pipeline', 'competitor_presence', 'key_client', 'pricing',
  'demand_driver', 'risk', 'note'
);
create type membership_role as enum ('admin', 'analyst', 'viewer', 'partner');
create type membership_status as enum ('invited', 'active', 'suspended');
```

> 类别默认 9 类（删去无真实例子的 `processing`）。如需保留，加枚举值即可，不影响前端。

### 7.4 核心表

#### `om_countries` — 国家/区域市场容器

| 列 | 类型 | 说明 |
|---|---|---|
| `country_code` | `char(2)` PK | ISO 3166-1 alpha-2 |
| `iso_numeric` | `char(3)` unique | 与地图 TopoJSON 的 `id` join |
| `name_zh` / `name_en` | `text` | 双语显示 |
| `region` / `subregion` | `text` | 如“中东”“东南亚” |
| `market_stage` | `market_stage` | 市场阶段 |
| `summary_zh` / `summary_en` | `text` | 市场摘要 |
| `centroid_lat` / `centroid_lon` | `double precision` | 国家气泡/标签锚点 |
| `map_enabled` | `boolean` | 是否参与地图着色 |
| `visibility` | `visibility` | 默认 `internal` |
| `created_at` / `updated_at` | `timestamptz` | 审计 |

#### `om_organizations` — 甲方 / 对手 / 伙伴 / 监管

| 列 | 类型 | 说明 |
|---|---|---|
| `org_id` | `uuid` PK | `gen_random_uuid()` |
| `name` / `name_norm` | `text` | 原名与归一化名（去重） |
| `org_type` | `org_type` | 组织类型 |
| `hq_country_code` | `char(2)` | 总部国家，可空 |
| `website` | `text` | 官网 |
| `summary` | `text` | 简介 |
| `visibility` | `visibility` | 默认 `internal` |
| `created_at` / `updated_at` | `timestamptz` | |

#### `om_organization_presence` — 组织在某国的存在

| 列 | 类型 | 说明 |
|---|---|---|
| `presence_id` | `uuid` PK | |
| `org_id` | `uuid` FK | |
| `country_code` | `char(2)` FK | |
| `role` | `org_type` | 在该国扮演的角色 |
| `strength` | `presence_strength` | 存在度 |
| `note` | `text` | 说明 |
| `source_id` | `uuid` FK | 可空 |
| `confidence` | `numeric(3,2)` | 0–1 |
| `valid_from` / `valid_to` | `date` | 时效 |
| `visibility` | `visibility` | |
| 唯一约束 | `(org_id, country_code, role)` | |

#### `om_sources` — 来源目录

| 列 | 类型 | 说明 |
|---|---|---|
| `source_id` | `uuid` PK | |
| `source_type` | `source_type` | 内部/门户/邮件/伙伴/报告/新闻/数据库 |
| `name` / `url` / `publisher` | `text` | |
| `license_note` | `text` | 再分发/版权注意 |
| `reliability` | `reliability` | 来源可靠性 |
| `last_success_at` | `timestamptz` | 后续抓取健康度 |
| `visibility` | `visibility` | |

#### `om_opportunities` — 主表（一行 = 一个机会）

| 列 | 类型 | 说明 |
|---|---|---|
| `opportunity_id` | `uuid` PK | |
| `public_ref` | `text` unique | `OH-OPP-YYYY-NNNN`，用于深链 |
| `record_type` | `record_type` | tender / lead / award 等 |
| `title` / `title_norm` | `text` | 标题与去重归一化 |
| `summary` | `text` | 一句话范围 |
| `country_code` | `char(2)` FK | 必填 |
| `offshore_area` | `text` | 海域/盆地/区块，可空 |
| `lat` / `lon` | `double precision` | 可空；仅 `exact`/`approx` 有值 |
| `location_confidence` | `location_confidence` | exact / approx / country |
| `location_note` | `text` | 近似依据 |
| `business_category` | `business_category` | 受控词表 |
| `service_types` | `text[]` | 细分服务 |
| `size_tier` | `size_tier` | S/M/L/XL |
| `size_source` | `size_source` | published / estimated / unknown |
| `value_amount` | `numeric(14,2)` | 原币金额 |
| `value_currency` | `char(3)` | ISO 4217 |
| `value_usd_est` | `numeric(14,2)` | 折算美元，附 `fx_rate_date` |
| `fx_rate_date` | `date` | 汇率日期 |
| `lifecycle` | `lifecycle` | 单一生命周期 |
| `published_at` | `date` | 公告/发现日期 |
| `deadline_at` | `timestamptz` | 可空，不编造 |
| `deadline_timezone` | `text` | 原始时区，如 `Asia/Riyadh` |
| `client_org_id` | `uuid` FK | 甲方 |
| `source_id` | `uuid` FK | 来源 |
| `source_ref` | `text` | 对方招标号/公告号 |
| `source_url` | `text` | 原文链接 |
| `source_document_id` | `uuid` | 原文存档（后续） |
| `dedupe_key` | `text` unique | 应用层计算，见 §7.5 |
| `parse_confidence` | `numeric(3,2)` | 整体置信度 |
| `field_confidence` | `jsonb` | 分字段置信度 |
| `review_status` | `review_status` | auto / pending_review / reviewed / rejected |
| `reviewed_by` / `reviewed_at` | `uuid` / `timestamptz` | |
| `visibility` | `visibility` | public / internal / partner |
| `owner_team` | `text` | 负责团队 |
| `is_sample` | `boolean` | 原型种子数据标记 |
| `created_at` / `updated_at` / `last_seen_at` | `timestamptz` | |

约束：

```sql
-- 有坐标才允许 exact/approx；country 必须无坐标
check (
  (location_confidence = 'country' and lat is null and lon is null)
  or (location_confidence in ('exact', 'approx') and lat is not null and lon is not null)
);
check (lat is null or lat between -90 and 90);
check (lon is null or lon between -180 and 180);
```

#### `om_opportunity_organizations` — 机会与组织角色

| 列 | 类型 | 说明 |
|---|---|---|
| `opportunity_id` | `uuid` FK | |
| `org_id` | `uuid` FK | |
| `role` | `org_type` | client / competitor / partner / jv / regulator |
| `note` | `text` | |
| `confidence` | `numeric(3,2)` | |
| PK | `(opportunity_id, org_id, role)` | |

#### `om_market_intel` — 可扩展市场情报（国家抽屉的核心）

| 列 | 类型 | 说明 |
|---|---|---|
| `intel_id` | `uuid` PK | |
| `country_code` | `char(2)` FK | 必填 |
| `intel_type` | `intel_type` | 监管/本地化/壁垒/管道/对手存在/关键客户/价格/风险/备注 |
| `title` | `text` | 卡片标题 |
| `body_md` | `text` | Markdown 正文 |
| `org_id` | `uuid` FK | 可空，针对某组织的情报 |
| `opportunity_id` | `uuid` FK | 可空，针对某机会的情报 |
| `source_id` / `source_url` | `uuid` / `text` | 可追溯 |
| `confidence` | `numeric(3,2)` | 0–1 |
| `valid_from` / `valid_to` | `date` | 时效 |
| `visibility` | `visibility` | |
| `review_status` | `review_status` | |
| `created_at` / `updated_at` | `timestamptz` | |

> 这是“以后一切能说明当地市场的信息都归集到这个区域”的落点：新增信息类型只加 `intel_type` 枚举值与前端卡片渲染，不改表。

#### `om_opportunity_events` — 动态与审计

| 列 | 类型 | 说明 |
|---|---|---|
| `event_id` | `uuid` PK | |
| `opportunity_id` | `uuid` FK | |
| `event_type` | `text` | created / updated / lifecycle_changed / reviewed / visibility_changed |
| `payload` | `jsonb` | 变更前后 |
| `actor` | `uuid` | 用户或系统 |
| `created_at` | `timestamptz` | |

#### `om_saved_views` — 保存的筛选

`view_id`、`user_id`（`auth.users`）、`name`、`filters jsonb`、`is_shared`、`created_at`。RLS 只允许本人读写。

#### `om_memberships` — 用户系统（v0.2 启用）

| 列 | 类型 | 说明 |
|---|---|---|
| `user_id` | `uuid` PK | `auth.users.id` |
| `email` | `text` | |
| `role` | `membership_role` | admin / analyst / viewer / partner |
| `status` | `membership_status` | invited / active / suspended |
| `partner_org_id` | `uuid` FK | 伙伴账号绑定组织 |
| `invited_by` / `created_at` / `last_seen_at` | | |

#### `om_map_features` — 后续图层（v0.1 只设计不启用）

`feature_id`、`layer_id`（`facility` / `block` / `user_db`）、`geometry jsonb`、`properties jsonb`、`visibility`、`source_id`、`updated_at`。用于油田设施、区块、用户数据库等非机会图层。

### 7.5 去重与派生规则

- **去重键**（应用层计算，写入 `dedupe_key`）：
  - 有 `source_ref`：`sha256(source_id || ':' || source_ref)`
  - 无 `source_ref`：`sha256(client_org_id || ':' || title_norm || ':' || coalesce(deadline_at::date, 'no-deadline'))`
  - 避免 `NULL` 唯一约束失效问题。
- **展示状态**：
  ```sql
  create function om_display_status(l lifecycle, d timestamptz)
  returns text language sql stable as $$
    select case
      when l in ('tender', 'bidding') and d is not null
           and d > now() and d <= now() + interval '14 days' then 'closing_soon'
      else l::text
    end
  $$;
  ```
- **国家聚合**：机会数、已知金额合计、临近截止数、类别分布、在场组织、情报数；客户端按筛选结果重算。
- **金额**：有明确金额才填 `value_amount` + `value_currency`；估算填 `value_usd_est` + `size_source='estimated'`；未知留空。

### 7.6 轻量索引视图

```sql
create view om_map_index with (security_invoker = true) as
select
  opportunity_id, public_ref, record_type, title, country_code,
  lat, lon, location_confidence, business_category, size_tier,
  lifecycle, om_display_status(lifecycle, deadline_at) as display_status,
  deadline_at, value_usd_est, visibility, updated_at
from om_opportunities;
```

- `security_invoker = true` 让 RLS 对视图生效。
- 前端首屏只读该视图；详情按 `public_ref` 再取全量。

### 7.7 索引

```sql
create index on om_opportunities (country_code, lifecycle);
create index on om_opportunities (business_category);
create index on om_opportunities (deadline_at) where deadline_at is not null;
create index on om_opportunities (updated_at desc);
create index on om_opportunities (visibility, lifecycle);
create index on om_market_intel (country_code, intel_type);
create index on om_organization_presence (country_code, role);
```

### 7.8 RLS 与权限（设计）

```sql
-- 公开内容：匿名可读
create policy "om public read" on om_opportunities
for select to anon, authenticated
using (visibility = 'public');

-- 内部内容：已激活成员可读
create policy "om internal read" on om_opportunities
for select to authenticated
using (
  visibility in ('public', 'internal')
  and exists (
    select 1 from om_memberships m
    where m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('admin', 'analyst', 'viewer')
  )
);

-- 伙伴内容：伙伴角色 + 范围匹配（v0.3）
-- using (visibility = 'partner' and exists (... m.partner_org_id = ...))

-- 写入：不直接开放；走 Edge Function（service role）或 admin
```

原则：

- **页面隐藏不是权限。** 未授权用户看不到入口只是防御性 UX，真正边界在 RLS。
- service-role 密钥不进浏览器。
- 写操作走 Edge Function；评审走管理员校验。
- 伙伴可见性后续用 `partner_org_id` / 授权范围表表达，不用单一 `visibility` 枚举硬撑。

---

## 8. 前端架构

### 8.1 技术栈

- Astro 7 + TypeScript + Tailwind CSS 4（沿用现有）。
- MapLibre GL JS（新依赖）。
- `world-atlas` + `topojson-client`（国家边界，构建时打包）。
- 不引入 React/Vue；客户端用原生 TS 模块。
- v0.2 加 `@supabase/supabase-js`（仅 public anon key）。

### 8.2 文件布局（建议）

```
src/pages/opportunity-map.astro                 页面入口
src/components/opportunity-map/OpportunityMap.astro   地图壳 + 面板标记
src/lib/opportunity-map/types.ts                领域类型与枚举
src/lib/opportunity-map/repository.ts           repository 接口
src/lib/opportunity-map/staticRepository.ts     种子数据实现（v0.1）
src/lib/opportunity-map/supabaseRepository.ts   Supabase 实现（v0.2）
src/lib/opportunity-map/aggregate.ts            国家聚合、统计
src/lib/opportunity-map/filters.ts              筛选与搜索
src/lib/opportunity-map/mapStyle.ts             底图 URL、主题
src/lib/opportunity-map/layers.ts               图层与图标定义
src/lib/opportunity-map/urlState.ts             URL 序列化
src/lib/opportunity-map/i18n.ts                 中英文案
src/lib/opportunity-map/client.ts               地图与 UI 装配
src/data/opportunity-map/seed.ts                种子数据
src/types/vendor.d.ts                           第三方 JSON/模块声明
scripts/test-opportunity-map.mjs                Playwright 契约测试
supabase/migrations/20261204170552_opportunity_map.sql 表/索引/RLS 草案
docs/prd/opportunity-map-data-contract.md       数据契约（可后补）
```

### 8.3 Repository 契约

```ts
export interface OpportunityMapRepository {
  listMapIndex(): Promise<MapIndexRecord[]>;
  getCountryDossier(countryCode: string): Promise<CountryDossier>;
  getOpportunity(publicRef: string): Promise<OpportunityDetail | null>;
  listMarketIntel(countryCode: string): Promise<MarketIntel[]>;
  listOrganizations(countryCode?: string): Promise<Organization[]>;
}
```

- v0.1：`StaticRepository` 从 `seed.ts` 读取，全部 `is_sample=true`。
- v0.2：`SupabaseRepository` 读 `om_map_index` 与详情表；RLS 自动过滤。
- 切换由构建/运行时配置决定，业务组件不感知。

### 8.4 状态与 URL

```ts
interface MapViewState {
  center: [number, number];
  zoom: number;
  selectedCountry: string | null;
  selectedOpportunity: string | null;
  filters: {
    categories: BusinessCategory[];
    lifecycles: Lifecycle[];
    sizes: SizeTier[];
    confidence: LocationConfidence[];
    countries: string[];
    query: string;
  };
  layers: {
    countryFill: 'stage' | 'density' | 'off';
    opportunities: boolean;
    countryBubbles: boolean;
  };
}
```

URL 参数：`country`、`opp`、`cat`、`status`、`size`、`conf`、`layers`、`z`、`lat`、`lng`。使用 `history.replaceState` 节流写入；`popstate` 恢复。

### 8.5 渲染规则

- 国家 GeoJSON 在加载时注入聚合属性（`count`、`value`、`closing`、`stage`），避免每次筛选重建几何。
- 筛选变化只更新 `opportunities` 源数据与 `countries` 的聚合属性，再 `setFilter`/`setData`。
- 机会点用 MapLibre 内置 cluster；`clusterMaxZoom=6`、`clusterRadius=48`。
- 国家气泡单独 source，只含 `location_confidence='country'` 的聚合。
- 详情面板用 DOM 渲染，不塞进地图弹窗，便于键盘与屏幕阅读器。
- 图标用 5 个 SDF SVG（`addImage`），颜色由 `icon-color` 按生命周期着色。

### 8.6 主题与语言

- 跟随现有 `data-theme`；主题切换时换底图样式并重建数据图层。
- 默认中文界面 + 英文术语（如 `Opportunity`, `ITT`）；数据保留 `name_zh`/`name_en`。
- 预留 `?lang=en` 与文案字典；v0.1 不做完整 i18n 切换。
- 导航新增 `Opportunity Map` 入口（桌面 + 移动抽屉）。

### 8.7 可访问性

- 地图外提供“列表视图”，所有机会可键盘访问。
- 图例同时用文字与形状，不只靠颜色。
- 焦点可见；抽屉打开时焦点进入，`Esc` 关闭并归还焦点。
- 统计变化用 `aria-live="polite"`。
- 对比度满足 WCAG AA。

---

## 9. 数据接入与演进

| 版本 | 数据来源 | 前端读取 | 权限 |
|---|---|---|---|
| v0.1 | `seed.ts` 种子（≤30 条，明确 `is_sample`） | `StaticRepository`，随包构建 | 公开，无登录 |
| v0.2 | Supabase `om_*` 表（先 public 行） | `SupabaseRepository` 读 `om_map_index` | anon key + RLS |
| v0.3 | Supabase 内部数据 | 登录后读详情 | Supabase Auth + `om_memberships` |
| v0.4 | 导入工具（CSV/JSON → 表） | 不变 | analyst/admin 写 |
| v0.5 | 解析器/抓取 | 写入 `om_opportunities` + `om_opportunity_events` | 复核队列 |
| 后续 | 设施/区块/用户库 | `om_map_features` 图层 | 角色 + 图层授权 |

**关键边界：**

- 公开页面**绝不**打包 internal 数据；内部数据只在登录后经 RLS 读取。
- 种子数据在 UI 上明确标注“样例数据，非真实招标”，避免误读。
- 真实数据上线前完成用户系统；没有用户系统就不放真实数据。

---

## 10. 开发计划

> 估算为 1 名工程师 + AI 辅助的理想人日，不含等待外部确认的时间。可按周压缩/合并。

### M0 — 数据契约与骨架（0.5–1 天）

- [ ] 确认本 PRD 与表结构。
- [ ] 定义 `types.ts`、`repository.ts`、种子数据（20–30 条，覆盖 15+ 国家、5 类情报）。
- [ ] 新建 `/opportunity-map/` 路由与全屏布局（Layout 增加 `fullBleed`）。
- [ ] 导航入口（桌面 + 移动）。
- 交付：页面可打开，显示标题、统计与空地图占位。

### M1 — 地图壳（2–3 天）

- [ ] 安装并接入 MapLibre GL JS；底图 + 主题切换。
- [ ] 国家边界（Natural Earth 110m）+ 市场阶段/密度底色。
- [ ] 机会点、聚类、图标、国家气泡。
- [ ] 悬停提示、点击选择、缩放/复位控件、图例、统计条。
- 交付：世界视图可浏览，点/国家可点击。

### M2 — 沙盘体验（2–3 天）

- [ ] 左栏：搜索、筛选、动态流、图层开关。
- [ ] 右抽屉：国家画像、机会详情、来源与置信度展示。
- [ ] 筛选联动地图/列表/统计；清除全部。
- [ ] URL 深链与前进/后退。
- [ ] 移动端底部抽屉与全屏详情。
- [ ] 可访问性（键盘、焦点、列表视图）。
- [ ] Playwright 契约测试 + CI 接入。
- 交付：v0.1 可评审原型。

### M3 — Supabase 表与读取层（2–3 天，依赖 Supabase 项目）

- [ ] 迁移文件：枚举、表、索引、`om_map_index`、RLS。
- [ ] 种子导入脚本（CSV/JSON → 表，幂等）。
- [ ] `SupabaseRepository`（先只读 public 行）。
- [ ] 构建/运行配置切换静态 vs Supabase。
- 交付：同一前端可读 Supabase 公开数据。

### M4 — 用户系统与内部数据（3–5 天，依赖登录方式确认）

- [ ] Supabase Auth（邮箱魔法链接或企业 SSO）。
- [ ] `om_memberships` 管理与邀请流程。
- [ ] 登录页、会话保持、未授权提示。
- [ ] RLS 验证：internal/partner 数据不可匿名读取。
- [ ] 可见性 UI（公开/内部/伙伴标记）。
- 交付：符合条件的用户登录后看到最新内部数据。

### M5 — 导入与复核（5–8 天）

- [ ] 来源目录维护。
- [ ] CSV/JSON 导入 CLI（校验、去重、错误报告）。
- [ ] 复核队列（低置信度、必填缺失）。
- [ ] 机会事件与动态流落库。
- [ ] 解析器/抓取（后续单独排期）。
- 交付：真实数据可持续进入。

### M6 — 加固与交付（1–2 天）

- [ ] 性能实测（3000 条合成数据）。
- [ ] 可访问性与移动端回归。
- [ ] 文档：数据契约、运维、来源与版权说明。
- [ ] CI 全绿；现有产品契约测试不回归。

**关键路径：** M0 → M1 → M2。M3 可在 M2 后期并行；M4 在 M3 之后；M5 在 M4 之后。

---

## 11. 验收标准（v0.1 Definition of Done）

1. `/opportunity-map/` 打开即见世界地图与机会分布，无需登录、无需先搜索。
2. 平面视图，连续缩放 0–16 级，可平移；无 3D、无旋转/俯仰。
3. 点击任意有数据的国家，右侧抽屉显示：市场阶段、摘要、机会统计、≥3 类市场情报、在场组织、机会列表。
4. 点击任意机会点或列表项，详情卡的标题、甲方、国家、类别、规模、生命周期、截止时间、来源与种子数据一致。
5. `location_confidence='country'` 的机会显示为国家气泡，不显示伪造坐标点。
6. 筛选（类别/生命周期/规模/置信度/国家/搜索）可组合，地图、列表、统计同步更新；清除全部可复位。
7. 动态流按截止时间与更新时间排序，点击可定位并打开详情。
8. URL 深链可还原国家、机会、筛选与视图；前进/后退正常。
9. 3000 条合成机会下，首屏可交互 < 2 秒（4G 模拟），轻量索引 < 300 KB gzip。
10. 所有随包数据 `visibility='public'` 且 `is_sample=true`；页面明确标注样例数据。
11. `npm run ci` 通过；`npm run test:opportunity-map` 通过；现有 10 个产品契约测试不回归。
12. 390px 宽度下可用；键盘可完成国家/机会浏览；图例不只靠颜色。
13. 无控制台错误；离线/弱网下地图壳有降级提示。

---

## 12. 测试与 CI

### 12.1 新增 Playwright 契约

`scripts/test-opportunity-map.mjs` 覆盖：

- 页面加载，地图容器 `data-ready="true"`，canvas 存在。
- 统计条数量与种子数据一致。
- 点击国家 → 抽屉标题匹配、机会列表非空。
- 点击机会 → 详情标题匹配、来源/置信度存在。
- 切换类别筛选 → 统计数变化、地图源被过滤。
- 搜索关键词 → 结果列表收敛。
- 深链打开 → 国家/机会被选中。
- 收集 `pageerror`，断言无异常。

### 12.2 接入

- `package.json` 增加 `"test:opportunity-map": "node scripts/test-opportunity-map.mjs"`。
- `.github/workflows/ci.yml`：
  - 变更检测正则加入 `opportunity-map` 与 `opportunity-map` 相关路径（`src/` 已覆盖）。
  - 测试步骤加入 `npm run test:opportunity-map`。
- 现有 `npm run ci`（astro check + 三个数据检查 + build）必须通过。

### 12.3 手工验收

- 深色/浅色主题切换，底图与面板一致。
- 320/390/768/1280/1920 宽度。
- 减少动态效果偏好。
- 键盘 Tab/Enter/Esc。
- 断网时底图失败提示，数据面板仍可用。

---

## 13. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 真实数据可得性与质量 | 地图好看但空/假 | v0.1 明确种子；v0.5 源目录 + 覆盖率口径；不承诺“全量” |
| 底图在中国网络环境不可达 | 首屏空白/慢 | 底图 URL 可配置；准备自托管 PMTiles 或国内合规底图 |
| CARTO/OSM 商用条款 | 合规风险 | 保留署名；上线前确认条款或自托管 |
| Supabase Auth/RLS 复杂度 | 数据泄露或开发返工 | 先设计 RLS 与成员模型；用测试验证匿名/越权访问 |
| 伙伴可见性粒度 | 竞争情报泄露 | 不用单一 `visibility` 枚举；按 `partner_org_id`/范围表设计 |
| “市场信息全归集”导致范围膨胀 | 延期 | 用 `intel_type` 可扩展模型；v0.1 只做 5–6 类卡片 |
| 3000 条性能假设不成立 | 首屏卡顿 | 先做合成数据压测；超阈值切服务端聚合 |
| 招标原文再分发版权 | 伙伴端合规 | 只展示元数据 + 来源链接；原文展示需逐源确认许可 |
| 单人开发排期 | 里程碑滑移 | M0–M2 先交付可评审原型；M3+ 按数据/账号就绪度推进 |

---

## 14. 待确认问题

以下问题不阻塞 M0–M2，但会阻塞 M3/M4。**2026-12-04 已确认第 1–5 项**：

1. **Supabase 项目**：**已定** — 使用现有 OceanHub Supabase 项目；暂不部署，等真实数据准备好后再执行迁移。
2. **用户系统登录方式**：**已定** — 暂不实现；后续由专门的 Agent 接收用户系统与登录。
3. **UI 语言**：**已定** — 中文优先 + 英文术语；v0.1 不做中英切换。
4. **类别词表**：**已定** — 采用 9 类（删 `processing`）。
5. **底图**：**已定** — 先用 CARTO 公网样式，保留署名；国内可达性/自托管作为后续替换项。
6. **首批真实数据**：规模多少条、谁负责录入与复核、以什么格式提供？
7. **国家以下粒度**：v0.1 用 `offshore_area` 文本是否足够，还是需要海域/盆地多边形？
8. **市场情报类型**：首版必须出现哪 5–6 类（监管、本地化、壁垒、管道、关键客户、风险……）？
9. **“符合条件的用户”定义**：按邮箱域、成员邀请，还是对接公司组织架构？

---

## 附录 A：TypeScript 领域类型（节选）

```ts
export type Visibility = 'public' | 'internal' | 'partner';
export type MarketStage = 'core' | 'active' | 'emerging' | 'watch' | 'none';
export type BusinessCategory =
  | 'seismic' | 'geotech_site' | 'pipeline_cable' | 'wind'
  | 'ccus' | 'positioning_rental' | 'usv' | 'offshore_eng' | 'other';
export type Lifecycle =
  | 'watch' | 'identified' | 'tender' | 'bidding'
  | 'submitted' | 'awarded' | 'closed' | 'cancelled';
export type SizeTier = 'S' | 'M' | 'L' | 'XL';
export type LocationConfidence = 'exact' | 'approx' | 'country';

export interface MapIndexRecord {
  opportunityId: string;
  publicRef: string;
  recordType: 'tender' | 'pre_tender' | 'lead' | 'framework' | 'award';
  title: string;
  countryCode: string;
  lat: number | null;
  lon: number | null;
  locationConfidence: LocationConfidence;
  businessCategory: BusinessCategory;
  sizeTier: SizeTier | null;
  lifecycle: Lifecycle;
  displayStatus: Lifecycle | 'closing_soon';
  deadlineAt: string | null;
  valueUsdEst: number | null;
  visibility: Visibility;
  updatedAt: string;
}

export interface CountryDossier {
  country: CountryProfile;
  stats: {
    opportunityCount: number;
    knownValueUsd: number;
    closingSoonCount: number;
    categories: Partial<Record<BusinessCategory, number>>;
  };
  intel: MarketIntelCard[];
  organizations: OrganizationPresence[];
  opportunities: MapIndexRecord[];
}

export interface MarketIntelCard {
  intelId: string;
  intelType:
    | 'market_stage' | 'regulation' | 'local_content' | 'entry_barrier'
    | 'pipeline' | 'competitor_presence' | 'key_client' | 'pricing'
    | 'demand_driver' | 'risk' | 'note';
  title: string;
  bodyMd: string;
  orgId: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  confidence: number | null;
  validFrom: string | null;
  validTo: string | null;
  visibility: Visibility;
}
```

## 附录 B：种子数据样例

```ts
{
  publicRef: 'OH-OPP-2026-0001',
  recordType: 'tender',
  title: '湛江湾 OBN 三维地震采集',
  clientName: 'CNOOC',
  countryCode: 'CN',
  offshoreArea: '湛江湾',
  lat: 21.0,
  lon: 110.4,
  locationConfidence: 'approx',
  locationNote: '按湛江湾中心暂标',
  businessCategory: 'seismic',
  serviceTypes: ['OBN', '3D seismic'],
  sizeTier: 'M',
  sizeSource: 'estimated',
  lifecycle: 'tender',
  deadlineAt: '2026-12-18T09:00:00+08:00',
  deadlineTimezone: 'Asia/Shanghai',
  sourceName: '内部机会地图（种子）',
  sourceUrl: null,
  summary: '海底节点三维地震采集，用于深水区构造精细成像。',
  confidence: 0.6,
  visibility: 'public',
  isSample: true
}
```

> 所有种子记录必须在 UI 上标注“样例数据，非真实招标”；上线真实数据前移除或替换。

## 附录 C：底图与版权

- CARTO 底图：保留 CARTO 与 OpenStreetMap 署名；上线前确认商用条款。
- Natural Earth：公有领域，保留来源说明。
- 招标原文：默认只展示元数据与来源链接；原文再分发需逐源确认许可，伙伴端尤其注意。
- 地图数据与市场情报的来源、日期、置信度必须在详情卡可查。
