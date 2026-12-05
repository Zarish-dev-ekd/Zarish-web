import { NextResponse } from 'next/server';
import { reconcilePendingOrderWithRazorpay } from '@/lib/orderFulfillment';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Checks Razorpay directly for a pending checkout order (e.g., when a customer
 * returns from Google Pay / PhonePe inside a mobile or Instagram in-app browser
 * and the Razorpay JS handler did not fire).
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const orderNumber = typeof body?.orderNumber === 'string' ? body.orderNumber.trim() : '';
    const razorpayOrderId =
      typeof body?.razorpayOrderId === 'string' ? body.razorpayOrderId.trim() : '';

    if (!orderNumber || !razorpayOrderId) {
      return NextResponse.json(
        { error: 'orderNumber and razorpayOrderId are required.' },
        { status: 400 }
      );
    }

    const result = await reconcilePendingOrderWithRazorpay({
      orderNumber,
      expectedRazorpayOrderId: razorpayOrderId,
    });

    if (result.status === 'not_found') {
      return NextResponse.json({ paid: false, status: 'not_found' }, { status: 404 });
    }

    return NextResponse.json(
      {
        paid: result.paid,
        status: result.status,
        orderNumber: result.orderNumber || orderNumber,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    );
  } catch (err: any) {
    console.error('[Razorpay Check Status] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Could not verify payment status' },
      { status: 500 }
    );
  }
}
