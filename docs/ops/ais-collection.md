# OceanHub AIS 定时采集（GitHub Actions）

> **2026-12-23 状态：自动采集已暂停。** VesselFinder 公开页面/未授权公共接口的 Terms of Use（第 5.2、5.3、7.4、8、9 条）禁止系统性采集、归档或构建数据集，也禁止未经书面许可的再分发或公开显示。当前工作流已移除定时触发，并增加 `OCEANHUB_AIS_COLLECT_ENABLED=true` 仓库变量门禁；在接入**有明确授权 API/数据许可**的 AIS 来源并更新采集 adapter 前，不要设置该变量或手动运行采集。既有内部快照仅保留作历史审计与内部研究，不公开任何船位点位；公开船位功能保持关闭。详见 [`docs/prd/convergence-license-and-ownership.md`](../prd/convergence-license-and-ownership.md)。
>
> **合法的独立开放 AIS 试点已另行启用**：Fintraffic Digitraffic（芬兰水域公开 AIS，CC BY 4.0）通过 `scripts/ais_opendata.py` + `.github/workflows/ais-opendata-collect.yml` 持续写入私有历史库（`ais/opendata_tracking.sqlite`），不触碰 VesselFinder 数据、不接入公开船位；范围、署名与边界见 [`docs/ops/ais-opendata-collection.md`](ais-opendata-collection.md)。

`OceanHub` 是 **public 仓库**，而 AIS 船位 mini DB 与 `225_Strategy` 知识库属于**完全对内**情报，绝不能提交到本仓库或上传到公共 Actions artifact。因此定时工作流 `Scheduled AIS fleet collection` 设计为：

- 公开仓库只保存工作流代码（`.github/workflows/ais-collect.yml`）与采集脚本（`scripts/ais_tracker.py`）。
- 每次运行从 Actions Secrets 读取私有数据仓库的专用读写 Token，知识库快照与 AIS 数据均存放在该私有数据仓库。
- 采集结果（SQLite、近 30 天轨迹、内部地图 bundle）只写回**私有数据仓库**；工作流结束后清理 runner 上的临时 `.private/` 与 `.private-data/`。
- 未配置 Secrets 时工作流会在配置检查步骤输出 notice 并安全退出，不会失败告警。

## 启用前的一次性配置

1. 私有数据仓库：`liuh886/OceanHub-intel-data`（已创建，**private**），目录结构：
   ```text
   ais/fleet_tracking.sqlite
   ais/fleet_tracks_30d.json
   ais/oceanhub_map_layers.json   # Vault 225_Strategy 知识库快照；随 KB 更新手动提交
   ais/search_hints.json          # 可选私有船名检索别名（不在公开源码中硬编码）
   itt-extraction/intel-map-bundle.json
   ```
   KB JSON 约 95 KB，超过 GitHub Secret 值大小限制，因此存放在私有数据仓库而不是 Secret。
2. 生成专用 SSH deploy key（仅该私有数据仓 `Contents: Read and write`），公钥添加到私有数据仓 Deploy keys，私钥保存为 `OceanHub` 仓库 Secret：`OCEANHUB_AIS_DATA_SSH_KEY`。
   - 当前已配置 `OCEANHUB_AIS_DATA_SSH_KEY`（write deploy key，仅限私有数据仓）；早期临时 Token 不再用于工作流。
3. 在 `OceanHub` 仓库 Settings → Secrets and variables → Actions 添加：
   - `OCEANHUB_AIS_DATA_REPO`：私有数据仓库 `owner/repo`（当前 `liuh886/OceanHub-intel-data`）
   - `OCEANHUB_AIS_DATA_SSH_KEY`：上一步 deploy key 私钥
   - 无需为知识库快照配置 Secret（存放在私有数据仓 `ais/oceanhub_map_layers.json`）。
4. **恢复采集前必须先完成授权来源替换**：把 `scripts/ais_tracker.py` 的采集 adapter 切换到有明确许可的 API/数据源，并在仓库或私有运维文档保存许可依据；之后才在 `OceanHub` 仓库 Settings → Secrets and variables → Actions → Variables 设置 `OCEANHUB_AIS_COLLECT_ENABLED=true`。只有显式设置该变量后，手动 `Run workflow` 才会执行采集；当前定时 cron 已移除，待授权来源稳定后再评估恢复。
   - 历史配置沿用 `OCEANHUB_AIS_DATA_REPO` 与 `OCEANHUB_AIS_DATA_SSH_KEY`（write deploy key，仅限私有数据仓）；旧 Token 已删除。
   - 旧版每 12 小时采集逻辑仅见 Git 历史，不再运行；`docs/prd/convergence-license-and-ownership.md` 记录暂停原因。

5. 历史快照：2026-12-22 手动触发成功（Actions run `50864394929`），私有仓 `liuh886/OceanHub-intel-data` 保存了 SQLite、近 30 天轨迹与 intel bundle；更新知识库快照时，把新的 `oceanhub_map_layers.json` 提交到私有数据仓库 `ais/oceanhub_map_layers.json`（此操作不触发 AIS 采集）。

## 运行流程与边界

1. `sync-kb` 读取私有数据仓库中的知识库快照 `ais/oceanhub_map_layers.json` 刷新 watchlist（历史 37 艘目标船）；
2. 从私有数据仓库恢复 SQLite（首次为空）；
3. `collect`（仅在授权来源 adapter 与 `OCEANHUB_AIS_COLLECT_ENABLED=true` 就绪后）获取目标船当前位 + 近约 24h 轨迹，按唯一键幂等落库；
4. `export` 导出最近 30 天轨迹（AIS 中断 >12h 断段，>28 天未更新派生 `activity_status=suspected_standby`），同时刷新 `intel-map-bundle.json`；
5. 用 SQLite backup 写入私有数据仓库并提交/推送变更。

## 风险与备选

- **许可风险（当前阻断）**：VesselFinder Terms of Use 明确禁止系统性采集、归档/构建数据集以及未经书面许可的再分发或公开显示；当前 `scripts/ais_tracker.py` 的旧公开源 adapter 不得再运行。
- 授权替代：接入付费/书面授权的 AIS API 或明确允许研究性留存与再分发范围的公共数据源；在取得许可前，公开船位视图与比较模式保持关闭，内部快照不导出到公开 repo/build/artifact。
- GitHub-hosted runner 的公网 IP 可能被数据源限流；授权来源应提供稳定 API key/配额与错误处理，不要把密钥或私有数据仓库内容写入日志、issue、PR 或 artifact。
- 现有 30 天窗口由历史累积而来，替换授权来源后需重新核验字段、时间戳、断段与质量标记，并通过 `test:intel-map` 合成回归；历史数据保留策略按新许可范围重新评估。
- 工作流调用 `ais_tracker.py` 时使用 `--quiet`，不逐船打印船名、IMO/MMSI、坐标或检索候选；船名检索别名存于私有仓 `ais/search_hints.json`，不在公开源码中硬编码。
