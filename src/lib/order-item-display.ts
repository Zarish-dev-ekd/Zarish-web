import type { OrderItem, ProductImage, ShippingAddress } from '@/lib/types';

export interface StoredItemVariantMeta {
  productId?: string | null;
  size?: string | null;
  color?: string | null;
  quantity?: number | null;
}

export function parseShippingAddressObject(
  shippingAddress: ShippingAddress | string | null | undefined
): Record<string, any> {
  if (!shippingAddress) return {};
  if (typeof shippingAddress === 'string') {
    try {
      const parsed = JSON.parse(shippingAddress);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return shippingAddress as Record<string, any>;
}

/**
 * Resolves the customer-selected color for an order item.
 * Checks direct item fields first, then falls back to `shipping_address._itemMeta`
 * where create-order persists per-item variant colors.
 */
export function getOrderItemColor(
  shippingAddress: ShippingAddress | string | null | undefined,
  item: Partial<OrderItem> & Record<string, any>,
  itemIndex?: number
): string | null {
  const direct = item?.color || item?.color_name || item?.variant_color;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }

  const addr = parseShippingAddressObject(shippingAddress);
  const metaList: StoredItemVariantMeta[] = Array.isArray(addr?._itemMeta) ? addr._itemMeta : [];
  if (metaList.length === 0) return null;

  const itemProductId = item?.product_id || item?.productId || null;
  const itemSize = (item?.size || '').trim().toLowerCase();

  // 1. Exact index match when product matches (handles duplicate product in different colors)
  if (typeof itemIndex === 'number' && metaList[itemIndex]) {
    const atIdx = metaList[itemIndex];
    const sameProduct = !itemProductId || !atIdx.productId || atIdx.productId === itemProductId;
    const sameSize =
      !itemSize || !atIdx.size || atIdx.size.trim().toLowerCase() === itemSize;
    if (sameProduct && sameSize && typeof atIdx.color === 'string' && atIdx.color.trim()) {
      return atIdx.color.trim();
    }
  }

  // 2. Match by productId + size
  if (itemProductId) {
    const exactMatch = metaList.find(
      (m) =>
        m.productId === itemProductId &&
        (!itemSize || (m.size || '').trim().toLowerCase() === itemSize) &&
        typeof m.color === 'string' &&
        m.color.trim().length > 0
    );
    if (exactMatch?.color) {
      return exactMatch.color.trim();
    }

    // 3. Fallback match by productId alone
    const productMatch = metaList.find(
      (m) => m.productId === itemProductId && typeof m.color === 'string' && m.color.trim().length > 0
    );
    if (productMatch?.color) {
      return productMatch.color.trim();
    }
  }

  return null;
}

/**
 * Extracts the color tag stored on a ProductImage (either explicit `color` field
 * or `[Color: Peacock blue]` prefix inside `alt_text`).
 */
export function extractImageColorName(
  img: Partial<ProductImage> & { color?: string | null; alt_text?: string | null }
): string | null {
  if (typeof img?.color === 'string' && img.color.trim()) {
    return img.color.trim().toLowerCase();
  }
  if (typeof img?.alt_text === 'string') {
    const match = img.alt_text.match(/^\[Color:\s*([^\]]+)\]/i);
    if (match?.[1]?.trim()) {
      return match[1].trim().toLowerCase();
    }
  }
  return null;
}

/**
 * Picks the best product image URL for a requested color.
 * Matches `[Color: ...]` image tags case-insensitively before falling back to primary/first image.
 */
export function resolveProductImageForColor(
  images: Array<Partial<ProductImage> & { color?: string | null }> | null | undefined,
  color?: string | null
): string {
  if (!Array.isArray(images) || images.length === 0) return '';

  const targetColor = (color || '').trim().toLowerCase();
  if (targetColor) {
    const colorMatched = images.filter(
      (img) => extractImageColorName(img) === targetColor && Boolean(img.secure_url)
    );
    if (colorMatched.length > 0) {
      const primaryColorImg = colorMatched.find((img) => img.role === 'primary');
      return (primaryColorImg?.secure_url || colorMatched[0].secure_url || '').trim();
    }
  }

  const primaryImg = images.find((img) => img.role === 'primary' && Boolean(img.secure_url));
  return (primaryImg?.secure_url || images.find((img) => img.secure_url)?.secure_url || '').trim();
}

/**
 * Formats clean recipient address lines for shipping labels without double commas or stray separators.
 */
export function formatLabelAddressLines(addr: Partial<ShippingAddress>): {
  streetLine: string;
  cityStateLine: string;
  cityStatePinLine: string;
} {
  const streetParts = [addr.addressLine1, addr.addressLine2]
    .map((s) => (typeof s === 'string' ? s.trim().replace(/,\s*$/, '') : ''))
    .filter(Boolean);
  const streetLine = streetParts.join(', ');

  const cityStateParts = [addr.city, addr.state]
    .map((s) => (typeof s === 'string' ? s.trim().replace(/,\s*$/, '') : ''))
    .filter(Boolean);
  const cityStateLine = cityStateParts.join(', ');

  const pin = typeof addr.postalCode === 'string' ? addr.postalCode.trim() : '';
  const cityStatePinLine =
    cityStateLine && pin
      ? `${cityStateLine} - ${pin}`
      : cityStateLine || (pin ? `PIN ${pin}` : '');

  return { streetLine, cityStateLine, cityStatePinLine };
}

export interface CustomerOrderStatusInfo {
  key: 'payment_pending' | 'payment_failed' | 'placed' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
  title: string;
  badgeText: string;
  message: string;
  tone: 'warning' | 'danger' | 'neutral' | 'brand' | 'teal' | 'success';
  /** 0=Confirmed/Placed, 1=Processing, 2=Shipped, 3=Delivered, -1=not active progress */
  stepIndex: number;
  showExpectedDate: boolean;
  isPaid: boolean;
}

/**
 * Maps an order's payment_status + admin order_status to exact customer-facing copy
 * so unpaid pending orders never display as "Confirmed" and every admin status change
 * (Placed / Confirmed / Processing / Shipped / Delivered / Cancelled) matches 1-to-1.
 */
export function getCustomerOrderStatusInfo(order: {
  order_status?: string | null;
  payment_status?: string | null;
  payment_method?: string | null;
  tracking_number?: string | null;
}): CustomerOrderStatusInfo {
  const normOrder = (order.order_status || 'placed').trim().toLowerCase();
  const normPay = (order.payment_status || 'pending').trim().toLowerCase();
  const isCod = (order.payment_method || '').trim().toLowerCase() === 'cod';
  const isPaid = normPay === 'paid';
  const isPaymentFailed = normPay === 'failed';
  const tracking = (order.tracking_number || '').trim();

  if (normOrder === 'cancelled') {
    return {
      key: 'cancelled',
      title: 'Cancelled',
      badgeText: 'Cancelled',
      message: 'This order has been cancelled. Please contact ZARISH support if you need help.',
      tone: 'danger',
      stepIndex: -1,
      showExpectedDate: false,
      isPaid,
    };
  }

  // Unpaid online order still in initial placed/pending state — do NOT claim Confirmed!
  if (!isPaid && !isCod && (normOrder === 'placed' || normOrder === 'pending')) {
    if (isPaymentFailed) {
      return {
        key: 'payment_failed',
        title: 'Payment Failed',
        badgeText: 'Payment Failed',
        message: 'Payment did not go through for this order. No amount was captured — please place a new order.',
        tone: 'danger',
        stepIndex: -1,
        showExpectedDate: false,
        isPaid: false,
      };
    }
    return {
      key: 'payment_pending',
      title: 'Payment Pending',
      badgeText: 'Payment Pending',
      message:
        'Payment has not been confirmed for this order yet. If your account was debited, tap Refresh Status or contact us on WhatsApp.',
      tone: 'warning',
      stepIndex: -1,
      showExpectedDate: false,
      isPaid: false,
    };
  }

  switch (normOrder) {
    case 'delivered':
      return {
        key: 'delivered',
        title: 'Delivered',
        badgeText: 'Delivered',
        message: 'Package delivered to your doorstep. Thank you for choosing ZARISH.',
        tone: 'success',
        stepIndex: 3,
        showExpectedDate: true,
        isPaid,
      };
    case 'shipped':
      return {
        key: 'shipped',
        title: 'Shipped',
        badgeText: 'Shipped',
        message: tracking
          ? `Your order has been dispatched. Tracking / AWB: ${tracking}`
          : 'Your order has been dispatched and is currently on its way to you.',
        tone: 'teal',
        stepIndex: 2,
        showExpectedDate: true,
        isPaid,
      };
    case 'processing':
      return {
        key: 'processing',
        title: 'Processing',
        badgeText: 'Processing (Handcrafting)',
        message: 'Your garment is being carefully prepared and packed for dispatch.',
        tone: 'brand',
        stepIndex: 1,
        showExpectedDate: true,
        isPaid,
      };
    case 'confirmed':
      return {
        key: 'confirmed',
        title: 'Confirmed',
        badgeText: 'Confirmed',
        message: "Your order is confirmed. We're preparing these items for shipping.",
        tone: 'neutral',
        stepIndex: 0,
        showExpectedDate: true,
        isPaid,
      };
    case 'placed':
    default:
      return {
        key: 'placed',
        title: 'Order Placed',
        badgeText: 'Placed',
        message: 'Your order has been received and will be confirmed shortly.',
        tone: 'neutral',
        stepIndex: 0,
        showExpectedDate: true,
        isPaid,
      };
  }
}
