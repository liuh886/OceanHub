---
slug: cee-ukraine-energy
title: "CEE and Ukraine energy basins, fields, storage and corridors"
titleZh: "中东欧与乌克兰油气勘探与储气设施如何分布？"
description: "组合 6 类示意含油气盆地、24 个油气田/储气库/3D 区块点与 2 条主干输气走廊示意路由，说明图面关系、示意边界与数据局限。"
lang: zh-CN
owner: "OceanHub Editorial"
reviewer: "OceanHub Atlas Review"
reviewedOn: 2026-12-23
updatedOn: 2026-12-23
heroImage: "europe-atlas/cee-ukraine.jpg"
heroAlt: "中东欧与乌克兰油气勘探机会图静态预览：含油气盆地、油气田、储气库、3D 区块与主干输气走廊"
mapSlug: cee-ukraine
oldAnchors:
  - "europe-atlas/cee-ukraine/"
question: "中东欧与乌克兰的含油气盆地、油气田、地下储气库、3D 区块与主干输气走廊如何叠加？"
observations:
  - heading: "6 类含油气盆地示意范围"
    location: "潘诺尼亚盆地、维也纳盆地、特兰西瓦尼亚盆地、喀尔巴阡前山带、默西亚平台、第聂伯—顿涅茨盆地"
    conclusion: "盆地以 6 类示意多边形叠加，提供区域背景，不是许可区块边界或地质资源量结论。"
  - heading: "24 个点状要素：9 个油气田、8 个储气库、7 个 3D 区块"
    location: "乌克兰波尔塔瓦—哈尔科夫与西部、潘诺尼亚盆地、特兰西瓦尼亚、普洛耶什蒂、斯拉沃尼亚及中东欧多国"
    conclusion: "点状图层含 9 个 field（波尔塔瓦—哈尔科夫气田群、潘诺尼亚油田群、特兰西瓦尼亚气田、普洛耶什蒂油气区、斯拉沃尼亚油气区）、8 个 ugs（西乌克兰储气库群 3 点、鲍姆加滕、匈牙利、克罗地亚、罗马尼亚、乌克兰东部）与 7 个 block3d 点（INA SAVA / DRAVA 2 点、CanCambria、OMV / Romgaz、Romgaz、Naftogaz 西部、UGV 波尔塔瓦）；所有位置均为示意。"
  - heading: "2 条主干输气走廊示意路由"
    location: "乌克兰—斯洛伐克—奥地利主干管廊；匈牙利—克罗地亚支线"
    conclusion: "两条管廊以虚线示意路由绘制，只表示区域连接关系，不代表工程路由、容量或实际运行状态。"
boundaries:
  - "全部几何与点位为简化示意，非官方许可边界、资产坐标或工程路由；不构成投资或商业评估建议。"
  - "图示不含产能、储量、流量、储气库工作气量、管线容量、业主或合同状态，不能据此判断项目经济性或招标机会。"
  - "不适用于井位部署、管道工程设计、许可申请或运营决策；也不能把示意候选区自动转成市场机会。"
  - "仅覆盖图面所示中东欧与乌克兰范围，不适用于其他区域。"
methodLimits:
  - "国界与海岸线为 Natural Earth 1:50m；盆地（6 类）、主干管廊（2 条）、点状要素（24 个，三类符号）与标注为 Map Atlas 整理示意几何，数据整理标注 2026-12。"
  - "点位置按示意坐标绘制，管线为折线示意，盆地为概括轮廓；图面不提供原始数据分辨率或工程精度。"
  - "离线渲染，不请求外部瓦片；交互页需要 JavaScript，本静态页保留图片、说明与来源。"
sourceNote: "Natural Earth 通用底图与 Map Atlas 示意几何分层列示。"
sources:
  - name: "Natural Earth 1:50m countries — Europe clip"
    url: "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"
    license: "Public Domain"
    accessed: 2026-12-23
  - name: "Map Atlas CEE/Ukraine oil & gas basins（示意轮廓）"
    url: "https://github.com/liuh886/storytelling-map/tree/main/atlas-data/scripts/prepare_europe_atlas.py"
    license: "CC0 1.0"
    accessed: 2026-12-23
  - name: "Map Atlas CEE–Ukraine trunk pipeline corridor（示意路由）"
    url: "https://github.com/liuh886/storytelling-map/tree/main/atlas-data/scripts/prepare_europe_atlas.py"
    license: "CC0 1.0"
    accessed: 2026-12-23
  - name: "Map Atlas CEE/Ukraine fields, UGS, 3D blocks and labels（示意点位与标注）"
    url: "https://github.com/liuh886/storytelling-map/tree/main/atlas-data/scripts/prepare_europe_atlas.py"
    license: "CC0 1.0"
    accessed: 2026-12-23
  - name: "Map Atlas Europe 2° graticule"
    url: "https://github.com/liuh886/storytelling-map/tree/main/atlas-data/scripts/prepare_europe_atlas.py"
    license: "CC0 1.0"
    accessed: 2026-12-23
relatedCapabilityIds:
  - reservoir-characterization
  - petrophysics-well-testing
  - marine-seismic-acquisition
relatedTopicIds:
  - subsurface-reservoir-evaluation
relatedAtlasIds:
  - europe-tz-shallow-water
  - europe-geothermal-projects
---

## 如何读这张图

图面把地下与地面要素分成三层：面状含油气盆地、线状主干输气走廊、点状油气田/储气库/3D 区块。图层可独立开关，适合先看区域骨架，再叠加具体点线理解相对位置。

## 定位观察

### 1. 含油气盆地

6 类示意盆地把潘诺尼亚、维也纳、特兰西瓦尼亚、喀尔巴阡前山带、默西亚平台与第聂伯—顿涅茨盆地放在同一幅图上，作为区域背景。

### 2. 油气田、储气库与 3D 区块

24 个示意点位分为三类：9 个油气田点、8 个储气库点、7 个 3D 区块点。西乌克兰储气库群以 3 个点示意；乌克兰东部与中东欧多国也有储气库与 3D 区块点位。所有点位都只是示意位置。

### 3. 主干输气走廊

两条虚线示意路由分别表示乌克兰—斯洛伐克—奥地利主干管廊与匈牙利—克罗地亚支线，仅表达区域连接关系。

## 边界与不适用

所有盆地、管廊与点位均为简化示意，不是官方许可边界、资产坐标或工程路由，也不构成投资或商业评估建议。图面没有产能、储量、流量、工作气量、管线容量、业主或合同状态，不能用于判断经济性、招标机会或工程设计。

## 方法与数据局限

国界为 Natural Earth 1:50m；其余专题图层为 Map Atlas 整理示意几何，数据整理标注为 2026-12。离线渲染，交互页依赖 JavaScript。

## 来源与许可

- Natural Earth 1:50m（Public Domain）
- Map Atlas CEE/Ukraine 盆地、管廊、点位、标注与 2° 经纬网（CC0 1.0）

具体源地址与访问日期见页面下方来源列表。
