# Opportunity Map × Map Atlas 周报渲染接入（试点）

> 状态：M4 接入完成（2026-12-18）；2026-12-23 同步新版 Map Atlas 引擎边界并更新 Europe Atlas 静态页。范围：**周报静图导出与交互地图地图生命周期均由 Map Atlas 组件接管**；OceanHub 保留领域数据、筛选、深链、抽屉、Supabase/RLS 与业务图层。
> 基础设施仓库：`D:\Documents\GitHub\storytelling-map`（`docs/MAP_ATLAS_ARCHITECTURE.md`、`skills/map-atlas/`）

## 1. 接入内容

- **交互组件**：交互地图由 Map Atlas `createAtlasMap` 组件接管地图生命周期（见 §4）。
- **适配器** [`scripts/lib/opportunity-atlas-adapter.mjs`](../../scripts/lib/opportunity-atlas-adapter.mjs)
  - 输入：OceanHub `MapDataset`（默认 `src/data/opportunity-map/seed.ts` 公开样例；或 `--bundle <json>` 的公开/脱敏导出包）。
  - 过滤：仅保留 `visibility === 'public'` 且审核状态为 `auto` / `reviewed` 的国家与机会；不读取/不复制 Supabase 内部行、RLS 逻辑、客户原始文件或业务原件。
  - 派生：国家 29 国指标（`opportunityCount / openOpportunityCount / closingSoonCount / valueUsdEstMillions`），按 `asOf` 日期零点 UTC 的 14 天窗口计算 `closingSoon`；点数据只使用已有有限 `lat/lon` 的机会，不编造坐标。
  - 产出临时的 Map Atlas `atlas-data` 数据集、`registry.json` 与 `map.spec.json`（`choropleth` + `bubble-cluster`），交由 Map Atlas 引擎校验、构建与导出。
- **导出脚本** [`scripts/opportunity-atlas-report.mjs`](../../scripts/opportunity-atlas-report.mjs)
  - `atlas export` → 1920×1080 PNG，使用与 Map Atlas 网页相同的引擎（MapLibre GL + Map Atlas 浏览器引擎；本地内容哈希资源，无 deck.gl 旧运行时、无外部瓦片或商业底图密钥）与数据契约；
  - 默认公开样例 seed 在 Node 24 下通过 `module.registerHooks` 解析 `seed.ts` 内无扩展名相对导入（如 `../../lib/opportunity-map/bdViews`），无需先构建或传 `--bundle`；若不可用仍可传 `--bundle <json>`；
  - 新版引擎要求双语 `i18n` 与可本地化的标题/副标题；脚本只在临时生成的 `map.spec.json` 补齐 `zh/en` 默认值（中英标题/副标题），不改动适配器契约与公开数据边界；
  - `--qa` → 运行新版 Map Atlas QA（1440×900 / 390×844 截图；0 页面/控制台错误、0 外部请求、标题/来源/图例/面板不裁切；并验证双语切换、设置面板中的 4 投影、9 风格、经纬网、指北针、比例尺与坐标开关），归档 QA 报告；
  - `--pptx` → 生成 1280×720（13.333×7.5 in）单页 HTML，经现有 `scripts/html2pptx.cjs` 管线输出 PPTX（其中保留对 Windows `file:///` 媒体路径的兼容处理）。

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

前置条件：本机 `Node 24+`、`storytelling-map/atlas-engine` 已安装依赖（`npm install --prefix ../storytelling-map/atlas-engine`）、系统已有本地 Chrome（Map Atlas 导出/QA 使用 `channel: 'chrome'`）。新版 storytelling-map CLI 保留 `export` / `qa` 参数兼容；脚本仍以单份公开/脱敏 MapDataset 为唯一输入，不读取 Supabase 密钥或业务原件。

## 3. 产物与验收证据

- PNG：`docs/prd/assets/opportunity-atlas-report-sample.png`（1920×1080，公开样例 · 非真实招标）
- PPTX：`docs/prd/assets/opportunity-atlas-report-sample.pptx`（单页 16:9，内嵌同一 PNG）
- QA：`docs/prd/assets/opportunity-atlas-report-sample-qa-report.json`（2026-12-18 旧引擎生成时 29/29 通过：1440×900 / 390×844、0 页面/控制台错误、0 外部请求、图例/来源/面板不裁切等）
- 适配器契约测试：`node scripts/test-opportunity-atlas-report.mjs`（3/3 通过：公开过滤、14 天 closing-soon 指标、无编造坐标、spec/registry 生成）
- 既有契约回归：`npm run ci` 通过；`npm run test:opportunity-map` 通过（需本地 Astro dev `127.0.0.1:4321`）
- 2026-12-23 新版引擎复验：`node scripts/opportunity-atlas-report.mjs --as-of 2026-12-04 --qa --out <临时目录>` 通过，QA 33/33（含新增双语切换与设置面板 4 投影 / 9 风格 / 经纬网 / 指北针 / 比例尺 / 坐标断言）；默认 seed 在未传 `--bundle` 时可直接加载。

## 4. 交互地图组件接管（2026-12-18 完成）

- **组件来源**：`storytelling-map/atlas-engine/src/engine/component/atlas-map-component.{js,d.ts}`，通过 `node atlas-engine/scripts/sync-oceanhub-component.mjs` 同步（vendored）到 OceanHub `src/lib/opportunity-map/atlas-map-component.{js,d.ts}`。
- **同步边界**：只有 `atlas-engine/src/engine/component` 的导出/契约变化时才需要重新运行同步脚本（2026-12-23 核对：vendored `atlas-map-component.js` sha256 `b87d0443…`、`.d.ts` `52841b22…` 与 storytelling-map 源文件逐字节一致）。Map Atlas 页面引擎（`atlas-output/*/web`、`engine.*.js`、内容哈希、投影栅格变体）的升级由 `scripts/stage-europe-atlas.mjs` 独立发布，不需要同步组件；组件更新也不影响周报静图通过 CLI 导出。
- **接管内容**（`client.ts` 不再直接 import MapLibre 运行时，也不再自己 `new Map` / 管理主题与降级）：
  - MapLibre 地图创建、平面只读约束（禁用旋转 / 俯仰）、缩放/比例尺/署名控件、worker URL、aria 标签；
  - 底图样式按主题切换（`mapStyle.ts` 仅作为样式/主题配置提供者）、主题监听与错误/超时降级回退；
  - 声明式基础 sources / SDF 图标 / 主题相关 layers 的安装（`layers.ts` 仅作为 layer spec 构造器提供者，由组件按 `sources`、`images`、`layersForTheme` 配置装配）；
  - 事件转发（style.load、moveend、click、mousemove、mouseleave）与统一门面（数据更新、查询、可见性、筛选、`getSource`、相机、resize 等）。
- **保留在 OceanHub**：`types.ts`、`repository.ts`、`supabaseRepository.ts`、RLS/Edge Functions、筛选/深链/国家抽屉/机会详情/汇报模式 UI、业务图层数据与样式定义（继续通过组件门面操作动态图层）。
- **验证**：`npm run ci` 通过（astro check 0 errors / 24 页构建）；`npm run test:opportunity-map` 通过（28 opportunities / 25 countries；pageErrors=0、consoleErrorsFatal=0；3000 点渲染 258ms）；截图存档见 `storytelling-map/docs/evidence/map-atlas-m4/oceanhub-interactive-takeover.png`。
- **安全边界不变**：脚本只处理 `visibility=public` 且已审核/自动通过的行；不写回 Supabase，不读取 service-role 密钥；地图产物/汇报静图仅包含公开摘要。

## 5. Europe Atlas 静态页同步（2026-12-23）

- **来源映射**：`storytelling-map/atlas-output/{europe-tz,europe-geothermal,cee-ukraine-energy}/web` → `public/europe-atlas/{tz,geothermal,cee-ukraine}/`；各图 `web/assets/*` 共用内容哈希后复制到 `public/europe-atlas/assets/`（`engine.<hash>.{js,css}`、`maplibre-gl-worker.<hash>.mjs`、`atlas-projection-worker.<hash>.js`）。
- **HTML / 数据**：HTML 中 `./assets/` 改写为 `../assets/`（含 `window.__ATLAS_WORKERS__`），保留 `./data/map.json` 相对路径与 OceanHub 返回合集链接（`../` → `/europe-atlas/`）；复制 `data/` 下 `map.json`、带 hash 的栅格投影变体（`*.equirectangular.webp` / `*.equal-area.webp`）及按需 JSON，清理过期文件。
- **预览图**：`public/europe-atlas/{tz,geothermal,cee-ukraine}.jpg`（1200×675 JPEG）优先由 `exports/<id>.png`（1920×1080）生成；仅当导出缺失或比最新 `web/index.html` 更旧时回退到 `qa/<id>-1440x900.png`。
- **漂移检查与清单**：`public/europe-atlas/staging-manifest.json` 记录来源哈希、共享资产哈希、已发布 HTML/数据/预览哈希；`--check` 在可访问 storytelling-map 输出时重算并比对全部源与发布文件，在没有 sibling 仓库的 CI 中也至少校验已发布文件与清单一致（不写入）。`--json` 输出结构化报告。
- **命令**：
  ```powershell
  node scripts/stage-europe-atlas.mjs                 # 刷新 public/europe-atlas
  node scripts/stage-europe-atlas.mjs --check         # CI 漂移检查（不写入）
  node scripts/test-atlas-assets.mjs                  # 静态资产契约（可先 npm run build；或设置 OCEANHUB_TEST_BASE_URL）
  ```
- **验证范围**：旧地址 `/europe-atlas/{tz,geothermal,cee-ukraine}/`、`/europe-atlas/` 与 `/atlas/` 均保留并 200；三页引用新版内容哈希资源、4 投影 / 9 风格设置面板、预期图层与可开关标记（TZ: `bathymetry/shallow/tz-projects`；地热: `heatflow/basins/sites`；中东欧: `basins/pipelines/points`），无缺失引用，无外部瓦片请求配置；不改变 Supabase/RLS、公开数据边界或静态公开包范围。运行时浏览器交互（MapLibre 图层可见性、0 console error）由 Atlas 浏览器回归另行覆盖。
