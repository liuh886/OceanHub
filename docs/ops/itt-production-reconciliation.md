# ITT 生产导入前对账（只读）

生产库的旧 ITT 记录（历史快照）与 ITTer 新流水线导出的 15 条内部标案存在编号复用、拆分/合并语义变化。
在人工决策与审核前，**不要直接批量导入生产**。

## 命令

```powershell
cd D:\Documents\GitHub\OceanHub
node scripts/reconcile-itt-export.mjs `
  --live .private/itt-20261213/release-live.json `
  --export ..\ITTer\data\exports\oceanhub_package.json `
  --out .private\itt-20261222\reconciliation.md
```

- 输入：只读的 JSON 快照（旧生产导出副本）与 ITTer 导出包 `data/exports/oceanhub_package.json`。
- 输出：只写入 `.private/` 下的 Markdown 报告（gitignored），不修改生产库、导出包或任何业务原件。
- 分类：同编号（标题相近 / 表述差异大）、仅导出包有（新编号）、仅生产库有（疑似拆分旧编号）；并给出同国标题候选供人工参考。
- 脚本不自动合并语义、不分配新编号、不删除历史记录；标题相似度仅作辅助。

## 人工决策顺序

1. 对照旧核对记录确认每张项目卡在生产库的拆分/合并关系（特别是同一项目卡的物探/岩土拆分与多卡合并）。
2. 对同编号记录逐条决定：沿用旧编号更新、给新记录分配未占用编号、或保留旧记录并归档。
3. 对仅生产库有的记录决定合并、归档或保留；对仅导出包有的新编号确认是否与旧记录重复。
4. 决策后再通过既有 `oceanhub-data` / `om_import_delta` 做 dry-run 预检，逐条审核字段差异，提交后由管理员审核为 `internal / reviewed`。
5. 导入后重新核对地图/列表条数、状态与来源链接，避免把 `pending_review` 记录暴露给普通账号。

本机已生成旧快照对账报告：`.private/itt-20261222/reconciliation.md`。

## 本次执行结果（2026-12-22）

- 将 ITTer 台账中 10 条同编号记录的 `opportunity_id` 绑定到生产现有 ID（避免 `om_import_delta` 的编号/ID 绑定冲突）。
- 对需要保留的已确认项目状态（`closed` 与截止日）同步回 ITTer 台账，而不是让新导出清空生产已审核值。
- 生产预检（`om_import_delta` dry-run，rollback）：**5 新增 / 10 更新 / 0 冲突 / 0 错误**。
- 生产提交并审核：**15 条 `reviewed / internal`**；旧拆分重复记录 1 条标记为 `rejected / internal`（保留行与审计，管理员可恢复）。
- 后续 ITTer 导出继续保留同编号 `opportunity_id` 绑定，防止再次绑定冲突。
