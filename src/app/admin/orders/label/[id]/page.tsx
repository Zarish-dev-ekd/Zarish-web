import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createAdminClient } from '@/utils/supabase/admin';
import type { Order } from '@/lib/types';
import { STORE_SENDER_CONFIG } from '@/lib/indiapost';
import { isIndiaPostShipping, resolveIndiaPostLabelMeta } from '@/lib/shipping-carrier';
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

  const { addr, isSpeedPost, serviceLabel, trackingBarcode } = resolveIndiaPostLabelMeta({
    address: orderData.shipping_address,
    orderNumber: orderData.order_number,
    trackingNumber: orderData.tracking_number,
  });

  return (
    <LabelPrintClient
      order={orderData}
      addr={addr}
      trackingBarcode={trackingBarcode}
      isSpeedPost={isSpeedPost}
      serviceLabel={serviceLabel}
      sender={STORE_SENDER_CONFIG}
    />
  );
}
