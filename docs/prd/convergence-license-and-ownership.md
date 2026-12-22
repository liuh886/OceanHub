# OceanHub 收敛门禁复核：公开来源许可、船位许可与 ITT 归属

日期：2026-12-23  
范围：`tasks/convergence.md` 中 P0/P2/P3/P4 的负责人确认项；仅记录公开可披露的治理结论，不包含船名、内部 ITT 标题、账号邮箱、账号 UUID 或私有路径。

## 1. 公开市场真实事件（P0 / P2）

### 来源与许可

- 来源：美国联邦公报（Federal Register，美国国家档案与记录管理局 Office of the Federal Register 出版）官方页面与公开 API。
- 许可判断：美国联邦政府作品不受版权保护（17 U.S.C. §105）；本批记录使用官方文档标题、日期、机构、文档号与经改写的摘要，不复制第三方受版权保护文本。许可说明已写入每条事件的内部 `license_note`。
- 核验方式：2026-12-23 通过 `https://www.federalregister.gov/api/v1/documents/<document_number>.json` 核对标题、发布日期、机构、摘要、日期说明、引文与官方 `html_url`；未使用搜索摘要或推测日期。

### 已审核并公开发布（8 条）

| 文档号 | 机构 | 事件日期 | 发布日 | 地区 | 坐标精度 | 关联专题 |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-21462 | DOI / BOEM（含 MMA 租赁销售公告） | 2026-11-19 | 2026-10-20 | American Samoa OCS (PACM-1) | `region`（无坐标） | — |
| 2026-20892 | BOEM | 2026-10-13 | 2026-10-13 | Cook Inlet OCS, Alaska | `region`（无坐标） | `subsurface-reservoir-evaluation` |
| 2026-20767 | BOEM | 2026-10-09 | 2026-10-09 | Gulf of America OCS | `region`（无坐标） | `subsurface-reservoir-evaluation` |
| 2026-25196 | NMFS | 2026-12-11 | 2026-12-11 | Nauru Basin, NW Pacific | `region`（无坐标） | `offshore-site-investigation` |
| 2026-25442 | NMFS | 2026-12-15 | 2026-12-15 | Gulf of America | `region`（无坐标） | `offshore-site-investigation` |
| 2026-23145 | DOI / BSEE / BOEM | 2026-11-13 | 2026-11-13 | Arctic Outer Continental Shelf | `region`（无坐标） | `subsurface-reservoir-evaluation` |
| 2026-18760 | NMFS | 2026-09-14 | 2026-09-14 | Gulf of America | `region`（无坐标） | `offshore-site-investigation` |
| 2026-18142 | NMFS | 2026-09-04 | 2026-09-04 | Gulf of America | `region`（无坐标） | `offshore-site-investigation` |

- 8 条均通过 `om_write_market_event` 幂等写入，经 `om_set_market_event_license(..., approved)` 与 `om_review_market_event(..., reviewed, public)` 发布；全部为 `region` 粒度、无捏造坐标、发布日期与事件日期分开记录。
- 发布后匿名 REST 已验证 `om_public_market_events` 返回 8 条，字段仅含公开白名单，`source_license_status=approved`，无坐标、无内部备注/审核人/许可人字段。
- 自动草案批次 `market/federal_register_drafts_latest.json` 共 4 条：3 条（2026-23145、2026-18760、2026-18142）经编辑补全地区/中文摘要/关联专题后发布；1 条（2026-21346，OCS 租赁法规引用更正 Rule）编辑决定不发布并已记入 seen，不入公开市场。

## 2. AIS 船位来源许可与公开船位决定（P3）

### 条款核验

2026-12-23 直接访问 `https://www.vesselfinder.com/terms` 核对：

- 第 5.2 条：Free Web Access 不授予将 Content 用于商业转售、再分发或第三方获益的权利，除非另有书面许可。
- 第 5.3 条：可保存合理数量的内部摘要，但不得系统性采集、归档或构建数据集。
- 第 7.4 条：未经明确书面授权，不得转售、再分发、发布、再许可，或向第三方提供替代数据集/镜像/超出约定保留期的缓存。
- 第 8 条：Derived Data 仅限内部使用，公开使用不得披露底层 AIS Data（除非计划明确允许）。
- 第 9 条：禁止通过机器人、抓取器、爬虫等自动化方式访问或提取 Content，除非通过授权 API。

### 决定

1. **公开船位点位、轨迹与比较模式：保持关闭。** 没有任何来源许可允许公开显示或再分发 VesselFinder 的 AIS Content，按 PRD §05 “无许可时不提供公开点位”。公开市场页与内部地图不得导出船位。
2. **暂停自动采集。** `.github/workflows/ais-collect.yml` 已移除 `schedule` 定时触发；采集步骤增加 `OCEANHUB_AIS_COLLECT_ENABLED=true` 仓库变量门禁，默认关闭。在切换到**有明确授权 API/书面数据许可**的 AIS 来源并更新 `scripts/ais_tracker.py` adapter 前，不设置该变量、不手动触发采集。
3. **既有内部快照仅限内部历史留存。** 保留在私有数据仓/受 RLS 约束的内部图层，不进入公开仓库、公开构建、公开 API 或 Actions artifact；其留存与使用范围待授权来源替换时重新评估。`docs/ops/ais-collection.md` 已同步此状态。
4. **船体身份复核记录。** 已对现有 37 艘船、111 个标识符（IMO/MMSI/callsign 各 37）完成一致性复核：全部 IMO 校验位有效、MMSI 为 9 位且无重复、callsign 格式有效且无重复、船名无重复；来源字段均为 `name_match_verified`。通过 `om_upsert_entity_alias` 将 148 条 vessel 别名（含 name 别名）提升为 `verified` 并写入审计事件；实体仍为 `is_public=false`，不暴露船名/号码/点位。
5. **合法开放 AIS 历史积累试点（2026-12-23 追加）：** 启用独立的 Fintraffic Digitraffic 采集（公开 API，CC BY 4.0，允许再分发并须署名）。`scripts/ais_opendata.py` + `.github/workflows/ais-opendata-collect.yml` 每 12 小时采集芬兰水域公开 AIS 中名称匹配 offshore/subsea/survey 等关键词的候选船（首次快照 951 个在线目标筛出 5 艘），写入私有数据仓 `ais/opendata_tracking.sqlite` 并导出 30 天带署名/许可元数据的历史，不触碰 VesselFinder 数据、不改内部地图图层、不公开点位。9 项离线测试加入 CI。2026-12-23 工作流运行 `51163717357` 成功：在线目标 961、筛选 5 艘，私有数据仓提交 `54dfc81` 保存 `ais/opendata_tracking.sqlite` 与 `ais/opendata_tracks_30d.json`。范围与后续见 `docs/ops/ais-opendata-collection.md`。

## 3. 个人 ITT 归属与分配（P4）

- 归属依据：生产 `om_opportunities` 中 15 条 `reviewed/internal` 记录均来自本人维护的 ITTer 私人 ITT 台账（`source_tier=invited_direct`、`visibility=internal_only`），无其他成员、团队或客户个人归属证据；唯一活跃管理员账号为生产 owner 账号。
- 分配执行：逐条调用 `om_assign_itt_owner(actor, opportunity_id, owner, true)`，共 15 条 active assignment，15 条审计事件；1 条旧拆分合并的 `rejected/internal` 记录未分配。分配为可逆审计操作，后续可逐条撤销或转交。
- 隔离验证：生产 SQL 以 `authenticated` 角色模拟 owner 调用 `om_my_itt_report('2026-12-23T12:00:00+08:00')` 返回 `unique_itt=15`（`active_open=13`、`closed=2`、`missing_deadline=13`）；第二账号返回 `unique_itt=0`、全部计数为 0、金额为空。未向公共仓库写入任何 ITT 标题、客户或人员信息。

## 4. 结论与后续唯一外部依赖

- P0/P2/P3/P4/P5 的公开来源许可、船体身份复核、ITT 归属和专题编辑审阅均已形成可核验记录，并在生产验证。
- 唯一保留的后续事项：**接入授权 AIS 数据源后再恢复历史累积与评估公开船位**；在此之前自动采集暂停、公开船位关闭，符合 PRD “无许可不公开”的边界。
