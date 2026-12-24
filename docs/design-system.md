# OceanHub 前端设计系统（单一视觉契约）

> 更新日期：2026-12-24  
> 审美定位：**现代精密海图终端感（Modern Cartographic Precision Terminal）**——冷静、克制、现代、可信。  
> 适用范围：公共站与认证工作台（Astro 7 + Tailwind CSS 4 + TypeScript + MapLibre GL JS）。  
> 权威真源：`src/styles/theme.css`（Token）、`src/styles/components.css`（原语）、`scripts/check-theme-mappings.mjs`（Token 契约）、`scripts/test-theme.mjs` 与 `scripts/test-visual-system.mjs`（浏览器契约）。

## 1. 色彩矩阵（90% 中性画布 + 10% 严格语义色）

所有颜色收束为 `--oh-*` 语义变量；组件内禁止散落硬编码色值。深色为「深海夜航」，浅色为「海图日间」，两者同等精修并满足 WCAG AA（正文对比度 ≥ 4.5:1）。

| 语义层级 | Token | 深色 | 浅色 | 使用约束 |
| --- | --- | --- | --- | --- |
| 页面画布 | `--oh-bg-canvas` | `#0B141E` | `#F6F9FB` | 全站底层背景，深色禁止纯黑 |
| 卡片 / 面板 | `--oh-bg-surface` | `#111D2B` | `#FFFFFF` | 列表卡、侧栏、详情抽屉 |
| 悬浮 / 次级表面 | `--oh-bg-elevated` | `#172638` | `#EDF3F7` | 表头、悬浮栏、激活态底色 |
| 地图海面底色 | `--oh-map-water` | `#0E1C2A` | `#EAF2F6` | MapLibre 与 Atlas 地理容器 |
| 极细分隔线 | `--oh-border-subtle` | `#223447` | `#D7E2EA` | 1px Hairline，替代大阴影 |
| 强交互边框 | `--oh-border-strong` | `#354E68` | `#B5C7D4` | 输入聚焦、按钮边框、选中卡 |
| 主正文 | `--oh-ink-primary` | `#E6EEF5` | `#142C40` | 标题、正文、核心数值 |
| 次级元数据 | `--oh-ink-secondary` | `#96ACBF` | `#4A6275` | 地区、来源、说明文字 |
| 弱提示 / 占位 | `--oh-ink-muted` | `#8299AE` | `#566D80` | 时间戳、页脚、禁用态 |
| 市场信号蓝 | `--oh-accent-market` | `#5B9BFF` | `#1559B7` | 市场事件、主 CTA、聚焦环 |
| 船位航迹青 | `--oh-accent-vessel` | `#2EC4B6` | `#00766E` | AIS 航迹、船队动态、已核实态 |
| 风险临期赭红 | `--oh-accent-risk` | `#F0715A` | `#A33921` | 7 天临期、逾期、缺失日期 |
| 中性预警琥珀 | `--oh-accent-warn` | `#F59E0B` | `#B45309` | 待核实、>28 天 standby |

**AA 微调说明**：`--oh-ink-muted` 在计划建议值（深 `#698096` / 浅 `#6E8496`）基础上分别提亮/加深至 `#8299AE` / `#566D80`，使时间戳、页脚等 12–13px 弱文本在 `--oh-bg-surface` 上均达到 ≥ 4.5:1；其余 12 个 Token 与计划表一致。`scripts/check-theme-mappings.mjs` 锁定全部 13 组值。

历史 `--theme-*` / `--oh-sea` / `--oh-land` 等别名统一转发至规范 Token，仅用于渐进迁移中的旧样式，新代码不得直接引用。

## 2. 字体、字号阶梯与数字精度

- 界面与正文：`'Inter', 'IBM Plex Sans', 'Noto Sans SC', 'PingFang SC', system-ui, sans-serif`
- 精密数据等宽：`'JetBrains Mono', 'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace`
- **字体加载收敛**：仅加载 Inter 400 / 500 / 600 与 JetBrains Mono 400 / 500；移除 Space Grotesk、Font Awesome 及多余字重，`@theme` 将 `font-bold` / `font-extrabold` / `font-black` 统一映射为 600，避免伪粗体与展示字体混用。
- **图标收口**：全站统一使用 `src/components/Icon.astro` 的 1.75px 线性 SVG 图标集（`.oh-icon-link` 处理链接微动效），不再混用实心粗图标。
- **门面语言统一**：顶栏、移动抽屉与页脚统一中文口径（机会地图 / Atlas 专题图 / 能力与方案），移除「旧首页回退」「登录」「预览」等括号式工程备注。
- 强制 `font-variant-numeric: tabular-nums`：日期、坐标、金额、KPI、IMO/MMSI、文档号、表格数字列（已在 `html[data-theme]` 全局启用）。

| 层级 | 字号 / 字重 / 行高 |
| --- | --- |
| 页面主标题（`.oh-title`） | 24–28px / 600 / `-0.02em` |
| 分区标题（`.oh-section-title`） | 18–20px / 600 / 1.35 |
| 卡片标题（`.oh-card-title`） | 15–16px / 600 / 1.4 |
| 标准正文（`.oh-body`） | 14–15px / 1.6 |
| 元数据与表格（`.oh-meta`、`.oh-table`） | 13px / 1.45 |
| 徽章与注脚下限（`.oh-badge`、`.oh-status-badge`） | 12px / 500 / 正常大小写 |

## 3. 表面材质、栅格与动效

- **8px 空间栅格**：`--oh-space-1..8` = 4 / 8 / 12 / 16 / 24 / 32px。
- **克制圆角**：徽章 4px、按钮与表单控件 6px、卡片与抽屉 8px、弹窗 10px。
- **层次**：`1px solid var(--oh-border-subtle)` + 表面色阶差；仅地图 HUD 悬浮控件允许 `backdrop-filter: blur(8px)` 与极轻投影。
- **动效**：`--oh-motion: 150ms cubic-bezier(0.2, 0, 0, 1)`；`@media (prefers-reduced-motion: reduce)` 下过渡与动画 ≤ 0.01ms、`scroll-behavior: auto`。

## 4. 浅 / 深色切换架构

- **Anti-FOUC**：`src/layouts/Layout.astro` 的 `<head>` 顶部同步执行内联脚本，优先 `localStorage.getItem('oceanhub-theme')`，缺省回退系统偏好，设置 `data-theme`、`.dark`、`colorScheme` 与 `meta[name="theme-color"]`（浅 `#F6F9FB` / 深 `#0B141E`）；系统派生主题不写入 localStorage。
- **顶栏控件**：`ThemeToggle.astro`，桌面图标与移动抽屉行内按钮共用语义，触控区 ≥ 40px，带 `aria-label` 与 Enter/Space 支持；点击写入 localStorage 并派发 `window.dispatchEvent(new CustomEvent('oceanhub:theme-change', { detail: { theme } }))`。
- **地图联动**：`src/lib/opportunity-map/mapStyle.ts` 的 `observeThemeChange` 同时监听 `MutationObserver`（`data-theme`）与 `oceanhub:theme-change` 并去重，只更新样式色板与控件表面，不销毁/重建 MapLibre 实例（保留视口、选中态与图层开关）。
- **图件联动**：Static Atlas 预览图在深色模式下加 1px 细边框与 `brightness(0.9)` 收敛。

## 5. 共享 UI 原语（`src/styles/components.css`）

| 类别 | 类名 | 约定 |
| --- | --- | --- |
| 按钮 | `.oh-btn` / `.oh-btn-primary` / `.oh-btn-secondary` / `.oh-btn-ghost` | 全站唯一按钮原语（已合并 `.itt-button` / `.conv-button`）；`min-height: 44px`，6px 圆角，1px 边框；主按钮 hover 用 `color-mix` 浅色加深 / 深色微提亮，不使用 `filter: brightness` |
| 表单 | `.oh-input` / `.oh-select` / `.oh-textarea` | `min-height: 44px`，聚焦用 `--oh-accent-market` |
| 状态徽章 | `.oh-status-badge[data-tone='market'|'vessel'|'risk'|'warn']` | **形状 + 文字 + 语义色点**，禁止仅靠颜色编码 |
| 面板 | `.oh-panel` / `.oh-panel-header` | 8px 圆角，1px Hairline |
| 表格 | `.oh-table` | 13px，等宽数字，表头 `--oh-bg-elevated` |
| 状态块 | `.oh-state-block` | 空态 / 错误态 / 加载态统一虚线边框容器 |

其他历史外壳类（`.conv-*`、`.om-*`、`.itt-*`）已收束至同一 Token 与字号下限；`#om-left-rail`、`#om-bd-panel` 与所有 `.glass-*` 表面在深浅双主题下统一使用 `--oh-bg-surface` + 1px `--oh-border-subtle`，仅地图 HUD 悬浮控件保留 `blur(8px)`。合规/口径说明下沉为 12px 注脚（错误态才升级为警示边框），首屏由地图、筛选器与核心信号主导。

新页面应优先使用上述原语与 `Icon.astro`，不得新增平行按钮、图标或玻璃拟态样式。

## 6. 禁用模式（反模式红线）

- 禁止霓虹渐变堆叠、厚重毛玻璃面板、纯黑深色画布（`#000`）。
- 禁止 `<12px` 全大写微字标签与拉伸字距；`global.css` 对历史 `text-[9px|10px|11px] uppercase` 进行了全局 12px 正常大小写归一化兜底。
- 禁止仅用颜色表达状态；禁止营销风大字报统计条。
- 禁止在浅色主题把深色地图霓虹色直接用作正文/徽章文字色；`/` 的状态文本在浅色下统一使用 `--oh-ink-secondary` / `--oh-accent-warn`，语义由文字与符号承载。
- 禁止改动 Supabase RLS、白名单视图、PWA 私有路径绕过（`/manage/`、`/review/`、`/itt/`、`data=supabase|local`）及公开/内部数据隔离边界。

## 7. 验证门禁

| 门禁 | 覆盖内容 |
| --- | --- |
| `npm run ci` | `astro check`、Token 映射、来源/内容契约、生产构建 |
| `npm run test:theme` | 无闪烁初始化、持久化、`theme-color`、计算背景色/背景图、事件派发、移动主题控件 |
| `npm run test:visual-system` | 390 / 768 / 1280 / 1440 × Light / Dark × 7 条核心路由：主题一致性、横向溢出、文字截断、<12px 全大写、WCAG AA 对比度、触控区、HUD 遮挡、Esc 键盘、200% 缩放、`prefers-reduced-motion` |
| `npm run test:opportunity-map` / `test:intel-map` | 机会地图与情报地图功能零回归 |
| `npm run test:itt-report` / `test:public-market-ui` | 周报与市场流功能与数据边界 |
| `npm run test:atlas-assets` / `test:atlas-interactive` / `test:scoper` / `test:eoi` / `test:briefcase` | Atlas、能力库与旧路由兼容契约 |

以上浏览器门禁已注册于 `.github/workflows/ci.yml`，且 `scripts/test-visual-system.mjs` 纳入变更检测正则。

## 8. 性能基线（遵循 `tasks/lessons.md` Lesson #7）

本地 `astro preview` 生产构建、Playwright + CDP `Network.emulateNetworkConditions`，首屏可交互时间以 `domcontentloaded` 至路由就绪选择器挂载为准；市场筛选延迟使用 `?sample=1` 合成样例（当前公开白名单视图无真实事件），能力搜索延迟使用 `seismic` 关键词。

| 配置 | 吞吐 / 延迟 | `/market/` | `/`（机会地图） | `/capabilities/` | 市场筛选 | 能力搜索 |
| --- | --- | --- | --- | --- | --- | --- |
| 桌面 1440×900 | 10 / 5 Mbps，70 ms | 1296 ms | 2154 ms | 380 ms | 28 ms | 34 ms |
| 移动 390×844（Slow 4G） | 1.6 / 0.73 Mbps，150 ms | 3590 ms | 2893 ms | 341 ms | 18 ms | 30 ms |

移除 Font Awesome 与 Space Grotesk、精简字重后，能力库首屏桌面 512→380 ms / 慢 4G 450→341 ms，机会地图慢 4G 3049→2893 ms，市场筛选慢 4G 27→18 ms。

复测命令：`OCEANHUB_PERF_REPORT=.private/visual-audit/performance-baseline.json npm run test:performance-baseline`。慢 4G 下 `/market/` 首屏 3.59s 为已知差距（外部字体与账户外壳脚本、MapLibre 初始化），不作为 CI 硬门禁以免受宿主网络波动影响。
