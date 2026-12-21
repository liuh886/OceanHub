#!/usr/bin/env node
/**
 * Read-only reconciliation between a production ITT snapshot and an ITTer
 * OceanHub export (`data/exports/oceanhub_package.json`).
 *
 * It never writes to Supabase, never alters the export, and never guesses an
 * automatic merge. It reports same-ref collisions, new-only refs, live-only
 * refs and same-country title-similarity candidates for manual decision.
 *
 * Usage:
 *   node scripts/reconcile-itt-export.mjs \
 *     --live .private/itt-20261213/release-live.json \
 *     --export ../ITTer/data/exports/oceanhub_package.json \
 *     --out .private/itt-20261222/reconciliation.md
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

function parseArgs(argv) {
  const args = { live: null, export: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--live') args.live = argv[++i];
    else if (key === '--export') args.export = argv[++i];
    else if (key === '--out') args.out = argv[++i];
    else if (key === '--help' || key === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${key}`);
  }
  if (!args.help && (!args.live || !args.export || !args.out)) {
    throw new Error('Required: --live <snapshot.json> --export <oceanhub_package.json> --out <report.md>');
  }
  return args;
}

function readJson(filePath) {
  if (!existsSync(filePath)) throw new Error(`File not found: ${filePath}`);
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function liveRows(raw) {
  const rows = Array.isArray(raw)
    ? raw
    : Array.isArray(raw.records)
      ? raw.records
      : Array.isArray(raw.opportunities)
        ? raw.opportunities
        : null;
  if (!rows) throw new Error('Live snapshot must be an array or contain records/opportunities.');
  return rows.map((row) => ({
    ref: String(row.public_ref ?? row.publicRef ?? ''),
    title: String(row.title ?? ''),
    country: String(row.country_code ?? row.countryCode ?? ''),
    lifecycle: String(row.lifecycle ?? ''),
    status: String(row.display_status ?? row.displayStatus ?? ''),
    id: String(row.opportunity_id ?? row.opportunityId ?? '')
  })).filter((row) => row.ref);
}

function exportRows(raw) {
  const rows = raw.opportunities;
  if (!Array.isArray(rows)) throw new Error('Export bundle must contain opportunities[].');
  return rows.map((row) => ({
    ref: String(row.publicRef ?? row.public_ref ?? ''),
    title: String(row.title ?? ''),
    country: String(row.countryCode ?? row.country_code ?? ''),
    lifecycle: String(row.lifecycle ?? ''),
    sourceRef: String(row.sourceRef ?? row.source_ref ?? ''),
    client: String(row.clientName ?? row.client_name ?? ''),
    id: String(row.opportunityId ?? row.opportunity_id ?? '')
  })).filter((row) => row.ref);
}

function normalizeTitle(title) {
  return title
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[()（）[\]【】,，.。:：;；/\\|"'“”‘’·_\-—–]/g, '');
}

function bigrams(text) {
  const set = new Set();
  if (text.length === 1) set.add(text);
  for (let i = 0; i < text.length - 1; i += 1) set.add(text.slice(i, i + 2));
  return set;
}

function similarity(a, b) {
  const left = bigrams(normalizeTitle(a));
  const right = bigrams(normalizeTitle(b));
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const gram of left) if (right.has(gram)) overlap += 1;
  return overlap / (left.size + right.size - overlap);
}

function pct(value) {
  return `${(value * 100).toFixed(0)}%`;
}

function mdEscape(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/reconcile-itt-export.mjs --live <snapshot.json> --export <oceanhub_package.json> --out <report.md>');
    return;
  }
  const live = liveRows(readJson(args.live));
  const incoming = exportRows(readJson(args.export));
  const liveByRef = new Map(live.map((row) => [row.ref, row]));
  const incomingByRef = new Map(incoming.map((row) => [row.ref, row]));
  const collision = [];
  const sameRef = [];
  const incomingOnly = [];
  const liveOnly = [];
  for (const incomingRow of incoming) {
    const liveRow = liveByRef.get(incomingRow.ref);
    if (!liveRow) {
      incomingOnly.push(incomingRow);
      continue;
    }
    const score = similarity(liveRow.title, incomingRow.title);
    const entry = { incoming: incomingRow, live: liveRow, score, idMatch: Boolean(incomingRow.id) && incomingRow.id === liveRow.id };
    if (score >= 0.45 && liveRow.country === incomingRow.country) sameRef.push(entry);
    else collision.push(entry);
  }
  for (const liveRow of live) {
    if (!incomingByRef.has(liveRow.ref)) liveOnly.push(liveRow);
  }
  const sameRefAll = [...sameRef, ...collision].sort((a, b) => a.incoming.ref.localeCompare(b.incoming.ref));

  const candidatesFor = (row, pool) => pool
    .map((candidate) => ({
      candidate,
      score: similarity(row.title, candidate.title),
      sameCountry: row.country === candidate.country
    }))
    .filter((item) => item.score > 0 || item.sameCountry)
    .sort((a, b) => Number(b.sameCountry) - Number(a.sameCountry) || b.score - a.score)
    .slice(0, 3);

  const lines = [];
  const sameRefIdMismatch = sameRefAll.filter((row) => !row.idMatch).length;
  lines.push('# ITT 生产对账报告（只读）');
  lines.push('');
  lines.push(`- 生成时间：${new Date().toISOString()}`);
  lines.push(`- 生产快照：\`${path.basename(args.live)}\`（${live.length} 条）`);
  lines.push(`- ITTer 导出：\`${path.basename(args.export)}\`（${incoming.length} 条）`);
  lines.push('- 说明：本报告只做只读比对，不修改生产库、不自动合并语义；标题相似度仅为人工判断辅助。');
  lines.push('');
  lines.push('## 汇总');
  lines.push('');
  lines.push('| 类别 | 数量 | 含义 |');
  lines.push('| --- | ---: | --- |');
  lines.push(`| 同编号（标题相近） | ${sameRef.length} | 可按编号更新，但仍需审核字段差异 |`);
  lines.push(`| 同编号（标题表述差异大） | ${collision.length} | 可能只是标题改写，也可能是语义/拆并变化，必须人工确认 |`);
  lines.push(`| 同编号但 opportunityId 不一致 | ${sameRefIdMismatch} | 生产 om_import_delta 会直接冲突，需先在 ITTer 台账绑定生产 ID |`);
  lines.push(`| 仅导出包有（新编号） | ${incomingOnly.length} | 将作为新记录导入（仍需审核） |`);
  lines.push(`| 仅生产库有（未出现在导出） | ${liveOnly.length} | 可能是拆分旧编号 / 待归档，不能自动删除 |`);
  lines.push('');

  const table = (rows) => {
    lines.push('| 编号 | 国家 | ID一致 | 生产标题 | 导出标题 | 相似度 | 导出 sourceRef |');
    lines.push('| --- | --- | --- | --- | --- | ---: | --- |');
    for (const row of rows) {
      lines.push(`| ${mdEscape(row.incoming.ref)} | ${mdEscape(row.incoming.country)} | ${row.idMatch ? '是' : '否'} | ${mdEscape(row.live.title)} | ${mdEscape(row.incoming.title)} | ${pct(row.score)} | ${mdEscape(row.incoming.sourceRef)} |`);
    }
  };

  lines.push('## 1. 同编号（标题相近）');
  lines.push('');
  if (sameRef.length) table(sameRef.sort((a, b) => a.incoming.ref.localeCompare(b.incoming.ref)));
  else lines.push('无。');
  lines.push('');
  lines.push('## 2. 同编号但标题表述差异大（需人工确认语义）');
  lines.push('');
  if (collision.length) table(collision.sort((a, b) => a.incoming.ref.localeCompare(b.incoming.ref)));
  else lines.push('无。');
  lines.push('');
  lines.push('> 说明：中文标题相似度基于二元字符 Jaccard，仅作提示；标题改写、拆分/合并、简称与全称都会降低分数。第 1、2 节合计为全部同编号记录，均须审核字段差异后再提交。');
  lines.push('');
  lines.push('## 3. 仅导出包有（新编号）');
  lines.push('');
  if (incomingOnly.length) {
    lines.push('| 编号 | 国家 | 标题 | sourceRef | 相似旧记录候选（仅供参考） |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const row of incomingOnly.sort((a, b) => a.ref.localeCompare(b.ref))) {
      const candidates = candidatesFor(row, live).map((item) => `${item.candidate.ref}（${item.sameCountry ? '同国' : '异国'} ${pct(item.score)}）`).join('；') || '无';
      lines.push(`| ${mdEscape(row.ref)} | ${mdEscape(row.country)} | ${mdEscape(row.title)} | ${mdEscape(row.sourceRef)} | ${mdEscape(candidates)} |`);
    }
  } else lines.push('无。');
  lines.push('');
  lines.push('## 4. 仅生产库有（未出现在导出）');
  lines.push('');
  if (liveOnly.length) {
    lines.push('| 编号 | 国家 | 生产标题 | 生命周期 | 相似导出候选（仅供参考） |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const row of liveOnly.sort((a, b) => a.ref.localeCompare(b.ref))) {
      const candidates = candidatesFor(row, incoming).map((item) => `${item.candidate.ref}（${item.sameCountry ? '同国' : '异国'} ${pct(item.score)}）`).join('；') || '无';
      lines.push(`| ${mdEscape(row.ref)} | ${mdEscape(row.country)} | ${mdEscape(row.title)} | ${mdEscape(row.lifecycle)} | ${mdEscape(candidates)} |`);
    }
  } else lines.push('无。');
  lines.push('');
  lines.push('## 5. 人工决策与导入建议');
  lines.push('');
  lines.push(`- 同编号记录共 ${sameRefAll.length} 条：逐条确认是“同一项目更新”还是“编号复用导致语义变化”；若为不同项目，应为导出记录分配未占用编号或保留旧记录并归档。`);
  lines.push('- 仅生产库有的拆分旧编号（第 4 节）先决定是否合并进新编号、归档或保留；不要自动删除历史生产记录。');
  lines.push('- 仅导出包有的新编号（第 3 节）先确认是否与旧生产记录对应同一项目卡拆并关系，避免产生重复机会。');
  lines.push('- 决策后通过既有 `oceanhub-data` / `om_import_delta` 预检（dry-run）审核差异，再提交并由管理员审核；导入后归零为 `pending_review` / `internal` 的记录必须重新审核发布。');
  lines.push('- 历史拆并背景可参考 `.private/itt-20261213/核对记录.md` 与项目卡映射；本报告不代替业务确认。');
  lines.push('');

  const report = `${lines.join('\n')}\n`;
  mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  writeFileSync(args.out, report, 'utf8');
  console.log(`ITT reconciliation report written: ${args.out}`);
  console.log(`same-ref: ${sameRef.length + collision.length} (similar title ${sameRef.length}, wording diff ${collision.length}, id mismatch ${sameRefIdMismatch}), incoming-only: ${incomingOnly.length}, live-only: ${liveOnly.length}`);
  if (collision.length || liveOnly.length) {
    console.log('Manual decision required before production import (see report).');
  }
}

try {
  main();
} catch (error) {
  console.error(`FAIL ITT reconciliation: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
