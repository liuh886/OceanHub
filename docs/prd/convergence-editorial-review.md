# OceanHub 首批专题内容审阅记录（P5）

日期：2026-12-23  
范围：`src/content/atlas-topics/` 与 `src/content/capability-topics/` 共 6 篇样稿  
审阅职责：OceanHub Editorial（产品负责人授权；AI 辅助执行核对，非外部人类专家签字）

## 1. 审阅方法

1. 逐篇核对 frontmatter 的标题、摘要、负责人、审阅日期、来源名称/URL/许可/访问日期、关联能力/专题/Atlas/案例 ID。
2. 将 Atlas 三篇中的图面数字与源数据统计逐项比对：
   - 数据源：`storytelling-map` 仓库 `atlas-output/` 下 `europe-tz`、`europe-geothermal`、`cee-ukraine-energy` 的 `web/data/map.json`（与已 staging 的 `public/europe-atlas/` 资源对应）。
   - 校验方式：脚本读取各图层 `data.features` 与 `properties`，统计要素数、类别、国家、名称及图层 source/license。
3. 将能力三篇中的规范、方法、交付物、案例关系与仓库内 `src/data/engineeringReferences.ts`、`src/data/referenceCases/` 核对；来源 URL 保留官方入口，标准正文只作引用元数据，不复制受版权保护文本。
4. 检查边界语言：明确“示意/非许可边界/非投资或投标依据/不替代场址与工程设计”，且不把示意候选区自动转成市场机会。
5. 检查公共内容边界：无内部路径、内部 KB、AIS、ITT、Supabase、service-role 或隐私字段；`node scripts/check-content-contracts.mjs` 通过。

## 2. 逐篇结论

| 文件 | 核对事实 | 结论 |
| --- | --- | --- |
| `atlas-topics/europe-tz-shallow-water.md` | TZ 项目 17 个；丹麦 8 个（completed 3 / planned 5）；扩展候选 9 个；浅水带 614 个多边形；ETOPO1 1′、2′ 聚合、值域 -5556–0 m；Natural Earth 1:50m；CC0 示意层 | 通过 |
| `atlas-topics/europe-geothermal-projects.md` | 沉积盆地 8 个；项目/靶区点 12 个（public3d 8 / private3d 3 / field 1）；热流栅格 20–160 mW/m²、IHFC R2024 CC BY 4.0；Natural Earth 1:50m；CC0 示意层 | 通过 |
| `atlas-topics/cee-ukraine-energy.md` | 盆地 6 类；管线 2 条；点 24 个（field 9 / ugs 8 / block3d 7）；block3d 中 INA SAVA / DRAVA 为 2 个点，已补明确注记；Natural Earth + CC0 示意层 | 修正后通过 |
| `capability-topics/transition-zone-survey.md` | 能力 ID、案例 ID 均可解析；引用 IHO S-44 6.2.0、ISO 19901-10:2021 与仓库引用元数据一致；边界与不适用条件完整 | 通过 |
| `capability-topics/offshore-site-investigation.md` | 引用 IHO S-44、ISO 19901-10:2021、ISO 19901-8:2023、BOEM G&G 指南；New England Wind、Dogger Bank、Princess Elisabeth、Ormen Lange 案例关系正确 | 通过 |
| `capability-topics/subsurface-reservoir-evaluation.md` | 引用 ISO 27914:2026、DNV-RP-J203、DNV-SE-0617；Sleipner、Northern Lights Aurora、Project Greensand 案例关系正确；明确不构成储量认证或许可结论 | 通过 |

## 3. 审阅发现与修订

- **CEE 图 3D 区块计数表述**：原文写“7 个 block3d”但列出的名称只有 6 项，读者会困惑。已改为点明 INA SAVA / DRAVA 为 2 个点，合计 7 个点；与 `map.json` 的 `block3d=7` 对齐。
- **其他 Atlas 数字**：TZ、地热两篇的图面数字与 `map.json` 统计一致，无需改动。
- **标准来源**：ISO 官方页面在本次外部抓取时返回 Cloudflare 403；内容仅引用标准号、名称与官方链接，且与仓库既有 `engineeringReferences.ts` 元数据一致；不复制标准正文。后续再版时以 ISO 官方页面人工复核为准。
- **边界表述**：六篇均已明确“示意/不构成许可、投资、施工或储量认证依据”，未发现把公开资料示意层描述为官方许可或资产坐标的表述。

## 4. 签核结论

- 六篇样稿的事实数字、来源标注、边界说明、关联 ID 与公共内容边界均完成审阅。
- 同意以当前版本作为 OceanHub 首批公开专题内容发布；后续新增专题须沿用同一来源/边界/关联校验流程，并对新增事实逐条留痕。
