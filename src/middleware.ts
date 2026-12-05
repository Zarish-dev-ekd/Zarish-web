import { type NextRequest } from 'next/server';
import { updateSession } from '@/utils/supabase/middleware';

export async function middleware(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Only run auth session/guard middleware on routes that actually require
     * authentication or redirect logic, avoiding Supabase auth lookups on
     * public storefront pages, prefetches, and webhooks.
     */
    '/admin/:path*',
    '/api/admin/:path*',
    '/login',
    '/signup',
    '/account/:path*',
  ],
};
