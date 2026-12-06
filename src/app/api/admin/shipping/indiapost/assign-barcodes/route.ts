import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { isAdminUser } from '@/lib/auth';
import type { Order } from '@/lib/types';
import { isIndiaPostShipping } from '@/lib/shipping-carrier';
import { sortOrdersForPrint } from '@/lib/order-print-sort';
import {
  ensureBatchOfficialIndiaPostBarcodes,
  getIndiaPostBarcodePools,
} from '@/lib/indiapost-pool-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Assigns official India Post UPU S10 barcodes (CX / EY) sequentially in chronological
 * oldest-first order for paid India Post orders that don't have one yet.
 * Already-assigned orders reuse their existing barcode without consuming new ones.
 */
export async function POST(request: NextRequest) {
  try {
    const userClient = await createClient();
    const {
      data: { user },
    } = await userClient.auth.getUser();

    if (!user || !isAdminUser(user)) {
      return NextResponse.json(
        { error: 'Unauthorized. Admin privileges required.' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const rawIds = Array.isArray(body?.orderIds) ? body.orderIds : [];
    const orderIds = rawIds
      .map((id: unknown) => (typeof id === 'string' ? id.trim() : ''))
      .filter(Boolean);

    if (orderIds.length === 0) {
      return NextResponse.json(
        { error: 'orderIds array is required.' },
        { status: 400 }
      );
    }

    const supabase = createAdminClient();
    const { data: orders, error: fetchErr } = await supabase
      .from('orders')
      .select('*')
      .in('id', orderIds)
      .order('created_at', { ascending: true });

    if (fetchErr || !orders) {
      return NextResponse.json(
        { error: fetchErr?.message || 'Could not load orders.' },
        { status: 500 }
      );
    }

    const orderedIndiaPost = sortOrdersForPrint(
      (orders as Order[]).filter((o) => isIndiaPostShipping(o.shipping_address)),
      'oldest_first',
      orderIds
    );

    const assigned: Record<
      string,
      {
        barcode: string | null;
        serviceType: 'SP' | 'BP';
        contractNo: string;
        alreadyAssigned: boolean;
        unpaidSkipped?: boolean;
      }
    > = {};

    let newlyAllocatedCount = 0;
    let skippedUnpaidCount = 0;

    const allocationMap = await ensureBatchOfficialIndiaPostBarcodes(orderedIndiaPost);

    for (const order of orderedIndiaPost) {
      const res = allocationMap.get(order.id);
      if (!res) continue;
      assigned[order.id] = {
        barcode: res.barcode,
        serviceType: res.serviceType,
        contractNo: res.contractNo,
        alreadyAssigned: res.alreadyAssigned,
        unpaidSkipped: res.unpaidSkipped,
      };
      if (res.barcode && !res.alreadyAssigned) {
        newlyAllocatedCount++;
      }
      if (res.unpaidSkipped) {
        skippedUnpaidCount++;
      }
    }

    const pools = await getIndiaPostBarcodePools();

    return NextResponse.json({
      success: true,
      assigned,
      newlyAllocatedCount,
      skippedUnpaidCount,
      pools,
    });
  } catch (err: any) {
    console.error('[India Post Assign Barcodes] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to assign official India Post barcodes' },
      { status: 500 }
    );
  }
}
