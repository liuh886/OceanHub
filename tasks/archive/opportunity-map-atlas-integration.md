# Map Atlas 接入（汇报渲染 + 交互地图组件接管）— 任务记录（M4）

> 日期：2026-12-18
> 说明：[`docs/prd/opportunity-atlas-report.md`](../../docs/prd/opportunity-atlas-report.md) · 上级任务 [`opportunity-map-todo.md`](opportunity-map-todo.md)
> 分支：`feat/map-atlas-report-integration`（本地）

## 已完成

- [x] **适配器**：`scripts/lib/opportunity-atlas-adapter.mjs`
  - 过滤 `visibility=public` + `auto/reviewed` 行；不发明坐标；不读取内部数据。
  - 从当前公开数据集生成临时 `atlas-data` 地理数据、registry 与 `map.spec.json`（`choropleth` + `bubble-cluster`）。
- [x] **导出脚本**：`scripts/opportunity-atlas-report.mjs`
  - `atlas export` 输出 1920×1080 PNG；`--qa` 运行 Map Atlas QA；`--pptx` 经 `scripts/html2pptx.cjs` 生成单页 PPTX。
  - `html2pptx.cjs` 修复 Windows `file:///` 媒体路径（跨平台 `fileURLToPath`）。
- [x] **样例产物**：`docs/prd/assets/opportunity-atlas-report-sample.{png,pptx}` 与 QA 报告。
- [x] **测试**：`node --test scripts/test-opportunity-atlas-report.mjs`；既有 `npm run ci`、`npm run test:opportunity-map` 契约测试保持通过。
- [x] **交互地图组件接管（`client.ts` / `layers.ts` / `mapStyle.ts` 生命周期）**
  - `atlas-map-component.{js,d.ts}` 从 storytelling-map `atlas-engine/src/engine/component/` 通过 `sync-oceanhub-component.mjs` 同步到 `src/lib/opportunity-map/`；
  - `client.ts` 移除 MapLibre 运行时 import / `new Map` / 控件 / 主题监听 / 降级逻辑，改由 `createAtlasMap` 组件承载；`layers.ts` 仅提供声明式 layer spec，`mapStyle.ts` 仅提供主题样式配置；`report.ts` 改为消费组件门面。
  - 基础 sources / SDF 图标 / 主题图层由组件在 style.load 时统一安装；动态更新、筛选、 FeatureState、业务图层等通过组件门面调用。
- [x] **文档**：`docs/prd/opportunity-atlas-report.md`、本任务文件；`package.json` 增加 `report:atlas` / `test:opportunity-atlas-report` 脚本。

## 验证证据

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 适配器测试 | `node --test scripts/test-opportunity-atlas-report.mjs` | 3/3 通过 |
| 周报导出 + QA + PPTX | `node scripts/opportunity-atlas-report.mjs --as-of 2026-12-04 --name opportunity-atlas-report-sample --qa --pptx` | 1920×1080 PNG（169 KB）、PPTX 1 页（213 KB，内嵌同一 PNG）、QA PASS 29/29、0 外链 |
| 现有工程检查 | `npm run ci` | 通过（astro check 0 errors / 24 页面构建完成） |
| 机会地图契约 | `npm run test:opportunity-map`（本地 Astro dev `127.0.0.1:4321`） | 通过（28 opportunities / 25 countries；pageErrors=0、consoleErrorsFatal=0；3000 点渲染 258ms） |
| 交互地图画面 | Playwright 截图 / 图层检查 | 地图组件正常渲染：CARTO 底图 + 自建国界/点/气泡图层，`data-ready=true`，无控制台错误；证据 `storytelling-map/docs/evidence/map-atlas-m4/oceanhub-interactive-takeover.png` |

## 后续可选增强（不阻塞 M4 验收）

- [ ] 真实公开数据导入后的周报自动化（当前默认公开样例 seed；`--bundle` 支持公开/脱敏导出包）。
- [ ] 周报 PPTX 的模板化多页排版（当前单页全幅图，带标题/来源/图例/免责声明）。
- [ ] 将 `layers.ts` 的 OceanHub 专用 layer spec 进一步沉淀为 Map Atlas 通用 recipe（当前作为组件声明式 layer 配置传入，已满足接管边界）。
