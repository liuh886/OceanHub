# OceanHub P6 · 放量试运行、运营固化与收口看板

> 日期：2026-12-23  
> 上级方案：[`docs/prd/oceanhub-convergence.md`](../docs/prd/oceanhub-convergence.md) §06–07 · [`tasks/convergence.md`](convergence.md)  
> 治理基线：[`docs/prd/convergence-license-and-ownership.md`](../docs/prd/convergence-license-and-ownership.md)

P0–P5 的产品工程、公开白名单读模型、合规门禁、个人 ITT 隔离与首批专题内容均已在生产上线验证。P6 的核心目标不是继续叠加新功能，而是**把已有能力跑成每周稳定运转的真实业务闭环，补齐运维与体验基线，并按证据清理历史冗余**。

## 1. 文档与治理收口（本周完成）

- [x] **README 权威对齐**：更新 `README.md` 至 2026-12-23 收敛版现状（地图首页、`/market/`、`/itt/`、Atlas 4 投影/9 风格、AIS 合规状态与完整 CI 命令）。
- [x] **内部情报图层日常同步规范**：在 `docs/ops/intel-supabase-delivery.md` 补充 `225_Strategy` → 生产 `oc-intel-*` 刷新节奏与凭据最小权限轮换步骤。
- [x] **收敛任务板补全 P6 入口**：在 `tasks/convergence.md` 增加 P6 阶段追踪并链接本看板。
- [ ] **GitHub 凭据最小权限核验**：确认私有数据仓同步仅使用仓库级 SSH deploy key（`OCEANHUB_AIS_DATA_SSH_KEY`），轮换或撤销任何历史临时宽权限 PAT。

## 2. 真实业务闭环（优先级最高）

- [ ] **补齐活跃 ITT 截止日期（解决 13/13 `missing_deadline`）**
  - 原则：在源头 `ITTer` 台账中核对并补齐 13 条活跃 ITT 的截止日期/预计节点，导出标准包经 `/manage/` 增量预检重导并审核，**不直接在生产库手工改写覆盖**。
  - 验收：`/itt/` 顶部“未来 7 天到期 / 逾期 / 需决策”出现真实可排序信号，缺日期比例显著下降。
- [ ] **完成首期真实内部周报试跑**
  - 使用 `/itt/`（16:9 演示模式）+ 内部机会地图完成 1 次完整周报，记录操作耗时（目标对齐 PRD §07：90 秒内说清未来一周到期与待决策项）与界面摩擦点。
- [ ] **固化公开市场周度审阅节奏**
  - 每周固定 1 次审阅私有仓 `market/federal_register_drafts_latest.json` 新增草案，通过标准 RPC 流程发布或标为不发布（记入 `seen`），避免草案堆积。

## 3. 数据供给扩展与合规决策

- [ ] **公开市场第二批合规数据源评估（欧洲/北海优先）**
  - 现状：目前 `/market/` 仅覆盖美国 Federal Register（8 条，全 `region` 粒度）。
  - 候选评估方向：挪威海洋局（NOD / Sodir）公开公告、英国 NSTA 许可与调查通告、欧盟 TED 公开海工招标公告。
  - 准入门槛：逐源核验再分发条款 → 确认公有领域/CC BY/Open Government Licence → 独立草案采集入私有仓 → 人工编辑审阅发布，严禁自动上线或捏造坐标。
- [ ] **开放 AIS 试点（Fintraffic Digitraffic）2 周质量观察**
  - 观察 `ais-opendata-collect.yml` 连续运行稳定性、点位去重、12h 断段与 30 天轨迹导出完整性；在数据质量与公开署名 UI 验收前，保持仅写私有历史库。
- [ ] **全球重点船队 AIS 来源拍板（外部依赖门禁）**
  - 决定短期采用“人工维护 `225_Strategy` 船队动态卡 + 区域开放 AIS 试点”，还是采购具备书面再分发/留存许可的商业 AIS API 以恢复 37 艘重点船自动追踪；在此之前维持 VesselFinder 暂停与公开船位关闭。

## 4. P6 验收基线与旧入口治理

对照 `docs/prd/oceanhub-convergence.md` §07：

- [ ] **移动端（390px）与多宽度抽测**：在 390 / 768 / 1280 / 1440 宽度下抽检根 `/` 地图、`/market/`、`/atlas/`、`/capabilities/` 与 `/itt/` 的可读性、抽屉交互与键盘可访问性。
- [ ] **记录性能基线（带网络配置）**：遵循 `tasks/lessons.md` 规范，实测并记录桌面与移动端首屏可交互时间及筛选延迟（明确标注网络吞吐与延迟配置，不做平均遮盖）。
- [ ] **连续两轮发布稳定后评估旧入口去留**：
  - 观察对象：`/overview/`、`/scope/`、`/partners/`、`/respond/`、`/briefcase/`。
  - 退出条件：两次常规发布无权限/缓存事故，且旧书签与业务依赖核验完成后，再决定归档或保留为专题末尾工具；未核验前不删除任何兼容路由。
- [ ] **伙伴能力缺口与受控试点（M3 / M4）评估**：待内部周报稳定运行 2–3 周后，再评估是否启动能力缺口标注与单一伙伴组织白名单试点。
