import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'oceanhub',
    compatibilityDate: '2026-12-25',
    domains: ['oceanhub.zhihaol.eu.org'],
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: '404-page'
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true
      }
    }
  }
});
