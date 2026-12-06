/** Local test boundary for the separately deployed, canonical account shell. */
export async function mockSharedAccount(page, { session = null } = {}) {
  await page.route('https://liuh886.github.io/admin/shared/account-shell.css*', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('https://liuh886.github.io/admin/shared/account-shell.js*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `(() => {
      const mock = window.__mockOceanHubAccount = {
        session: ${JSON.stringify(session)}, opened: 0,
        setSession(session) { this.session = session; window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: window.HaoAccount.getState() })); }
      };
      window.HaoAccount = {
        getState: () => ({ user: mock.session?.user || null, loading: false, productCode: 'oceanhub' }),
        open: () => { mock.opened++; }, close() {}, refresh: async () => {},
        getClient: async () => ({ auth: {
          getSession: async () => ({ data: { session: mock.session }, error: null }),
          signOut: async () => { mock.setSession(null); return { error: null }; }
        } })
      };
      window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: window.HaoAccount.getState() }));
    })();`
  }));
}
