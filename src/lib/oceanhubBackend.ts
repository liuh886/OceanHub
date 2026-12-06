import defaults from './supabasePublicConfig.json';

// PUBLIC_* values are embedded into the static site. Only use publishable keys.
const supabaseUrl = (import.meta.env.PUBLIC_SUPABASE_URL || defaults.url).replace(/\/+$/, '');
const publishableKey = import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY || defaults.publishableKey;
if (!publishableKey.startsWith('sb_publishable_')) {
  throw new Error('OceanHub requires a browser-safe Supabase publishable key.');
}

export const oceanhubBackend = {
  supabaseUrl,
  publishableKey,
  intakeUrl: `${supabaseUrl}/functions/v1/oceanhub-intake`
} as const;
