# OceanHub 文档总索引

> 更新日期：2026-12-24  
> 当前阶段：**P6（放量试运行、运营固化与冗余清理）**。P0–P5 已上线生产（`main`）。  
> 产品与仓库概览见根目录 [`README.md`](../README.md)；执行进度见 [`tasks/convergence.md`](../tasks/convergence.md) 与 [`tasks/p6-closure.md`](../tasks/p6-closure.md)。

## 1. 活跃任务看板（`tasks/`）

| 文档 | 定位 |
| --- | --- |
| [`tasks/convergence.md`](../tasks/convergence.md) | 收敛工程总进度板（P0–P6、三步演进映射、验证命令） |
| [`tasks/p6-closure.md`](../tasks/p6-closure.md) | P6 当前执行看板（运营固化、真实周报闭环、数据源扩展、旧入口治理） |
| [`tasks/intel-map.md`](../tasks/intel-map.md) | 内部情报地图三图层与 AIS 子项记录（含后续优化清单） |
| [`tasks/lessons.md`](../tasks/lessons.md) | 跨阶段工程经验沉淀 |

已阶段性完成的 8 份历史任务/基线文档保存在 [`tasks/archive/`](../tasks/archive/)。

## 2. 现行产品规格、契约与治理（`docs/prd/`）

### 收敛主线与治理

| 文档 | 说明 |
| --- | --- |
| [`prd/oceanhub-convergence.md`](prd/oceanhub-convergence.md) | 收敛工程总方案（P0–P5 已上线，作为架构与边界基线） |
| [`prd/convergence-p0-inventory.md`](prd/convergence-p0-inventory.md) | P0 路由、受众、来源与许可盘点基线 |
| [`prd/convergence-data-foundation.md`](prd/convergence-data-foundation.md) | 统一实体、来源版本与内容规范工作底稿 |
| [`prd/convergence-license-and-ownership.md`](prd/convergence-license-and-ownership.md) | 公开来源许可、AIS 内部留存许可与 ITT 归属复核结论（权威治理记录） |
| [`prd/convergence-editorial-review.md`](prd/convergence-editorial-review.md) | 首批 6 篇 Atlas / 能力专题样稿编辑审阅签字记录 |

### 已上线模块规格与数据契约

| 文档 | 说明 |
| --- | --- |
| [`prd/intel-map-v1.md`](prd/intel-map-v1.md) | 内部情报地图 v1（三图层 + AIS 跟踪）规格与验收表 |
| [`prd/public-market-read-model.md`](prd/public-market-read-model.md) | `/market/` 公开市场白名单读模型契约 |
| [`prd/personal-itt-report.md`](prd/personal-itt-report.md) | `/itt/` 个人 ITT 周汇报与隔离契约 |
| [`prd/entity-source-foundation.md`](prd/entity-source-foundation.md) | `om_entities` / `om_entity_aliases` / `om_source_batches` 基础表契约 |
| [`prd/opportunity-atlas-report.md`](prd/opportunity-atlas-report.md) | Map Atlas 静图周报与交互组件同步边界 |
| [`prd/opportunity-map-data-contract.md`](prd/opportunity-map-data-contract.md) | 机会地图前端 / Supabase 数据契约 |
| [`prd/opportunity-map-import-format.md`](prd/opportunity-map-import-format.md) | JSON 资料包导入格式规范（`scripts/import-opportunity-map.mjs`） |

样例产物位于 `docs/prd/assets/`。早期草案、提案及已替代的本地预览工具文档已移至 [`docs/prd/archive/`](prd/archive/)。

## 3. 日常运维与架构说明（`docs/` & `docs/ops/`）

### 平台与运维入口

| 文档 | 说明 |
| --- | --- |
| [`oceanhub-operations.md`](oceanhub-operations.md) | 账号、ITT、图层与私有附件操作手册 |
| [`supabase-setup.md`](supabase-setup.md) | 共享 Supabase 项目配置与校验说明 |
| [`oceanhub-admin-data-hosting.md`](oceanhub-admin-data-hosting.md) | 管理员数据托管与架构记录 |
| [`FRONTEND_DATA_BOUNDARIES.md`](FRONTEND_DATA_BOUNDARIES.md) | 前端数据载荷与缓存边界规范 |
| [`design-system.md`](design-system.md) | 设计 Token、双主题架构、共享组件与视觉验收契约 |
| [`itt-intake-research.md`](itt-intake-research.md) | ITT 多格式录入调研与落地顺序 |
| [`dependency-audit.md`](dependency-audit.md) | 依赖安全审计历史记录 |

### 采集与交付 Runbook（`docs/ops/`）

| 文档 | 说明 |
| --- | --- |
| [`ops/public-market-collection.md`](ops/public-market-collection.md) | Federal Register 公开市场草案自动采集与人工审核发布流程 |
| [`ops/ais-opendata-collection.md`](ops/ais-opendata-collection.md) | Fintraffic Digitraffic（CC BY 4.0）开放 AIS 历史试点运维 |
| [`ops/ais-collection.md`](ops/ais-collection.md) | AIS mini 船位库采集说明（每 2 天定时内部留存、不可分发，30 天展示窗口） |
| [`ops/intel-supabase-delivery.md`](ops/intel-supabase-delivery.md) | 内部情报图层生产导入、`225_Strategy` 周更节奏与凭据轮换规范 |
| [`ops/itt-production-reconciliation.md`](ops/itt-production-reconciliation.md) | ITT 导出与生产库只读对账流程 |

## 4. 历史归档

- [`tasks/archive/`](../tasks/archive/)：2026-12-06 至 2026-12-18 期间的基线、Sprint 计划、部署验收、ITT 交接与 Atlas 集成记录。
- [`docs/prd/archive/`](prd/archive/)：早期总 PRD v0.2 草案、机会地图 PRD v0.1 草案、ITT Schema v0.1、类别/规模 v0.2 提案与本地预览说明。

## 5. Vault 同步背景资产（`docs/vault_specs/`）

`docs/vault_specs/` 保留从个人知识库同步的战略、生态合作、PPT 大纲与幻灯片库资料（多为 2026-04 至 2026-06 背景资产），独立于工程迭代维护；其中 [`vault_specs/TASKS.md`](vault_specs/TASKS.md) 仅追踪幻灯片资产任务，产品研发进度以 `tasks/convergence.md` 和 `tasks/p6-closure.md` 为准。

---

## 文档维护约定

1. **单一权威**：当前进度只更新 `tasks/convergence.md` 与 `tasks/p6-closure.md`，不再新增平级散落任务板。
2. **明确边界**：公开仓库只存放代码、经审核公开内容与合成样例；内部数据、招标原件与凭据不进入任何文档或提交。
3. **及时归档**：被新版本替代的草案或已关账的阶段性看板及时移入对应 `archive/` 目录，并在顶部注明归档状态与替代入口。
