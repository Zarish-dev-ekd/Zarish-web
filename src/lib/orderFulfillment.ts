import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/utils/supabase/admin';
import { sendOrderConfirmationEmail, sendAdminNewOrderEmail } from '@/lib/email';
import { fetchRazorpayOrderPayments, isRazorpayConfigured } from '@/lib/razorpay';

export interface FulfillOrderParams {
  orderNumber?: string;
  razorpayOrderId?: string;
  razorpayPaymentId: string;
  razorpaySignature?: string;
  paymentAmountInPaise: number;
  source: 'verify' | 'webhook' | 'reconcile';
}

export interface ReconcileOrderResult {
  paid: boolean;
  status:
    | 'already_paid'
    | 'recovered'
    | 'unpaid'
    | 'failed_on_razorpay'
    | 'not_found'
    | 'no_razorpay_order'
    | 'error';
  orderNumber?: string;
  paymentId?: string;
  paymentStatus?: string;
  error?: string;
}

export interface FulfillOrderResult {
  success: boolean;
  alreadyPaid?: boolean;
  orderNumber?: string;
  error?: string;
}

/**
 * Idempotently fulfills a paid order in Supabase:
 * 1. Checks current order status to prevent duplicate processing
 * 2. Validates amount paid against order total in database
 * 3. Updates payment_status to 'PAID' and order_status to 'confirmed'
 * 4. Deducts inventory stock
 * 5. Increments coupon usage count
 * 6. Dispatches customer and admin confirmation emails
 */
export async function fulfillPaidOrder(params: FulfillOrderParams): Promise<FulfillOrderResult> {
  const {
    orderNumber,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    paymentAmountInPaise,
    source,
  } = params;

  try {
    const supabase = createAdminClient();

    // Query order with its line items
    let query = supabase.from('orders').select('*, items:order_items(*)');
    if (orderNumber) {
      query = query.eq('order_number', orderNumber);
    } else if (razorpayOrderId) {
      query = query.eq('razorpay_order_id', razorpayOrderId);
    } else {
      return { success: false, error: 'No order identifier provided' };
    }

    const { data: order, error: fetchErr } = await query.maybeSingle();

    if (fetchErr || !order) {
      console.error(`[Order Fulfillment - ${source}] Order not found:`, { orderNumber, razorpayOrderId });
      return { success: false, error: 'Order not found in database.' };
    }

    // ── IDEMPOTENCY CHECK ──
    const isAlreadyPaid =
      order.payment_status?.toUpperCase() === 'PAID' ||
      order.payment_status?.toLowerCase() === 'paid';

    if (isAlreadyPaid) {
      console.info(
        `[Order Fulfillment - ${source}] Order ${order.order_number} is already marked PAID. Skipping duplicate processing.`
      );
      return {
        success: true,
        alreadyPaid: true,
        orderNumber: order.order_number,
      };
    }

    // ── STRICT AMOUNT VALIDATION ──
    // Amount in database is in INR, paymentAmountInPaise is in paise (₹1 = 100 paise)
    const expectedAmountInPaise = Math.round(Number(order.total_amount) * 100);
    if (Math.abs(paymentAmountInPaise - expectedAmountInPaise) > 1) {
      console.error(
        `[Order Fulfillment - ${source}] Amount mismatch for order ${order.order_number}: received ${paymentAmountInPaise} paise vs expected ${expectedAmountInPaise} paise`
      );
      return {
        success: false,
        error: `Payment amount (${paymentAmountInPaise} paise) does not match order total (${expectedAmountInPaise} paise).`,
      };
    }

    // ── ATOMIC UPDATE ORDER STATUS TO PAID (prevents verify + webhook race double-deduction) ──
    const updatePayload: Record<string, any> = {
      payment_status: 'PAID',
      order_status: 'confirmed',
      razorpay_payment_id: razorpayPaymentId,
      updated_at: new Date().toISOString(),
    };

    if (razorpaySignature) {
      updatePayload.razorpay_signature = razorpaySignature;
    }

    const { data: updatedRows, error: updateErr } = await supabase
      .from('orders')
      .update(updatePayload)
      .eq('id', order.id)
      .or('payment_status.is.null,and(payment_status.neq.PAID,payment_status.neq.paid)')
      .select('id');

    if (updateErr) {
      console.error(`[Order Fulfillment - ${source}] Error updating order to PAID:`, updateErr);
      return { success: false, error: 'Failed to update order status in database.' };
    }

    if (!updatedRows || updatedRows.length === 0) {
      console.info(
        `[Order Fulfillment - ${source}] Order ${order.order_number} was concurrently marked PAID. Skipping duplicate fulfillment.`
      );
      return {
        success: true,
        alreadyPaid: true,
        orderNumber: order.order_number,
      };
    }

    console.info(`[Order Fulfillment - ${source}] Order ${order.order_number} marked as PAID successfully.`);

    // Parse optional variant color metadata saved in shipping_address._itemMeta
    const shippingAddrObj: any =
      typeof order.shipping_address === 'string'
        ? (() => {
            try {
              return JSON.parse(order.shipping_address);
            } catch {
              return {};
            }
          })()
        : order.shipping_address || {};
    const itemMetaList: Array<{ productId?: string; size?: string; color?: string | null }> =
      Array.isArray(shippingAddrObj?._itemMeta) ? shippingAddrObj._itemMeta : [];

    // ── IDEMPOTENT SIZE/VARIANT + PRODUCT STOCK DEDUCTION ──
    if (Array.isArray(order.items) && order.items.length > 0) {
      for (let idx = 0; idx < order.items.length; idx++) {
        const item = order.items[idx];
        if (!item.product_id) continue;

        const qtyToDeduct = Math.max(1, Number(item.quantity || 1));
        const itemSize = (item.size || '').trim().toLowerCase();
        const metaEntry =
          itemMetaList[idx] && itemMetaList[idx].productId === item.product_id
            ? itemMetaList[idx]
            : itemMetaList.find(
                (m) =>
                  m.productId === item.product_id &&
                  (m.size || '').trim().toLowerCase() === itemSize
              );
        const itemColor = (item.color || metaEntry?.color || '').trim().toLowerCase();

        try {
          // 1. Check all variants for this product
          const { data: variants } = await supabase
            .from('product_variants')
            .select('id, stock_quantity, color, is_active, size:sizes(name)')
            .eq('product_id', item.product_id);

          if (variants && variants.length > 0) {
            // Find matching variant(s) by size (and color if provided)
            let candidates = variants.filter((v: any) => v.is_active !== false);
            if (itemColor) {
              const colorMatched = candidates.filter(
                (v: any) => (v.color || '').trim().toLowerCase() === itemColor
              );
              if (colorMatched.length > 0) candidates = colorMatched;
            }
            if (itemSize && itemSize !== 'standard') {
              const sizeMatched = candidates.filter(
                (v: any) => (v.size?.name || '').trim().toLowerCase() === itemSize
              );
              if (sizeMatched.length > 0) candidates = sizeMatched;
            }

            // Deduct across matched variants (prefer variants with positive stock)
            candidates.sort((a: any, b: any) => Number(b.stock_quantity || 0) - Number(a.stock_quantity || 0));
            let remaining = qtyToDeduct;
            const updatedStocks = new Map<string, number>();

            for (const v of candidates) {
              if (remaining <= 0) break;
              const currentQty = Number(v.stock_quantity || 0);
              if (currentQty <= 0) continue;
              const deduct = Math.min(currentQty, remaining);
              const nextQty = Math.max(0, currentQty - deduct);
              remaining -= deduct;
              updatedStocks.set(v.id, nextQty);

              await supabase
                .from('product_variants')
                .update({ stock_quantity: nextQty })
                .eq('id', v.id);
            }

            // Sync products.stock_quantity to exact sum of all variants
            const syncedTotalStock = variants.reduce((sum: number, v: any) => {
              const q = updatedStocks.has(v.id) ? updatedStocks.get(v.id)! : Number(v.stock_quantity || 0);
              return sum + Math.max(0, q);
            }, 0);

            await supabase
              .from('products')
              .update({ stock_quantity: syncedTotalStock })
              .eq('id', item.product_id);
          } else {
            // Fallback for products without variants
            const { data: prod } = await supabase
              .from('products')
              .select('id, stock_quantity')
              .eq('id', item.product_id)
              .single();

            if (prod && typeof prod.stock_quantity === 'number') {
              const newStock = Math.max(0, prod.stock_quantity - qtyToDeduct);
              await supabase
                .from('products')
                .update({ stock_quantity: newStock })
                .eq('id', prod.id);
            }
          }
        } catch (stockErr) {
          console.error(`[Order Fulfillment] Error deducting stock for product ${item.product_id}:`, stockErr);
        }
      }

      // Refresh cached storefront product pages so sold-out sizes update immediately
      try {
        revalidatePath('/', 'layout');
      } catch {
        // Safe to ignore outside Next request context
      }
    }

    // ── INCREMENT COUPON USAGE COUNT ──
    if (order.coupon_code) {
      try {
        const { data: coupon } = await supabase
          .from('coupons')
          .select('id, usage_count')
          .eq('code', order.coupon_code)
          .maybeSingle();

        if (coupon) {
          await supabase
            .from('coupons')
            .update({ usage_count: (coupon.usage_count || 0) + 1 })
            .eq('id', coupon.id);
        }
      } catch (couponErr) {
        console.error(`[Order Fulfillment] Error updating coupon usage for ${order.coupon_code}:`, couponErr);
      }
    }

    // ── ASYNCHRONOUS EMAIL DISPATCH ──
    try {
      const emailItems = (order.items || []).map((it: any, idx: number) => {
        const meta =
          itemMetaList[idx] && itemMetaList[idx].productId === it.product_id
            ? itemMetaList[idx]
            : itemMetaList.find(
                (m) =>
                  m.productId === it.product_id &&
                  (m.size || '').trim().toLowerCase() === (it.size || '').trim().toLowerCase()
              );
        return {
          name: it.product_name || 'Product',
          size: it.size || null,
          color: it.color || meta?.color || null,
          quantity: Number(it.quantity || 1),
          unitPrice: Number(it.unit_price || 0),
          totalPrice: Number(it.total_price || 0),
          imageUrl: it.image_url || null,
        };
      });

      const emailPayload = {
        orderNumber: order.order_number,
        customerName: order.customer_name,
        customerEmail: order.customer_email,
        customerPhone: order.customer_phone,
        shippingAddress: order.shipping_address,
        items: emailItems,
        subtotal: Number(order.total_amount) + Number(order.discount_amount || 0),
        discountAmount: Number(order.discount_amount || 0),
        totalAmount: Number(order.total_amount),
        paymentMethod: 'Razorpay Online Payment',
        notes: order.notes,
      };

      await Promise.allSettled([
        sendOrderConfirmationEmail(emailPayload),
        sendAdminNewOrderEmail(emailPayload),
      ]);
    } catch (emailPrepErr) {
      console.error('[Order Fulfillment] Error preparing emails:', emailPrepErr);
    }

    return {
      success: true,
      orderNumber: order.order_number,
    };
  } catch (err: any) {
    console.error(`[Order Fulfillment - ${source}] Unexpected error:`, err);
    return { success: false, error: err?.message || 'Order fulfillment failed' };
  }
}

/**
 * Directly verifies a pending order against Razorpay's authoritative Orders/Payments API.
 * If Razorpay shows a captured or authorized payment, idempotently fulfills the order
 * (marks PAID, deducts stock, increments coupon usage, sends confirmation emails).
 */
export async function reconcilePendingOrderWithRazorpay(params: {
  orderId?: string;
  orderNumber?: string;
  expectedRazorpayOrderId?: string;
}): Promise<ReconcileOrderResult> {
  if (!isRazorpayConfigured()) {
    return { paid: false, status: 'error', error: 'Razorpay credentials are not configured.' };
  }

  try {
    const supabase = createAdminClient();
    let query = supabase
      .from('orders')
      .select('id, order_number, payment_status, razorpay_order_id, razorpay_payment_id, total_amount');

    if (params.orderId) {
      query = query.eq('id', params.orderId);
    } else if (params.orderNumber) {
      query = query.ilike('order_number', params.orderNumber.trim());
    } else {
      return { paid: false, status: 'not_found', error: 'Order identifier is required.' };
    }

    const { data: order, error: fetchErr } = await query.maybeSingle();
    if (fetchErr || !order) {
      return { paid: false, status: 'not_found', error: 'Order not found.' };
    }

    if (
      params.expectedRazorpayOrderId &&
      order.razorpay_order_id !== params.expectedRazorpayOrderId
    ) {
      return { paid: false, status: 'not_found', error: 'Order reference mismatch.' };
    }

    const isAlreadyPaid =
      order.payment_status?.toUpperCase() === 'PAID' ||
      order.payment_status?.toLowerCase() === 'paid';

    if (isAlreadyPaid) {
      return {
        paid: true,
        status: 'already_paid',
        orderNumber: order.order_number,
        paymentId: order.razorpay_payment_id || undefined,
      };
    }

    if (!order.razorpay_order_id) {
      return {
        paid: false,
        status: 'no_razorpay_order',
        orderNumber: order.order_number,
      };
    }

    const payments = await fetchRazorpayOrderPayments(order.razorpay_order_id);
    const settledPayment =
      payments.find((p) => p.status === 'captured') ||
      payments.find((p) => p.status === 'authorized');

    if (!settledPayment) {
      const hasInFlightPayment = payments.some((p) => p.status === 'created');
      const latestFailed = payments.find((p) => p.status === 'failed');
      if (latestFailed) {
        if (!hasInFlightPayment && String(order.payment_status || '').toLowerCase() !== 'failed') {
          await supabase
            .from('orders')
            .update({
              payment_status: 'failed',
              razorpay_payment_id: latestFailed.id,
              updated_at: new Date().toISOString(),
            })
            .eq('id', order.id)
            .or('payment_status.is.null,and(payment_status.neq.PAID,payment_status.neq.paid)');
        }
        return {
          paid: false,
          status: 'failed_on_razorpay',
          orderNumber: order.order_number,
          paymentId: latestFailed.id,
          paymentStatus: latestFailed.status,
          error: latestFailed.error_description || latestFailed.error_code || 'Payment failed',
        };
      }
      return {
        paid: false,
        status: 'unpaid',
        orderNumber: order.order_number,
      };
    }

    const fulfillRes = await fulfillPaidOrder({
      orderNumber: order.order_number,
      razorpayOrderId: order.razorpay_order_id,
      razorpayPaymentId: settledPayment.id,
      paymentAmountInPaise: settledPayment.amount,
      source: 'reconcile',
    });

    if (!fulfillRes.success) {
      return {
        paid: false,
        status: 'error',
        orderNumber: order.order_number,
        paymentId: settledPayment.id,
        error: fulfillRes.error || 'Failed to fulfill reconciled order.',
      };
    }

    return {
      paid: true,
      status: fulfillRes.alreadyPaid ? 'already_paid' : 'recovered',
      orderNumber: order.order_number,
      paymentId: settledPayment.id,
      paymentStatus: settledPayment.status,
    };
  } catch (err: any) {
    console.error('[Razorpay Reconcile] Unexpected error:', err);
    return {
      paid: false,
      status: 'error',
      error: err?.message || 'Failed to check payment status on Razorpay.',
    };
  }
}
