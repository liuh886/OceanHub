#!/usr/bin/env node
/**
 * Local Supabase SQL CI (no Docker, no remote project access).
 *
 * Boots a disposable PostgreSQL cluster with minimal Supabase-compatible stubs
 * (auth.users / auth.uid(), storage schemas, anon/authenticated/service_role,
 * shared membership_admins), applies every supabase/migrations/*.sql in order,
 * and runs supabase/tests/*.sql with ON_ERROR_STOP=1. Everything is temporary.
 *
 * Requirements: local PostgreSQL 16 binaries (initdb, pg_ctl, psql, createdb,
 * pg_isready). Set PG_BIN to the directory containing them, or have them in PATH.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const exe = (name) => (isWindows ? `${name}.exe` : name);

function findPgBin() {
  const candidates = [
    process.env.PG_BIN,
    ...(isWindows
      ? [
          path.join(process.env.CONDA_PREFIX ?? '', 'Library', 'bin'),
          'D:/miniforge3/envs/xdem-dev/Library/bin',
          'C:/Program Files/PostgreSQL/16/bin',
          'C:/Program Files/PostgreSQL/17/bin'
        ]
      : ['/usr/lib/postgresql/16/bin', '/usr/lib/postgresql/17/bin', '/usr/local/pgsql/bin'])
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(path.join(dir, exe('initdb'))) && existsSync(path.join(dir, exe('psql')))) {
      return dir;
    }
  }
  const envPath = (process.env.PATH ?? '').split(path.delimiter);
  for (const dir of envPath) {
    if (dir && existsSync(path.join(dir, exe('initdb'))) && existsSync(path.join(dir, exe('psql')))) {
      return dir;
    }
  }
  throw new Error('PostgreSQL binaries (initdb/psql) not found. Set PG_BIN to a PostgreSQL 16 bin directory.');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function run(binDir, tool, args, options = {}) {
  const result = spawnSync(path.join(binDir, exe(tool)), args, {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: options.timeout ?? 120_000,
    stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`
    }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${tool} ${args.join(' ')} failed (${result.status})${detail ? `:\n${detail}` : ''}`);
  }
  return result;
}

async function waitReady(binDir, port) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const probe = spawnSync(path.join(binDir, exe('pg_isready')), ['-h', '127.0.0.1', '-p', String(port)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if (probe.status === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`PostgreSQL did not become ready on port ${port}`);
}

const BOOTSTRAP_SQL = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text,
  aud text,
  role text,
  created_at timestamptz,
  updated_at timestamptz
);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
alter table storage.buckets enable row level security;
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  owner uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select on storage.objects to authenticated;
grant all on storage.objects, storage.buckets to service_role;
create table if not exists public.membership_admins (
  user_id uuid,
  role text,
  active boolean
);
grant select on public.membership_admins to authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
`;

async function main() {
  const pgBin = findPgBin();
  const port = await freePort();
  const root = mkdtempSync(path.join(os.tmpdir(), 'oceanhub-pg-ci-'));
  const dataDir = path.join(root, 'data');
  const logFile = path.join(root, 'postgres.log');
  let started = false;
  try {
    run(pgBin, 'initdb', ['-D', dataDir, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C']);
    const socketOption = isWindows ? '' : ` -c unix_socket_directories=${root}`;
    const start = spawnSync(
      path.join(pgBin, exe('pg_ctl')),
      ['-D', dataDir, '-o', `-p ${port} -c listen_addresses=127.0.0.1${socketOption}`, '-l', logFile, 'start'],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 60_000,
        stdio: 'ignore',
        env: { ...process.env, PATH: `${pgBin}${path.delimiter}${process.env.PATH ?? ''}` }
      }
    );
    if (start.error) throw new Error(`pg_ctl start failed: ${start.error.message}`);
    started = true;
    await waitReady(pgBin, port);
    run(pgBin, 'createdb', ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', 'oceanhub_ci']);

    const psql = (args) => run(pgBin, 'psql', ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'oceanhub_ci', ...args]);
    const bootstrapPath = path.join(root, 'bootstrap.sql');
    writeFileSync(bootstrapPath, BOOTSTRAP_SQL, 'utf8');
    psql(['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', bootstrapPath]);

    const migrations = readdirSync(path.join(repoRoot, 'supabase', 'migrations'))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const name of migrations) {
      psql(['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(repoRoot, 'supabase', 'migrations', name)]);
      console.log(`PASS migration ${name}`);
    }

    const tests = readdirSync(path.join(repoRoot, 'supabase', 'tests'))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const name of tests) {
      const result = psql(['-X', '-v', 'ON_ERROR_STOP=1', '-f', path.join(repoRoot, 'supabase', 'tests', name)]);
      const passedLine = result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => /checks passed$/i.test(line) || /passed$/i.test(line));
      console.log(`PASS test ${name}${passedLine ? ` — ${passedLine}` : ''}`);
    }
    console.log(`Local Supabase SQL CI passed (${migrations.length} migrations, ${tests.length} tests, PostgreSQL local, no Docker).`);
  } catch (error) {
    if (started) {
      try {
        run(pgBin, 'pg_ctl', ['-D', dataDir, '-m', 'immediate', 'stop']);
        started = false;
      } catch {}
    }
    try {
      if (existsSync(logFile)) {
        const log = readFileSync(logFile, 'utf8').split(/\r?\n/).slice(-30).join('\n');
        if (log) console.error(log);
      }
    } catch {}
    console.error(`FAIL local Supabase SQL CI: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (started) {
      try {
        spawnSync(path.join(pgBin, exe('pg_ctl')), ['-D', dataDir, '-m', 'immediate', 'stop'], {
          encoding: 'utf8',
          timeout: 30_000,
          stdio: 'ignore',
          env: { ...process.env, PATH: `${pgBin}${path.delimiter}${process.env.PATH ?? ''}` }
        });
      } catch {}
    }
    rmSync(root, { recursive: true, force: true });
  }
}

await main();
