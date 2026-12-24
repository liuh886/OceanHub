# Opportunity Map — Local Private Preview

> **历史归档（2026-12-24）**：早期用户系统上线前的本地私有预览工具说明。生产认证与实时读取流程见 [`docs/oceanhub-operations.md`](../../oceanhub-operations.md) 与 [`docs/ops/intel-supabase-delivery.md`](../../ops/intel-supabase-delivery.md)。

Status: local-only development tool. Not a production access mechanism.

## Purpose

Review the extracted internal ITT data (including `pending_review` rows) before the
user system exists. The bundle is served from the local machine only; nothing is
published to GitHub Pages.

## Prerequisites

- The private bundle exists at `.private/itt-extraction/opportunity-bundle.json`.
  This directory is git-ignored and must never be committed.
- Astro dev server runs on `http://localhost:4321` (or `127.0.0.1:4321`).

## Run

Terminal 1 — serve only the private bundle on loopback:

```bash
npm run preview:bundle
```

Terminal 2 — start the site:

```bash
npm run dev
```

Open:

```text
http://localhost:4321/OceanHub/opportunity-map/?data=local&bundle=http://127.0.0.1:8787/opportunity-bundle.json
```

## Behavior

- `?data=local` loads the fetched `MapDataset` into the existing map UI.
- `includePending` is enabled for this mode, so `pending_review` records are visible.
- Pending rows carry a **待复核** badge in the list and detail panel.
- Sample badges are hidden; this is internal real data, not the public seed.
- The header/badge identifies the mode as **内部预览**.
- Filters, country dossiers, deep links and browser history work as usual.

## Security / privacy

- The server binds to `127.0.0.1` only.
- It serves exactly one path: `/opportunity-bundle.json`. SQL, review worksheets and
  source materials are not exposed.
- CORS allows only the local Astro dev origins.
- `.private/`, `.tmp/` and `test-results/` are git-ignored.
- No business data is part of the deployed build.

## Limitations

- This is not an authentication boundary. Do not expose the bundle server or tunnel it.
- The real internal access path still requires the deferred user system + RLS-authenticated
  repository reads.
- The bundle is a point-in-time extraction; regenerate it after source changes.
