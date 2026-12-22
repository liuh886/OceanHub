# OceanHub 实体 / 别名 / 来源批次基础（实体来源基础）

实施迁移：`supabase/migrations/20261224090000_entity_source_foundation.sql`  
SQL 测试：`supabase/tests/entity_source_foundation.sql`

本文件对应 `docs/prd/oceanhub-convergence.md` §05 与 `docs/prd/convergence-data-foundation.md` §1–2 的契约，只描述本轮实际新增的 `om_` 对象。迁移为纯增量：不修改既有表、策略、函数或授权，不对私有业务数据（`om_opportunities`、ITTer 台账、业务盘文件）或外部私有表建立外键。所有测试数据均为合成数据，当前未回填任何真实来源。

## 1. 实体注册表 `public.om_entities`

一个现实对象一行，主键为内部 `entity_id uuid`，业务唯一键为稳定 `canonical_id text`（`UNIQUE`），外部标识与显示名不进入主键。

| 字段 | 说明 |
|---|---|
| `entity_id` | 内部 UUID，供后续外键/关联使用；稳定不变 |
| `canonical_id` | 稳定规范 ID，格式与 `entity_type` 前缀一致（数据库 `CHECK` 校验） |
| `entity_type` | 枚举 `company` / `vessel` / `project` / `country` / `basin` / `capability` |
| `label` / `label_zh` / `label_en` | 展示标签；`label` 必填且不能为空白 |
| `country_code` | 可选 ISO 3166-1 alpha-2 大写两字母；`country` 类型必填 |
| `status` | 枚举 `active` / `inactive` / `merged` / `deprecated`，默认 `active` |
| `is_public` | 公开白名单审批标记，默认 `false`；仅管理员 RPC 可改，非 `active` 时强制 `false` |
| `metadata` | 内部治理元数据（JSON object，默认 `{}`）；从不授予 `anon` / `authenticated`，也不出现在公开视图 |

`canonical_id` 约定：

- 公司：`company:<slug>`
- 船舶：`vessel:<slug>`（优先通过别名 `scheme = 'imo'` 绑定 IMO）
- 项目 / ITT：`project:<source_system>:<source_id>`（例如 ITTer `PUB-` / `INV-` 或 OceanHub 稳定公开 ID 作为 `<source_id>`）
- 国家/地区：`country:<ISO 3166-1 alpha-2>`
- 海域/盆地：`basin:<slug>`
- 技术能力：`capability:<src/data/capabilities.ts 的稳定 capability id>`

## 2. 别名 / 外部标识 `public.om_entity_aliases`

外部标识、曾用名、域名、股票代码、IMO/MMSI/呼号、ITTer `public_ref`、capability id 等统一存放于此，不写入 `canonical_id` 或主展示名。

| 字段 | 说明 |
|---|---|
| `alias_id` | 内部 UUID 主键 |
| `entity_id` | **可选**，`REFERENCES om_entities(entity_id) ON DELETE SET NULL`；允许先观察后关联，删除实体不删除别名证据 |
| `entity_type` | 枚举同实体类型；决定别名归属域 |
| `scheme` | 小写标识方案，如 `imo`、`mmsi`、`callsign`、`name`、`domain`、`itter_public_ref`、`capability_id` |
| `value` | 原始值（去首尾空白，1–240 字符） |
| `normalized_value` | 归一化值：`lower(regexp_replace(btrim(value), '[[:space:]]+', ' ', 'g'))`；表约束要求小写且无首尾空白 |
| `source_key` | 来源键，默认 `manual` |
| `source_url` | 可选 HTTP(S) 来源链接 |
| `confidence` | `0..1`（`numeric(4,3)`，默认 `0.5`） |
| `verification_status` | 枚举 `unverified` / `pending` / `verified` / `rejected`，默认 `unverified` |
| `first_observed_at` / `last_observed_at` / `created_at` / `updated_at` | 观测与审计时间 |

别名规则：

- 唯一性键为 `(entity_type, scheme, normalized_value)`。同一标识大小写或空白变体折叠为同一行；不同 `entity_type` 或不同 `scheme` 可存在相同归一化值。
- 重复登记同一身份时（`om_upsert_entity_alias`）不新增行：更新 `value`、来源、置信度与观测时间；若已有 `verified`，较弱的 `unverified` / `pending` 重放不会降级。
- 提供 `entity_id` 时校验实体存在且 `entity_type` 一致；同一别名可被重新指向另一实体，用于重复实体的编辑式合并（单行改挂，不会产生重复）。未提供 `entity_id` 的重放保留既有关系。
- 归一化由 RPC 统一计算；直接写入必须提供符合约束的 `normalized_value`。需要方案特定的更细归一化（如域名去协议/大小写）由后续接入层在 `value` 写入前规范化，当前未实现方案级归一化函数。

## 3. 来源批次 `public.om_source_batches`

每次导入运行 / 源快照一行，原始信号是唯一 `idempotency_key`（建议 `<source_key>:<batch_ref>:<source_hash>`）。

| 字段 | 说明 |
|---|---|
| `batch_id` | 内部 UUID 主键 |
| `idempotency_key` | `UNIQUE` 幂等键（1–500 字符，非空白） |
| `source_key` | 来源键（小写正则约束） |
| `batch_ref` / `source_version` / `source_hash` | 源批次号、版本、哈希；三者至少一个非空 |
| `started_at` / `finished_at` | 批次起止；`finished_at >= started_at` |
| `observed_count` / `ingested_count` | 观察到的源记录数 / 已进入处理（落库或命中）数 |
| `accepted_count` / `rejected_count` / `duplicate_count` / `quarantined_count` | 接受 / 拒绝 / 幂等重复 / 隔离计数 |
| `status` | 枚举 `running` / `succeeded` / `partial` / `failed` / `quarantined`，默认 `running` |
| `last_success_at` | 仅当本批 `status = 'succeeded'` 时记录为 `finished_at`，否则为 `null` |
| `error_summary` | 可选错误摘要（≤2000 字符），不写入业务明细 |
| `created_at` / `updated_at` | 记录时间 |

计数与状态约定（表 `CHECK` 强制）：

- `observed_count = accepted_count + rejected_count + duplicate_count + quarantined_count`
- `ingested_count = accepted_count + duplicate_count`
- `status = 'running'` 时 `finished_at` 必须为空；其他状态必须非空。
- `status = 'succeeded'` 以外的批次 `last_success_at` 为空，且记录失败/部分/隔离批次不会覆盖此前成功批次的 `last_success_at`。查询“上次成功”时按来源取最近一次 `status = 'succeeded'` 的批次的 `last_success_at`（当前未提供聚合视图/RPC）。
- 重复提交相同 `idempotency_key` 为一次无副作用的幂等重放：返回既有行、`replayed = true`、不新增行、不改写既有内容、不重复写入审计。若同一幂等键被用于不同 `source_key`，RPC 拒绝。
- 异常批次保留在表中作为历史，不删除、不覆盖已通过版本。当前批次行只通过 `om_record_source_batch` 首次写入，未提供更新/重试/删除 RPC。

## 4. 权限、RLS 与工作流 RPC

基础表全部启用 RLS：

- `om_entities`、`om_entity_aliases`、`om_source_batches` 的写权限仅授予 `service_role`；`public` / `anon` / `authenticated` 无写入授权与写策略。
- `om_entity_aliases` 与 `om_source_batches` 对 `anon` / `authenticated` 完全不可读（无表/列授权、无策略）。
- `om_entities` 对 `anon` / `authenticated` 仅授予安全列（不含 `metadata`），并通过 RLS 策略限定 `is_public and status = 'active'`。包含 `is_public` 列授权是 `security_invoker` 公开视图过滤所需；该列只对已经公开的行可读。
- 公开视图 `public.om_public_entities`（`security_invoker = true`）列固定为：
  `entity_id`, `canonical_id`, `entity_type`, `label`, `label_zh`, `label_en`, `country_code`, `status`, `created_at`, `updated_at`。
  仅返回 `is_public = true AND status = 'active'` 的行；不包含 `metadata` 或 `is_public` 列，且无任何写授权。

所有写入口为 `service_role` 专属 RPC（`EXECUTE` 不授予 `public` / `anon` / `authenticated`），显式传入 `p_actor uuid`，沿用既有 OceanHub 权限约定：

- 角色解析 `om_entity_actor_role(p_actor)`：`membership_admins` 中 `active AND role IN ('owner','operator')` 视为 `admin`；否则取 `om_memberships` 中 `status = 'active'` 的 `role`。
- 编辑写入（`om_upsert_entity`、`om_upsert_entity_alias`、`om_record_source_batch`）仅允许 `admin` / `analyst`。
- 公开审批（`om_set_entity_public`）仅允许 `admin`。
- `viewer`、无成员关系的普通账号、inactive 全局管理员、`partner` 以及未列出的外部范围全部以 `42501` 拒绝；`partner` 返回明确的“Partner/external accounts…”错误。拒绝调用不产生任何行变化或审计事件。

审计写入 `public.om_admin_events`（沿用现有表与仅管理员可读策略）：成功调用分别记录 `upsert_entity`、`upsert_entity_alias`、`record_source_batch`、`set_entity_public`，`payload` 只含 ID、类型、来源键、状态与计数摘要；不复制实体 `metadata`、错误明细原文或业务内容。批次幂等重放不重复审计。

## 5. 集成点与后续回填计划（未执行）

当前迁移只创建注册表、别名与批次表；以下对齐与回填**尚未实现**，作为后续接入清单：

- `om_organizations`：后续以 `scheme = 'om_organization_id'` 或专门映射建立公司实体与既有 `org_id` 的关联，再按实体 ID 读组织档案；不修改或回填现有表。
- AIS 船舶标识：将既有 `vessels` / `vessel_identifiers` 中的 IMO、MMSI、呼号、曾用名作为 `vessel` 别名写入，人工/规则复核后设置 `verification_status`；不迁移船位数据，也不新增船位表。
- ITTer 项目 ID：以 ITTer `PUB-` / `INV-` 记录号与 `public_ref` 作为 `project` 别名（`itter_public_ref` / `oceanhub_public_ref`），保留个人归属与权限边界由后续 P4 处理；本迁移不写入任何个人或真实 ITT 数据。
- 能力 ID：以 `src/data/capabilities.ts` 的稳定 ID 作为 `canonical_id` 与 `capability_id` 别名，后续由内容集合校验复用；当前未自动同步。
- 国家/海域：可与 `om_countries` 及未来盆地词典按代码/别名对齐；`country:<ISO2>` 规范 ID 已就绪，但未建立外键到 `om_countries`。
- 市场事件：`om_market_events.source_key` 可按需登记对应 `om_source_batches` 批次，当前迁移不修改事件表，也不自动记录批次。
- 批量回填：应先导入合成数据验证幂等、重复合并、隔离与失败不覆盖，再逐源启用；每个批次使用唯一 `idempotency_key` 并先写批次记录/后核对计数。

## 6. 有意暂未实现

- 未执行任何实体、别名、批次或公开标记的真实数据回填；测试仅使用合成数据并全部回滚。
- 未提供实体合并专用 RPC：`status = 'merged'` 与别名改挂可用于人工合并，但自动合并/重定向 `canonical_id` 历史、合并审计链尚未实现。
- 未提供实体/别名/批次的更新、撤回、删除或重试 RPC；公开实体只能通过管理员切换 `is_public` 或状态变更即时隐藏。
- 未提供公开别名视图、公开搜索索引、按实体的关联关系表，也未提供 `om_source_batches` 的“每来源最近成功批次”聚合视图。
- 未实现逐来源许可/审批人/再分发范围字段（属于 §3 来源许可边界的后续工作），实体公开目前只有管理员二元 `is_public` 审批。
- 未新增前端读取、Edge Function 或导入脚本；外部消费仍以 `service_role` 或经管理员批准的公开实体视图为边界。
- 未修改任何现有迁移、测试、前端、脚本、构建或 CI 配置。

## 7. 本地校验

```text
npm run test:supabase-local
```

覆盖：枚举与表约束、别名归一化唯一与合并、实体幂等 upsert、批次计数一致性、幂等重放与失败不覆盖上次成功、角色授权与 partner/外部拒绝、审计事件、`anon`/`authenticated` 越权拒绝、公开视图列白名单与仅公开 active 实体可见。迁移采用 `IF NOT EXISTS` / `OR REPLACE` / `DROP ... IF EXISTS`，可重复执行。测试全部在事务内回滚，不触碰生产或真实数据。

实施时本地共 9 个迁移、6 个 SQL 测试文件；`entity_source_foundation.sql` 测试在本地运行中通过（迁移 `20261224091000_personal_itt_report.sql` 与测试 `personal_itt_report.sql` 为并行工作新增，与本迁移无对象冲突；本迁移未修改这些文件）。并行测试在实施时曾因自身时间窗口断言失败，与实体基础对象无关。

## 8. 生产回填与船体身份复核（2026-12-23 追加）

- 已通过 service-role RPC 回填 127 个内部实体与 202 条别名（company 14、vessel 37、project 15、country 10、capability 51；全部 `is_public=false`）。
- 37 艘船的 111 个核心标识符（IMO/MMSI/callsign 各 37）完成一致性复核：IMO 校验位、MMSI 9 位、callsign 格式与唯一性、名称唯一性全部通过；148 条 vessel 别名（含 name 别名）通过 `om_upsert_entity_alias` 提升为 `verified` 并记录审计事件。
- 公开视图仍只暴露获管理员批准的 active 实体；本批实体没有公开标记。来源许可与船位公开边界见 `docs/prd/convergence-license-and-ownership.md`。
