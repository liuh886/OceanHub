# OceanHub Supabase 配置

核验日期：2026-12-06（Asia/Shanghai）。操作流程见 [账号与数据操作说明](oceanhub-operations.md)。

## 项目与部署边界

- 项目：`blgwlycfcwvsupmqyqwn`，Singapore，状态 `ACTIVE_HEALTHY`。
- 控制台：<https://supabase.com/dashboard/project/blgwlycfcwvsupmqyqwn>
- 前端：GitHub Pages；数据库、Auth、Edge Functions、私有附件：Supabase。
- 本地 CLI 3.5.0 已关联；关联缓存、`.env.local`、私有业务资料均被 Git 忽略。
- 共享项目内，OceanHub 只维护自身业务对象；admin 主仓库维护共享身份、计费与产品目录。

## 前端配置

默认公开 URL / publishable key 集中在 `src/lib/supabasePublicConfig.json`。
`.env.example` 可复制到 `.env.local`；未配置时构建仍可使用默认项目。

| 变量 | 用途 |
|---|---|
| `PUBLIC_SUPABASE_URL` | 统一账号、EOI、审核与工作台；同时是地图默认后端 |
| `PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 浏览器公开密钥 |
| `PUBLIC_OM_DATA_SOURCE` | `static`（默认公开样例）或 `supabase` |
| `PUBLIC_OM_SUPABASE_URL` | 可选的独立地图项目 URL |
| `PUBLIC_OM_SUPABASE_PUBLISHABLE_KEY` | 可选的独立地图项目公开密钥 |

首期内部账号与地图使用同一项目；独立地图项目需自行建立对应身份与权限契约。
修改变量后需重启开发服务或重新构建。GitHub Pages 部署直接使用 CI 已验证产物。
`PUBLIC_*` 会进入静态网站，只能放 publishable key。

## 账号与权限

共享 `admin/shared/account-shell.js` 负责登录、刷新和退出；OceanHub 不另建密码会话。
OAuth 回跳允许列表已追加 OceanHub 根地址与本地根地址，并补齐 admin 的规范尾斜杠地址，
保留原有应用地址、Site URL、验证码及其他认证设置。

- 有效共享 owner / operator 由服务端动态映射为 OceanHub admin。
- `om_memberships` 明确授予 viewer / analyst / admin；普通注册不自动获得内部权限。
- 共享 viewer 不自动获得内部权限；Pro 权益也不等于项目资料授权。
- 产品目录登记 `oceanhub`，`billing_enabled=false`，没有 Stripe 价格或订阅。
- 非计费产品的 checkout 请求在价格查询及 Stripe 操作之前被拒绝。
- `om_memberships` 禁止浏览器直接写入，成员授权经服务端事务与审计完成。

## 数据与服务

- `om_opportunities`：ITT / 机会；导入强制 internal / pending_review，管理员审核后可读。
- 国家、市场情报、组织与地区布局：沿用 `om_*` 领域表。
- `om_layers` + `om_map_features`：图层目录、受控样式、GeoJSON 点线面与审核状态。
- `om_documents` + 私有 `oceanhub-private` bucket：关联附件、SHA256、事务版本和短时下载。
- `om_admin_events`：不可修改的管理审计。
- `oceanhub_*` 三张 EOI 私有业务表仍拒绝 anon / authenticated 直接访问。
- 实时读取携带当前用户 JWT，RLS 过滤 public / internal；样例不进入实时地图。
- 首期接口排除 partner 记录，partner 范围授权留待独立实现。
- 切换账号 / 退出清除内部索引、详情、业务图层及管理表单，丢弃过期异步响应。

已部署函数：`oceanhub-intake`（原有）、`oceanhub-review`、`oceanhub-data`。
后两者在函数内校验 Auth 用户及有效角色；`verify_jwt=false` 记录在本地配置中。
共享 `create-checkout-session` 已部署非计费保护，保持原来的平台 JWT 校验模式。
没有向浏览器提供服务密钥。

附件支持 PDF、DOCX、XLSX、ZIP、JSON / GeoJSON、CSV、文本、PNG、JPEG，最多 8 MiB。
下载链接有效期 60 秒，访问权跟随关联记录；文件上传不自动执行 OCR 或数据抽取。
生产数据现状（2026-12-22）：15 条 OceanHub ITT 为 `reviewed / internal`（另有 1 条被合并的旧拆分记录 `rejected / internal` 保留审计）；5 个 `oc-intel-*` 内部情报图层共 175 个要素为 `reviewed / internal`；无 public / partner 业务发布；测试身份和业务内容不在生产持久化。界面与 Edge Functions 的生产联调仍以真实登录账号验收为准。

## 迁移记录

- `20261204170552_opportunity_map`
- `20261205120000_opportunity_map_sample_gate`
- `20261206090136_oceanhub_accounts_data_hosting`
- `20261206150706_oceanhub_partner_boundary`
- `20261212093000_oceanhub_incremental_import`
- `20261222090000_oceanhub_intel_layers_internal_only`（保留 `oc-intel-*` 内部情报层仅允许 `internal`；本地 CI 通过并已应用到生产）
- 共享目录迁移 `20261206090706_oceanhub_nonbilling_catalog` 由 admin 仓库维护。

迁移和历史记录在同一事务中提交。部署前，完整角色、导入、审核、图层、附件版本与
审计测试先在真实数据库事务内通过并回滚。仓库没有共享项目的全部历史和已有 EOI
建表基线，因此不是空白项目的完整重建包，不对共享项目执行 reset 或函数 prune。

## 可重复检查

```powershell
node --env-file-if-exists=.env.local scripts/check-supabase.mjs
npm run ci
npm run test:oceanhub-backend
npm run test:supabase-local
npm exec --package=supabase@3.5.0 -- supabase config validate
npm exec --package=supabase@3.5.0 -- supabase issues --remote=blgwlycfcwvsupmqyqwn --type security
```

本地 SQL CI（不依赖 Docker / 远端项目）：`npm run test:supabase-local` 使用本机
PostgreSQL 16 二进制（`PG_BIN` 可指定目录，默认自动探测）启动临时隔离集群，注入
`auth.users/auth.uid()`、`storage`、`anon/authenticated/service_role` 与共享
`membership_admins` 最小兼容桩，按顺序应用全部 `supabase/migrations/*.sql` 并执行
`supabase/tests/*.sql`（事务回滚）。2026-12-22 实测 6 个迁移 + 3 份测试全部通过
（`oceanhub_access.sql`、`oceanhub_incremental_import.sql`、`oceanhub_intel_layers.sql`）。
`ci.yml` 同样安装 PostgreSQL 16 并执行 `npm run test:supabase-local`。
该本地 CI 覆盖 SQL 迁移、RLS、增量导入、内部情报保留图层仅对内约束与审计约束，
不替代真实 Supabase Auth / Edge Functions 的联调。

线上只读检查 19/19 通过；后端验证 / 授权检查 23 项通过。
`supabase/tests/oceanhub_access.sql` 包含角色、RLS、成功写入、附件版本、审计和 partner
拒绝路径验证，结尾回滚。Deno 依赖由 `deno.lock` 固定。

本次安全检查没有新增 OceanHub 警告。保留的共享项目提示：泄漏密码保护未启用；
NewsFlow / RhythmCoach 的部分 SECURITY DEFINER 函数可由登录用户执行。
三张 EOI 表的“RLS 已启用但无策略”为信息提示，符合仅通过 Edge Functions 访问的设计。

参考：[函数配置](https://supabase.com/docs/guides/functions/function-configuration)、
[RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)。
