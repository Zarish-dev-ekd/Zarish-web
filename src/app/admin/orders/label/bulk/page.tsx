import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createAdminClient } from '@/utils/supabase/admin';
import type { Order } from '@/lib/types';
import { STORE_SENDER_CONFIG } from '@/lib/indiapost';
import { isIndiaPostShipping, resolveIndiaPostLabelMeta } from '@/lib/shipping-carrier';
import { sortOrdersForPrint } from '@/lib/order-print-sort';
import { ensureBatchOfficialIndiaPostBarcodes } from '@/lib/indiapost-pool-server';
import BulkLabelPrintClient, { BulkLabelItem } from './BulkLabelPrintClient';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata: Metadata = {
  title: 'Bulk India Post Shipping Labels | ZARISH Admin',
};

interface BulkLabelPageProps {
  searchParams: Promise<{ ids?: string }>;
}

export default async function BulkIndiaPostLabelPage({ searchParams }: BulkLabelPageProps) {
  const { ids } = await searchParams;

  if (!ids) {
    notFound();
  }

  const orderIds = ids
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (orderIds.length === 0) {
    notFound();
  }

  const supabase = createAdminClient();

  const { data: orders, error } = await supabase
    .from('orders')
    .select('*, items:order_items(*, product:products(sku))')
    .in('id', orderIds)
    .order('created_at', { ascending: true });

  if (error || !orders || orders.length === 0) {
    notFound();
  }

  // Sort strictly oldest-first -> newest-last so both printed labels and allocated
  // sequential India Post barcodes follow exact chronological order.
  const indiaPostOrders = sortOrdersForPrint(
    (orders as Order[]).filter((order) =>
      isIndiaPostShipping(order.shipping_address)
    ),
    'oldest_first',
    orderIds
  );

  if (indiaPostOrders.length === 0) {
    notFound();
  }

  const items: BulkLabelItem[] = [];
  let newlyAllocatedCount = 0;
  let skippedUnpaidCount = 0;
  let poolError: string | null = null;

  let allocationMap = new Map<string, Awaited<ReturnType<typeof ensureBatchOfficialIndiaPostBarcodes>> extends Map<string, infer V> ? V : never>();
  try {
    allocationMap = await ensureBatchOfficialIndiaPostBarcodes(indiaPostOrders);
  } catch (err: any) {
    poolError = err?.message || 'Could not allocate official India Post barcodes.';
  }

  for (const order of indiaPostOrders) {
    let effectiveTracking = order.tracking_number || null;
    let allocatedContractNo: string | null = null;

    const allocation = allocationMap.get(order.id);
    if (allocation) {
      if (allocation.barcode) {
        effectiveTracking = allocation.barcode;
        allocatedContractNo = allocation.contractNo;
        if (!allocation.alreadyAssigned) {
          newlyAllocatedCount++;
        }
      } else if (allocation.unpaidSkipped) {
        allocatedContractNo = allocation.contractNo;
        skippedUnpaidCount++;
      } else if (allocation.error && !poolError) {
        poolError = allocation.error;
      }
    }

    const enrichedOrder: Order = {
      ...order,
      tracking_number: effectiveTracking,
    };

    const {
      addr,
      isSpeedPost,
      serviceLabel,
      trackingBarcode,
      isOfficialBarcode,
      contractNo,
    } = resolveIndiaPostLabelMeta({
      address: enrichedOrder.shipping_address,
      orderNumber: enrichedOrder.order_number,
      trackingNumber: enrichedOrder.tracking_number,
      contractNo: allocatedContractNo,
    });

    const customerName = addr.fullName || enrichedOrder.customer_name || 'Customer';
    const customerPhone = addr.phone || enrichedOrder.customer_phone || '';
    const bookingDate = new Date(enrichedOrder.created_at).toLocaleDateString('en-GB');

    items.push({
      order: enrichedOrder,
      addr,
      trackingBarcode,
      isOfficialBarcode,
      contractNo,
      isSpeedPost,
      serviceLabel,
      customerName,
      customerPhone,
      bookingDate,
    });
  }

  return (
    <BulkLabelPrintClient
      items={items}
      sender={STORE_SENDER_CONFIG}
      newlyAllocatedCount={newlyAllocatedCount}
      skippedUnpaidCount={skippedUnpaidCount}
      poolError={poolError}
    />
  );
}
