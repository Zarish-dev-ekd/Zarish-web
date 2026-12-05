import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';

let publicClient: SupabaseClient<any> | null = null;

/**
 * Cookie-free public Supabase client for read-only storefront catalog queries.
 * Does NOT access next/headers cookies(), enabling Next.js ISR and Vercel/Cloudflare CDN caching.
 */
export function createPublicClient() {
  if (publicClient) return publicClient;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Missing public Supabase URL or anon key.');
  }

  publicClient = createSupabaseClient(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return publicClient;
}
