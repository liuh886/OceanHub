// Browser-safe configuration. The publishable key is intentionally public;
// RLS and explicit SQL grants are the authorization boundary. Never put a
// secret or service-role key in this file or PUBLIC_* build variables.
import { oceanhubBackend } from '../oceanhubBackend';

export const opportunityMapSupabase = {
  url: import.meta.env.PUBLIC_OM_SUPABASE_URL || oceanhubBackend.supabaseUrl,
  publishableKey: import.meta.env.PUBLIC_OM_SUPABASE_PUBLISHABLE_KEY || oceanhubBackend.publishableKey
};
