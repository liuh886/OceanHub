# OceanHub ITT 元数据 Schema v0.1（草案，待 Zhihao 确认）

> **历史归档（2026-12-24）**：早期 2026-12-02 元数据草案。现行实现契约见 [`docs/prd/opportunity-map-data-contract.md`](../opportunity-map-data-contract.md) 与 [`docs/prd/opportunity-map-import-format.md`](../opportunity-map-import-format.md)。
日期：2026-12-02
前提（Zhihao 已定）：3000 条 ITT 量级假设；解析器要全格式（网站 / 邮件 / PDF / Word 等）；跑在现有 OceanHub 基础设施 + Supabase 上；地图加载速度是第一优先级。

## 现有基础设施（已核实，GitHub liuh886/OceanHub，2026-12-02）
- Astro 7 + Tailwind 4 + TypeScript，静态站 GitHub Pages
- Supabase 持久化：EOI、供应商回应、能力断言；写操作走已验证 Edge Function，评审走认证管理员 Edge Function
- Supabase Auth + `membership_admins` 复用作评审授权；评审表拒绝 anon / authenticated 直连
- 评审状态机已有先例：`evidence-submitted → under-review → reviewed`，结果 `supported | partially-supported | insufficient`
- Playwright 产品契约测试 + GitHub Actions 部署门禁；service-role 密钥不进浏览器

结论：新系统不另起炉灶。ITT 库、解析器、地图都长在上面：Supabase 表 + Edge Function（解析/入库）+ Astro 静态壳 + 客户端地图组件。

## 设计原则
1. **入库时标准化一次，地图只读轻量索引。** 解析成本不在渲染时付。
2. **点 = 机会，有且只有机会。** 非机会（设施、区块、用户）是独立图层，不混进机会层。
3. **可追溯 > 全自动。** 解析器给置信度 + 原文链接，低置信度进人工复核队列（复用现有评审队列模式），不把错数据直接上图。
4. **3000 条按 3000 设计，按 3 万留口子。** v0.1 不上矢量切片服务器，但字段和接口要能平滑切过去。

## Schema：`itt_opportunities`（主表，一行 = 一个机会）

### A. 身份与来源（必填）
| 字段 | 类型 | 说明 |
|---|---|---|
| `itt_id` | text PK | 稳定 ID：`OH-ITT-YYYY-NNNN`，不随标题改动 |
| `title` | text | 原标题 |
| `title_norm` | text | 归一化标题（去空格/大小写/标点，供去重） |
| `source_type` | enum | `internal` 自己收集 / `public_portal` 公开招标聚合 / `email` / `partner` |
| `source_name` | text | 如 ADNOC、PTTEP、Saudi Aramco 门户、内部周报 |
| `source_ref` | text | 对方招标号 / 公告号，去重键之一 |
| `source_url` | text | 原文链接，必填（无链接的内部线索记 `source_url=null` + `source_note`） |
| `client_name` | text | 甲方名，必填 |
| `client_type` | enum | `NOC` / `IOC` / `EPC` / `Operator` / `Government` / `Other` |

去重键：`(source_name, source_ref)` 优先；无招标号时用 `(client_name, title_norm, deadline)`。

### B. 地理（地图的命脉，必填，但允许置信度分级）
| 字段 | 类型 | 说明 |
|---|---|---|
| `country` | text ISO | 必填 |
| `region` | text | 如 中东 / 东南亚 / 南美 |
| `offshore_area` | text | 海域 / 盆地 / 区块名，可空 |
| `lat` / `lon` | float | 必填（无精确点时允许近似点） |
| `location_confidence` | enum | `exact` 精确作业区 / `approx` 城市或区块中心 / `country` 仅国家中心点 |
| `location_note` | text | 近似点的依据，如“按区块中心暂标” |

诚实点：3000 条里一定有大量只有国家、没有坐标的，硬编坐标会上错图。`location_confidence` 就是为此设的，地图上三种置信度要有不同呈现（实心 / 空心 / 国家聚合）。

### C. 业务（图层开关的依据，必填）
| 字段 | 类型 | 说明 |
|---|---|---|
| `business_category` | enum | 受控词表，v0.1 建议先定 8–10 个（待 Zhihao 定词表，候选：地震采集 / OBN / 地质调查 / 岩土 / USV / 测绘定位 / CCUS-MRV / 环境监测 / 数据处理 / 其他） |
| `service_type` | text[] | 细分类，如 `3D seismic, OBN, CPT`，可多选 |
| `scope_summary` | text | 一句话范围，解析器抽取，人工可改 |
| `size_tier` | enum | `S / M / L / XL`，见下 |
| `value_usd` | numeric nullable | 有明确金额才填，无金额不编造 |
| `value_band` | enum | 与 `size_tier` 同步，用于无金额时按工作量估 tier |

规模分档（草案，需他定阈值）：
- S：< $1M；M：$1–5M；L：$5–20M；XL：> $20M；无金额时按工作量/船天/面积人工定 tier，并标 `size_source=estimated`。

### D. 时间与状态（图层开关 + 动态的依据，必填）
| 字段 | 类型 | 说明 |
|---|---|---|
| `published_date` | date | 公告/收集日期 |
| `deadline` | timestamptz nullable | 投标截止，无截止记 null，不编造 |
| `status` | enum | `open` / `closing_soon`（≤14 天，计算字段）/ `closed` / `awarded` / `cancelled` / `watch`（前期线索，非正式 ITT 时用，但仍算机会） |
| `stage` | enum | `lead` / `itt` / `bidding` / `submitted` / `closed` |

`closing_soon` 不存库，由 `deadline` 在查询/渲染时算出，避免状态过期。

### E. 解析与复核（可追溯，必填）
| 字段 | 类型 | 说明 |
|---|---|---|
| `parser_version` | text | 如 `parser-v0.1-rule+llm` |
| `parse_confidence` | float 0–1 | 整体置信度 |
| `field_confidence` | jsonb | 关键字段各自的置信度，如 `{"deadline":0.9,"lat":0.5}` |
| `review_status` | enum | `auto` / `pending_review` / `reviewed` / `rejected`（复用现有评审状态机思路） |
| `reviewed_by` / `reviewed_at` | text / timestamptz |  |
| `raw_doc_id` | uuid FK | 指向 `itt_documents`，原文存档 |

### F. 权限（分阶段开放的依据，必填）
| 字段 | 类型 | 说明 |
|---|---|---|
| `visibility` | enum | `internal`（v0.1 全部）/ `partner`（二期开放）/ `public`（暂不开放） |
| `owner_team` | text | 负责团队 / 联系人 |

## 附表
- `itt_documents`：原文存档（文件 hash、存储路径、提取文本、格式 `pdf/docx/html/email`、语言）
- `itt_parse_jobs`：一次解析任务（输入来源、状态、错误、重试）
- `itt_sources`：来源目录（门户 URL、抓取频率、最后成功时间、负责人）

## 地图轻量索引（性能的关键）
地图首屏不读主表全字段，只读一个物化视图 / 轻量接口 `itt_map_index`：
`itt_id, lat, lon, location_confidence, business_category, size_tier, status, deadline, country`
目标：3000 点索引 < 300 KB（gzip 后），首屏 < 2 秒（4G，待他确认目标值）。

图标编码（草案）：
- 形状 = 业务类别
- 大小 = 规模 tier（S→XL 四档半径）
- 颜色 = 状态（open / closing_soon / closed / watch）
- 描边/空心 = 位置置信度（exact 实心、approx 空心、country 聚合为国家气泡）
- 点击才拉全量详情，不在首屏拉。

## 解析器 Pipeline（全格式）
```
输入：URL / 邮件 / PDF / Word / HTML
  → 1. 文本抽取（按格式分 extractor：pdf / docx / html / eml）
  → 2. 清洗（去页眉页脚、表格还原、语言检测）
  → 3. 结构化抽取（规则先行：招标号/截止时间/金额/甲方；LLM 补全：类别/范围/地理）
  → 4. 校验（必填字段缺失 → pending_review；坐标缺失 → 仅国家点 + 低置信度）
  → 5. 去重（见去重键）→ 6. 入库（Supabase Edge Function）→ 7. 地图索引刷新
```
人工只审两类：低置信度、必填缺失。其余自动上图。

## 架构（现有 OceanHub + Supabase 上）
- **前端**：Astro 静态壳 + 客户端地图组件。建议 MapLibre GL JS（开源 WebGL，无 Mapbox token，离线底图可替换）+ Supercluster（3000 点前端聚合足够）。
- **后端**：Supabase Postgres（ITT 表 + RLS 按 `visibility` / `membership_admins`）+ Edge Functions（ingest / parse / refresh_index）。
- **底图**：v0.1 在线矢量底图（CARTO / OSM 系）；离线需求待确认后再换自托管 tiles。
- **性能预算（草案）**：首屏地图索引 < 300 KB gzip；首屏可交互 < 2 s（4G）；缩放/平移 60fps；3 万条时切服务端聚合/矢量切片，不改 schema。

## 待 Zhihao 确认（下一轮）
1. 业务类别词表：8–10 个，定哪几个？（候选见 C 节）
2. 规模阈值：S/M/L/XL 的美元分界是不是 $1M / $5M / $20M？
3. 位置近似点的呈现：approx / country 点要不要默认显示，还是默认只显示 exact + approx？
4. 首屏性能目标：2 秒可以吗？还是要 1 秒？
5. 解析器第一批来源：先接哪 3–5 个门户/渠道？
