/** Browser bridge to the canonical Hao Apps account shell owned by /admin. */
export interface OceanHubAccountState {
  user: { id: string; email?: string } | null;
  loading?: boolean;
  error?: string;
  productCode?: string;
}

interface AccountClient {
  auth: {
    getSession(): Promise<{ data: { session: { access_token: string } | null }; error?: unknown }>;
    signOut(): Promise<{ error?: unknown }>;
  };
}

interface AccountShell {
  getState(): OceanHubAccountState;
  getClient(): Promise<AccountClient>;
  open(): void;
  close(): void;
  refresh(): Promise<unknown>;
}

declare global {
  interface Window { HaoAccount?: AccountShell }
}

const RETURN_KEY = 'oceanhub:account-return';
const ROOT = import.meta.env.BASE_URL;

async function accountShell(waitForShell = false): Promise<AccountShell | null> {
  if (typeof window === 'undefined') return null;
  if (window.HaoAccount) return window.HaoAccount;
  if (!waitForShell) return null;
  const deadline = Date.now() + 8000;
  while (!window.HaoAccount && Date.now() < deadline) {
    await new Promise(resolve => window.setTimeout(resolve, 50));
  }
  return window.HaoAccount ?? null;
}

export function getOceanHubAccountState(): OceanHubAccountState {
  return window.HaoAccount?.getState() ?? { user: null, loading: true };
}

export async function getOceanHubClient(options: { waitForShell?: boolean } = {}): Promise<AccountClient | null> {
  return (await accountShell(options.waitForShell))?.getClient() ?? null;
}

export async function getOceanHubAccessToken(options: { waitForShell?: boolean } = {}): Promise<string | null> {
  const client = await getOceanHubClient(options);
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  return data.session?.access_token || null;
}

export function subscribeOceanHubAccount(listener: (state: OceanHubAccountState) => void): () => void {
  const changed = (event: Event) => listener((event as CustomEvent<OceanHubAccountState>).detail);
  window.addEventListener('hao:account-changed', changed);
  return () => window.removeEventListener('hao:account-changed', changed);
}

function rememberReturn() {
  if (window.location.pathname === ROOT) return;
  try { sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search + window.location.hash); } catch {}
}

export function openOceanHubAccount(): void {
  rememberReturn();
  if (window.HaoAccount) window.HaoAccount.open();
  else void accountShell(true).then(shell => shell?.open());
}

export function installOceanHubAccountReturn(): void {
  // The OAuth allowlist needs one exact product root; only return to this app.
  document.addEventListener('click', (event) => {
    if ((event.target as Element | null)?.closest('.hao-account-provider')) rememberReturn();
  }, true);
  document.addEventListener('submit', (event) => {
    if ((event.target as Element | null)?.matches('.hao-account-email')) rememberReturn();
  }, true);
  const restore = (state: OceanHubAccountState) => {
    if (!state.user || window.location.pathname !== ROOT) return;
    let value: string | null = null;
    try { value = sessionStorage.getItem(RETURN_KEY); sessionStorage.removeItem(RETURN_KEY); } catch {}
    if (!value) return;
    const destination = new URL(value, window.location.origin);
    if (destination.origin === window.location.origin && destination.pathname.startsWith(ROOT)) {
      window.location.replace(destination.href);
    }
  };
  subscribeOceanHubAccount(restore);
  restore(getOceanHubAccountState());
}
