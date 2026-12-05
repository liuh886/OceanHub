// Browser-safe configuration. The publishable key is intentionally public;
// RLS and explicit SQL grants are the authorization boundary. Never put a
// secret or service-role key in this file or PUBLIC_* build variables.
export const opportunityMapSupabase = {
  url: import.meta.env.PUBLIC_OM_SUPABASE_URL || 'https://blgwlycfcwvsupmqyqwn.supabase.co',
  publishableKey: import.meta.env.PUBLIC_OM_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_n1Va-c_alpkQ0zNuJYUaxA_J0u68RVW"
};
