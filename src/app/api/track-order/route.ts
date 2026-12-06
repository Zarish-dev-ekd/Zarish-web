import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { reconcilePendingOrderWithRazorpay } from '@/lib/orderFulfillment';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const orderNumber = searchParams.get('orderNumber') || searchParams.get('order');

    if (!orderNumber || !orderNumber.trim()) {
      return NextResponse.json(
        { error: 'Order number is required.' },
        { status: 400 }
      );
    }

    const cleanOrderNumber = orderNumber.trim();
    const supabase = createAdminClient();

    const { data: order, error } = await supabase
      .from('orders')
      .select(`
        *,
        items:order_items(*)
      `)
      .ilike('order_number', cleanOrderNumber)
      .maybeSingle();

    if (error || !order) {
      return NextResponse.json(
        { error: 'Order not found. Please verify the order number.' },
        { status: 404 }
      );
    }

    let resolvedOrder = order;
    const isAlreadyPaid = String(order.payment_status || '').toLowerCase() === 'paid';
    if (!isAlreadyPaid && order.razorpay_order_id) {
      try {
        const reconciled = await reconcilePendingOrderWithRazorpay({ orderId: order.id });
        if (reconciled.paid || reconciled.status === 'failed_on_razorpay') {
          const { data: refreshed } = await supabase
            .from('orders')
            .select(`
              *,
              items:order_items(*)
            `)
            .eq('id', order.id)
            .maybeSingle();
          if (refreshed) {
            resolvedOrder = refreshed;
          }
        }
      } catch (recErr) {
        console.warn('[Track Order] Auto-reconciliation skipped:', recErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        order: resolvedOrder,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    );
  } catch (err: any) {
    console.error('Track order API error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to lookup order' },
      { status: 500 }
    );
  }
}
