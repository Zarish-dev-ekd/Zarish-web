export type PrintSortOrder = 'oldest_first' | 'newest_first';

interface PrintableOrderIdentity {
  id: string;
  created_at?: string | null;
  order_number?: string | null;
}

/**
 * Sorts orders deterministically for bulk label printing.
 * Defaults to chronological order (oldest first -> newest last), falling back
 * to numeric-aware order number comparison and caller-supplied ID position.
 */
export function sortOrdersForPrint<T extends PrintableOrderIdentity>(
  orders: readonly T[],
  direction: PrintSortOrder = 'oldest_first',
  preferredIdOrder?: readonly string[]
): T[] {
  const idIndex = preferredIdOrder
    ? new Map(preferredIdOrder.map((id, idx) => [id, idx]))
    : null;
  const dir = direction === 'oldest_first' ? 1 : -1;

  return [...orders].sort((a, b) => {
    const aTime = a.created_at ? new Date(a.created_at).getTime() : Number.NaN;
    const bTime = b.created_at ? new Date(b.created_at).getTime() : Number.NaN;

    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
      return (aTime - bTime) * dir;
    }

    const numCmp = (a.order_number || '').localeCompare(b.order_number || '', undefined, {
      numeric: true,
    });
    if (numCmp !== 0) {
      return numCmp * dir;
    }

    if (idIndex) {
      return (idIndex.get(a.id) ?? 0) - (idIndex.get(b.id) ?? 0);
    }

    return 0;
  });
}
