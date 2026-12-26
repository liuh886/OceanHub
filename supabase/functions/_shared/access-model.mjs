/**
 * Canonical OceanHub workspace role & module scope model.
 *
 * Shared by Edge Functions (`oceanhub-data`, `oceanhub-review`) and unit tests.
 * Must stay strictly in sync with `om_private.resolve_scopes()` in
 * `supabase/migrations/20261226163000_oceanhub_workspace_scopes.sql`.
 */

export const EDITABLE_SCOPES = Object.freeze([
  'map_internal',
  'intel_layers',
  'kb',
  'supplier_review',
  'workspace_edit',
  'publish_review'
]);

export const ALL_SCOPES = Object.freeze([
  ...EDITABLE_SCOPES,
  'member_manage'
]);

export const SCOPE_CATALOG = Object.freeze([
  { key: 'map_internal', labelZh: '内部机会地图', labelEn: 'Internal ITT Map' },
  { key: 'intel_layers', labelZh: '内部情报图层', labelEn: 'Intelligence Layers' },
  { key: 'kb', labelZh: 'Geotech 知识库', labelEn: 'Geotech KB' },
  { key: 'supplier_review', labelZh: '供应商评审队列', labelEn: 'Supplier Review' },
  { key: 'workspace_edit', labelZh: '数据导入与编辑', labelEn: 'Workspace Edit' },
  { key: 'publish_review', labelZh: '审核与发布', labelEn: 'Publish Review' },
  { key: 'member_manage', labelZh: '成员与权限管理', labelEn: 'Member Admin' }
]);

const ROLE_DEFAULTS = Object.freeze({
  admin: {
    map_internal: true,
    intel_layers: true,
    kb: true,
    supplier_review: true,
    workspace_edit: true,
    publish_review: true,
    member_manage: false
  },
  analyst: {
    map_internal: true,
    intel_layers: true,
    kb: true,
    supplier_review: false,
    workspace_edit: true,
    publish_review: false,
    member_manage: false
  },
  viewer: {
    map_internal: true,
    intel_layers: true,
    kb: true,
    supplier_review: false,
    workspace_edit: false,
    publish_review: false,
    member_manage: false
  }
});

const EMPTY_SCOPES = Object.freeze({
  map_internal: false,
  intel_layers: false,
  kb: false,
  supplier_review: false,
  workspace_edit: false,
  publish_review: false,
  member_manage: false
});

/**
 * Resolve effective 7-key boolean scope map.
 * Global active `owner` / `operator` always receive all 7 scopes and cannot be
 * reduced by `om_memberships.scopes`.
 */
export function resolveScopes(memberRole, globalRole, overrides = {}) {
  if (globalRole === 'owner' || globalRole === 'operator') {
    return {
      map_internal: true,
      intel_layers: true,
      kb: true,
      supplier_review: true,
      workspace_edit: true,
      publish_review: true,
      member_manage: true
    };
  }
  const base = ROLE_DEFAULTS[memberRole];
  if (!base) return { ...EMPTY_SCOPES };
  const resolved = { ...base };
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
    for (const key of EDITABLE_SCOPES) {
      if (typeof overrides[key] === 'boolean') resolved[key] = overrides[key];
    }
  }
  resolved.member_manage = false;
  return resolved;
}

/**
 * Validate untrusted per-user scope override input.
 * Returns `{ ok: true, value }` or `{ ok: false, error }`.
 */
export function sanitizeScopeOverrides(input) {
  if (input === undefined || input === null) return { ok: true, value: null };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Scopes must be a JSON object.' };
  }
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (!EDITABLE_SCOPES.includes(key)) {
      return { ok: false, error: `Disallowed scope key: ${key}` };
    }
    if (typeof value !== 'boolean') {
      return { ok: false, error: `Scope value must be boolean for key: ${key}` };
    }
    out[key] = value;
  }
  return { ok: true, value: out };
}

/**
 * Resolve canonical workspace identity from active `membership_admins` and
 * `om_memberships` rows.
 */
export function buildWorkspaceAccess(globalRow, memberRow) {
  const globalRole = globalRow?.active === true && typeof globalRow.role === 'string'
    ? globalRow.role
    : null;
  const activeMemberRole = memberRow?.status === 'active' &&
    ['admin', 'analyst', 'viewer'].includes(memberRow.role)
    ? memberRow.role
    : null;
  const overrides = memberRow?.status === 'active' &&
    memberRow?.scopes && typeof memberRow.scopes === 'object' && !Array.isArray(memberRow.scopes)
    ? memberRow.scopes
    : {};

  const isOwner = globalRole === 'owner';
  const isGlobalPrivileged = globalRole === 'owner' || globalRole === 'operator';
  const workspaceRole = isOwner
    ? 'owner'
    : globalRole === 'operator'
      ? 'admin'
      : activeMemberRole;
  const compatRole = isGlobalPrivileged ? 'admin' : activeMemberRole;
  const scopes = resolveScopes(activeMemberRole, globalRole, overrides);

  return {
    globalRole,
    workspaceRole,
    isOwner,
    isGlobalAdmin: Boolean(globalRole),
    membership: compatRole
      ? { role: compatRole, status: 'active', scopes: isGlobalPrivileged ? {} : overrides }
      : memberRow ?? null,
    scopes,
    canEdit: scopes.workspace_edit === true,
    canReview: scopes.publish_review === true,
    canManageMembers: scopes.member_manage === true
  };
}
