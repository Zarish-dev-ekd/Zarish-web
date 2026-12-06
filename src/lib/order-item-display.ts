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
