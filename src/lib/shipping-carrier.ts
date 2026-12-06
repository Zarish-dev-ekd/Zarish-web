import type { ShippingAddress } from '@/lib/types';
import {
  DEFAULT_INDIAPOST_BARCODE_POOLS,
  isValidOfficialIndiaPostBarcode,
} from './indiapost-barcodes';

export type ShippingCarrier = 'india-post' | 'dtdc' | 'unknown';
export type IndiaPostServiceType = 'SP' | 'BP';

export type ShippingAddressValue = Partial<ShippingAddress> | string | null | undefined;

export function parseShippingAddress(value: ShippingAddressValue): Partial<ShippingAddress> {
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

/**
 * Resolves whether an India Post shipment is EMS Speed Post ('SP') or Business Parcel ('BP').
 * Trusts explicit checkout method/title before checking barcode prefixes so unbooked
 * placeholder codes or sandbox barcodes never turn a Normal Parcel order into Speed Post.
 */
export function getIndiaPostServiceType(
  value: ShippingAddressValue,
  trackingNumber?: string | null
): IndiaPostServiceType {
  const address = parseShippingAddress(value);
  const methodText = `${address.deliveryMethod || ''} ${address.deliveryMethodTitle || ''}`
    .trim()
    .toLowerCase();

  if (methodText.includes('speed') || methodText.includes('ems')) {
    return 'SP';
  }

  if (
    methodText.includes('india_post') ||
    methodText.includes('india post') ||
    methodText.includes('parcel') ||
    methodText.includes('standard') ||
    methodText.includes('normal')
  ) {
    return 'BP';
  }

  // Fallback for legacy orders without saved checkout deliveryMethod metadata
  const code = (trackingNumber || '').trim().toUpperCase();
  if (code.startsWith('SP') || code.startsWith('E')) {
    return 'SP';
  }
  if (code.startsWith('BP') || code.startsWith('C')) {
    return 'BP';
  }

  const state = (address.state || '').trim().toLowerCase();
  return state && state !== 'kerala' ? 'SP' : 'BP';
}

/**
 * Computes consistent label metadata (barcode, service badge, contract number, parsed address)
 * shared by both single-order and bulk India Post label print pages.
 *
 * IMPORTANT: Never fabricates fake 12-character SP/BP barcodes. Only genuine 13-character
 * official India Post UPU S10 barcodes (e.g. CX075310540IN or EY593396903IN) are rendered.
 */
export function resolveIndiaPostLabelMeta(params: {
  address: ShippingAddressValue;
  orderNumber?: string | null;
  trackingNumber?: string | null;
  contractNo?: string | null;
}): {
  addr: ShippingAddress;
  serviceType: IndiaPostServiceType;
  isSpeedPost: boolean;
  serviceLabel: 'SPEED POST' | 'BUSINESS PARCEL';
  trackingBarcode: string;
  isOfficialBarcode: boolean;
  contractNo: string;
} {
  const addr = parseShippingAddress(params.address) as ShippingAddress;
  const serviceType = getIndiaPostServiceType(addr, params.trackingNumber);
  const isSpeedPost = serviceType === 'SP';
  const trimmedTracking = (params.trackingNumber || '').trim().toUpperCase();
  const isOfficialBarcode = isValidOfficialIndiaPostBarcode(trimmedTracking);
  const trackingBarcode = isOfficialBarcode ? trimmedTracking : '';
  const contractNo =
    (params.contractNo || '').trim() || DEFAULT_INDIAPOST_BARCODE_POOLS[serviceType].contractNo;

  return {
    addr,
    serviceType,
    isSpeedPost,
    serviceLabel: isSpeedPost ? 'SPEED POST' : 'BUSINESS PARCEL',
    trackingBarcode,
    isOfficialBarcode,
    contractNo,
  };
}
