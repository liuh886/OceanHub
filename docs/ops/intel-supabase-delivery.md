# 内部情报地图生产通道（Supabase 现有图层通道）

内部三图层情报数据复用现有 `om_layers` / `om_map_features` 与审核工作流，**不新增数据库表**。只新增一条保护约束迁移：

- `supabase/migrations/20261222090000_oceanhub_intel_layers_internal_only.sql`
  - 保留图层前缀 `oc-intel-*` 只能为 `internal`，禁止 `public` / `partner`。
  - `om_review_layer(..., 'public')` 会被数据库约束拒绝；RLS 继续保证只有 `om_private.is_member()` 的登录成员可读，匿名与普通注册用户不可读。

## 1. 保留图层 ID

| 图层 ID | 内容 | 几何类型 | 预计要素 |
| --- | --- | --- | --- |
| `oc-intel-company-events` | Layer 1 公司事件卡 | `point` | 46 |
| `oc-intel-fleet-activity` | Layer 1 船队活动 | `point` | 26 |
| `oc-intel-ais-tracks` | Layer 1 AIS 近 30 天轨迹（含 standby 状态属性） | `line` | 37 |
| `oc-intel-ais-latest` | Layer 1 AIS 最新船位 | `point` | 37 |
| `oc-intel-market` | Layer 2 市场机会 | `point` | 29 |

前端 `src/lib/opportunity-map/client.ts` 在 `?data=supabase` 实时模式下只通过授权 REST 读取已审核的上述保留图层，自动重建与本地私有 bundle 相同的 `IntelMapBundle`；这些保留图层不会出现在普通“业务图层”勾选列表中。`?intel=` 仅保留在 `?data=local` 本地预览模式，生产模式不再从 URL 加载 bundle。

## 2. 本机生成导入文件

先确认私有 bundle 已刷新（KB / AIS）：

```powershell
cd D:\Documents\GitHub\OceanHub
python scripts/ais_tracker.py export
npm run intel:prepare-import
```

- 默认读取 `.private/itt-extraction/intel-map-bundle.json`，输出到 `.private/itt-extraction/intel-map-import/`。
- 只做校验、不写文件：`node scripts/build-intel-map-import.mjs --check`。
- 生成脚本调用与 Edge Function 相同的 `cleanLayer` / `cleanFeatures` 校验坐标、几何类型、属性大小（<=10000 字符）和 1000 要素/批上限。
- 输出目录整体被 `.gitignore` 忽略（位于 `.private/` 下），**禁止**复制到仓库公开目录或 CI artifact。

当前本机已生成并校验：**5 个图层 / 175 个要素**（46 + 26 + 37 + 37 + 29）。

输出结构：

```text
.private/itt-extraction/intel-map-import/
  manifest.json
  layers/<layerId>.layer.json
  features/<layerId>.geojson（或 <layerId>-part-001.geojson ...）
```

## 3. 上传到生产 Supabase

前提：已将新迁移 `20261222090000_oceanhub_intel_layers_internal_only.sql` 应用到生产项目
（任何现有迁移流程均可；本机未保存生产写凭证，不自动部署）。

1. 用具备 `analyst` 或管理员权限的账号登录 OceanHub `/manage/` 数据工作台。
2. 对 5 个保留图层，按 `layers/<layerId>.layer.json` 在“创建/编辑图层”表单填写 `layerId`、中英文标题、几何类型、颜色、默认可见性（建议不勾选）；提交后均为内部待审核草稿。
3. 在“导入要素”区选择对应图层，上传 `features/<layerId>.geojson`（如分片则逐片上传）；服务端会将图层重置为 `pending_review / internal`。
4. 由管理员在审核队列逐一审核 5 个图层为 **reviewed + internal**（不要选择 public；数据库会拒绝保留图层公开）。
5. 用内部成员账号打开 `?data=supabase`：左侧应出现三图层开关与计数：
   - 船舶动态：事件卡 46 + 船队活动 26 + AIS 37 艘（近 30 天）；
   - 市场机会：29；
   - 跟踪项目 / ITT：当前账号有权查看的 ITT 数量；
   - 元信息显示快照时间与 `>28 天未更新` standby 规则。
6. 用匿名 / 普通注册账号验证：看不到任何 `oc-intel-*` 数据；静态样例模式不请求内部数据。

## 4. 自动化验证

```powershell
npm run test:intel-import      # 合成 bundle -> 导入 Payload -> 还原计数 / 字段契约
npm run test:supabase-local    # 6 个迁移 + 3 份 SQL 测试（含 oc-intel 仅对内约束与 RLS；CI 用 PostgreSQL 16 运行）
npm run test:intel-map         # 浏览器：本地 bundle + 静态防泄漏 + 模拟实时 oc-intel 通道
npm run ci
```

以上测试均使用合成/模拟数据，不访问生产、不写入真实内部数据。

## 5. 上线状态（2026-12-22）

- [x] 迁移 `20261222090000_oceanhub_intel_layers_internal_only.sql` 已应用到生产 Supabase，并写入 `supabase_migrations.schema_migrations`；`om_layers_intel_internal_only` 与 `om_map_features_intel_internal_only` 约束已生效。
- [x] 通过生产服务端 RPC 流程 `om_write_layer` → `om_write_features` → `om_review_layer` 导入 5 个保留图层、175 个要素，均为 `reviewed / internal`；`om_admin_events` 记录 `upsert_layer=5`、`import_features=5`、`review_layer=5`。
- [x] 生产 RLS 验证：匿名角色 0 层、普通登录非成员 0 层、owner 成员 5 层 / 175 要素；匿名 REST `GET /rest/v1/om_layers?layer_id=like.oc-intel-*` 返回 `[]`。
- [x] GitHub Pages 部署后（main `3de6914`，自审加固版），以真实 owner 会话访问生产 `?data=supabase` 验收通过：页面显示 Layer 1 = 46 事件 + 26 船队活动 + AIS 37 艘 / 8,230 点（近 30 天，最新定时采集快照）、Layer 2 = 29、Layer 3 = 15；六个情报 MapLibre 图层全部安装；匿名实时模式情报区隐藏且图层未创建；控制台无错误；`npm run test:deployed` 通过。
- 2026-12-24 刷新：基于私有仓快照 `a884aa5`（`generated_at=2026-12-24T06:52:00+00:00`）通过 Supabase CLI `db query --linked` 重导并复核 5 层 / 175 要素（均由 `reviewed / internal`）；AIS 由 8,230 点更新为 **37 艘 / 15,733 点**；匿名只读检查 19/19 通过。
- 后续刷新数据：从私有数据仓最新 `itt-extraction/intel-map-bundle.json` 经 `buildIntelMapImportLayers`/`cleanFeatures` 生成 `om_write_layer` → `om_write_features` → `om_review_layer(..., 'reviewed', 'internal')` SQL（或通过 `/manage/` 上传 GeoJSON），导入并审核后生产快照即更新；不要直接写入 `public` / `partner` 可见性。

## 6. 日常同步节奏与凭据治理（P6 固化）

1. **知识库刷新节奏（`225_Strategy` → 生产 `oc-intel-*`）**
   - **常规周更**：每周五（或周报前一日）在本地知识库运行 `_资料/build_oceanhub_map.py` 校验并重新生成 `oceanhub_map_layers.json`；若有重大竞对动向、区块招标或船队变更，可按事件即时触发。
   - **单向通道**：更新私有仓 `ais/oceanhub_map_layers.json` 并生成 `.private/itt-extraction/intel-map-bundle.json`，运行 `npm run intel:prepare-import` 校验通过后，按第 3 节或服务端 RPC 刷新 5 个保留图层并复核为 `reviewed / internal`。
   - **AIS 默认积累口径（2026-12-24 起）**：`.github/workflows/ais-collect.yml` 已恢复每 2 天定时触发（`15 3 */2 * *` UTC），仅写入私有数据仓的 mini 船位数据库（`ais/fleet_tracking.sqlite`，30 天窗口导出），供后续上线积累历史数据；许可仅限负责人个人非商用内部留存、不可分发，不公开点位。每次采集后按本节流程把最新 `intel-map-bundle.json` 同步并审核到 `oc-intel-ais-tracks` / `oc-intel-ais-latest` 等 5 个保留图层。
2. **凭据最小权限与轮换**
   - GitHub Actions 写入私有数据仓统一复用最小权限 SSH Deploy Key（`OCEANHUB_AIS_DATA_SSH_KEY`，参见 PR #62），不保留宽权限个人 PAT。
   - 若历史排查或首次初始化曾使用临时个人 Token，完成确认后应立即撤销或降权为仅单仓读写权限，并定期复核仓库 Secrets 清单。

相关：`docs/prd/intel-map-v1.md`、`docs/ops/ais-collection.md`、`docs/supabase-setup.md`、`tasks/p6-closure.md`。
