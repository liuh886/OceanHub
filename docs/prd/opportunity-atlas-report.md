# Opportunity Map × Map Atlas 周报渲染接入（试点）

> 状态：M4 接入完成（2026-12-18）。范围：**周报静图导出与交互地图地图生命周期均由 Map Atlas 组件接管**；OceanHub 保留领域数据、筛选、深链、抽屉、Supabase/RLS 与业务图层。
> 基础设施仓库：`D:\Documents\GitHub\storytelling-map`（`docs/MAP_ATLAS_ARCHITECTURE.md`、`skills/map-atlas/`）

## 1. 接入内容

- **交互组件**：交互地图由 Map Atlas `createAtlasMap` 组件接管地图生命周期（见 §4）。
- **适配器** [`scripts/lib/opportunity-atlas-adapter.mjs`](../../scripts/lib/opportunity-atlas-adapter.mjs)
  - 输入：OceanHub `MapDataset`（默认 `src/data/opportunity-map/seed.ts` 公开样例；或 `--bundle <json>` 的公开/脱敏导出包）。
  - 过滤：仅保留 `visibility === 'public'` 且审核状态为 `auto` / `reviewed` 的国家与机会；不读取/不复制 Supabase 内部行、RLS 逻辑、客户原始文件或业务原件。
  - 派生：国家 29 国指标（`opportunityCount / openOpportunityCount / closingSoonCount / valueUsdEstMillions`），按 `asOf` 日期零点 UTC 的 14 天窗口计算 `closingSoon`；点数据只使用已有有限 `lat/lon` 的机会，不编造坐标。
  - 产出临时的 Map Atlas `atlas-data` 数据集、`registry.json` 与 `map.spec.json`（`choropleth` + `bubble-cluster`），交由 Map Atlas 引擎校验、构建与导出。
- **导出脚本** [`scripts/opportunity-atlas-report.mjs`](../../scripts/opportunity-atlas-report.mjs)
  - `atlas export` → 1920×1080 PNG，使用与 Map Atlas 网页相同的引擎（MapLibre + deck.gl）与数据契约；
  - `--qa` → 运行 Map Atlas QA（1440×900 / 390×844 截图、0 外部请求、标题/来源/图例/面板不裁切等断言），归档 QA 报告；
  - `--pptx` → 生成 1280×720（13.333×7.5 in）单页 HTML，经现有 `scripts/html2pptx.cjs` 管线输出 PPTX（本次同时修复了 `html2pptx` 对 Windows `file:///` 媒体路径的兼容处理）。

## 2. 使用

```bash
# 默认：公开样例 seed，日期取今天（UTC），输出到 docs/prd/assets/
node scripts/opportunity-atlas-report.mjs --qa --pptx

# 可复现样例（固定基准日与文件名）
node scripts/opportunity-atlas-report.mjs \
  --as-of 2026-12-04 --name opportunity-atlas-report-sample --qa --pptx

# 公开/脱敏导出包（JSON MapDataset：{ countries, opportunities, ... }）
node scripts/opportunity-atlas-report.mjs --bundle path/to/public-bundle.json --as-of 2026-12-18 --name weekly-2026-12-18 --qa --pptx
```

可选参数：`--out <dir>`、`--map-atlas-root <dir>`（或环境变量 `MAP_ATLAS_ROOT`，默认同级 `../storytelling-map`）、`--keep-work`（保留临时 Map Atlas 工作目录）。

前置条件：本机 `Node 24+`、`storytelling-map/atlas-engine` 已安装依赖（`npm install --prefix ../storytelling-map/atlas-engine`）、系统已有本地 Chrome（Map Atlas 导出/QA 使用 `channel: 'chrome'`）。

## 3. 产物与验收证据

- PNG：`docs/prd/assets/opportunity-atlas-report-sample.png`（1920×1080，公开样例 · 非真实招标）
- PPTX：`docs/prd/assets/opportunity-atlas-report-sample.pptx`（单页 16:9，内嵌同一 PNG）
- QA：`docs/prd/assets/opportunity-atlas-report-sample-qa-report.json`（完整 29/29 项通过：1440×900 / 390×844、0 页面/控制台错误、0 外部请求、图例/来源/面板不裁切等）
- 适配器契约测试：`node scripts/test-opportunity-atlas-report.mjs`（3/3 通过：公开过滤、14 天 closing-soon 指标、无编造坐标、spec/registry 生成）
- 既有契约回归：`npm run ci` 通过；`npm run test:opportunity-map` 通过（需本地 Astro dev `127.0.0.1:4321`）

## 4. 交互地图组件接管（2026-12-18 完成）

- **组件来源**：`storytelling-map/atlas-engine/src/engine/component/atlas-map-component.{js,d.ts}`，通过 `node atlas-engine/scripts/sync-oceanhub-component.mjs` 同步（vendored）到 OceanHub `src/lib/opportunity-map/atlas-map-component.{js,d.ts}`。
- **接管内容**（`client.ts` 不再直接 import MapLibre 运行时，也不再自己 `new Map` / 管理主题与降级）：
  - MapLibre 地图创建、平面只读约束（禁用旋转 / 俯仰）、缩放/比例尺/署名控件、worker URL、aria 标签；
  - 底图样式按主题切换（`mapStyle.ts` 仅作为样式/主题配置提供者）、主题监听与错误/超时降级回退；
  - 声明式基础 sources / SDF 图标 / 主题相关 layers 的安装（`layers.ts` 仅作为 layer spec 构造器提供者，由组件按 `sources`、`images`、`layersForTheme` 配置装配）；
  - 事件转发（style.load、moveend、click、mousemove、mouseleave）与统一门面（数据更新、查询、可见性、筛选、`getSource`、相机、resize 等）。
- **保留在 OceanHub**：`types.ts`、`repository.ts`、`supabaseRepository.ts`、RLS/Edge Functions、筛选/深链/国家抽屉/机会详情/汇报模式 UI、业务图层数据与样式定义（继续通过组件门面操作动态图层）。
- **验证**：`npm run ci` 通过（astro check 0 errors / 24 页构建）；`npm run test:opportunity-map` 通过（28 opportunities / 25 countries；pageErrors=0、consoleErrorsFatal=0；3000 点渲染 258ms）；截图存档见 `storytelling-map/docs/evidence/map-atlas-m4/oceanhub-interactive-takeover.png`。
- **安全边界不变**：脚本只处理 `visibility=public` 且已审核/自动通过的行；不写回 Supabase，不读取 service-role 密钥；地图产物/汇报静图仅包含公开摘要。
