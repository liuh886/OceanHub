---
slug: europe-geothermal-projects
title: "Where do Europe's geothermal projects and heat-flow surfaces sit?"
titleZh: "欧洲地热资源与项目分布在哪里？"
description: "以 IHFC R2024 样点本地 IDW 插值热流表面为底，叠加 8 个示意沉积盆地与 12 个地热项目/靶区点位，说明图面能读什么、不能读什么。"
lang: zh-CN
owner: "OceanHub Editorial"
reviewer: "OceanHub Atlas Review"
reviewedOn: 2026-12-23
updatedOn: 2026-12-23
heroImage: "europe-atlas/geothermal.jpg"
heroAlt: "欧洲地热资源与项目分布静态预览：地表热流表面、沉积盆地与地热项目点位"
mapSlug: geothermal
oldAnchors:
  - "europe-atlas/geothermal/"
question: "欧洲哪些地区显示较高地表热流，示意沉积盆地与深层地热项目/靶区如何叠加？"
observations:
  - heading: "IHFC 热流插值表面：20–160 mW/m² 分五档"
    location: "欧洲陆域（栅格范围 -14°–42°E，34°–65°N；海洋透明）"
    conclusion: "底图由 IHFC R2024 样点本地 IDW 插值而成，图例按 <50、50–65、65–80、80–100、>100 mW/m² 五档显示；它是方法示范，不是官方 IHFC 热流图。"
  - heading: "8 个示意沉积盆地"
    location: "巴黎盆地、上莱茵地堑、北德—波兰盆地、荷兰盆地、磨拉石盆地、潘诺尼亚盆地、维也纳盆地、波河盆地"
    conclusion: "盆地以虚线示意边界叠加在热流与点位之下，提供区域背景，不代表许可区块或资源边界。"
  - heading: "12 个地热项目与靶区点位分三类"
    location: "巴黎、荷兰、鲁尔、上莱茵、图尔高、慕尼黑、柏林/勃兰登堡、阿尔特马克、维也纳、布达佩斯、塞格德、托斯卡纳"
    conclusion: "点位图层包含 8 个 public3d、3 个 private3d 与 1 个 field（托斯卡纳拉德瑞罗干蒸汽发电区）类别；位置为示意，不代表权属或许可状态。"
boundaries:
  - "热流表面是本地插值示意，不是官方 IHFC 热流图，也不是资源量或发电潜力评估；高值区不等于可开发地热田。"
  - "沉积盆地边界与项目点位为公开资料整理示意，不是官方许可边界、资产坐标或投资依据；点位类别 public3d / private3d / field 只是图层分类。"
  - "图示只有地表热流、盆地轮廓与示意点位，不包含温度梯度、储层物性、钻井条件、许可或经济性评估，不能替代场地勘查与可行性研究。"
  - "海洋区域透明，不适用于海域地热评价或欧洲以外地区。"
methodLimits:
  - "热流底图为 IHFC Global Heat Flow Database R2024 样点的本地 IDW 插值表面，陆地显示、海洋透明，图面统计值域 20–160 mW/m²。"
  - "国界为 Natural Earth 1:50m；沉积盆地（8 个）、项目与靶区点位（12 个，三类符号）及标注为 Map Atlas 示意图层，数据整理标注 2026-12。"
  - "本地离线渲染，不请求外部瓦片；交互页需要 JavaScript，本静态页保留图片、说明与来源。"
sourceNote: "IHFC 数据与派生的插值表面、示意盆地/点位分层列示，许可各不相同。"
sources:
  - name: "IHFC Global Heat Flow Database R2024（shapefile 下载源）"
    url: "https://www.heatflow.world/fileadmin/downloads/_DATA_ACCESS_Download_R2024_shapefile.rar"
    license: "CC BY 4.0"
    accessed: 2026-12-23
  - name: "Natural Earth 1:50m countries — Europe clip"
    url: "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"
    license: "Public Domain"
    accessed: 2026-12-23
  - name: "Map Atlas European geothermal basins（示意轮廓）"
    url: "https://github.com/liuh886/storytelling-map/tree/main/atlas-data/scripts/prepare_europe_atlas.py"
    license: "CC0 1.0"
    accessed: 2026-12-23
  - name: "Map Atlas European geothermal project sites and labels（示意点位与标注）"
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
  - ground-modeling
relatedTopicIds:
  - subsurface-reservoir-evaluation
relatedAtlasIds:
  - europe-tz-shallow-water
  - cee-ukraine-energy
---

## 如何读这张图

热流栅格回答“哪里地表热流相对高”，沉积盆地示意边界回答“区域地质背景”，项目与靶区点位回答“图面上有哪些示意项目类型”。三者叠加用于区域阅读，不能把任意一个图层单独当成资源评价结论。

## 定位观察

### 1. 地表热流表面

图例把 20–160 mW/m² 的本地 IDW 插值结果分为五档：<50、50–65、65–80、80–100 与 >100 mW/m²。该表面由 IHFC R2024 样点在本地插值生成，海洋保持透明。

### 2. 示意沉积盆地

8 个盆地横跨西欧到中东欧：巴黎盆地、上莱茵地堑、北德—波兰盆地、荷兰盆地、磨拉石盆地、潘诺尼亚盆地、维也纳盆地与波河盆地。它们以虚线轮廓出现，用于交代区域背景。

### 3. 项目与靶区点位

12 个示意点位覆盖巴黎 GEOSCAN、荷兰 SCAN、鲁尔、上莱茵 Vulcan、图尔高、慕尼黑 GIGA-M、柏林周边、阿尔特马克、维也纳盆地、布达佩斯、塞格德与托斯卡纳拉德瑞罗。图层按 public3d、private3d、field 三类符号区分，但点位置为示意。

## 边界与不适用

热流表面不是官方 IHFC 图件，也不是资源量、发电潜力或投资建议。盆地与点位不构成官方许可边界或资产坐标。图面没有温度梯度、储层物性、钻井条件、许可与经济性信息，不能替代场址勘查与可行性研究。

## 方法与数据局限

热流底图为本地插值示意，保留了样点插值的方法局限；盆地与点位为公开资料整理的示意几何；国界为 1:50m 通用化边界。数据整理标注为 2026-12。地图离线渲染，交互页依赖 JavaScript。

## 来源与许可

- IHFC Global Heat Flow Database R2024（CC BY 4.0，本地 IDW 插值示意）
- Natural Earth 1:50m（Public Domain）
- Map Atlas 沉积盆地、项目点位、标注与 2° 经纬网（CC0 1.0）

具体源地址与访问日期见页面下方来源列表。
