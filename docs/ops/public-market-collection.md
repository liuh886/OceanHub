# OceanHub 公开市场草案自动采集（Federal Register）

状态：2026-12-23 启用  
工作流：`.github/workflows/market-collect.yml`  
脚本：`scripts/federal-register-market-events.mjs`  
测试：`scripts/test-federal-register-events.mjs`（`npm run test:federal-register`）

## 目的与边界

- 持续从美国联邦公报（Federal Register）官方 API 发现与海洋能源、海洋地球物理调查相关的公开文档，形成**待编辑审核的内部草案**，解决“历史市场事件错过即难补齐”的问题。
- 仅使用公开 API（`https://api.federalregister.gov/api/v1/documents.json`），不携带任何密钥，不访问内部数据。
- **绝不自动发布**：脚本输出仅写入私有数据仓库 `market/`，保持待编辑审核状态；公开可见仍须由管理员通过 service-role RPC 完成许可批准（`om_set_market_event_license(..., approved)`）与编辑审核发布（`om_review_market_event(..., reviewed, public)`）。
- 许可依据：联邦公报刊载的美国联邦政府作品属公有领域（17 U.S.C. §105）；草案仅保存官方元数据与待编辑标题摘要，正式公开摘要由编辑改写。

## 采集范围

脚本当前查询两个官方来源并做关键词过滤：

1. **BOEM**（`ocean-energy-management-bureau`）：保留租赁销售、拟议销售公告、地球物理/岩土调查、海上风电、油气/矿产、外大陆架、地灾、环境影响等相关文档；剔除信息收集/Paperwork Reduction 类通知。
2. **NOAA/NMFS**（`national-oceanic-and-atmospheric-administration` + 搜索词 `marine geophysical survey`）：保留标题/摘要同时涉及海洋地球物理调查与海洋哺乳动物附带授权的通知、拟议规则等。

默认回看 120 天；`--since`、`--as-of`、`--max` 可调整。草案字段与 `om_write_market_event` 载荷对齐，但区域、国家、坐标精度、关联专题与中文摘要明确留作编辑复核，**不猜测地理坐标**。

## 去重与私有仓库结构

- 使用官方文档号（`document_number`）作为 `source_event_ref` 幂等键。
- 私人数据仓 `liuh886/OceanHub-intel-data`：
  - `market/federal_register_seen.json`：已生成过草案的文档号集合（只记录实际输出的草案，受 `--max` 截断而未输出的条目下次仍可重试）。
  - `market/federal_register_drafts_<UTC timestamp>.json`：每次新草案批次。
  - `market/federal_register_drafts_latest.json`：最近一批新草案。
- 复用现有私有数据仓 SSH deploy key（`OCEANHUB_AIS_DATA_REPO` / `OCEANHUB_AIS_DATA_SSH_KEY`），不新增权限范围；工作流日志仅输出计数，不输出草案正文；来源文档本身为公开信息。

## 编辑审核流程

1. 从私有仓 `market/federal_register_drafts_latest.json` 取新草案，逐条核对官方页面与文号。
2. 为每条编辑补齐：准确的发生日期/精度、地区名称、国家代码、事件中文摘要、关联公开专题 ID；不编造坐标，需要区域级时保持 `geometry_precision=region` 且 `lat/lon=null`。
3. 通过 service-role 调用 `om_write_market_event`（若同一 `source_key`/`source_event_ref` 已存在会重置为待审核草案，需重新走审批），再调用 `om_set_market_event_license(approved, 许可说明)` 与 `om_review_market_event(reviewed, public)`。
4. 发布后验证匿名 `om_public_market_events` 与 `/market/` 页面可见；撤回使用 `om_withdraw_market_event` 即时隐藏。
5. 已在生产发布的历史批次（2026-12-23）：首发 5 条（BOEM 3 条、NMFS 2 条）+ 自动草案批次审核发布 3 条（DOI/BSEE/BOEM 1 条、NMFS 2 条），累计 8 条，全部 region 粒度无坐标；自动批次另有 1 条 OCS 租赁法规引用更正文档由编辑决定不发布并记入 seen。记录见 `docs/prd/convergence-license-and-ownership.md`。
6. 自动采集工作流已实测成功（`market-collect.yml` 手动触发）：私有数据仓新增 `market/federal_register_drafts_20261222T191014Z.json`、`federal_register_drafts_latest.json` 与更新后的 `federal_register_seen.json`（9 个文档号）。

## 本地运行与测试

```powershell
npm run test:federal-register
node scripts/federal-register-market-events.mjs --out .private/market/federal_register_drafts.json --seen-file .private/market/federal_register_seen.json --as-of 2026-12-23 --since 2026-09-01
```

工作流在 UTC 02:30 / 14:30 各运行一次（`workflow_dispatch` 可手动触发）；未配置私有数据仓 secrets 时安全跳过。
