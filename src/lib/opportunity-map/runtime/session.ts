import {
  getOceanHubAccessToken,
  subscribeOceanHubAccount,
  type OceanHubAccountState
} from '../../account';

/**
 * Monotonic token guard for async panel reads. Each request takes a token and
 * only the newest token is allowed to render.
 */
export class RequestTokenGuard {
  private value = 0;

  next(): number {
    this.value += 1;
    return this.value;
  }

  current(): number {
    return this.value;
  }

  invalidate(): void {
    this.value += 1;
  }

  isCurrent(token: number): boolean {
    return token === this.value;
  }
}

export interface SessionAccountDependencies {
  isLiveMode: () => boolean;
  isInitializing: () => boolean;
  onNonLiveAccountState: (state: OceanHubAccountState) => void;
  clearSessionData: () => void;
  refreshLiveSession: (force?: boolean) => Promise<void> | void;
}

function combineAbortSignals(sessionSignal: AbortSignal, requestSignal?: AbortSignal | null): AbortSignal {
  if (!requestSignal) return sessionSignal;
  if (sessionSignal.aborted || requestSignal.aborted) {
    const controller = new AbortController();
    controller.abort();
    return controller.signal;
  }
  const controller = new AbortController();
  const abort = () => {
    sessionSignal.removeEventListener('abort', abort);
    requestSignal.removeEventListener('abort', abort);
    controller.abort();
  };
  sessionSignal.addEventListener('abort', abort, { once: true });
  requestSignal.addEventListener('abort', abort, { once: true });
  return controller.signal;
}

/**
 * Session, account-switch and overlay lifecycle owner.
 *
 * - Generations invalidate late async responses after a tear-down.
 * - A fresh AbortController per live generation cancels in-flight HTTP reads.
 * - Cleanup handlers clear layers, panels, legend/intel state, in-memory data
 *   and report state before any new session data is read.
 */
export class SessionLifecycle {
  readonly countryRequests = new RequestTokenGuard();
  readonly opportunityRequests = new RequestTokenGuard();
  activeAccessToken: string | null = null;
  activeUserId: string | null = null;

  private liveEpoch = 0;
  private overlayEpoch = 0;
  private controller = new AbortController();
  private readonly cleanupHandlers: Array<() => void> = [];
  private accountSubscribed = false;

  get liveGeneration(): number {
    return this.liveEpoch;
  }

  get overlayGeneration(): number {
    return this.overlayEpoch;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  beginLiveGeneration(): number {
    this.liveEpoch += 1;
    if (!this.controller.signal.aborted) this.controller.abort();
    this.controller = new AbortController();
    return this.liveEpoch;
  }

  isLiveCurrent(generation: number): boolean {
    return generation === this.liveEpoch;
  }

  beginOverlayGeneration(): number {
    this.overlayEpoch += 1;
    return this.overlayEpoch;
  }

  invalidateOverlays(): void {
    this.overlayEpoch += 1;
  }

  isOverlayCurrent(generation: number): boolean {
    return generation === this.overlayEpoch;
  }

  registerCleanup(handler: () => void): void {
    this.cleanupHandlers.push(handler);
  }

  clearSession(): void {
    this.beginLiveGeneration();
    this.countryRequests.invalidate();
    this.opportunityRequests.invalidate();
    for (const handler of this.cleanupHandlers) {
      try {
        handler();
      } catch (error) {
        console.warn('[opportunity-map] session cleanup failed', error);
      }
    }
  }

  async resolveAccessToken(userId: string | null): Promise<string | null> {
    if (!userId) return null;
    try {
      return await getOceanHubAccessToken();
    } catch (error) {
      console.warn('[opportunity-map] account token unavailable', error);
      return null;
    }
  }

  /** Fetch wrapper bound to the current live generation's abort signal. */
  createFetcher(): typeof fetch {
    const sessionSignal = this.signal;
    return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const signal = combineAbortSignals(sessionSignal, init?.signal ?? null);
      return fetch(input, { ...init, signal });
    }) as typeof fetch;
  }

  bindAccount(dependencies: SessionAccountDependencies): void {
    if (this.accountSubscribed) return;
    this.accountSubscribed = true;
    subscribeOceanHubAccount((state) => {
      if (!dependencies.isLiveMode()) {
        dependencies.onNonLiveAccountState(state);
        return;
      }
      const nextUserId = state.user?.id ?? null;
      if (nextUserId !== this.activeUserId) {
        // Installed before asynchronous boot, so even initial/deep-link reads
        // cannot retain private content after a logout or account switch.
        dependencies.clearSessionData();
        this.activeAccessToken = null;
        this.activeUserId = nextUserId;
        if (!dependencies.isInitializing()) void dependencies.refreshLiveSession(true);
      } else if (!dependencies.isInitializing()) {
        void dependencies.refreshLiveSession();
      }
    });
  }
}
