# OceanHub：统一账号接入与业务数据托管

初始核查日期：2026-12-06（Asia/Shanghai）。以下保留实施前的部署与缺口核查。

用户已批准本方案实施。账号、数据权限、ITT 工作台、私有附件与业务图层已实现；
当前配置见 [Supabase 配置](supabase-setup.md)，使用方法见 [操作说明](oceanhub-operations.md)，
部署验收见 [执行记录](../tasks/archive/oceanhub-admin-deployment.md)。

## 部署现状

| 项目 | 已核实状态 |
|---|---|
| 正式站 | `https://liuh886.github.io/OceanHub/`，HTTP 200 |
| 托管 | GitHub Pages，GitHub Actions 部署，HTTPS |
| 正式站代码 | main，`9149b64df73c91b8be4d0e775194c87a98b8ee16` |
| 最近成功部署 | 2026-12-04 17:04（北京时间），Actions run `47303050683` |
| 审核页 | `/OceanHub/review/`，HTTP 200 |
| 机会地图 | 正式站 `/OceanHub/opportunity-map/` 为 HTTP 404；在 PR #53 中 |
| 本地分支 | `feat/opportunity-map-v0.1`，核查时 HEAD `c9ea99d` |
| 数据库 | 现有共享 Supabase 项目；地图、附加图层记录均为 0 |
| 附件存储 | Supabase Storage 尚无 bucket |

成功部署：[Actions](https://github.com/liuh886/OceanHub/actions/runs/47303050683)。
地图分支：[PR #53](https://github.com/liuh886/OceanHub/pull/53)。
部署链路是校验成功后发布 main 的构建产物；分支测试成功不等于已发布正式站。

## 托管分工

```mermaid
flowchart LR
  A[GitHub Pages：页面、地图程序、样式] --> B[浏览器]
  B --> C[Supabase Auth：统一身份]
  B --> D[Postgres + RLS：ITT、图层、成员权限]
  B --> E[Edge Functions：导入、审核、授权校验]
  E --> D
  E --> F[私有 Storage：ITT 原文和图层文件]
  G[现有 admin 控制台] --> C
  G --> E
```

GitHub 继续保存源码和公开样例，Pages 分发前端。正式业务数据由浏览器运行时读取
Supabase。修改 ITT、截止日期、设施位置或图层内容后，不需要重新构建网站；
新增页面功能、图层渲染方式或修改程序时仍需构建部署。

## 统一 admin 体系

现有 admin 仓库为 `https://github.com/liuh886/admin`，正式控制台为
`https://liuh886.github.io/admin/`。它拥有共享账号壳、用户管理、授权和计费后端。

已核实的缺口：

- OceanHub 审核函数已经复用共享 Auth 与 `membership_admins`。
- 前台尚未装载共享 `account-shell`；审核页使用独立密码登录及 sessionStorage token。
- `billing_products` / `billing_product_entitlements` 里尚无 OceanHub。
- `om_memberships` 尚无成员。共享账号登录成功不会自动取得地图内部数据权限。
- 地图读取适配器目前只发送 publishable key，并固定查询 public 数据，尚不携带用户 JWT。
- 已有 `om_memberships` RLS 支持内部成员；业务表的编辑仍需专用受保护入口。

建议的接入方式：

1. 复用 admin 的共享账号壳（产品代码 `oceanhub`），采用同一 Supabase 用户 UUID，
   复用其会话恢复、刷新、登录和退出；增加准确的 OAuth 回跳地址。
2. 在统一产品目录中登记 OceanHub，令 admin 能展示该产品与用户活动。
   当前 `billing_products.stripe_product_id` 为 NOT NULL，账号产品登记与 Stripe 存在耦合；
   非付费接入应先在 admin 主仓库明确支持无计费产品。商业订阅、价格另行确定。
3. 统一账号、产品权益、业务角色各司其职：Auth 确认身份；产品权益表示产品资格；
   `om_memberships` 的 admin / analyst / viewer 表示 OceanHub 内部工作权限。
   普通付费资格不自动授予内部项目、竞争情报或后台编辑权限。
4. admin 通过受保护接口授予或撤销 OceanHub 角色，并记录操作。
   已有 owner 的映射也应由明确的服务端规则处理，不能只依赖浏览器状态。
5. 登录后的地图请求携带用户 JWT，清理切换账号前的内存缓存，由 RLS 过滤数据。
   匿名、普通注册用户、授权成员、管理员分别核验。

推荐首期：公开样例可看；真实 ITT、内部业务图层默认仅授权成员可读；
分析人员提交，管理员审核发布。此访问方式已由用户批准并作为首期实现边界。

共享账号壳接口见 admin 仓库 `shared/README.md`，禁止将 ITT、PDF 或图层文件放入
`product_accounts`；该表只存小型偏好和账号状态。

## ITT 和各类图层

| 内容 | 托管位置 | 当前基础 / 所需工作 |
|---|---|---|
| ITT / 招标机会 | `om_opportunities` | 已有标题、国家、分类、坐标、截止日期、金额、状态、来源与可见性字段 |
| 国家市场信息 | `om_countries`、`om_market_intel` | 已建表；实时地图适配器已能读取公开信息 |
| 组织与本地布局 | `om_organizations`、`om_organization_presence` | 已建表，可表达企业、合作方及地区存在情况 |
| 设施、港口、区块、管线、电缆等业务图层 | 先用 `om_map_features`，按需演进专用表 / PostGIS | 已预留 geometry、properties、layer_id、visibility；尚未接入前端，也未启用 PostGIS |
| 图层目录 | 新增图层配置表 | 建议保存名称、类型、样式、默认显隐、缩放范围、来源、更新时间、访问级别；当前未建立 |
| ITT 原文、PDF、图层文件 | 私有 Supabase Storage | 需要建 bucket 与访问策略，并增加文件元数据、版本、SHA256、来源和业务对象关联 |
| 用户保存的视图 | `om_saved_views` | 已建表，按用户隔离；功能尚未接前台 |
| 处理 / 发布历史 | `om_opportunity_events` 等 | 记录导入、审核、更新、发布与撤回；附件及图层需补充对应记录 |

现有点位可继续使用经纬度，少量复杂几何可先用 GeoJSON。
出现按地图视窗筛选、大量点线面、空间关联和附近搜索时，在 `extensions` schema
启用 PostGIS 并建立空间索引，按视窗和缩放级别返回数据。
大型栅格、影像和瓦片需增加相应切片或范围读取交付方案；Storage 保存文件不等于
已具备完整 GIS 瓦片服务。外部底图可继续使用现有底图服务，业务叠加层由自己管理。

附件默认用私有 bucket：服务端校验记录级访问权限后签发短时链接。
受限图层文件也采用同样边界；公开底图和可公开的图层文件可以单独选择公开分发。
现有 Service Worker 仅缓存本站路径的页面 / 静态资源，不会自动缓存跨域 Supabase 响应；
未来私有数据离线功能需另行明确缓存与退出清理策略。

## 数据进入网站的流程

```text
原始 ITT / 地理资料
  → 受控上传或人工导入
  → 抽取 / 校验 / 来源与去重检查
  → 内部待审核记录
  → admin / analyst 核查
  → 按明确范围发布
  → 地图按当前用户权限实时读取
```

现有 `scripts/import-opportunity-map.mjs` 只做本地校验和 SQL / JSON 输出，
不会自动把数据写到 Supabase。首批导入应先选少量真实 ITT 验证：原文与记录对应、
坐标可信度、截止日期、重复项、可见范围及更新流程，再扩大范围。

## 实施顺序与验收

1. 明确首期访问方式；接入共享账号和 admin 产品目录，完成 OAuth 与角色映射。
2. 让地图使用登录会话和服务端权限；核验匿名、普通用户、授权成员、管理员四类访问。
3. 建立私有附件存储和受控 ITT 导入；验证一条真实记录从导入、审核到地图展示。
4. 完成附加图层目录、数据读取与显隐控制，先验证一个点图层、一个线或面图层。
5. 完成代码审核、CI 与主分支发布，验证正式网址、登录回跳、数据权限与部署版本。

## 实施前核查证据

以下为原始源码路径及 SHA256（不是转换文档定位）。

| 文件 | SHA256 |
|---|---|
| `D:/Documents/GitHub/OceanHub/src/lib/opportunity-map/supabaseRepository.ts` | `3973A7C2AC25BB71DC6548D3A45AC9A09493F301D7CDC620A8D6BCCD74473E46` |
| `D:/Documents/GitHub/OceanHub/src/pages/review.astro` | `FBC963DD5AA67BF9A957D244A03992B7934295E34FCC5DF9752267DD3922AE68` |
| `D:/Documents/GitHub/OceanHub/supabase/migrations/20261204170552_opportunity_map.sql` | `E0C3C91C4C30C22BB38AB3B9DAC2B8773517C7125CB6B4C111C1564FD5A33B66` |
| `D:/Documents/GitHub/OceanHub/.github/workflows/deploy.yml` | `C17C62EC683C6F67FA3BEBEF8000688B68C672AB812D07CDFDF5D399413C77CD` |

远端状态通过 GitHub Pages API、Actions API、admin 仓库源码及 Supabase
只读 SQL 核实，未修改远端产品目录、授权、计费、文件或部署。

官方参考：[Storage 权限](https://supabase.com/docs/guides/storage/security/access-control)、
[PostGIS](https://supabase.com/docs/guides/database/extensions/postgis)、
[Auth 会话](https://supabase.com/docs/guides/auth/sessions)。
