const STORAGE_KEY = 'zarish_pending_rzp_order_v1';
const MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes

export interface PendingRazorpayOrder {
  orderNumber: string;
  razorpayOrderId: string;
  isDirect?: boolean;
  createdAt: number;
}

export function savePendingRazorpayOrder(
  orderNumber: string,
  razorpayOrderId: string,
  isDirect = false
): void {
  if (typeof window === 'undefined') return;
  try {
    const entry: PendingRazorpayOrder = {
      orderNumber,
      razorpayOrderId,
      isDirect,
      createdAt: Date.now(),
    };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage errors in restricted webviews
  }
}

export function readPendingRazorpayOrder(): PendingRazorpayOrder | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingRazorpayOrder;
    if (
      !parsed?.orderNumber ||
      !parsed?.razorpayOrderId ||
      Date.now() - Number(parsed.createdAt || 0) > MAX_AGE_MS
    ) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingRazorpayOrder(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Polls the server-side Razorpay reconciliation endpoint (with a short retry for UPI settlement lag).
 * Returns true if Razorpay confirms the payment was captured/authorized and the order is now PAID.
 */
export async function checkPendingRazorpayOrderPaid(
  orderNumber: string,
  razorpayOrderId: string,
  retries = 2
): Promise<boolean> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch('/api/payment/razorpay/check-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNumber, razorpayOrderId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.paid) {
          return true;
        }
        if (data?.status === 'failed_on_razorpay' || data?.status === 'not_found') {
          return false;
        }
      }
    } catch {
      // Network hiccup while returning from UPI app; retry briefly
    }

    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  return false;
}
