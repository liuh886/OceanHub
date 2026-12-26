/**
 * Commercial, vendor-neutral solution architecture data for `/capabilities/`.
 * Authored directly at executive engineering standard (Fugro / TGS benchmark).
 * Zero employer, partner, client, or vessel brand names; public standards only.
 */

export interface SolutionPillar {
  id: 'ccus-storage' | 'offshore-wind' | 'asset-integrity' | 'ocean-tz';
  index: string;
  titleZh: string;
  subtitleZh: string;
  challengeZh: string;
  approachZh: string;
  outcomesZh: string[];
  envelopeZh: string;
  capabilityIds: string[];
  deepLink: { labelZh: string; href: string };
}

export interface DeliveryOffering {
  id: 'seismic-imaging' | 'shallow-tz' | 'marine-robotics' | 'geotech-cpt' | 'env-dfos';
  code: string;
  titleZh: string;
  subtitleZh: string;
  challengeZh: string;
  approachZh: string;
  impactZh: string;
  envelope: Array<{ label: string; value: string }>;
  methods: string[];
  deliverablesZh: string[];
  formatsZh: string;
  capabilityLinks: Array<{ id: string; labelZh: string }>;
}

export interface LifecycleStageItem {
  id: 'screening' | 'feasibility' | 'feed' | 'construction' | 'operations' | 'closure';
  code: string;
  labelZh: string;
  gateZh: string;
  focusZh: string;
  outputsZh: string[];
  standardRef: string;
  matchStages: string[];
}

export interface DeliverableProofItem {
  id: 'bathymetry-3d' | 'obstacle-sss' | 'sub-bottom-sbp' | 'hr-seismic' | 'cpt-profile' | 'dfos-monitoring';
  code: string;
  titleZh: string;
  applicationZh: string;
  specZh: string;
  outcomeZh: string;
  formatZh: string;
  capabilityId: string;
  capabilityLabelZh: string;
}

export const capabilityLabelsZh: Record<string, string> = {
  'marine-seismic-acquisition': '海上地震采集',
  'time-lapse-seismic': '4D 时移地震',
  'reservoir-characterization': '储层与封存体表征',
  'petrophysics-well-testing': '岩石物理与试井',
  'ccs-well-engineering': 'CO₂ 注入井工程',
  'passive-seismic-monitoring': '微震与被动地震监测',
  'reservoir-geomechanics': '储层地质力学',
  'distributed-fiber-sensing': '分布式光纤传感',
  'ccs-mrv-data-assurance': 'CCS MRV 数据确证',
  'subsea-pipeline-engineering': '海底管线工程',
  'pipeline-route-engineering': '管线路由工程',
  'pipeline-installation': '管线铺设与保护',
  'subsea-integrity-engineering': '水下完整性工程',
  'acoustic-positioning': '水下声学定位',
  'autonomous-subsea-survey': '自主水下机器人调查',
  'geospatial-change-detection': '空间变化监测',
  'marine-civil-engineering': '海工土建工程',
  'decommissioning-engineering': '退役拆除工程',
  'hydrographic-survey': '水深地形测绘',
  'marine-geophysics': '海洋工程地球物理',
  'marine-geotechnics': '海洋原位岩土勘察',
  'geotechnical-laboratory-testing': '高级岩土室内试验',
  'ground-modeling': '一体化工程地层建模',
  'foundation-anchor-engineering': '基础与锚固工程',
  'mooring-engineering': '系泊与定位工程',
  'floating-structures': '浮式结构工程',
  'subsea-cable-engineering': '海缆工程设计',
  'metocean-observation-analysis': '气象海况观测与分析',
  'uxo-archaeology': '未爆物与水下考古排查',
  'marine-ecology': '海洋生态与生境调查',
  'ocean-coastal-modeling': '水动力与泥沙模拟',
  'underwater-acoustics': '水下声场建模与核验',
  'pam-bioacoustics': '被动声学与生物监测',
  'noise-mitigation': '水下噪声减缓',
  'marine-environmental-assessment': '海洋环境影响评估',
  'benthic-environmental-monitoring': '底栖环境长期监测',
  'fisheries-socioeconomics': '渔业与社会经济评估'
};

export const solutionPillars: SolutionPillar[] = [
  {
    id: 'ccus-storage',
    index: '01',
    titleZh: 'CCUS、地下封存与海底资源',
    subtitleZh: '封存体筛选、盖层安全与长期羽流监测',
    challengeZh: '封存项目周期长达数十年，盖层渗漏、断层活化与监测失真会直接影响监管审批与碳信用确证。',
    approachZh: '打通高精度 3D/4D 重复地震、岩石物理与地质力学，结合井筒与海底光纤连续传感，建立从选址到闭库可审计的证据链。',
    outcomesZh: [
      '定量刻画储层物性、有效容积与盖层封闭裕度',
      '以高重复性 4D 成像与微震台网持续追踪 CO₂ 羽流运移',
      '形成符合监管核查口径的 MRV 全链路可追溯台账'
    ],
    envelopeZh: '浅水陆架至深水盆地 · 覆盖勘探至闭库监测',
    capabilityIds: [
      'marine-seismic-acquisition',
      'time-lapse-seismic',
      'reservoir-characterization',
      'petrophysics-well-testing',
      'ccs-well-engineering',
      'passive-seismic-monitoring',
      'reservoir-geomechanics',
      'distributed-fiber-sensing',
      'ccs-mrv-data-assurance'
    ],
    deepLink: { labelZh: '深入储层与封存专题', href: 'capabilities/topics/subsurface-reservoir-evaluation/' }
  },
  {
    id: 'offshore-wind',
    index: '02',
    titleZh: '海上风电与海洋新能源',
    subtitleZh: '场址比选、基础岩土与海缆路由一体化',
    challengeZh: '物探、岩土、气象与环评若分段外包，容易产生地层解释脱节、设计冗余偏高及施工期遇浅层气/孤石停工。',
    approachZh: '以单一工程地层模型（Ground Model）统筹多波束、浅剖、CPTu 与循环三轴试验，同步输出风机基础、升压站与海缆埋设设计输入。',
    outcomesZh: [
      '识别浅层气、古河道、活动沙波与未爆物等高危地质体',
      '缩短海上调查与 FEED 设计之间的解释迭代周期',
      '为单桩/导管架/浮式锚固及海缆埋深提供量化土性参数'
    ],
    envelopeZh: '近岸浅水至深水浮式风电 · 覆盖可研至运维',
    capabilityIds: [
      'marine-geophysics',
      'marine-geotechnics',
      'geotechnical-laboratory-testing',
      'ground-modeling',
      'foundation-anchor-engineering',
      'mooring-engineering',
      'floating-structures',
      'subsea-cable-engineering',
      'metocean-observation-analysis',
      'uxo-archaeology'
    ],
    deepLink: { labelZh: '深入场址调查专题', href: 'capabilities/topics/offshore-site-investigation/' }
  },
  {
    id: 'asset-integrity',
    index: '03',
    titleZh: '海洋工程与水下资产完整性',
    subtitleZh: '管缆路由、安装核验与在役风险闭环',
    challengeZh: '海底管线、电缆与平台长期暴露于冲刷、悬跨、拖锚与第三方扰动，低频人工巡检难以捕捉突发演化风险。',
    approachZh: '衔接工程前清障、施工声学定位与竣工核验，并在运维期融合无人巡检与分布式光纤传感，实现异常早发现、早定位、可分级处置。',
    outcomesZh: [
      '降低铺管/铺缆安装偏差、障碍碰撞与悬跨疲劳隐患',
      '实现公里级管缆应变、温度与第三方干扰米级定位预警',
      '形成历次周期巡检的定量冲刷与形变对比档案'
    ],
    envelopeZh: '近岸登陆段至深水干线 · 覆盖施工至延寿退役',
    capabilityIds: [
      'subsea-pipeline-engineering',
      'pipeline-route-engineering',
      'pipeline-installation',
      'subsea-integrity-engineering',
      'distributed-fiber-sensing',
      'acoustic-positioning',
      'autonomous-subsea-survey',
      'geospatial-change-detection',
      'marine-civil-engineering',
      'decommissioning-engineering'
    ],
    deepLink: { labelZh: '查看海工基础设施方向', href: 'focus-areas/offshore-infrastructure/' }
  },
  {
    id: 'ocean-tz',
    index: '04',
    titleZh: '海洋治理、生态与极浅水过渡带',
    subtitleZh: '岸海断带衔接、生态基线与噪声合规',
    challengeZh: '0–15 m 极浅水与潮间带受吃水、潮差和碎浪限制，常规调查船无法覆盖，常造成登陆路由与近岸生态基线盲区。',
    approachZh: '协同浅吃水/两栖作业、无人水面艇（USV）、水下声学核验与底栖生境采样，建立陆海坐标系与高程基准完全统一的数据成果。',
    outcomesZh: [
      '补齐滩涂、潟湖与近岸登陆段的连续地形与浅层地质空白',
      '支撑环评审批所需的底栖生境、水下噪声传播与减缓核验',
      '为海岸带规划、防灾与生态恢复提供可复测时序基线'
    ],
    envelopeZh: '潮间带至 0–15 m 极浅水 · 低扰动生态友好作业',
    capabilityIds: [
      'hydrographic-survey',
      'marine-geophysics',
      'marine-ecology',
      'ocean-coastal-modeling',
      'underwater-acoustics',
      'pam-bioacoustics',
      'noise-mitigation',
      'marine-environmental-assessment',
      'benthic-environmental-monitoring',
      'fisheries-socioeconomics'
    ],
    deepLink: { labelZh: '深入过渡带与浅水专题', href: 'capabilities/topics/transition-zone-survey/' }
  }
];

export const deliveryOfferings: DeliveryOffering[] = [
  {
    id: 'seismic-imaging',
    code: '01',
    titleZh: '地震采集与地下成像',
    subtitleZh: '高密度可重复采集与高精度速度建模',
    challengeZh: '复杂构造成像模糊、薄层与盖层断层难以分辨，以及 4D 重复采集信噪比不足导致羽流边界失真。',
    approachZh: '统筹宽方位/高密度 OBN、多缆拖缆、VSP 与井中光纤采集，配合全波形反演（FWI）、各向异性速度建模与 Q 偏移成像，直接服务储层评价与长期封存监测。',
    impactZh: '显著收敛深层构造不确定性，减少低价值井位与补采风险，支撑长期注入动态决策。',
    envelope: [
      { label: '适用水深', value: '浅水至 3,000 m+ 超深水' },
      { label: '采集模式', value: 'OBN / 拖缆 / VSP / DAS' },
      { label: '成像工艺', value: 'FWI / 各向异性 / Q 偏移' }
    ],
    methods: ['3D/4D 重复采集设计', '全波形反演（FWI）', '各向异性速度建模', '羽流差异体解释'],
    deliverablesZh: [
      '经过严格质控的 3D/4D 地震数据体与导航成果',
      '各向异性速度模型与岩石物理标定剖面',
      'CO₂ 羽流运移图件与盖层封闭性风险评估报告'
    ],
    formatsZh: 'SEG-Y Rev 2 · P1/90 · SPS · 解释工程包（遵循 IOGP 数据交换规范）',
    capabilityLinks: [
      { id: 'marine-seismic-acquisition', labelZh: '海上地震采集' },
      { id: 'time-lapse-seismic', labelZh: '4D 时移地震' },
      { id: 'reservoir-characterization', labelZh: '储层与封存体表征' },
      { id: 'passive-seismic-monitoring', labelZh: '微震与被动地震监测' }
    ]
  },
  {
    id: 'shallow-tz',
    code: '02',
    titleZh: '极浅水与海陆过渡带调查',
    subtitleZh: '消除潮间带与近岸登陆段的测量断带',
    challengeZh: '海缆登陆、近岸管线与滩涂能源岛位于极浅水区，传统大船进不去、陆地测绘够不着，拼接误差极易引发施工返工。',
    approachZh: '部署浅吃水测量平台与两栖作业组合，在同一大地基准与垂直深度基准下连续执行多波束、侧扫、浅剖与近岸高分辨地球物理采集。',
    impactZh: '一次作业实现陆海无缝成图，提前暴露浅层障碍、软弱淤泥与冲刷带，稳控登陆段工程工期。',
    envelope: [
      { label: '作业水深', value: '潮间带至 0–15 m 极浅水' },
      { label: '平面网格', value: '典型 0.25–1.0 m 全覆盖' },
      { label: '基准控制', value: '陆海统一大地与潮位基准' }
    ],
    methods: ['浅吃水连续多波束', '双频侧扫障碍排查', '近岸浅层剖面拼接', '潮位与姿态实时改正'],
    deliverablesZh: [
      '陆海无缝衔接的高密度水深地形数字模型（DTM）',
      '近岸地质灾害、残骸与古河道分布专题图',
      '登陆路由比选与施工通航窗口约束评估'
    ],
    formatsZh: 'GeoTIFF · BAG · S-57 · AutoCAD DXF · GPKG（对齐 IHO S-44 精度分级）',
    capabilityLinks: [
      { id: 'hydrographic-survey', labelZh: '水深地形测绘' },
      { id: 'marine-geophysics', labelZh: '海洋工程地球物理' },
      { id: 'uxo-archaeology', labelZh: '未爆物与水下考古排查' },
      { id: 'ocean-coastal-modeling', labelZh: '水动力与泥沙模拟' }
    ]
  },
  {
    id: 'marine-robotics',
    code: '03',
    titleZh: '海洋机器人协同作业',
    subtitleZh: 'USV、ROV 与 AUV 的低碳高效巡检',
    challengeZh: '传统大型母船执行常规测绘和周期性管缆巡检时，燃油消耗、碳排放、日费与人员出海安全暴露偏高。',
    approachZh: '按任务半径与水深组合无人水面艇（USV）远程测深、观测级 ROV 浅水核查与 AUV 自主近底地球物理扫描，大幅压降人工现场作业时长。',
    impactZh: '在保障数据密度与可重复性的前提下，降低海上 HSE 风险暴露与全周期碳排放强度。',
    envelope: [
      { label: 'USV 任务', value: '测深、环境监测与数据中继' },
      { label: '观测级 ROV', value: '浅水及结构目视核查（≤100 m）' },
      { label: 'AUV 自主任务', value: '近底高分辨重复扫测' }
    ],
    methods: ['远程岸基协同测深', '结构物视频与点云核查', 'AUV 定线自主巡航', '多期地形变化差分'],
    deliverablesZh: [
      '无人艇多波束水深成果与实时质控日志',
      '带位置/时间戳索引的水下资产缺陷目视台账',
      '两期或多期海床冲刷、沙波迁移差分专题图'
    ],
    formatsZh: 'GeoTIFF · LAS/LAZ 点云 · 带元数据视频索引 · GIS 缺陷数据库',
    capabilityLinks: [
      { id: 'autonomous-subsea-survey', labelZh: '自主水下机器人调查' },
      { id: 'hydrographic-survey', labelZh: '水深地形测绘' },
      { id: 'subsea-integrity-engineering', labelZh: '水下完整性工程' },
      { id: 'geospatial-change-detection', labelZh: '空间变化监测' }
    ]
  },
  {
    id: 'geotech-cpt',
    code: '04',
    titleZh: '岩土工程勘察与原位 CPTu',
    subtitleZh: '把间接声学反射标定为可设计土体参数',
    challengeZh: '仅靠地球物理剖面无法确定桩基极限承载力、贯入拒锤风险与海缆犁沟阻力，容易导致基础设计过度保守或施工卡顿。',
    approachZh: '统筹海床式与井下式静力触探（CPTu）、钻探取样与高级循环室内试验，并与物探剖面在统一坐标体系中联合标定，输出一体化工程地层模型。',
    impactZh: '直接降低桩基钢材冗余与施工沉桩/开沟风险，让 FEED 阶段基础方案一次收敛。',
    envelope: [
      { label: '原位测试', value: '海床式与井下式 CPTu' },
      { label: '采样密度', value: '典型垂向间距 2 cm' },
      { label: '室内试验', value: '常规分类 + 循环三轴 / DSS' }
    ],
    methods: ['原位 CPTu 与孔压消散', '海上钻探与原状取样', '循环载荷室内土工试验', '物探-岩土联合建模'],
    deliverablesZh: [
      'CPTu 锥尖阻力、侧摩阻与孔压连续剖面曲线',
      '钻孔柱状图、土性分类（SBT）与设计参数建议表',
      '地质-地球物理-岩土一体化 3D 工程地层模型'
    ],
    formatsZh: 'AGS 4.x · GEF · CSV/Excel 设计表 · 三维地层模型包（对齐 ISO 19901-8）',
    capabilityLinks: [
      { id: 'marine-geotechnics', labelZh: '海洋原位岩土勘察' },
      { id: 'geotechnical-laboratory-testing', labelZh: '高级岩土室内试验' },
      { id: 'ground-modeling', labelZh: '一体化工程地层建模' },
      { id: 'foundation-anchor-engineering', labelZh: '基础与锚固工程' }
    ]
  },
  {
    id: 'env-dfos',
    code: '05',
    titleZh: '综合海床环境调查与光纤感知',
    subtitleZh: '从基线调查到 7×24 资产完整性连续监测',
    challengeZh: '静态基线报告无法预警运行期突发事件；海底管缆泄漏、拖锚刮碰、注采井窜流与海床滑坡需要连续、低维护的实时感知。',
    approachZh: '将水文气象、底栖生态、MBES/SSS/SBP 浅表探测与分布式光纤传感（DAS/DTS/DTSS）集成在同一框架下，打通一次性调查与长周期在线监测。',
    impactZh: '以单根光缆实现几十公里级的连续监听与热/应变预警，把事后应急转为事前介入。',
    envelope: [
      { label: '传感维度', value: '声学 / 温度 / 应变多物理场' },
      { label: '空间分辨率', value: '典型 1–2 m 连续采样' },
      { label: '监测覆盖', value: '全水域 · 离线基线至 7×24 在线' }
    ],
    methods: ['MBES / SSS / SBP 联测', '底栖生态与 PAM 基线', 'DAS / DTS / DTSS 联合解调', '异常事件模式识别'],
    deliverablesZh: [
      '海床地貌、障碍、生态与水下声学综合基线报告',
      '光纤时空瀑布图与振动/温度/应变基线曲线',
      '泄漏、形变与第三方机械干扰分级预警简报'
    ],
    formatsZh: 'HDF5 / SEG-Y（传感时序）· GeoTIFF · GPKG · MRV 证据归档包',
    capabilityLinks: [
      { id: 'distributed-fiber-sensing', labelZh: '分布式光纤传感' },
      { id: 'marine-environmental-assessment', labelZh: '海洋环境影响评估' },
      { id: 'benthic-environmental-monitoring', labelZh: '底栖环境长期监测' },
      { id: 'ccs-mrv-data-assurance', labelZh: 'CCS MRV 数据确证' }
    ]
  }
];

export const lifecycleStages: LifecycleStageItem[] = [
  {
    id: 'screening',
    code: '01',
    labelZh: '选址筛查',
    gateZh: '排除不可行区域',
    focusZh: '桌面汇总区域水深、海况、航道、既有障碍与生态红线，锁定优先候选区。',
    outputsZh: ['区域约束与排除专题图', '关键地质与环境风险初筛清单', '补测范围与数据缺口建议'],
    standardRef: '公开底图与历史资料交叉核验',
    matchStages: ['screening']
  },
  {
    id: 'feasibility',
    code: '02',
    labelZh: '可行性研究',
    gateZh: '确认技术与经济边界',
    focusZh: '开展初步物探、气象观测与储层/盖层评价，量化施工窗口与主要不确定性。',
    outputsZh: ['初步场地调查与评估报告', '候选路由与基础方案比选依据', '风险登记册与成本敏感性输入'],
    standardRef: 'IOGP 428 / 483 风险导向调查思路',
    matchStages: ['feasibility']
  },
  {
    id: 'feed',
    code: '03',
    labelZh: 'Pre-FEED / FEED',
    gateZh: '锁定工程设计输入',
    focusZh: '完成加密测绘、CPTu 原位测试与循环室内试验，形成一体化工程地层模型。',
    outputsZh: ['工程地质与岩土设计基准包', '海缆/管线路由与埋深设计参数', '监测网络与多专业接口矩阵'],
    standardRef: 'ISO 19901-8 / DNV-RP-E307',
    matchStages: ['pre-feed', 'feed']
  },
  {
    id: 'construction',
    code: '04',
    labelZh: '施工安装',
    gateZh: '严控偏差与作业安全',
    focusZh: '执行施工精密定位、清障复核、水下噪声监测与铺设轨迹/埋深实时核验。',
    outputsZh: ['施工定位与水下声场核验报告', '安装偏差与回填埋深检查记录', '竣工（As-built）测绘图包'],
    standardRef: 'IHO S-44 测绘分级与停检点控制',
    matchStages: ['construction']
  },
  {
    id: 'operations',
    code: '05',
    labelZh: '运维监测',
    gateZh: '保障在役安全裕度',
    focusZh: '开展周期性无人巡检、海床冲刷对比、DFOS 连续监测及 4D 羽流追踪。',
    outputsZh: ['资产完整性状态与趋势报告', '羽流运移 / 管缆异常预警简报', '基于风险的复检与维护建议'],
    standardRef: '校准可追溯与长周期趋势审计',
    matchStages: ['operations', 'monitoring']
  },
  {
    id: 'closure',
    code: '06',
    labelZh: '退役与闭库',
    gateZh: '核验达标并归档移交',
    focusZh: '执行终验清障扫测、底栖生态恢复对比，完成封存长期责任核验与数字移交。',
    outputsZh: ['终验清障与生态恢复核验报告', '关闭风险登记册与 MRV 档案', '可审计数据移交清单'],
    standardRef: '监管关闭标准与长期档案保全',
    matchStages: ['closure']
  }
];

export const deliverableProofs: DeliverableProofItem[] = [
  {
    id: 'bathymetry-3d',
    code: 'MBES',
    titleZh: '三维多波束水深地形图',
    applicationZh: '路由选线 · 坡度分析 · 冲刷对比',
    specZh: '全覆盖测深网格 0.25–1 m，配合潮位与声速剖面改正',
    outcomeZh: '量化海床微地貌与挖填/抛石量，避免路由坡度突变',
    formatZh: 'GeoTIFF / BAG',
    capabilityId: 'hydrographic-survey',
    capabilityLabelZh: '水深地形测绘'
  },
  {
    id: 'obstacle-sss',
    code: 'SSS',
    titleZh: '侧扫声呐障碍与残骸图',
    applicationZh: '清障排查 · 铺缆避让 · 施工防撞',
    specZh: '双频侧扫典型分辨率 0.1–0.3 m，高重叠率镶嵌成图',
    outcomeZh: '准确标注礁石、拖痕、沉物与孤立障碍物及声影高度',
    formatZh: 'GeoTIFF / GIS 障碍库',
    capabilityId: 'marine-geophysics',
    capabilityLabelZh: '海洋工程地球物理'
  },
  {
    id: 'sub-bottom-sbp',
    code: 'SBP',
    titleZh: '浅地层声学剖面',
    applicationZh: '浅层气识别 · 埋设风险 · 古河道追踪',
    specZh: '穿透深度约 20–50 m，垂向分辨率约 0.1–0.5 m',
    outcomeZh: '提前揭示浅层气囊、软弱淤泥夹层与不均匀地层界面',
    formatZh: 'SEG-Y / 解释层位图',
    capabilityId: 'marine-geophysics',
    capabilityLabelZh: '海洋工程地球物理'
  },
  {
    id: 'hr-seismic',
    code: 'HRS',
    titleZh: '高分辨率地震成像剖面',
    applicationZh: '深层构造 · 断层风险 · 桩基持力层',
    specZh: '典型主频 30–120 Hz，垂向分辨率约 1–5 m',
    outcomeZh: '刻画断层走向与中浅部地层连续性，支撑井位与桩型比选',
    formatZh: 'SEG-Y / 地层格架',
    capabilityId: 'marine-seismic-acquisition',
    capabilityLabelZh: '海上地震采集'
  },
  {
    id: 'cpt-profile',
    code: 'CPTu',
    titleZh: '原位 CPTu 多轨工程剖面',
    applicationZh: '土性分层 · 桩端承载力 · 液化评估',
    specZh: '2 cm 间距同步采集锥阻 qc、侧摩阻 fs 与孔压 u2',
    outcomeZh: '直接标定地层力学参数、估算沉降与犁沟贯入阻力',
    formatZh: 'AGS 4.x / 设计参数表',
    capabilityId: 'marine-geotechnics',
    capabilityLabelZh: '海洋原位岩土勘察'
  },
  {
    id: 'dfos-monitoring',
    code: 'DFOS',
    titleZh: '光纤时空瀑布监测图',
    applicationZh: '泄漏预警 · 应变监测 · 第三方干扰',
    specZh: 'DAS/DTS/DTSS 联合解调，典型空间分辨率 1–2 m',
    outcomeZh: '实现公里级管缆与注入井连续在线监听与米级事件定位',
    formatZh: 'HDF5 / 告警事件流',
    capabilityId: 'distributed-fiber-sensing',
    capabilityLabelZh: '分布式光纤传感'
  }
];
