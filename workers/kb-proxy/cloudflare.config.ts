import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'oceanhub-kb',
    compatibilityDate: '2026-12-25',
    entrypoint,
    workersDev: false,
    previewUrls: false,
    triggers: [
      triggers.fetch({ pattern: 'oceanhub.zhihaol.eu.org/kb/session*', zone: 'zhihaol.eu.org' }),
      triggers.fetch({ pattern: 'oceanhub.zhihaol.eu.org/kb/api/*', zone: 'zhihaol.eu.org' }),
      triggers.fetch({ pattern: 'oceanhub.zhihaol.eu.org/kb/reader*', zone: 'zhihaol.eu.org' })
    ],
    env: {
      KB_BUCKET: bindings.r2({ name: 'oceanhub-kb-private' }),
      KB_SESSION_SECRET: bindings.secret(),
      SUPABASE_URL: bindings.text('https://blgwlycfcwvsupmqyqwn.supabase.co'),
      SUPABASE_PUBLISHABLE_KEY: bindings.text('sb_publishable_n1Va-c_alpkQ0zNuJYUaxA_J0u68RVW'),
      KB_PREFIX: bindings.text('geotech/current')
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true
      }
    }
  }
});
