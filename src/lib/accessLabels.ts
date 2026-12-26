/**
 * Canonical display labels for OceanHub workspace roles and module scopes.
 * Keeps `/kb/`, `/manage/`, and `/review/` aligned with `liuh886/admin`.
 */

export type OceanHubWorkspaceRole = 'owner' | 'admin' | 'analyst' | 'viewer';

export interface OceanHubScopes {
  map_internal: boolean;
  intel_layers: boolean;
  kb: boolean;
  supplier_review: boolean;
  workspace_edit: boolean;
  publish_review: boolean;
  member_manage: boolean;
}

export const ADMIN_CONSOLE_URL = 'https://liuh886.github.io/admin/';

export const ROLE_LABELS_ZH: Record<string, string> = {
  owner: 'Owner · 最高权限',
  admin: 'Admin · 管理员',
  analyst: 'Analyst · 分析编辑',
  viewer: 'Viewer · 只读成员',
  operator: 'Admin · 全局运营'
};

export const SCOPE_LABELS_ZH: Record<keyof OceanHubScopes, string> = {
  map_internal: '内部机会地图',
  intel_layers: '内部情报图层',
  kb: 'Geotech 知识库',
  supplier_review: '供应商评审队列',
  workspace_edit: '数据导入与编辑',
  publish_review: '审核与发布',
  member_manage: '成员与权限管理'
};

export function formatWorkspaceRoleZh(
  workspaceRole: string | null | undefined,
  globalRole?: string | null,
  isOwner?: boolean
): string {
  if (isOwner || workspaceRole === 'owner' || globalRole === 'owner') {
    return ROLE_LABELS_ZH.owner;
  }
  if (globalRole === 'operator') return ROLE_LABELS_ZH.operator;
  if (workspaceRole && ROLE_LABELS_ZH[workspaceRole]) return ROLE_LABELS_ZH[workspaceRole];
  if (globalRole === 'viewer') return '共享后台只读角色';
  return '未获内部授权';
}

export function listActiveScopeLabelsZh(scopes?: Partial<OceanHubScopes> | null): string[] {
  if (!scopes || typeof scopes !== 'object') return [];
  return (Object.keys(SCOPE_LABELS_ZH) as Array<keyof OceanHubScopes>)
    .filter((key) => scopes[key] === true)
    .map((key) => SCOPE_LABELS_ZH[key]);
}
