import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createAdminClient } from '@/utils/supabase/admin';
import type { Order } from '@/lib/types';
import { STORE_SENDER_CONFIG } from '@/lib/indiapost';
import { isIndiaPostShipping, resolveIndiaPostLabelMeta } from '@/lib/shipping-carrier';
import { ensureOrderOfficialIndiaPostBarcode } from '@/lib/indiapost-pool-server';
import LabelPrintClient from './LabelPrintClient';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata: Metadata = {
  title: 'India Post Shipping Label | ZARISH Admin',
};

interface LabelPageProps {
  params: Promise<{ id: string }>;
}

export default async function IndiaPostLabelPage({ params }: LabelPageProps) {
  const { id } = await params;
  const supabase = createAdminClient();

  const { data: order } = await supabase
    .from('orders')
    .select('*, items:order_items(*, product:products(sku))')
    .eq('id', id)
    .maybeSingle();

  if (!order) {
    notFound();
  }

  const orderData = order as Order;

  if (!isIndiaPostShipping(orderData.shipping_address)) {
    notFound();
  }

  let effectiveTrackingNumber = orderData.tracking_number || null;
  let contractNo: string | null = null;
  let allocationNotice: string | null = null;

  try {
    const allocation = await ensureOrderOfficialIndiaPostBarcode(orderData);
    if (allocation.barcode) {
      effectiveTrackingNumber = allocation.barcode;
      contractNo = allocation.contractNo;
    } else if (allocation.unpaidSkipped) {
      contractNo = allocation.contractNo;
      allocationNotice =
        'Order payment is not confirmed yet — official India Post barcode was NOT allocated so purchased barcodes are not wasted.';
    } else if (allocation.error) {
      allocationNotice = allocation.error;
    }
  } catch (err: any) {
    allocationNotice = err?.message || 'Could not allocate official India Post barcode.';
  }

  const enrichedOrder: Order = {
    ...orderData,
    tracking_number: effectiveTrackingNumber,
  };

  const {
    addr,
    isSpeedPost,
    serviceLabel,
    trackingBarcode,
    isOfficialBarcode,
    contractNo: resolvedContractNo,
  } = resolveIndiaPostLabelMeta({
    address: enrichedOrder.shipping_address,
    orderNumber: enrichedOrder.order_number,
    trackingNumber: enrichedOrder.tracking_number,
    contractNo,
  });

  return (
    <LabelPrintClient
      order={enrichedOrder}
      addr={addr}
      trackingBarcode={trackingBarcode}
      isOfficialBarcode={isOfficialBarcode}
      contractNo={resolvedContractNo}
      allocationNotice={allocationNotice}
      isSpeedPost={isSpeedPost}
      serviceLabel={serviceLabel}
      sender={STORE_SENDER_CONFIG}
    />
  );
}
