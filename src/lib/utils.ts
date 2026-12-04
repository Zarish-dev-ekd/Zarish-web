/* ============================================================
   ZARISH — Utility Functions
   ============================================================ */

import { CURRENCY } from './constants';

/**
 * Merge CSS class names, filtering out falsy values.
 */
export function cn(...classes: (string | undefined | null | false)[]): string {
  return classes.filter(Boolean).join(' ');
}

/**
 * Format a price with currency symbol.
 */
export function formatPrice(amount: number): string {
  return new Intl.NumberFormat(CURRENCY.locale, {
    style: 'currency',
    currency: CURRENCY.code,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

/**
 * Calculate discount percentage.
 */
export function getDiscountPercent(price: number, compareAt: number): number {
  if (compareAt <= price) return 0;
  return Math.round(((compareAt - price) / compareAt) * 100);
}

/**
 * Generate a Cloudinary optimized URL with transformations.
 */
export function getCloudinaryUrl(
  publicId: string,
  options: {
    width?: number;
    height?: number;
    quality?: number | string;
    format?: string;
    crop?: string;
  } = {}
): string {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || 'sjo0iipf';
  if (!cloudName) return '';

  const transforms: string[] = [];
  if (options.width) transforms.push(`w_${options.width}`);
  if (options.height) transforms.push(`h_${options.height}`);
  transforms.push(`q_${options.quality || 'auto'}`);
  transforms.push(`f_${options.format || 'auto'}`); // Auto-converts PNG/JPG to WebP/AVIF!
  if (options.crop) transforms.push(`c_${options.crop}`);
  else if (options.width || options.height) transforms.push('c_fill');

  const transformation = transforms.join(',');
  return `https://res.cloudinary.com/${cloudName}/image/upload/${transformation}/${publicId}`;
}

/**
 * Automatically injects WebP/AVIF automatic optimization (f_auto,q_auto)
 * into any existing Cloudinary URL.
 */
export function optimizeCloudinaryUrl(
  url: string | null | undefined,
  options: { width?: number; height?: number } = {}
): string {
  if (!url) return '';
  if (!url.includes('res.cloudinary.com')) return url;

  // Build transformation string
  const transforms = ['f_auto', 'q_auto'];
  if (options.width) transforms.push(`w_${options.width}`);
  if (options.height) transforms.push(`h_${options.height}`);
  const transformStr = transforms.join(',');

  // If already has transformation, avoid duplicate
  if (url.includes('/f_auto')) return url;

  // Insert f_auto,q_auto after /image/upload/
  return url.replace('/image/upload/', `/image/upload/${transformStr}/`);
}

/**
 * Generate a slug from a string.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Truncate text to a maximum length.
 */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength).trimEnd() + '…';
}

/**
 * Resolves a unique slug for a product by checking existing slugs in Supabase.
 * If baseSlug (e.g. "german-rayon-co-ord-set") is taken, appends -2, -3, etc.
 */
export async function resolveUniqueProductSlug(
  supabaseClient: any,
  baseTextOrSlug: string,
  excludeProductId?: string
): Promise<string> {
  const clean = slugify(baseTextOrSlug) || 'product';

  try {
    let query = supabaseClient
      .from('products')
      .select('id, slug')
      .ilike('slug', `${clean}%`);

    if (excludeProductId) {
      query = query.neq('id', excludeProductId);
    }

    const { data, error } = await query;
    if (error || !data || data.length === 0) {
      return clean;
    }

    const existingSlugs = new Set(
      data.map((p: any) => (p.slug ? p.slug.toLowerCase().trim() : ''))
    );

    if (!existingSlugs.has(clean)) {
      return clean;
    }

    let counter = 2;
    while (existingSlugs.has(`${clean}-${counter}`)) {
      counter++;
    }

    return `${clean}-${counter}`;
  } catch {
    return clean;
  }
}

/**
 * Standard apparel size ranking so clothing sizes ALWAYS appear
 * in natural fashion order (XXS -> XS -> S -> M -> L -> XL -> XXL/2XL -> XXXL/3XL -> 4XL -> 5XL -> FREE SIZE),
 * even if custom sizes were added later with display_order = 0.
 */
export function getApparelSizeRank(sizeName: string | null | undefined): number {
  const raw = (sizeName || '').trim().toUpperCase();
  if (!raw) return 9999;

  const compact = raw.replace(/[\s\-_]+/g, '');

  const fixedRanks: Record<string, number> = {
    XXXS: 10,
    '3XS': 10,
    XXS: 20,
    '2XS': 20,
    XS: 30,
    S: 40,
    SMALL: 40,
    M: 50,
    MEDIUM: 50,
    L: 60,
    LARGE: 60,
    XL: 70,
    '1XL': 70,
    XXL: 80,
    '2XL': 80,
    XXXL: 90,
    '3XL': 90,
    XXXXL: 100,
    '4XL': 100,
    XXXXXL: 110,
    '5XL': 110,
    XXXXXXL: 120,
    '6XL': 120,
    '7XL': 130,
    '8XL': 140,
    '9XL': 150,
    '10XL': 160,
    FREESIZE: 500,
    FREE: 500,
    ONESIZE: 505,
    OS: 505,
    STANDARD: 510,
  };

  if (compact in fixedRanks) {
    return fixedRanks[compact];
  }

  const nxlMatch = compact.match(/^(\d+)XL$/);
  if (nxlMatch) {
    return 60 + parseInt(nxlMatch[1], 10) * 10;
  }

  const xRepeatMatch = compact.match(/^(X+)L$/);
  if (xRepeatMatch) {
    return 60 + xRepeatMatch[1].length * 10;
  }

  const numMatch = compact.match(/^(\d+(?:\.\d+)?)$/);
  if (numMatch) {
    return 200 + parseFloat(numMatch[1]);
  }

  return 1000;
}

/**
 * Sorts any array of size-like items into natural apparel order
 * (XS -> S -> M -> L -> XL -> XXL -> XXXL -> 4XL -> ... -> FREE SIZE).
 */
export function sortSizesByApparelOrder<T extends { name: string; display_order?: number | null }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const rankA = getApparelSizeRank(a.name);
    const rankB = getApparelSizeRank(b.name);
    if (rankA !== rankB) return rankA - rankB;

    const orderA = a.display_order ?? 9999;
    const orderB = b.display_order ?? 9999;
    if (orderA !== orderB) return orderA - orderB;

    return a.name.localeCompare(b.name);
  });
}

export const RESTOCKING_SOON_TAG = 'restocking_soon';

/**
 * Checks whether an admin marked a product as "This item will restock".
 */
export function isProductRestockingSoon(
  product: { tags?: string[] | null } | null | undefined
): boolean {
  if (!product?.tags || !Array.isArray(product.tags)) return false;
  return product.tags.includes(RESTOCKING_SOON_TAG);
}

