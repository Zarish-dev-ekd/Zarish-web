/**
 * ZARISH — Server-side Atomic India Post Barcode Pool Manager
 *
 * Uses public.store_policies with optimistic compare-and-swap (CAS on updated_at)
 * + cross-check against public.orders.tracking_number so two concurrent print or
 * booking requests can NEVER allocate the same India Post barcode twice.
 */

import { createAdminClient } from '@/utils/supabase/admin';
import type { Order } from './types';
import {
  getIndiaPostServiceType,
  isIndiaPostShipping,
  type IndiaPostServiceType,
} from './shipping-carrier';
import {
  DEFAULT_INDIAPOST_BARCODE_POOLS,
  INDIAPOST_POOL_SLUGS,
  formatUpuS10Barcode,
  isOfficialBarcodeMatchingService,
  normalizePoolConfig,
  summarizeIndiaPostPool,
  type IndiaPostBarcodePoolConfig,
  type IndiaPostBarcodePoolSummary,
} from './indiapost-barcodes';

interface PoolRow {
  slug: string;
  content: unknown;
  updated_at: string;
}

export interface EnsureOrderBarcodeResult {
  barcode: string | null;
  serviceType: IndiaPostServiceType;
  contractNo: string;
  prefix: string;
  alreadyAssigned: boolean;
  unpaidSkipped?: boolean;
  remainingCount?: number;
  error?: string;
}

/**
 * Determines if an order is paid/confirmed and eligible to consume a real purchased India Post barcode.
 * Never wastes paid barcodes on unpaid/pending/failed/cancelled orders.
 */
export function isOrderEligibleForIndiaPostBarcode(
  order: Pick<Order, 'payment_status' | 'order_status'>
): boolean {
  const status = (order.order_status || '').trim().toLowerCase();
  if (status === 'cancelled') return false;

  const pay = (order.payment_status || '').trim().toLowerCase();
  if (pay === 'paid' || pay === 'completed' || pay === 'captured') {
    return true;
  }

  return ['confirmed', 'processing', 'shipped', 'delivered'].includes(status);
}

/**
 * Ensures the pool row exists in store_policies and returns both its parsed config and raw updated_at lock token.
 */
async function loadOrSeedPoolRow(
  serviceType: IndiaPostServiceType
): Promise<{ config: IndiaPostBarcodePoolConfig; updatedAt: string }> {
  const supabase = createAdminClient();
  const slug = INDIAPOST_POOL_SLUGS[serviceType];
  const defaults = DEFAULT_INDIAPOST_BARCODE_POOLS[serviceType];

  const { data: existing, error: selectErr } = await supabase
    .from('store_policies')
    .select('slug, content, updated_at')
    .eq('slug', slug)
    .maybeSingle();

  if (selectErr) {
    throw new Error(`Could not read India Post barcode pool (${slug}): ${selectErr.message}`);
  }

  if (existing) {
    const row = existing as PoolRow;
    const rawContent =
      typeof row.content === 'string'
        ? (() => {
            try {
              return JSON.parse(row.content);
            } catch {
              return null;
            }
          })()
        : row.content;

    return {
      config: normalizePoolConfig(serviceType, rawContent),
      updatedAt: row.updated_at,
    };
  }

  // Auto-seed official Zarish India Post pool row if not present yet
  const nowIso = new Date().toISOString();
  const title =
    serviceType === 'SP'
      ? 'India Post Official Barcode Pool — Speed Post (EY)'
      : 'India Post Official Barcode Pool — Business Parcel (CX)';

  const { error: insertErr } = await supabase.from('store_policies').insert({
    slug,
    title,
    content: defaults,
    updated_at: nowIso,
  });

  if (insertErr && insertErr.code !== '23505') {
    throw new Error(`Could not initialize India Post barcode pool (${slug}): ${insertErr.message}`);
  }

  // Re-fetch so we have the exact DB-formatted updated_at timestamp for CAS
  const { data: seeded, error: refetchErr } = await supabase
    .from('store_policies')
    .select('slug, content, updated_at')
    .eq('slug', slug)
    .single();

  if (refetchErr || !seeded) {
    throw new Error(
      `Could not verify seeded India Post barcode pool (${slug}): ${refetchErr?.message || 'missing row'}`
    );
  }

  return {
    config: normalizePoolConfig(serviceType, (seeded as PoolRow).content),
    updatedAt: (seeded as PoolRow).updated_at,
  };
}

/**
 * Returns live summaries for both Business Parcel (CX) and Speed Post (EY) barcode pools.
 */
export async function getIndiaPostBarcodePools(): Promise<{
  BP: IndiaPostBarcodePoolSummary;
  SP: IndiaPostBarcodePoolSummary;
}> {
  const [bpRow, spRow] = await Promise.all([
    loadOrSeedPoolRow('BP'),
    loadOrSeedPoolRow('SP'),
  ]);

  return {
    BP: summarizeIndiaPostPool(bpRow.config),
    SP: summarizeIndiaPostPool(spRow.config),
  };
}

/**
 * Updates pool configuration (e.g. when a new 5,000 batch is allotted on India Post portal,
 * or to manually skip ahead past barcodes used offline at the counter).
 */
export async function updateIndiaPostBarcodePool(
  serviceType: IndiaPostServiceType,
  patch: Partial<
    Pick<
      IndiaPostBarcodePoolConfig,
      'prefix' | 'contractNo' | 'requestId' | 'startSerial' | 'endSerial' | 'nextSerial' | 'allocationDate' | 'customerId'
    >
  >
): Promise<IndiaPostBarcodePoolSummary> {
  const { config: current } = await loadOrSeedPoolRow(serviceType);

  const nextPrefix = (patch.prefix ?? current.prefix).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(nextPrefix) || nextPrefix === 'SP' || nextPrefix === 'BP') {
    throw new Error(
      `Prefix must be a valid 2-letter India Post prefix (e.g. CX or EY). Received: "${nextPrefix}".`
    );
  }

  const startSerial = Math.floor(Number(patch.startSerial ?? current.startSerial));
  const endSerial = Math.floor(Number(patch.endSerial ?? current.endSerial));
  const nextSerial = Math.floor(Number(patch.nextSerial ?? current.nextSerial));

  if (!Number.isInteger(startSerial) || startSerial < 0 || startSerial > 99999999) {
    throw new Error('Start serial must be an integer between 0 and 99,999,999.');
  }
  if (!Number.isInteger(endSerial) || endSerial < startSerial || endSerial > 99999999) {
    throw new Error('End serial must be greater than or equal to start serial (max 99,999,999).');
  }
  if (!Number.isInteger(nextSerial) || nextSerial < startSerial || nextSerial > endSerial + 1) {
    throw new Error(
      `Next serial must be between ${startSerial} and ${endSerial + 1}.`
    );
  }

  const updatedConfig: IndiaPostBarcodePoolConfig = {
    ...current,
    prefix: nextPrefix,
    contractNo: (patch.contractNo ?? current.contractNo).trim() || current.contractNo,
    requestId: (patch.requestId ?? current.requestId).trim() || current.requestId,
    customerId: (patch.customerId ?? current.customerId).trim() || current.customerId,
    allocationDate: (patch.allocationDate ?? current.allocationDate).trim() || current.allocationDate,
    startSerial,
    endSerial,
    nextSerial,
  };

  const supabase = createAdminClient();
  const slug = INDIAPOST_POOL_SLUGS[serviceType];

  const { error: updateErr } = await supabase
    .from('store_policies')
    .update({
      content: updatedConfig,
      updated_at: new Date().toISOString(),
    })
    .eq('slug', slug);

  if (updateErr) {
    throw new Error(`Failed to update barcode pool (${slug}): ${updateErr.message}`);
  }

  return summarizeIndiaPostPool(updatedConfig);
}

/**
 * Atomically reserves the next unused official UPU S10 barcode from the requested service pool.
 * Uses optimistic CAS on updated_at + checks public.orders.tracking_number to guarantee zero duplicates.
 */
async function reserveNextOfficialBarcode(
  serviceType: IndiaPostServiceType,
  orderNumber: string
): Promise<{
  barcode: string;
  contractNo: string;
  prefix: string;
  remainingCount: number;
}> {
  const supabase = createAdminClient();
  const slug = INDIAPOST_POOL_SLUGS[serviceType];
  const MAX_RETRIES = 10;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const { config, updatedAt } = await loadOrSeedPoolRow(serviceType);
    let candidateSerial = Math.max(config.nextSerial, config.startSerial);

    if (candidateSerial > config.endSerial) {
      throw new Error(
        `India Post ${config.prefix} (${config.label}) barcode pool is exhausted (${config.startSerial}–${config.endSerial}). Please request a new allotment on India Post portal and update Admin → Settings → Delivery.`
      );
    }

    // Check up to 25 sequential serials in a single DB query to skip any manually entered barcodes
    const lookaheadEnd = Math.min(candidateSerial + 24, config.endSerial);
    const candidatePairs: Array<{ serial: number; barcode: string }> = [];
    for (let s = candidateSerial; s <= lookaheadEnd; s++) {
      candidatePairs.push({
        serial: s,
        barcode: formatUpuS10Barcode(config.prefix, s, config.countryCode),
      });
    }

    const { data: existingOrders } = await supabase
      .from('orders')
      .select('tracking_number')
      .in(
        'tracking_number',
        candidatePairs.map((p) => p.barcode)
      );

    const usedSet = new Set(
      (existingOrders || [])
        .map((row: any) => String(row.tracking_number || '').trim().toUpperCase())
        .filter(Boolean)
    );

    let chosen: { serial: number; barcode: string } | null = null;
    for (const pair of candidatePairs) {
      if (!usedSet.has(pair.barcode)) {
        chosen = pair;
        break;
      }
    }

    if (!chosen) {
      // All 25 lookahead serials were already manually taken — advance cursor past them and retry
      const nextTs = makeStrictlyNewerIso(updatedAt);
      await supabase
        .from('store_policies')
        .update({
          content: { ...config, nextSerial: lookaheadEnd + 1 },
          updated_at: nextTs,
        })
        .eq('slug', slug)
        .eq('updated_at', updatedAt);
      continue;
    }

    const nextTs = makeStrictlyNewerIso(updatedAt);
    const updatedConfig: IndiaPostBarcodePoolConfig = {
      ...config,
      nextSerial: chosen.serial + 1,
      lastAllocatedBarcode: chosen.barcode,
      lastAllocatedOrderNumber: orderNumber,
      lastAllocatedAt: nextTs,
    };

    // Atomic compare-and-swap on updated_at prevents two concurrent requests claiming the same serial
    const { data: casRows, error: casErr } = await supabase
      .from('store_policies')
      .update({
        content: updatedConfig,
        updated_at: nextTs,
      })
      .eq('slug', slug)
      .eq('updated_at', updatedAt)
      .select('slug');

    if (casErr) {
      throw new Error(`Failed to lock next barcode in pool (${slug}): ${casErr.message}`);
    }

    if (casRows && casRows.length === 1) {
      const summary = summarizeIndiaPostPool(updatedConfig);
      return {
        barcode: chosen.barcode,
        contractNo: updatedConfig.contractNo,
        prefix: updatedConfig.prefix,
        remainingCount: summary.remainingCount,
      };
    }

    // CAS collision — another concurrent request claimed this serial; brief jitter then retry
    await new Promise((resolve) => setTimeout(resolve, 25 + attempt * 20));
  }

  throw new Error(
    'High concurrency while reserving an India Post barcode. Please refresh and try again.'
  );
}

function makeStrictlyNewerIso(prevIso: string): string {
  const prevMs = Date.parse(prevIso);
  const nowMs = Date.now();
  const nextMs = Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs;
  return new Date(nextMs).toISOString();
}

/**
 * Ensures an India Post order has a real, official UPU S10 barcode from ZARISH's allotted pool
 * and persists it to public.orders.tracking_number.
 *
 * - Idempotent: if the order ALREADY has a valid official CX/EY barcode, returns it without consuming a new one.
 * - Safe: skips DTDC orders and skips unpaid/pending orders (unless allowUnpaid is explicitly true).
 */
export async function ensureOrderOfficialIndiaPostBarcode(
  order: Pick<
    Order,
    'id' | 'order_number' | 'shipping_address' | 'tracking_number' | 'payment_status' | 'order_status'
  >,
  options?: {
    serviceType?: IndiaPostServiceType;
    forceNew?: boolean;
    allowUnpaid?: boolean;
  }
): Promise<EnsureOrderBarcodeResult> {
  if (!isIndiaPostShipping(order.shipping_address)) {
    return {
      barcode: null,
      serviceType: 'BP',
      contractNo: DEFAULT_INDIAPOST_BARCODE_POOLS.BP.contractNo,
      prefix: DEFAULT_INDIAPOST_BARCODE_POOLS.BP.prefix,
      alreadyAssigned: false,
      error: 'Order does not use India Post shipping.',
    };
  }

  const serviceType: IndiaPostServiceType =
    options?.serviceType || getIndiaPostServiceType(order.shipping_address, order.tracking_number);

  const { config: poolConfig } = await loadOrSeedPoolRow(serviceType);

  // 1. Check in-memory order first (fast path — avoids extra DB queries on re-prints)
  if (
    !options?.forceNew &&
    isOfficialBarcodeMatchingService(order.tracking_number, serviceType, poolConfig.prefix)
  ) {
    return {
      barcode: (order.tracking_number || '').trim().toUpperCase(),
      serviceType,
      contractNo: poolConfig.contractNo,
      prefix: poolConfig.prefix,
      alreadyAssigned: true,
      remainingCount: summarizeIndiaPostPool(poolConfig).remainingCount,
    };
  }

  // 2. Never waste a purchased barcode on unpaid / pending / failed / cancelled orders
  if (!options?.allowUnpaid && !isOrderEligibleForIndiaPostBarcode(order)) {
    return {
      barcode: null,
      serviceType,
      contractNo: poolConfig.contractNo,
      prefix: poolConfig.prefix,
      alreadyAssigned: false,
      unpaidSkipped: true,
      remainingCount: summarizeIndiaPostPool(poolConfig).remainingCount,
    };
  }

  // 3. Re-read fresh tracking_number from DB in case another tab just assigned one
  const supabase = createAdminClient();
  const { data: freshOrder } = await supabase
    .from('orders')
    .select('tracking_number')
    .eq('id', order.id)
    .maybeSingle();

  const freshTracking = (freshOrder?.tracking_number || '').trim().toUpperCase();
  if (
    !options?.forceNew &&
    isOfficialBarcodeMatchingService(freshTracking, serviceType, poolConfig.prefix)
  ) {
    return {
      barcode: freshTracking,
      serviceType,
      contractNo: poolConfig.contractNo,
      prefix: poolConfig.prefix,
      alreadyAssigned: true,
      remainingCount: summarizeIndiaPostPool(poolConfig).remainingCount,
    };
  }

  // 4. Atomically reserve the next unused barcode from the pool
  const reserved = await reserveNextOfficialBarcode(serviceType, order.order_number);

  // 5. Persist strictly valid columns on public.orders (tracking_number + updated_at)
  const { error: saveErr } = await supabase
    .from('orders')
    .update({
      tracking_number: reserved.barcode,
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id);

  if (saveErr) {
    throw new Error(
      `Reserved barcode ${reserved.barcode} but failed to save to order ${order.order_number}: ${saveErr.message}`
    );
  }

  return {
    barcode: reserved.barcode,
    serviceType,
    contractNo: reserved.contractNo,
    prefix: reserved.prefix,
    alreadyAssigned: false,
    remainingCount: reserved.remainingCount,
  };
}
