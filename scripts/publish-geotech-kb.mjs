#!/usr/bin/env node
/**
 * Upload the sanitized Geotech KB package from `.private/geotech-kb-publish/`
 * to the private Cloudflare R2 bucket `oceanhub-kb-private` using `cf`.
 *
 * Security:
 *   - Refuses to run if `sanitization-report.json` shows any audit failure.
 *   - Encodes UTF-8/Chinese key segments properly when invoking `cf r2 objects put`.
 *   - Never publishes anything to GitHub or public R2 domains.
 *
 * Usage:
 *   node scripts/publish-geotech-kb.mjs [--dir <dir>] [--bucket <name>] [--prefix <prefix>] [--dry-run]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DIR = path.join(REPO_ROOT, '.private', 'geotech-kb-publish');
const DEFAULT_BUCKET = 'oceanhub-kb-private';
const DEFAULT_PREFIX = 'geotech/current';
const CF_ENTRY = (() => {
  try {
    const pkgPath = path.join(REPO_ROOT, 'node_modules', 'cf', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.cf;
    return rel ? path.join(REPO_ROOT, 'node_modules', 'cf', rel) : null;
  } catch {
    return null;
  }
})();

function parseArgs(argv) {
  const args = { dir: DEFAULT_DIR, bucket: DEFAULT_BUCKET, prefix: DEFAULT_PREFIX, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dir' && argv[i + 1]) args.dir = path.resolve(argv[++i]);
    else if (argv[i] === '--bucket' && argv[i + 1]) args.bucket = argv[++i];
    else if (argv[i] === '--prefix' && argv[i + 1]) args.prefix = argv[++i].replace(/^\/+|\/+$/g, '');
    else if (argv[i] === '--dry-run') args.dryRun = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

function encodeObjectKey(key) {
  // Use literal slashes between percent-encoded UTF-8 segments (matches `cf r2 objects put` spec).
  return key.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const reportPath = path.join(args.dir, 'sanitization-report.json');
  const indexPath = path.join(args.dir, 'upload-index.json');
  if (!fs.existsSync(reportPath) || !fs.existsSync(indexPath)) {
    throw new Error(`Missing build artifacts in ${args.dir}. Run scripts/build-geotech-kb-package.mjs first.`);
  }
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  if (!Array.isArray(report.audit_failures) || report.audit_failures.length > 0) {
    throw new Error('Refusing to upload: sanitization-report.json contains audit failures.');
  }
  const { files } = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('upload-index.json contains no files.');
  }

  let uploaded = 0;
  for (const entry of files) {
    const filePath = path.join(args.dir, entry.path);
    if (!fs.existsSync(filePath)) throw new Error(`Missing file on disk: ${filePath}`);
    const rawKey = `${args.prefix}/${entry.path}`;
    const cmdArgs = [
      'r2', 'objects', 'put',
      encodeObjectKey(rawKey),
      '--bucket-name', args.bucket,
      '--content-type', entry.contentType,
      '--file', filePath
    ];
    if (args.dryRun) cmdArgs.push('--dry-run');

    const res = CF_ENTRY && fs.existsSync(CF_ENTRY)
      ? spawnSync(process.execPath, [CF_ENTRY, ...cmdArgs], {
          cwd: REPO_ROOT,
          encoding: 'utf8',
          shell: false
        })
      : spawnSync('npx', ['cf', ...cmdArgs], {
          cwd: REPO_ROOT,
          encoding: 'utf8',
          shell: process.platform === 'win32'
        });
    if (res.status !== 0) {
      throw new Error(`Failed to upload ${rawKey} (exit ${res.status}):\n${res.stderr || res.stdout}`);
    }
    uploaded += 1;
    if (uploaded % 10 === 0 || uploaded === files.length) {
      console.log(`[publish-kb] ${args.dryRun ? 'dry-run' : 'uploaded'} ${uploaded}/${files.length}: ${rawKey}`);
    }
  }
  console.log(JSON.stringify({ status: args.dryRun ? 'dry-run-ok' : 'uploaded', bucket: args.bucket, prefix: args.prefix, files: uploaded }));
}

main();
