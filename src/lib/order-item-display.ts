import type { OrderItem, Product, ProductColor, ProductImage, ShippingAddress } from '@/lib/types';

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

export interface AvailableSizeColorOption {
  name: string;
  hexCode: string;
  stock: number;
  image: ProductImage | null;
}

export interface SizeMatchedProductDisplay {
  sizeName: string;
  totalSizeStock: number;
  availableColors: AvailableSizeColorOption[];
  defaultImage: ProductImage | null;
}

const FALLBACK_COLOR_HEX: Record<string, string> = {
  black: '#1C1917',
  white: '#F5F5F4',
  ivory: '#FFFFF0',
  cream: '#F5EFE6',
  beige: '#D9C8B4',
  brown: '#6F4E37',
  coffee: '#5C3A21',
  chocolate: '#4A2C1D',
  maroon: '#6B1D2A',
  wine: '#722F37',
  burgundy: '#6E1D33',
  red: '#B91C1C',
  pink: '#E68AAE',
  'light pink': '#F2A7C3',
  'baby pink': '#F4C2C2',
  'dusty pink': '#D49A9A',
  peach: '#F4B99B',
  green: '#2E6F40',
  'light green': '#9CC49A',
  'mint green': '#A8D5BA',
  olive: '#6B7B3C',
  sage: '#9CAF88',
  teal: '#0F766E',
  blue: '#2563EB',
  'light blue': '#93C5FD',
  'sky blue': '#7DD3FC',
  'peacock blue': '#0F5E6E',
  navy: '#1E3A5F',
  'navy blue': '#1E3A5F',
  purple: '#7C3AED',
  lavender: '#C4B5FD',
  lilac: '#C8A2C8',
  yellow: '#EAB308',
  mustard: '#CA8A04',
  orange: '#EA580C',
  rust: '#B45309',
  grey: '#78716C',
  gray: '#78716C',
  gold: '#C5A059',
};

export function resolveColorHex(
  colorName: string,
  allColors?: ProductColor[] | null
): string {
  const target = colorName.trim().toLowerCase();
  if (allColors && allColors.length > 0) {
    const matched = allColors.find((c) => c.name.trim().toLowerCase() === target);
    if (matched?.hex_code) return matched.hex_code;
  }
  return FALLBACK_COLOR_HEX[target] || '#8C7B6B';
}

/**
 * Finds the best ProductImage object belonging to a given color name.
 */
export function findProductImageObjectForColor(
  images: ProductImage[] | null | undefined,
  color?: string | null
): ProductImage | null {
  if (!Array.isArray(images) || images.length === 0) return null;

  const targetColor = (color || '').trim().toLowerCase();
  if (targetColor) {
    const colorMatched = images.filter(
      (img) => extractImageColorName(img) === targetColor && Boolean(img.secure_url)
    );
    if (colorMatched.length > 0) {
      return colorMatched.find((img) => img.role === 'primary') || colorMatched[0];
    }
  }

  return images.find((img) => img.role === 'primary' && Boolean(img.secure_url)) || images[0] || null;
}

/**
 * Resolves the exact cover image, available colors, and stock for a product when
 * filtered by a specific size (e.g. Shop by Size -> XXL).
 *
 * Ensures that if the primary cover color (e.g. Light green) is out of stock in XXL
 * while another color (e.g. Light pink) IS in stock, the card displays the in-stock
 * color's cover photo instead of an unavailable color.
 */
export function resolveProductDisplayForSize(
  product: Product,
  selectedSize?: string | null,
  allColors?: ProductColor[] | null
): SizeMatchedProductDisplay | null {
  const rawSize = (selectedSize || '').trim();
  if (!rawSize) return null;

  const targetSize = rawSize.toLowerCase();
  const primaryImage =
    product.images?.find((img) => img.role === 'primary' && Boolean(img.secure_url)) ||
    product.images?.[0] ||
    null;

  const matchingVariants = (product.variants || []).filter((v) => {
    if (v.is_active === false) return false;
    if ((v.stock_quantity ?? 0) <= 0) return false;
    const slugMatch = v.size?.slug?.trim().toLowerCase() === targetSize;
    const nameMatch = v.size?.name?.trim().toLowerCase() === targetSize;
    return slugMatch || nameMatch;
  });

  if (matchingVariants.length === 0) {
    return {
      sizeName: rawSize.toUpperCase(),
      totalSizeStock: 0,
      availableColors: [],
      defaultImage: primaryImage,
    };
  }

  const canonicalSizeName =
    matchingVariants[0].size?.name?.trim() || rawSize.toUpperCase();

  let totalSizeStock = 0;
  const colorStockMap = new Map<string, { name: string; stock: number }>();

  for (const v of matchingVariants) {
    const qty = Math.max(0, Number(v.stock_quantity ?? 0));
    totalSizeStock += qty;
    const colorName = (v.color || '').trim();
    if (colorName) {
      const key = colorName.toLowerCase();
      const existing = colorStockMap.get(key);
      if (existing) {
        existing.stock += qty;
      } else {
        colorStockMap.set(key, { name: colorName, stock: qty });
      }
    }
  }

  const availableColors: AvailableSizeColorOption[] = Array.from(colorStockMap.values()).map(
    ({ name, stock }) => ({
      name,
      hexCode: resolveColorHex(name, allColors),
      stock,
      image: findProductImageObjectForColor(product.images, name),
    })
  );

  // If the primary cover image's color IS available in this size, keep it first;
  // otherwise the first in-stock color in this size becomes the cover photo.
  const primaryColorKey = primaryImage ? extractImageColorName(primaryImage) : null;
  if (primaryColorKey && availableColors.length > 1) {
    const primaryIdx = availableColors.findIndex(
      (c) => c.name.toLowerCase() === primaryColorKey
    );
    if (primaryIdx > 0) {
      const [primaryOpt] = availableColors.splice(primaryIdx, 1);
      availableColors.unshift(primaryOpt);
    }
  }

  const defaultImage = availableColors[0]?.image || primaryImage;

  return {
    sizeName: canonicalSizeName,
    totalSizeStock,
    availableColors,
    defaultImage,
  };
}

/**
 * Converts a color name into a clean URL segment for color-specific product links.
 * Example: "Navy blue" -> "navy-blue", "Off white" -> "off-white"
 */
export function toColorSlug(colorName: string): string {
  return colorName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Resolves a URL color slug (e.g. "navy-blue") back to the product's exact color name
 * (e.g. "Navy blue") by inspecting active variants and tagged images.
 */
export function matchColorNameFromSlug(
  product: Product,
  colorSlug?: string | null
): string | null {
  const raw = (colorSlug || '').trim();
  if (!raw) return null;

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }

  const targetSlug = toColorSlug(decoded);
  const targetLower = decoded.trim().toLowerCase();

  const candidateNames = new Set<string>();
  (product.variants || []).forEach((v) => {
    if (v.color && v.color.trim()) {
      candidateNames.add(v.color.trim());
    }
  });
  (product.images || []).forEach((img) => {
    if (img.color && img.color.trim()) {
      candidateNames.add(img.color.trim());
    } else if (img.alt_text) {
      const m = img.alt_text.match(/\[Color:\s*([^\]]+)\]/i);
      if (m?.[1]?.trim()) {
        candidateNames.add(m[1].trim());
      }
    }
  });

  for (const name of candidateNames) {
    if (name.toLowerCase() === targetLower || toColorSlug(name) === targetSlug) {
      return name;
    }
  }

  return null;
}

/**
 * Builds a clean shareable product URL that gives WhatsApp / Instagram / Facebook
 * a color-specific Open Graph preview image (e.g. /products/floral-cotton/navy-blue).
 */
export function buildProductShareUrl(
  slug: string,
  colorName?: string | null,
  sizeName?: string | null,
  origin = 'https://www.zarishbynehalamufeed.com'
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const colorSegment = colorName ? toColorSlug(colorName) : '';
  const basePath = colorSegment
    ? `${cleanOrigin}/products/${slug}/${colorSegment}`
    : `${cleanOrigin}/products/${slug}`;

  const cleanSize = (sizeName || '').trim();
  if (cleanSize && cleanSize.toLowerCase() !== 'standard') {
    return `${basePath}?size=${encodeURIComponent(cleanSize)}`;
  }

  return basePath;
}

/**
 * Optimizes Cloudinary product image URLs for social/WhatsApp Open Graph previews
 * (forces standard JPEG under WhatsApp's 300-600KB preview limit so previews always load crisply).
 */
export function optimizeOgImageUrl(rawUrl?: string | null): string {
  const url = (rawUrl || '').trim();
  if (!url) return 'https://www.zarishbynehalamufeed.com/og-image.jpg';

  if (url.includes('res.cloudinary.com') && url.includes('/upload/')) {
    const [prefix, rest] = url.split('/upload/');
    if (prefix && rest) {
      // Strip any existing transform segment before v123456...
      const cleanedRest = rest.replace(/^[^/]*_,[^/]*\//, '');
      return `${prefix}/upload/c_limit,w_1000,q_auto:good,f_jpg/${cleanedRest}`;
    }
  }

  return url;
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
