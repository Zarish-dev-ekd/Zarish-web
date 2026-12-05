import { NextRequest, NextResponse } from 'next/server';
import { createClient as createServerSupabase } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { isAdminUser } from '@/lib/auth';
import { reconcilePendingOrderWithRazorpay } from '@/lib/orderFulfillment';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Admin-only endpoint to verify pending Razorpay orders directly against Razorpay's API
 * and idempotently mark captured/authorized orders as PAID (deducting stock & emailing customers).
 */
export async function POST(request: NextRequest) {
  try {
    // Defense-in-depth admin check (in addition to middleware /api/admin guard)
    const serverSupabase = await createServerSupabase();
    const {
      data: { user },
    } = await serverSupabase.auth.getUser();

    if (!user || !isAdminUser(user)) {
      return NextResponse.json(
        { error: 'Unauthorized. Admin privileges required.' },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : '';

    // ── Single-order direct verification ──
    if (orderId) {
      const result = await reconcilePendingOrderWithRazorpay({ orderId });
      return NextResponse.json({
        success: result.status !== 'error' && result.status !== 'not_found',
        single: true,
        result,
        checked: 1,
        recoveredCount: result.status === 'recovered' ? 1 : 0,
        recoveredOrders:
          result.status === 'recovered' && result.orderNumber
            ? [{ orderNumber: result.orderNumber, paymentId: result.paymentId || null }]
            : [],
      });
    }

    // ── Batch verification for recent pending Razorpay orders ──
    const limit = Math.min(Math.max(Number(body?.limit) || 50, 1), 100);
    const hoursBack = Math.min(Math.max(Number(body?.hoursBack) || 168, 1), 24 * 30);
    const sinceIso = new Date(Date.now() - hoursBack * 60 * 60 * 1000).toISOString();

    const adminSupabase = createAdminClient();
    const { data: pendingOrders, error: queryErr } = await adminSupabase
      .from('orders')
      .select('id, order_number, razorpay_order_id, payment_status')
      .not('razorpay_order_id', 'is', null)
      .or('payment_status.is.null,and(payment_status.neq.PAID,payment_status.neq.paid)')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (queryErr) {
      console.error('[Admin Sync Payments] Error querying pending orders:', queryErr);
      return NextResponse.json(
        { error: 'Failed to load pending orders from database.' },
        { status: 500 }
      );
    }

    const targets = pendingOrders || [];
    const recoveredOrders: Array<{ orderNumber: string; paymentId: string | null }> = [];
    let unpaidCount = 0;
    let failedCount = 0;
    let errorCount = 0;

    // Reconcile in small batches of 5 to keep latency low without tripping API limits
    const BATCH_SIZE = 5;
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const batch = targets.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map((ord) => reconcilePendingOrderWithRazorpay({ orderId: ord.id }))
      );

      for (const res of results) {
        if (res.status === 'recovered') {
          recoveredOrders.push({
            orderNumber: res.orderNumber || 'Unknown',
            paymentId: res.paymentId || null,
          });
        } else if (res.status === 'failed_on_razorpay') {
          failedCount++;
        } else if (res.status === 'error') {
          errorCount++;
        } else if (res.status === 'unpaid') {
          unpaidCount++;
        }
      }
    }

    return NextResponse.json({
      success: true,
      checked: targets.length,
      recoveredCount: recoveredOrders.length,
      recoveredOrders,
      unpaidCount,
      failedCount,
      errorCount,
    });
  } catch (err: any) {
    console.error('[Admin Sync Payments] Unexpected error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to sync Razorpay payments' },
      { status: 500 }
    );
  }
}
