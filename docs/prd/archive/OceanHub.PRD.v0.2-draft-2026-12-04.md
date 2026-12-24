# OceanHub PRD v0.2 — 重新定位修订稿（草案）

> **历史归档（2026-12-24）**：本稿为 2026-12-04 早期重新定位草案，已被收敛方案 [`docs/prd/oceanhub-convergence.md`](../oceanhub-convergence.md) 与当前总进度 [`tasks/convergence.md`](../../../tasks/convergence.md) 取代。保留原文供溯源对照。

- 状态：**草案，未写入 Drive**，待 Zhihao 审阅批改后，再以带日期的修订记录写入 Drive，不静默改写原 PRD。
- 修订日期：2026-12-04
- 基于：Drive `OceanHub.PRD.md`（2026-10-26，77 行，2026-12-02 拉取核对一致）+ 2026-12-02 brainstorm（`brainstorm-2026-12-02.md`）+ ITT 元数据 Schema v0.1 + 业务类别与规模分档 v0.2 提案。
- 目标读者：一位经验丰富的软件开发工程师 / 架构师。读完本稿，应能直接拆出 v0.1 的版本迭代任务、数据库表、解析器 pipeline 与地图前端实现，不需再猜产品意图。

---

## 0. 修订记录：什么变了，什么没变

| 项 | 原 PRD（2026-10-26） | v0.2 修订稿 |
|---|---|---|
| 北极星 | 构建中国海洋高精尖勘察与新质生产力出海的“信任代理”，通过轻资产生态协同，帮国产装备在海外甲方那里获得信任 | **不变**。地图不是新北极星，是让信任代理可被看见、可被验证的手段 |
| 核心模式 | 10×10：10 个顶级海外甲方 × 10 个核心专精伙伴，攒过程分，L1 设备销售 → L2 技术集成 → L3 主权资本 + 本土化 | **10×10 变为主航道**：核心甲方 / 伙伴在图上高亮，其余机会为扫描面。全量地图不稀释精选，精选在全量中可被定位 |
| 产品形态 | 决策 Scoper → 证据计划 → EOI → 供应商评审（现有 OceanHub 应用） | **新增一条并行主线**：解析器 → 标准化 ITT 数据库 → 全球机会地图（GIS）。Scoper / EOI 主线保留，不删除、不重写 |
| 第一用户 | 海外甲方与国产装备伙伴（对外） | **分阶段**：Phase 1 公司内部人员；Phase 2 国产装备伙伴（授权可见）；公开访问暂不开 |
| 数据 | 案例、能力、供应商证据（库内编码） | **新增 ITT 机会库**：内部收集 + 公开招标聚合，双轨，未来加自动化 |
| 反目标 | 不做重资产、不做低维倒爷、不全自研 | **不变，新增两条**：不编造坐标 / 金额 / 截止时间；不把未复核的低置信度解析结果直接上图 |

---

## 1. 产品一句话

> OceanHub v0.2：先内部、后伙伴的**全球 ITT 机会 GIS**。核心链路是“解析器 → 标准化 ITT 数据库 → 地图”，地图是这条链的界面，一眼看到全球业务机会的地理分布。

## 2. 要解决的问题

1. 业务机会散在各甲方门户、邮件、PDF、Word 里，没有一张统一的图能一眼看到“机会在哪、有多大、什么时候截止、是什么类型”。
2. 新业务判断靠人记、靠周报翻，机会从出现到被看见之间有延迟，且不可追溯到原文。
3. 原有信任代理工作（帮国产装备拿海外首单）缺乏一个可被内部和伙伴共同看到的“机会面”，10×10 的精选没有放在全量扫描里定位。

非问题：本稿不解决“如何中标”、不做投标文件自动生成（那是 ITTer 的事）、不做商业数据库采购。

## 3. 用户与分阶段

| 阶段 | 用户 | 能看到什么 | 不能看到什么 |
|---|---|---|---|
| Phase 1（v0.1） | BGP 公司内部人员（新业务团队优先） | 全部 ITT 机会地图、全部图层开关、解析复核队列 | —（内部全可见） |
| Phase 2（v0.2） | 国产装备伙伴（授权） | `visibility=partner` 的机会 + 经批准的业务范围 / 伙伴呈现 | `visibility=internal` 的机会、授权图层（设施 / 区块 / 用户库）中未批准的部分 |
| 暂不开 | 公开访问者 | — | 全部内部数据 |

权限模型复用现有 OceanHub 基础设施：Supabase Auth + `membership_admins`，评审表拒绝 anon / authenticated 直连；`visibility` 字段做行级控制（见 §7）。

## 4. 范围：v0.1 做什么，不做什么

### v0.1 必须有（MVP）
- 全球机会地图：3000 条 ITT 量级假设下首屏可用，点 = 机会，有且只有机会。
- 图层开关：业务类别、项目规模、状态、区域 / 国家。
- 解析器 v0.1：网站 / 邮件 / PDF / Word 四类输入，抽取为标准元数据，低置信度进人工复核。
- 标准化 ITT 数据库（Supabase）：录入与更新流程可追溯到原文。
- 业务范围、合作伙伴、理念 / 动态呈现：以地图旁的视图呈现，不硬塞进图层开关（见 FR-06）。

### v0.1 暂不做
- 矢量切片服务器（3000 条不需要；3 万条时再切，字段不用改）。
- 全自动无人复核上图。
- 公开访问、伙伴自助注册。
- 油田设施 / 区块 / 用户数据库图层的全量上线（先做数据盘点与权限模型，图层随 Phase 2 分批开）。

## 5. 功能需求

### FR-01 地图总览（一眼看到分布）
- Must：打开即见世界地图 + 全部机会点的全球分布，不需先搜、先筛。
- Must：缩放 / 平移流畅，点聚合随缩放级别变化，聚合气泡显示数量。
- Must：每个点只代表一个机会；非机会内容（设施、区块、用户）是独立图层，默认关闭，不混进机会层。

### FR-02 图层与筛选
- Must：图层开关至少包括：业务类别（10 类，见 §7）、规模档（S/M/L/XL）、状态（open / closing_soon / closed / awarded / cancelled / watch）、区域 / 国家。
- Must：多条件组合筛选，筛选结果同时反映在地图与列表上。
- Should：保存常用筛选组合。

### FR-03 图标编码（点怎么读）
- Must：形状 = 业务类别族（5 个视觉族，见 §7；10 种形状在 3000 点上读不出来，不采用 10 形状方案）。
- Must：大小 = 规模档（S→XL 四档半径）。
- Must：颜色 = 状态；`closing_soon`（距截止 ≤14 天）有独立视觉提示，由 `deadline` 实时算出，不存库。
- Must：描边 / 空心 = 位置置信度：`exact` 实心、`approx` 空心、`country` 不画假点，画国家气泡聚合。
- Must：点击点打开详情卡：标题、甲方、国家 / 区域、类别、规模、截止时间、状态、来源链接、解析置信度。

### FR-04 解析器（核心后端）
- Must：输入全格式：网站 URL、邮件（含附件）、PDF、Word（.docx），以及 HTML 文本。
- Must：Pipeline：文本抽取（按格式分 extractor）→ 清洗 → 结构化抽取（规则先行：招标号 / 截止时间 / 金额 / 甲方；LLM 补全：类别 / 范围 / 地理）→ 校验 → 去重 → 入库 → 地图索引刷新。
- Must：必填字段缺失或整体置信度低于阈值时，不直接上图，进人工复核队列。
- Must：去重键优先 `(source_name, source_ref)`；无招标号时用 `(client_name, title_norm, deadline)`。
- Must：每次解析记录 `parser_version`、`parse_confidence`、分字段置信度、原文文档 ID，可回溯。
- Should：解析失败 / 重试记录在 `itt_parse_jobs` 表中。

### FR-05 数据库录入与更新
- Must：主表 `itt_opportunities`，一行 = 一个机会；附表 `itt_documents`（原文存档）、`itt_parse_jobs`（解析任务）、`itt_sources`（来源目录：门户 URL、抓取频率、最后成功时间、负责人）。
- Must：状态变更有时间戳；截止时间、金额、坐标三项无来源不编造，缺失记 null + 置信度。
- Must：同一机会重复抓到时更新而非新建，保留首次来源与更新历史。

### FR-06 业务范围 / 伙伴 / 理念 / 动态呈现
- Must：这三类不是图层，是三种视图，与地图并列：
  - 范围视图：业务能力范围（与类别词表一致）。
  - 伙伴视图：伙伴网络（伙伴—甲方—机会的关联，Phase 1 内部可见）。
  - 动态视图：时间流（新机会出现、截止临近、状态变化），按时间排序。
- Should：动态流的每一项都能点回地图上的对应机会点。

### FR-07 授权图层
- Must：油田设施分布、油田区块分布、用户数据库分布为独立图层，默认关闭，需特别权限才能解锁。
- Must：权限按角色 / 用户控制，未授权用户在界面上看不到该图层入口，不只是在数据层拦截。
- v0.1：先完成数据盘点与权限模型设计，图层内容分批接入，不承诺首版全量。

## 6. 非功能需求

### NFR-01 性能（第一优先级，Zhihao 明确要求）
- Must：地图首屏轻量索引 < 300 KB（gzip 后），只含 `itt_id, lat, lon, location_confidence, business_category, size_tier, status, deadline, country`；详情点击时才拉全量。
- Must：首屏可交互 < 2 秒（4G 条件，目标值；以实测为准）。
- Must：缩放 / 平移 60fps；3000 点用客户端 WebGL + 聚合实现。
- 设计留口：3 万条时切服务端聚合 / 矢量切片，Schema 与接口不改。

### NFR-02 可追溯与诚实
- Must：每个机会都能点回原文来源（`source_url` 或内部文档存档）。
- Must：近似坐标、估算规模必须标明依据与置信度，不伪装成精确数据。

### NFR-03 安全与权限
- Must：service-role 密钥不进浏览器；特权写操作走 Edge Function；评审操作走认证管理员通道（复用现有 OceanHub 做法）。
- Must：`visibility=internal` 的数据不对伙伴 / 公开端泄露。

### NFR-04 可维护
- Must：类别词表、规模阈值、来源目录做成配置 / 数据表，不硬编码在前端。
- Must：沿用现有测试与部署门禁（Playwright 产品契约测试 + GitHub Actions）。

## 7. 数据模型（摘要；完整版见 Schema v0.1）

完整字段定义：`itt-metadata-schema-v0.1.md`。此处只列工程师最需要先定的部分。

### 7.1 业务类别词表 v0.2（提案，待批）
10 个（含兜底），每个类别均有 Zhihao 真实机会地图上的例子支撑，唯一例外已标出：

| 代码 | 类别 | 真实例子 |
|---|---|---|
| `seismic` | 地震采集 | 湛江湾 OBN |
| `geotech_site` | 地质与场地调查 | 阿根廷 YPF 海洋工程调查、安哥拉调查项目 |
| `pipeline_cable` | 海管海缆路由 | 里海海管调查、海南海缆路由预调查 |
| `wind` | 海上风电场址 | 广东揭阳海上风电、荷兰 6/7 风电场区块调查 |
| `ccus` | CCUS 封存与监测 | PTTEP CCS、ENI Ravenna CCS、印尼 Masela CCS |
| `positioning_rental` | 导航定位与设备租赁 | UAE 导航定位设备与人员租赁、Impresub 设备租赁 |
| `usv` | 无人平台服务 | USV 盘活 @ Ras Al Khaimah |
| `offshore_eng` | 综合海工工程 | 沙特海油工程项目 |
| `processing` | 数据处理与解释 | **候选，无直接真实例子；删留待 Zhihao 定** |
| `other` | 其他（复核桶） | 解析器不得自动归入后直接上图，必须人工复核 |

视觉族（5 个）：采集族 `seismic`；调查族 `geotech_site, pipeline_cable, wind`；能源族 `ccus`；服务族 `positioning_rental, usv, offshore_eng, processing`；其他 `other`。

### 7.2 规模分档 v0.2（提案，待批）
S < $1M；M $1–5M；L $5–20M；XL > $20M。有明确金额才填 `value_usd`，无金额按工作量估档并标 `size_source=estimated`。

### 7.3 关键字段（节选）
身份与来源：`itt_id, title, title_norm, source_type (internal/public_portal/email/partner), source_name, source_ref, source_url, client_name, client_type`。
地理：`country, region, offshore_area, lat, lon, location_confidence (exact/approx/country), location_note`。
业务：`business_category, service_type[], scope_summary, size_tier, value_usd, value_band`。
时间状态：`published_date, deadline, status, stage (lead/itt/bidding/submitted/closed)`。
解析复核：`parser_version, parse_confidence, field_confidence (jsonb), review_status (auto/pending_review/reviewed/rejected), reviewed_by/at, raw_doc_id`。
权限：`visibility (internal/partner/public), owner_team`。

## 8. 架构（必须跑在现有基础设施上）

已核实（2026-12-02，GitHub liuh886/OceanHub）：
- 前端：Astro 7 + Tailwind CSS 4 + TypeScript，静态站 GitHub Pages。
- 后端：Supabase Postgres（EOI、供应商回应、能力断言已在库）+ Edge Functions（公开写操作经验证、评审走认证管理员通道）+ Supabase Auth + `membership_admins`。
- 测试 / 部署：Playwright 产品契约测试 + GitHub Actions 门禁。

v0.2 新增部分长在上面，不另起服务：
- 前端新增：客户端地图组件，建议 MapLibre GL JS（开源 WebGL，无 Mapbox token，底图可替换）+ Supercluster（3000 点前端聚合）。
- 后端新增：Supabase 新表（§5 FR-05）+ Edge Functions（ingest / parse / refresh_index）。
- 底图 v0.1：在线矢量底图（CARTO / OSM 系）；离线需求确认后再换自托管 tiles。
- 地图数据流：Supabase → 轻量索引接口（物化视图或 Edge Function 聚合）→ MapLibre 前端；解析与标准化在入库时完成，不在渲染时做。

## 9. 版本迭代计划

- **v0.1（MVP）**：种子数据 = 现有机会地图上的 20 个机会；先接 2 个来源做解析器第一批（待 Zhihao 从 5 个候选里选 2 个）；地图 + 图层开关 + 详情卡 + 复核队列可用；内部可用。
- **v0.2**：接满 5 个首批来源（内部周报、PTTEP、ADNOC、Saudi Aramco、ENI / 公开聚合——门户具体 URL 与访问方式待他确认，不先猜）；伙伴视图与 `visibility=partner` 开放。
- **v0.3**：公开聚合自动化（定时抓取 + 增量更新）、授权图层分批上线、3 万条量级的服务端聚合预研。

## 10. 验收标准（v0.1 Definition of Done）

1. 打开地图，3000 条假设数据下首屏可交互 < 2 秒（4G 实测），索引 < 300 KB gzip。
2. 任意机会点点击后，详情卡的甲方、类别、规模、截止时间、来源链接与数据库一致，且能点回原文。
3. 任意一类输入（网站 / 邮件 / PDF / Word）各至少 1 个真实样本走通解析 → 入库 → 上图全链路，低置信度样本正确进入复核队列、不直接上图。
4. 同一招标重复抓取不产生重复点，只更新。
5. 未授权账号看不到授权图层入口与 `visibility=internal` 数据。
6. 现有 OceanHub 应用（Scoper / EOI / 评审）回归测试通过，不被新功能破坏。

## 11. 诚实的风险与限制

- “所有能检索到的 ITT”不是全量保证：受限于门户访问权限、反爬、语言与更新频率；本稿只承诺已列来源目录内的覆盖，并要求来源目录公开可查。
- 大量 ITT 只有国家级位置，精确坐标不可强求；`location_confidence` 是为此设的，不是装饰字段。
- 解析器对扫描版 PDF、图片型招标文件的抽取质量会明显低于文本型 PDF / 网页，需在 v0.1 实测后给出去噪与人工复核比例的实数。
- 授权图层（设施 / 区块 / 用户库）的数据来源、合规与权限边界尚未盘点完成，v0.1 不承诺上线时间。

## 12. 待 Zhihao 决定的开放点

1. 类别词表：删 `processing` 吗？改哪个类别的名字或归属？（v0.2 提案）
2. 规模阈值：$1M / $5M / $20M 对吗？改成什么？
3. 位置近似点：默认显示 `exact + approx`、国家点画气泡的方案可以吗？
4. 首屏性能目标：2 秒可以吗？还是要 1 秒？
5. 首批来源：5 个候选里先接哪 2 个做解析器第一批？门户 URL 与访问方式由他确认。
