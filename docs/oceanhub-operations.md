# OceanHub 账号、ITT 与图层操作

正式入口：

- 网站首页 / 机会地图：<https://liuh886.github.io/OceanHub/>（`/opportunity-map/` 保留兼容）
- 公开市场情报：<https://liuh886.github.io/OceanHub/market/>
- Atlas 专题图：<https://liuh886.github.io/OceanHub/atlas/>（欧洲合集 `/europe-atlas/`）
- Solutions and Capabilities：<https://liuh886.github.io/OceanHub/capabilities/>
- 实时内部地图：<https://liuh886.github.io/OceanHub/?data=supabase>
- 个人 ITT 周汇报：<https://liuh886.github.io/OceanHub/itt/>
- 数据工作台：<https://liuh886.github.io/OceanHub/manage/>
- 统一管理员后台：<https://liuh886.github.io/admin/>

> 2026-12-24 索引提示：公开市场草案审阅见 [`ops/public-market-collection.md`](ops/public-market-collection.md)，开放 AIS 试点见 [`ops/ais-opendata-collection.md`](ops/ais-opendata-collection.md)，`oc-intel-*` 内部图层导入与周更节奏见 [`ops/intel-supabase-delivery.md`](ops/intel-supabase-delivery.md)，全仓文档索引见 [`README.md`](README.md)。

页面与地图程序由 GitHub Pages 提供；账号、ITT、图层及附件由同一 Supabase 项目提供。
数据库内容变化后，地图刷新即可读取新内容；修改网站程序才需要重新构建部署。

## 登录与授权

网站导航中的账户按钮复用 Hao Apps 统一账号。使用现有账号登录，无需另建 OceanHub 密码。
共享平台的有效 owner / operator 自动取得 OceanHub 管理权限，停用共享身份后不再继承该权限。

给其他人开放内部资料时：

1. 对方先在 OceanHub 登录一次，建立统一 Auth 账号。
2. 在 admin 后台的「OceanHub 成员与数据权限」输入其已注册邮箱，或从 User 360 选择。
3. 选择工作角色与状态，填写授权原因，保存。

| 角色 | 允许操作 |
|---|---|
| 未登录 / 普通注册账号 | 浏览公开样例和已明确公开的资料 |
| viewer | 查看审核通过的内部 ITT、业务图层及关联附件 |
| analyst | viewer 能力，以及导入资料、编辑图层、上传附件、查看待审核资料 |
| admin | analyst 能力，以及审核、发布、退回资料 |
| 共享平台 owner / operator | OceanHub admin 能力，并可在统一后台授予、调整、暂停成员角色 |

共享平台 viewer 不会自动获得 OceanHub 内部访问或编辑权限。
OceanHub 首期没有付费价格或订阅；共享 Pro 会员权益不授予内部资料权限。
成员授权由服务端执行并写入审计记录，浏览器不能直接修改成员表。

## ITT 与市场资料

数据工作台接受符合[导入格式](prd/opportunity-map-import-format.md)的 JSON 资料包。

1. 选择或粘贴 JSON，点击「检查资料」。
2. 修正来源、国家、组织、坐标、日期、重复项等校验错误。
3. 点击「导入为内部待审核」。服务端强制设为 internal / pending_review。
4. 管理员在「资料与审核」选择「通过 · 内部成员可见」。
5. 打开实时地图，授权成员即可查看。

更新已有 ITT 时保持 `publicRef` 稳定；重新导入会将该记录重新置为内部待审核，
再次审核后恢复可见。相同来源和来源编号用于去重。
待审核、退回和样例记录不会进入实时地图索引。

公开发布必须单独选择「通过 · 公开可见」。服务端要求相关国家档案已经明确公开；
发布 ITT 不会自动公开内部国家档案、来源或组织资料。首期建议使用内部发布流程。

上传 PDF 是保存原文附件，尚不自动执行 OCR、抽取或自动发布。

Excel、PDF、邮件和官方公告的整理方式、字段规则及后续建设顺序见
[ITT 录入调研与落地顺序](itt-intake-research.md)。

## 业务图层

1. 在「业务图层」填写唯一标识、名称、点/线/面或混合类型、颜色和默认显隐。
2. 保存内部草稿，向该图层提交 WGS84 GeoJSON Feature / FeatureCollection。
3. 要素的 `properties.title` / `properties.name` 可作为名称，`properties.sourceName` 可注明来源。
4. 管理员审核图层后，授权用户在实时地图中看到图层开关，可逐层显隐并查看要素名称与来源。

支持 Point / MultiPoint、LineString / MultiLineString、Polygon / MultiPolygon。
每批最多 1000 个要素、50000 个坐标位置。编辑或再次导入要素后，图层重新进入内部待审核。
当前不包含影像切片、栅格处理或 PostGIS 空间检索；后续规模增长时可继续扩展。

## 私有附件

在工作台选择要关联的 ITT 或图层，然后上传附件。支持 PDF、DOCX、XLSX、ZIP、
JSON / GeoJSON、CSV、文本、PNG 和 JPEG，每个文件最多 8 MiB。

文件保存在私有 bucket `oceanhub-private`。文件元数据记录 SHA256、版本、上传人和父记录。
同一资料下的同名附件按事务锁分配版本，保留旧版本。
附件访问继承父记录权限；点击「获取短时下载链接」后得到 60 秒有效的下载链接。
退出或切换账号时，界面清除内部数据、图层、表单及附件链接。

## 检查与维护

```powershell
node --env-file-if-exists=.env.local scripts/check-supabase.mjs
npm run ci
npm run test:oceanhub-backend
```

浏览器测试需先运行本地 preview，并设置 `OCEANHUB_TEST_BASE_URL`。
`supabase/tests/oceanhub_access.sql` 在事务内验证角色、RLS、导入、审核、图层、附件版本和审计，
结尾回滚，测试身份与记录不会保留。

共享项目的其他应用设置与既有安全提示见 [Supabase 配置说明](supabase-setup.md)。
