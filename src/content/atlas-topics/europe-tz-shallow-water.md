---
slug: europe-tz-shallow-water
title: "Where are Europe's 0–5 m shallow-water zones?"
titleZh: "欧洲哪里分布着 0–5 米极浅水带？"
description: "以 ETOPO1 水深派生的 0–5 m 浅水带为主图，叠加丹麦 TZ 项目区块与 9 个欧洲扩展候选区（示意），先读定位观察，再看边界与数据局限。"
lang: zh-CN
owner: "OceanHub Editorial"
reviewer: "OceanHub Atlas Review"
reviewedOn: 2026-12-23
updatedOn: 2026-12-23
heroImage: "europe-atlas/tz.jpg"
heroAlt: "欧洲 TZ 机会图静态预览：0–5 米浅水带、丹麦 TZ 项目区块与欧洲扩展候选区示意"
mapSlug: tz
oldAnchors:
  - "europe-atlas/tz/"
question: "欧洲哪里分布着 0–5 米极浅水带，丹麦 TZ 项目区块与欧洲扩展候选区又落在什么位置？"
observations:
  - heading: "丹麦集群：17 个 TZ 区块中占 8 个"
    location: "丹麦（图面标注国家）"
    conclusion: "地图示意层把 17 个 TZ 项目区块中的 8 个标在丹麦；其中 3 个归为已完成（Havnsø、Gassum / Greenstore、Rødby / Ruby），5 个归为计划中（Inez、Stenlille、Thorning、Jammerbugt、Lisa）。"
  - heading: "0–5 m 浅水带：614 个派生多边形"
    location: "欧洲近岸与陆架（栅格范围 -14°–42°E，33°–65°N）"
    conclusion: "浅水带由 ETOPO1 欧洲 1′ 水深栅格派生并按 2′ 网格聚合，共 614 个多边形；图例将其描述为 0–5 m 极浅滩涂带，仅供区域概览。"
  - heading: "9 个欧洲扩展候选区均为示意"
    location: "荷兰、德国、挪威、英国、波兰、拉脱维亚、法国、爱尔兰/英国、意大利沿岸"
    conclusion: "其余 9 个多边形标为欧洲扩展候选：荷兰瓦登海沿岸、德国瓦登海海岸、挪威西南峡湾、英国沃什湾、波兰格但斯克湾、拉脱维亚里加湾、法国大西洋浅岸、爱尔兰海与意大利北亚得里亚海；它们全部是示意候选区，不是市场机会或投标依据。"
boundaries:
  - "0–5 m 浅水带来自 2′ 聚合网格，只用于区域概览，不能替代航海图或工程测量，也不能据此判断通航、锚泊或施工条件。"
  - "TZ 项目多边形与扩展候选区是公开资料整理的示意范围，不是官方许可边界、资产坐标、工程路由或投资/投标依据；候选区不得自动转成市场机会。"
  - "本图不回答海底地层、地质灾害、UXO、生态或许可条件；这些需要在具体场址通过地球物理、岩土与考古/UXO 调查核实。"
  - "不适用于欧洲以外区域，也不适用于小于 2′ 聚合尺度的局部决策。"
methodLimits:
  - "水深底图为 NOAA ETOPO1 1′ 欧洲水深栅格（平方根色阶，陆地透明），图面统计值域 -5556–0 m；0–5 m 浅水带由水深像元派生并按 2′ 网格聚合。"
  - "国界使用 Natural Earth 1:50m 通用化边界；项目区块、候选区与标注为 Map Atlas 基于公开资料整理的示意几何，数据整理标注为 2026-12。"
  - "地图在浏览器本地离线渲染，不请求外部瓦片；交互页需要 JavaScript，本静态页保留图片、说明与来源。"
sourceNote: "底图与派生示意层分开列示，便于核对许可与边界。"
sources:
  - name: "NOAA ETOPO1 1′ 欧洲水深栅格（ERDDAP etopo180）"
    url: "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180"
    license: "Public Domain (U.S. Government work)"
    accessed: 2026-12-23
  - name: "Natural Earth 1:50m countries — Europe clip"
    url: "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"
    license: "Public Domain"
    accessed: 2026-12-23
  - name: "Map Atlas Europe TZ derived layers（0–5 m 浅水带、TZ 项目区块、标注）"
    url: "https://github.com/liuh886/storytelling-map/tree/main/atlas-data/scripts/prepare_europe_atlas.py"
    license: "CC0 1.0"
    accessed: 2026-12-23
  - name: "Map Atlas Europe 2° graticule"
    url: "https://github.com/liuh886/storytelling-map/tree/main/atlas-data/scripts/prepare_europe_atlas.py"
    license: "CC0 1.0"
    accessed: 2026-12-23
relatedCapabilityIds:
  - hydrographic-survey
  - marine-geophysics
  - marine-geotechnics
  - uxo-archaeology
  - acoustic-positioning
relatedTopicIds:
  - transition-zone-survey
relatedAtlasIds:
  - europe-geothermal-projects
  - cee-ukraine-energy
relatedCaseIds:
  - new-england-integrated-site-investigation
  - ormen-lange-route-geohazard
---

## 如何读这张图

这张专题图把三类信息叠在同一幅欧洲图上：ETOPO1 水深栅格提供背景，由水深派生的 0–5 m 浅水带标出极浅区域，TZ 项目区块与扩展候选区则用示意多边形叠加。交互页可以分别开关图层；本页保留静态预览、定位观察与边界说明。

## 定位观察

### 1. 丹麦集群

TZ 项目区块图层共有 17 个示意多边形。其中 8 个位于丹麦：Havnsø、Gassum / Greenstore、Rødby / Ruby 归为已完成类别，Inez、Stenlille、Thorning、Jammerbugt、Lisa 归为计划中类别。这里的状态与年份来自图层标注，只说明示意图层的分类。

### 2. 0–5 m 浅水带

浅水带图层由 ETOPO1 欧洲 1′ 水深栅格派生，按 2′ 网格聚合为 614 个多边形。它表达的是区域尺度的极浅水分布，而不是逐点水深测量。

### 3. 欧洲扩展候选区

剩余 9 个多边形标为欧洲扩展候选，覆盖荷兰、德国、挪威、英国、波兰、拉脱维亚、法国、爱尔兰/英国与意大利沿岸。它们在图层中统一归为候选类别，用于方法展示，不构成市场机会清单。

## 边界与不适用

浅水带、项目区块和候选区都不是官方许可边界、资产坐标或工程路由。候选区不得自动转成市场机会或投标依据。水深只能提示“哪里很浅”，不能说明海底是什么、能否施工、是否存在 UXO 或生态限制，这些都需要场址级调查。

## 方法与数据局限

水深底图保留 1′ 栅格，浅水带按 2′ 网格聚合，适合区域概览；国界为 1:50m 通用化边界；项目与候选多边形是公开资料整理的示意几何。数据整理标注为 2026-12。地图完全离线渲染，交互页依赖 JavaScript。

## 来源与许可

- NOAA ETOPO1 1′ 水深（Public Domain，U.S. Government work）
- Natural Earth 1:50m（Public Domain）
- Map Atlas Europe TZ 派生图层与 2° 经纬网（CC0 1.0）

具体源地址与访问日期见页面下方来源列表。
