import { getOceanHubAccessToken } from '../account';
import { oceanhubBackend } from '../oceanhubBackend';
import type { OceanHubScopes, OceanHubWorkspaceRole } from '../accessLabels';

export interface OceanHubAccess {
  user: { id: string; email?: string };
  membership: { role: 'admin' | 'analyst' | 'viewer'; status: string; scopes?: Partial<OceanHubScopes> } | null;
  workspaceRole?: OceanHubWorkspaceRole | null;
  globalRole?: 'owner' | 'operator' | 'viewer' | null;
  isOwner?: boolean;
  isGlobalAdmin: boolean;
  scopes?: OceanHubScopes;
  canEdit: boolean;
  canReview: boolean;
  canManageMembers?: boolean;
}

export async function callOceanHubData<T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const token = await getOceanHubAccessToken();
  if (!token) throw new Error('请先使用统一账号登录。');
  const response = await fetch(`${oceanhubBackend.supabaseUrl}/functions/v1/oceanhub-data`, {
    method: 'POST',
    headers: { apikey: oceanhubBackend.publishableKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, action }),
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000)
  });
  const result = await response.json();
  // A rejected validation is a reviewable report, not an opaque transport error.
  if (action === 'import_bundle' && response.status === 400 && result.ok === false && Array.isArray(result.errors)) return result as T;
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : `操作失败 (${response.status})`);
  return result as T;
}
