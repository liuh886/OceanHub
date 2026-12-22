# OceanHub AIS 定时采集（GitHub Actions）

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
4. 保存后可在 Actions 页面手动 `Run workflow` 验证一次；成功后保持默认 cron：

   ```yaml
   schedule:
     - cron: '30 1,13 * * *'   # 每日 2 次（UTC 01:30 / 13:30）
   ```

5. `ais-collect.yml` 已合并到 main（PR #54），并于 2026-12-22 手动触发成功（Actions run `50864394929`）：私有仓 `liuh886/OceanHub-intel-data` 新增 AIS 快照提交 `216047a`（SQLite、近 30 天轨迹、intel bundle 已更新）。后续定时运行会自动沿用主分支工作流；更新知识库快照时，把新的 `oceanhub_map_layers.json` 提交到私有数据仓库 `ais/oceanhub_map_layers.json`，下次采集即生效。

   公开船舶页面每次只返回约最近 24 小时轨迹，12 小时采集一次可保持轨迹连续，并让前端 30 天窗口逐步积累。

## 运行流程与边界

1. `sync-kb` 读取私有数据仓库中的知识库快照 `ais/oceanhub_map_layers.json` 刷新 watchlist（37 艘目标船）；
2. 从私有数据仓库恢复 SQLite（首次为空）；
3. `collect` 公开源获取 37 艘船当前位 + 近约 24h 轨迹，按唯一键幂等落库；
4. `export` 导出最近 30 天轨迹（AIS 中断 >12h 断段，>28 天未更新派生 `activity_status=suspected_standby`），同时刷新 `intel-map-bundle.json`；
5. 用 SQLite backup 写入私有数据仓库并提交/推送变更。

## 风险与备选

- GitHub-hosted runner 的公网 IP 可能被公开船舶站点限流或拦截；若发生，日志会显示抓取失败，可改用自托管 runner 或替换 `scripts/ais_tracker.py` 的采集 adapter 为付费 AIS 历史 API。
- 公开源只能回传近 24 小时轨迹，不具备 30 天历史回放；当前 30 天窗口依靠持续累积，历史精确回放需接入商业 AIS 提供方。
- 不要把 deploy key 私钥或私有数据仓库内容写入 issue、PR 或日志。
- 工作流调用 `ais_tracker.py` 时使用 `--quiet`，不逐船打印船名、IMO/MMSI、坐标或检索候选；船名检索别名存于私有仓 `ais/search_hints.json`，不在公开源码中硬编码。
