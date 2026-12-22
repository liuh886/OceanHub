# OceanHub 收敛工程 · P0 前置盘点（路由 / 受众 / 来源许可）

日期：2026-12-22  
基线：生产 main `b39abc5`（OceanHub Pages）  
范围：PR-01 前置清单；不代表已完成公开市场内容审批。

## 1. 部署与基线事实

- 静态站：Astro 静态构建，部署到 GitHub Pages；`base: /OceanHub/`，`trailingSlash: always`。
- 生产运行时：Supabase PostgreSQL + Edge Functions；前端实时读取 `om_*` 表 / 视图；私有附件保存在私有 bucket。
- 现有线上版本保留为回退入口；本轮收敛先增量新增，不删除旧路由、旧表或旧读接口。
- P0 约定：下文“未确认/未批准”一律不得直接转成公开市场发布；不得把内部 bundle 删列后公开。

## 2. 旧入口与迁移去向（route inventory）

来源：`src/pages/**`、`public/europe-atlas/**`、`astro.config.mjs`。

| 现有路由/入口 | 当前实现 | 目标行为（PRD） | 兼容与回退 |
| --- | --- | --- | --- |
| `/` | `src/pages/index.astro` 品牌首页 | 收敛后由市场机会地图承担首页（P2 评审后切换） | 过渡期保留现有首页与 `/overview/` 回退；本阶段不直接切根 |
| `/opportunity-map/` | `src/pages/opportunity-map.astro` + `OpportunityMap.astro` + `client.ts` | 三任务情报地图（市场 / 船位 / ITT），先灰度原地图 | 旧参数与书签解析；公开参数不含内部字段 |
| `/europe-atlas/` | `src/pages/europe-atlas.astro` | `/atlas/` 主题与地区索引下的欧洲合集 | 旧合集继续可访问并指向欧洲分区 |
| `/europe-atlas/geothermal/`、`/europe-atlas/tz/`、`/europe-atlas/cee-ukraine/` | `public/europe-atlas/<slug>/index.html` 静态交互页 | 保留原子页交互与图片；`/atlas/` 提供文字结论、边界与入口 | 旧链接与静态图片原路径保留 |
| `/capabilities/` | `src/pages/capabilities/index.astro` | 问题搜索 + 专题入口 + 完整词表（仍用 `src/data/capabilities.ts` 标识） | 保留所有 `#capability-id` 锚点与协作按钮 |
| `/references/` | 参考文献/证据引用页 | 能力专题的证据引用入口 | 旧链接保留 |
| `/jips/` | 拟议 JIP 页 | 保留拟议标志，不作为已交付业绩 | 保留直达与旧锚点 |
| `/focus-areas/`、`/focus-areas/[...slug]/` | 重点领域内容 | 收敛为专题/能力的内容入口 | 旧案例 ID 与 URL 继续服务 |
| `/insights/`、`/insights/[...slug]/` | 专题文章 | 收敛为 Atlas/能力相关的专题文章入口 | 旧文章链接保留 |
| `/scope/` | 项目范围工具 | 过渡期保留，后续作为文章末尾工具入口 | 直达与表单回跳保留 |
| `/partners/` | 伙伴能力证据页 | 与伙伴授权/定向清单分离 | 保留公开页面；不混同伙伴权限 |
| `/respond/` | 合作伙伴响应表单 | 保留表单回跳 | 直达保留 |
| `/briefcase/` | 本地收藏 | 作为个人收藏工具保留 | 本地数据兼容 |
| `/about/` | 关于页 | 页脚信息入口 | 直达保留 |
| `/status/` | 状态页 | 页脚状态入口 | 直达保留 |
| `/manage/` | 数据工作台（认证） | 仅授权管理员/分析员进入；从主导航移出 | 认证后账户菜单/直达；保留权限边界 |
| `/review/` | 审核工作台（认证） | 仅审核管理员进入 | 同上 |
| `/offline/`、`/404.html`、`/build-info.json` | PWA/构建信息 | 保留；`build-info.json` 用于部署 revision 校验 | 旧缓存升级需校验 |

说明：`/europe-atlas/<slug>/` 为 `public/` 下静态交互地图，不是 Astro 动态路由；在新增 `/atlas/` 时不移动其静态资源。

## 3. 受众与权限矩阵（当前实现事实）

| 受众 | 账号/凭证 | 可读内容 | 不可读/禁止 | 证据与待办 |
| --- | --- | --- | --- | --- |
| 匿名访客 | 无 | 公开静态页面、样例地图 `?data=static`、`public` + `reviewed` 数据、公开 Atlas 图片/内容 | 内部 ITT、内部图层、私有附件、管理/审核入口数据 | RLS `om_layers`/`om_map_features`/`om_opportunities` 的 public 分支；CI 匿名断言 |
| 普通注册账号（非成员） | 统一登录 | 与匿名相同的公开内容 | 内部成员数据；不因登录自动获得内部权限 | `om_memberships` 无记录时 `is_member=false` |
| 内部 viewer | 成员 `viewer` | 已审核 `internal` ITT/图层 + public；公开样例 | 审核、编辑、管理操作 | `om_private.is_member()`；`can_edit=false` |
| 内部 analyst | 成员 `analyst` | 同 viewer + 内部草稿检查/导入提交（待审核） | 管理员审核发布、成员角色管理 | `can_edit=true`；`om_write_*` 强制 `internal/pending_review` |
| 内部 admin / owner | 成员 admin 或共享 `membership_admins` owner/operator | 内部/公开数据、审核、工作台 | 伙伴记录（首期工作流明确排除）、无托管授权的原件 | `om_review_*`、partner boundary 迁移与测试 |
| 伙伴（partner） | 尚未建立独立伙伴认证范围 | 公开页；伙伴专属数据通道未启用 | `visibility=partner` 数据不得经当前首期接口读取/覆盖 | `oceanhub_partner_boundary`；伙伴读模型/账户范围待立项 |
| 个人 ITT 所有者 | 尚未实现 | 计划：仅本人 ITT 与汇报 | 不能把内部成员权限当本人权限；无归属记录先隔离 | P4 `my_itt_report/detail`；当前生产没有成员个人归属表 |

当前生产状态（2026-12-22 已核对）：内部 ITT 15 条 `reviewed/internal`（另有 1 条被合并的旧拆分 `rejected/internal` 保留审计）；`oc-intel-*` 5 层 / 175 要素 `reviewed/internal`；`om_memberships` 活跃成员 0，owner 通过共享管理员映射。团队开放前需单独授予成员角色。

## 4. 数据来源与发布许可台账（初始）

> 原则：公开来源 ≠ 自动获得公开再发布许可。下表是 P0 初始记录，具体条款/联系人需负责人复核；“内部”数据只允许留在授权/私有通道，禁止进入公开构建或公共 API。

| 数据资产 | 当前存放/通道 | 当前受众 | 许可/审批状态 | 公开发布结论 |
| --- | --- | --- | --- | --- |
| `225_Strategy` 竞对/船队/区域市场 KB | 私有数据仓 + 内部 `oc-intel-*` Supabase 图层 | 内部成员（RLS） | 内部资料；未完成逐源公开授权 | **不可公开**；公开市场事件需另建白名单源记录 |
| AIS 船位/轨迹（VesselFinder 公开页与公开接口） | 私有 SQLite/私有数据仓 + 内部图层 | 内部成员（RLS） | 仅内部研究性跟踪；未确认公开再分发许可 | **不可公开**；逐源确认展示/历史留存/再分发后再评估 |
| ITTer 内部 ITT 台账/导出 | 本地 `data/`（gitignored）+ 生产 `om_opportunities` internal | 内部成员（RLS） | 内部受邀项目；无对外发布授权 | **不可公开/伙伴**；个人归属与托管授权另核（P4） |
| 公开静态样例地图（`seedDataset`） | 构建内静态种子 | 公众 | 合成/样例数据，界面标注样例 | 可作公开演示；不得与真实内部数据混用 |
| Atlas 欧洲三图（ETOPO1、Natural Earth、IHFC 等） | `public/europe-atlas/**` 静态资产 | 公众 | 页面已注明来源与界线；具体数据许可见 Atlas 页面/维护记录 | 已有公开页面；新增专题仍需逐篇列来源与许可 |
| 能力词表、参考文献、拟议 JIP、证据案例 | `src/data/**` 静态构建 | 公众 | 来源字段与引用已有；新增专题需审阅日期/负责人/适用边界 | 可继续公开；逐篇内容标准（P5）需补齐 |
| 公开市场事件（计划 `market_events`） | 尚未建立；新迁移/白名单视图为候选 | 计划仅 `approved/reviewed/public/license=approved` | **当前无已批准真实公开事件样本** | 上线前必须由编辑逐条批准；测试使用合成数据 |

## 5. 旧链接与回退清单

- 必须在整个迁移期保持 200 的旧路由：`/opportunity-map/`、`/europe-atlas/`、`/europe-atlas/{geothermal,tz,cee-ukraine}/`、`/capabilities/`（含全部旧锚点）、`/references/`、`/jips/`、`/focus-areas/**`、`/insights/**`、`/scope/`、`/partners/`、`/respond/`、`/briefcase/`、`/about/`、`/status/`、`/manage/`、`/review/`、`/offline/`。
- 旧书签/深链参数：机会地图的 `?data=static|local|supabase` 与筛选参数只在当前兼容层解释；公开 URL 不得序列化内部对象、船名、精确坐标或私有筛选。
- 回退入口：保留上一次已验证静态构建；任何新数据通道可通过开关关闭，旧通道在核对通过前不删除。

## 6. 合成测试集与验证基线

- 现有可复用合成数据：`scripts/test-intel-map.mjs` 的三层 intel bundle、`scripts/test-opportunity-map.mjs` 的 seed/live 场景、`scripts/test-import-opportunity-map.mjs` 的导入校验样例、`supabase/tests/*.sql` 的 RLS 合成记录。
- P0 待补的合成边界集（PR-02/后续）：同名多源事件、缺坐标事件、长时间无 AIS 观测、乱序 AIS 点、重复 ITT、两账户切换、过期会话；全部只使用合成名称与坐标，不写入真实私人记录。
- 现有验证命令：`npm run ci`、`npm run test:intel-map`、`npm run test:opportunity-map`、`npm run test:oceanhub-backend`、`npm run test:supabase-local`、`npm run test:deployed`（针对已部署 Pages）。

## 7. P0 待负责人确认项

- [x] 公开市场事件首批可发布来源：Federal Register 官方文档（美国联邦政府公有领域作品）；已按官方 API 核对并发布 5 条，详见 `convergence-license-and-ownership.md`。
- [x] AIS 逐源许可（展示、历史留存、再分发范围）：2026-12-23 复核 VesselFinder Terms of Use 禁止系统性采集/归档及未经书面许可的再分发；决定暂停自动采集、公开船位保持关闭、既有快照仅内部留存。
- [x] 个人 ITT 的真实归属清单与第二个人账号：15 条 `reviewed/internal` 记录逐条分配至活跃 owner，1 条 `rejected/internal` 旧合并记录排除；第二账号生产报告为 0 条、owner 报告为 15 条。
- [x] `/europe-atlas/` 与 `/atlas/` 的最终 URL/canonical 决策：保留旧路径作为兼容入口，`/atlas/` 作为主题与地区索引，不强制重定向；三张交互页与旧链接保持 200。
- [x] 根首页切换市场地图的放量条件：P2 市场样本、空/错误态与 `/market/` 回归通过，根 `/` 已切换为机会地图，`/overview/` 与 `/opportunity-map/` 保留兼容。
