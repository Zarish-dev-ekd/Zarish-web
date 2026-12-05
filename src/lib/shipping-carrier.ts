import type { ShippingAddress } from '@/lib/types';

export type ShippingCarrier = 'india-post' | 'dtdc' | 'unknown';

type ShippingAddressValue = Partial<ShippingAddress> | string | null | undefined;

function parseShippingAddress(value: ShippingAddressValue): Partial<ShippingAddress> {
  if (!value) return {};

  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as Partial<ShippingAddress>;
    } catch {
      return {};
    }
  }

  return value;
}

/**
 * Resolves the carrier selected at checkout. This intentionally does not infer
 * a carrier for legacy/unknown orders: only an explicit India Post selection
 * may use India Post booking and official label routes.
 */
export function getShippingCarrier(value: ShippingAddressValue): ShippingCarrier {
  const address = parseShippingAddress(value);
  const selectedMethod = `${address.deliveryMethod || ''} ${address.deliveryMethodTitle || ''}`
    .trim()
    .toLowerCase();

  if (selectedMethod.includes('dtdc')) return 'dtdc';

  if (
    selectedMethod.includes('india_post') ||
    selectedMethod.includes('india post') ||
    selectedMethod.includes('parcel') ||
    selectedMethod.includes('ems') ||
    selectedMethod.includes('speed post') ||
    selectedMethod.includes('speed_post')
  ) {
    return 'india-post';
  }

  return 'unknown';
}

export function isIndiaPostShipping(value: ShippingAddressValue): boolean {
  return getShippingCarrier(value) === 'india-post';
}

export function isDtdcShipping(value: ShippingAddressValue): boolean {
  return getShippingCarrier(value) === 'dtdc';
}
