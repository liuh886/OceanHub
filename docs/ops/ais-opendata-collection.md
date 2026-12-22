# OceanHub 授权开放 AIS 历史积累试点（Fintraffic Digitraffic）

状态：2026-12-23 建立  
脚本：`scripts/ais_opendata.py`  
测试：`tests/test_ais_opendata.py`（9 项离线单元测试）  
工作流：`.github/workflows/ais-opendata-collect.yml`（每日 UTC 03:15 / 15:15 + 手动触发）

## 目的与许可

在原 VesselFinder 观察名单采集因条款限制暂停后，为满足“合法获准留存的船位历史持续积累”，新增独立开放数据 pilot：

- **来源**：Fintraffic Digitraffic 公开 AIS API（芬兰水域）
  - `https://meri.digitraffic.fi/api/ais/v1/locations`
  - `https://meri.digitraffic.fi/api/ais/v1/vessels`
- **许可**：Fintraffic 开放数据采用 **Creative Commons Attribution 4.0（CC BY 4.0）**，允许再分发、修改与商业使用，须保留署名与许可链接。
  - 条款页：`https://www.digitraffic.fi/en/terms-of-service/`
  - 代码/导出中统一记录：`Source: Fintraffic / digitraffic.fi, license CC BY 4.0`
- 与暂停的 `scripts/ais_tracker.py`（VesselFinder watchlist）**完全隔离**：不读取 VesselFinder 数据、不向内部 `fleet_tracking.sqlite` 写点、不更改现有内部地图图层。

## 采集范围与筛选

- 仅采集公开 Digitraffic 元数据中名称匹配海洋调查/水下支持关键词的船舶：`survey|subsea|seismic|research|explorer|offshore|geophys*|geotech*|hydrograph*`；另支持私有 `ais/opendata_extra_watchlist.json` 人工补充名单（可选，不存入公开仓库）。
- 2026-12-23 首次本地快照（951 个在线 AIS 目标）按该规则筛出 **5 艘**候选船；随后 GitHub Actions 工作流运行 `51163717357` 成功（在线目标 961，筛选 5 艘），私有数据仓提交 `54dfc81` 新增 `ais/opendata_tracking.sqlite`（5 艘 / 5 个位置 / 1 次运行记录）与 `ais/opendata_tracks_30d.json`，许可与署名元数据完整。不把船名/MMSI/坐标写入公开仓库或公开日志。
- 存储：私有数据仓 `liuh886/OceanHub-intel-data` 下：
  - `ais/opendata_tracking.sqlite`（`opendata_vessels`、`opendata_positions`、`opendata_runs`）
  - `ais/opendata_tracks_30d.json`（30 天导出，含许可、署名、来源链接、船舶元数据、点位与按 12h 缺口断开的分段）
  - 可选 `ais/opendata_extra_watchlist.json`
- 位置数据校验：MMSI 9 位、经纬度范围且不取 0,0、`timestampExternal` 必须有效；按 `(mmsi, observed_at, lat, lon)` 幂等去重，重复采集不增加点；保留 `source_provider=digitraffic_ais`、`source_url`、`license=CC BY 4.0`、`attribution` 字段。

## 命令

```powershell
python -m unittest discover -s tests -p "test_ais_opendata.py" -v
python -B scripts/ais_opendata.py collect --db .private/ais/opendata_tracking.sqlite
python -B scripts/ais_opendata.py export --db .private/ais/opendata_tracking.sqlite --export-json .private/ais/opendata_tracks_30d.json --days 30
```

工作流复用现有私有数据仓 SSH deploy key（`OCEANHUB_AIS_DATA_REPO` / `OCEANHUB_AIS_DATA_SSH_KEY`）；未配置时安全跳过。`ci.yml` 已运行全部 Python AIS 离线测试（`test_ais_tracker.py` 12 项 + `test_ais_opendata.py` 9 项）。

## 边界与后续

- 本试点先只写私有历史库，不接入公开船位视图/比较模式，不改变公开 `/market/` 或内部情报地图图层；避免在数据质量与展示规则未验收前扩大产品边界。
- 由于许可允许再分发，后续如启用公开船位，须在界面展示 `Source: Fintraffic / digitraffic.fi, license CC BY 4.0` 及条款链接、明确“仅芬兰水域公开 AIS、非全球/实时完整船队”，并继续将无许可来源（VesselFinder）排除在公开范围之外。
- 覆盖范围仅芬兰水域；全球关注船队仍需接入商业/书面授权的 AIS API 后再恢复相应来源采集。详见 `docs/prd/convergence-license-and-ownership.md`。
