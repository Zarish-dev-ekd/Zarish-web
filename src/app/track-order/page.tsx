'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/utils/supabase/client';
import { formatPrice } from '@/lib/utils';
import { getCustomerOrderStatusInfo, getOrderItemColor } from '@/lib/order-item-display';
import type { Order } from '@/lib/types';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';

function TrackOrderContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();

  const queryOrderNumber = searchParams.get('orderNumber') || searchParams.get('order') || '';

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<any>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Guest lookup state
  const [guestOrderNumber, setGuestOrderNumber] = useState(queryOrderNumber);
  const [guestContact, setGuestContact] = useState('');
  const [guestError, setGuestError] = useState<string | null>(null);
  const [guestSearching, setGuestSearching] = useState(false);

  useEffect(() => {
    if (queryOrderNumber) {
      setGuestOrderNumber(queryOrderNumber);
    }
  }, [queryOrderNumber]);

  useEffect(() => {
    let isCancelled = false;

    async function loadData() {
      try {
        setLoading(true);
        const {
          data: { user: authUser },
        } = await supabase.auth.getUser();

        if (isCancelled) return;
        setUser(authUser);

        let resolvedOrder: Order | null = null;

        // 1. If a specific order is requested via URL query, fetch via secure server API
        if (queryOrderNumber && queryOrderNumber.trim()) {
          try {
            const res = await fetch(
              `/api/track-order?orderNumber=${encodeURIComponent(queryOrderNumber.trim())}`,
              { cache: 'no-store' }
            );
            const data = await res.json();
            if (!isCancelled && res.ok && data.success && data.order) {
              resolvedOrder = data.order as Order;
              setSelectedOrder(resolvedOrder);
            }
          } catch (e) {
            console.warn('Track order lookup error:', e);
          }
        }

        // 2. If logged in, fetch user's own orders for their account history
        if (authUser) {
          const { data: userOrders } = await supabase
            .from('orders')
            .select(`
              *,
              items:order_items(*)
            `)
            .or(`user_id.eq.${authUser.id},customer_email.eq.${authUser.email}`)
            .order('created_at', { ascending: false });

          if (!isCancelled && userOrders && userOrders.length > 0) {
            setOrders(userOrders as Order[]);

            // If no specific order was provided or found, default to their latest order
            if (!resolvedOrder) {
              setSelectedOrder(userOrders[0] as Order);
            }
          }
        }
      } catch (err) {
        console.error('Error loading track order:', err);
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadData();

    return () => {
      isCancelled = true;
    };
  }, [supabase, queryOrderNumber]);

  const refreshOrderStatus = useCallback(
    async (orderNumberToRefresh: string, showSpinner = false) => {
      if (!orderNumberToRefresh) return;
      if (showSpinner) setRefreshing(true);
      try {
        const res = await fetch(
          `/api/track-order?orderNumber=${encodeURIComponent(orderNumberToRefresh)}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return;
        const json = await res.json();
        if (json?.success && json.order) {
          const updated = json.order as Order;
          setSelectedOrder((prev) => (prev && prev.id === updated.id ? updated : prev));
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        }
      } catch {
        // Ignore transient network hiccups
      } finally {
        if (showSpinner) setRefreshing(false);
      }
    },
    []
  );

  // Live instant updates when Admin changes status or adds tracking:
  // 1) Supabase Realtime WebSocket (0 Vercel CPU, instant for authenticated sessions)
  // 2) Tab focus/visibility refresh + polite 30s fallback for active guest lookups
  useEffect(() => {
    if (!selectedOrder?.id || !selectedOrder?.order_number) return;
    const orderId = selectedOrder.id;
    const orderNumber = selectedOrder.order_number;
    const normStatus = (selectedOrder.order_status || '').toLowerCase();
    const isTerminal = normStatus === 'delivered' || normStatus === 'cancelled';

    const channel = supabase
      .channel(`track_order_${orderId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'orders',
          filter: `id=eq.${orderId}`,
        },
        (payload) => {
          const nextRow = payload.new as Partial<Order>;
          if (nextRow) {
            setSelectedOrder((prev) => (prev && prev.id === orderId ? { ...prev, ...nextRow } : prev));
            setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, ...nextRow } : o)));
          }
          refreshOrderStatus(orderNumber, false);
        }
      )
      .subscribe();

    const handleReturnToTab = () => {
      if (document.visibilityState === 'visible') {
        refreshOrderStatus(orderNumber, false);
      }
    };

    window.addEventListener('focus', handleReturnToTab);
    document.addEventListener('visibilitychange', handleReturnToTab);

    const pollTimer = !isTerminal
      ? window.setInterval(() => {
          if (document.visibilityState === 'visible') {
            refreshOrderStatus(orderNumber, false);
          }
        }, 30000)
      : null;

    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener('focus', handleReturnToTab);
      document.removeEventListener('visibilitychange', handleReturnToTab);
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
    };
  }, [selectedOrder?.id, selectedOrder?.order_number, selectedOrder?.order_status, supabase, refreshOrderStatus]);

  // Handle Guest Lookup submit
  const handleGuestLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestOrderNumber.trim()) {
      setGuestError('Please enter your order number (e.g. ZR-123456).');
      return;
    }

    setGuestSearching(true);
    setGuestError(null);

    try {
      const res = await fetch(
        `/api/track-order?orderNumber=${encodeURIComponent(guestOrderNumber.trim())}`,
        { cache: 'no-store' }
      );
      const json = await res.json();

      if (!res.ok || !json.success || !json.order) {
        setGuestError(json?.error || 'Order not found. Please verify your order number.');
        setGuestSearching(false);
        return;
      }

      const foundOrder = json.order;

      // If contact provided, verify match
      if (guestContact.trim()) {
        const cleanContact = guestContact.trim().toLowerCase();
        const matchesEmail = foundOrder.customer_email?.toLowerCase() === cleanContact;
        const matchesPhone =
          foundOrder.customer_phone?.includes(cleanContact) ||
          foundOrder.shipping_address?.phone?.includes(cleanContact);

        if (!matchesEmail && !matchesPhone) {
          setGuestError('Order number found, but the phone/email does not match.');
          setGuestSearching(false);
          return;
        }
      }

      setSelectedOrder(foundOrder as Order);
    } catch (err: any) {
      setGuestError(err?.message || 'Error locating order.');
    } finally {
      setGuestSearching(false);
    }
  };

  // Helper to format dates
  const formatDate = (dateString: string) => {
    try {
      const d = new Date(dateString);
      return d.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
      });
    } catch {
      return dateString;
    }
  };

  // Helper to calculate expected date based on chosen delivery method
  const getExpectedDate = (order: Order, statusInfo: ReturnType<typeof getCustomerOrderStatusInfo>, deliveryTime?: string) => {
    if (statusInfo.key === 'payment_pending') return 'Awaiting Payment Confirmation';
    if (statusInfo.key === 'payment_failed') return 'Payment Failed — Order Not Confirmed';
    if (statusInfo.key === 'cancelled') return 'Order Cancelled';
    if (statusInfo.key === 'delivered') {
      return `Delivered on ${formatDate(order.updated_at || order.created_at)}`;
    }
    try {
      const orderDate = new Date(order.created_at);
      let daysToAdd = 5;
      if (deliveryTime) {
        const numbers = deliveryTime.match(/\d+/g);
        if (numbers && numbers.length > 0) {
          daysToAdd = Math.max(...numbers.map(Number));
        }
      }
      const expected = new Date(orderDate);
      expected.setDate(expected.getDate() + daysToAdd);
      return `Expected by ${formatDate(expected.toISOString())}`;
    } catch {
      return 'Expected in 3-5 business days';
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <span className="w-8 h-8 border-2 border-[#7B5B3A] border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-[#8C7B6B] font-medium tracking-wide">Loading tracking details...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FDFBF7] flex flex-col font-sans">
      <Header navigationItems={[]} cartItemCount={0} />

      <main className="flex-1 w-full max-w-[560px] mx-auto px-4 py-8 sm:py-12">
        {/* CASE 1: Not logged in AND no selected order */}
        {!user && !selectedOrder && (
          <div className="bg-white rounded-3xl p-7 sm:p-10 border border-[#EADBCE]/80 shadow-[0_8px_30px_rgba(44,29,19,0.04)] text-center">
            <div className="w-14 h-14 rounded-full bg-[#F5EDE3] text-[#7B5B3A] flex items-center justify-center mx-auto mb-5 shadow-xs">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="1" y="3" width="15" height="13" />
                <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
                <circle cx="5.5" cy="18.5" r="2.5" />
                <circle cx="18.5" cy="18.5" r="2.5" />
              </svg>
            </div>

            <h1 className="font-display text-2xl font-bold text-[#2C1D13] mb-2">
              Track Your Order
            </h1>
            <p className="text-xs sm:text-sm text-[#6B5744] leading-relaxed mb-6 max-w-sm mx-auto">
              Please log in to your account to view live shipment status, courier dispatch updates, and full purchase history.
            </p>

            <Link
              href="/login?redirect=/track-order"
              className="w-full inline-flex items-center justify-center py-3.5 px-6 rounded-full bg-[#2C1D13] hover:bg-[#7B5B3A] text-white text-xs sm:text-sm font-semibold tracking-wider uppercase transition-all shadow-md active:scale-98"
            >
              Sign In for Order Tracking
            </Link>

            <div className="relative my-8">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[#EADBCE]" />
              </div>
              <div className="relative flex justify-center text-[11px] uppercase tracking-wider text-[#8C7B6B]">
                <span className="bg-white px-3">Or track single order</span>
              </div>
            </div>

            {/* Quick Guest Lookup Form */}
            <form onSubmit={handleGuestLookup} className="text-left space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#3D2B1F] mb-1">
                  Order Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. ZR-123456"
                  value={guestOrderNumber}
                  onChange={(e) => setGuestOrderNumber(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-[#E2D5C7] bg-[#FAF8F5] text-xs sm:text-sm text-[#2C1D13] focus:outline-none focus:border-[#7B5B3A] focus:bg-white transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#3D2B1F] mb-1">
                  Phone Number or Email (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Registered phone or email"
                  value={guestContact}
                  onChange={(e) => setGuestContact(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-[#E2D5C7] bg-[#FAF8F5] text-xs sm:text-sm text-[#2C1D13] focus:outline-none focus:border-[#7B5B3A] focus:bg-white transition-colors"
                />
              </div>

              {guestError && (
                <p className="text-xs text-red-600 bg-red-50 p-2.5 rounded-lg border border-red-200">
                  {guestError}
                </p>
              )}

              <button
                type="submit"
                disabled={guestSearching}
                className="w-full h-11 rounded-xl border border-[#2C1D13] text-[#2C1D13] hover:bg-[#2C1D13] hover:text-white text-xs font-semibold uppercase tracking-wider transition-all duration-200 cursor-pointer disabled:opacity-50"
              >
                {guestSearching ? 'Searching Order...' : 'Check Status'}
              </button>
            </form>
          </div>
        )}

        {/* CASE 2: Logged In but No Orders Found */}
        {user && !selectedOrder && orders.length === 0 && (
          <div className="bg-white rounded-3xl p-8 sm:p-12 border border-[#EADBCE]/80 shadow-xs text-center">
            <div className="w-14 h-14 rounded-full bg-[#F5EDE3] text-[#7B5B3A] flex items-center justify-center mx-auto mb-4">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="8" y1="12" x2="16" y2="12" />
              </svg>
            </div>
            <h2 className="font-display text-xl font-bold text-[#2C1D13] mb-2">
              No Orders Found
            </h2>
            <p className="text-xs sm:text-sm text-[#6B5744] mb-6">
              You haven&apos;t placed any orders with this account yet.
            </p>
            <Link
              href="/products"
              className="inline-flex items-center px-6 py-3 rounded-full bg-[#2C1D13] text-white text-xs font-semibold uppercase tracking-wider hover:bg-[#7B5B3A] transition-colors"
            >
              Discover Garments
            </Link>
          </div>
        )}

        {/* CASE 3: Active Order Tracking View (Matches Reference Screenshot) */}
        {selectedOrder && (
          <div className="space-y-4">
            {/* Multiple Orders Selector (if user has more than 1 order) */}
            {orders.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
                <span className="text-xs font-semibold text-[#8C7B6B] shrink-0">Your Orders:</span>
                {orders.map((ord) => (
                  <button
                    key={ord.id}
                    onClick={() => setSelectedOrder(ord)}
                    className={`px-3 py-1.5 rounded-full text-xs font-mono font-medium transition-all shrink-0 cursor-pointer ${
                      selectedOrder.id === ord.id
                        ? 'bg-[#2C1D13] text-white shadow-xs'
                        : 'bg-white border border-[#E2D5C7] text-[#6B5744] hover:border-[#7B5B3A]'
                    }`}
                  >
                    #{ord.order_number}
                  </button>
                ))}
              </div>
            )}

            {/* ── 1. Top Header: Back Arrow, Order #, Exact Status & Refresh ── */}
            {(() => {
              const headerStatus = getCustomerOrderStatusInfo(selectedOrder);
              const badgeClass =
                headerStatus.tone === 'success'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : headerStatus.tone === 'teal'
                  ? 'bg-teal-50 text-teal-800 border-teal-200'
                  : headerStatus.tone === 'brand'
                  ? 'bg-[#FAF4EC] text-[#7B5B3A] border-[#E2D5C7]'
                  : headerStatus.tone === 'warning'
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : headerStatus.tone === 'danger'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : 'bg-[#F4F4F5] text-[#2C1D13] border-[#E4E4E7]';

              return (
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => router.push(user ? '/account' : '/')}
                      className="mt-1 text-[#2C1D13] hover:text-[#7B5B3A] transition-colors cursor-pointer shrink-0"
                      aria-label="Go back"
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="19" y1="12" x2="5" y2="12" />
                        <polyline points="12 19 5 12 12 5" />
                      </svg>
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h1 className="text-xl sm:text-2xl font-bold text-[#111111] tracking-tight">
                          Order {selectedOrder.order_number}
                        </h1>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass}`}>
                          {headerStatus.badgeText}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-[#71717A] mt-0.5 font-normal">
                        {headerStatus.title} • Updated {formatDate(selectedOrder.updated_at || selectedOrder.created_at)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => refreshOrderStatus(selectedOrder.order_number, true)}
                    className="shrink-0 mt-0.5 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2D5C7] bg-white text-[#5C4A3C] hover:text-[#2C1D13] hover:bg-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-50"
                    title="Refresh live order status"
                  >
                    <span>{refreshing ? '⏳' : '↻'}</span>
                    <span className="hidden sm:inline">{refreshing ? 'Checking...' : 'Refresh'}</span>
                  </button>
                </div>
              );
            })()}

            {/* ── 2. Full-Width "Buy again" Action Button ── */}
            <div>
              <Link
                href="/products"
                className="w-full h-11 rounded-2xl border border-[#D1D5DB] bg-white text-[#2563EB] hover:bg-[#F9FAFB] flex items-center justify-center text-sm font-semibold transition-all shadow-[0_1px_2px_rgba(0,0,0,0.04)] active:scale-[0.99]"
              >
                Buy again
              </Link>
            </div>

            {/* ── 3. Live Shipment & Payment Status Card (Synced 1-to-1 with Admin) ── */}
            {(() => {
              const statusInfo = getCustomerOrderStatusInfo(selectedOrder);
              const steps = ['Confirmed', 'Processing', 'Shipped', 'Delivered'];
              const iconBg =
                statusInfo.tone === 'success'
                  ? 'bg-emerald-600 text-white'
                  : statusInfo.tone === 'teal'
                  ? 'bg-[#0E7064] text-white'
                  : statusInfo.tone === 'brand'
                  ? 'bg-[#7B5B3A] text-white'
                  : statusInfo.tone === 'warning'
                  ? 'bg-amber-500 text-white'
                  : statusInfo.tone === 'danger'
                  ? 'bg-red-600 text-white'
                  : 'bg-[#111111] text-white';

              const cardBorder =
                statusInfo.tone === 'warning'
                  ? 'border-amber-300 bg-amber-50/40'
                  : statusInfo.tone === 'danger'
                  ? 'border-red-200 bg-red-50/30'
                  : 'border-[#E5E7EB] bg-white';

              return (
                <div className={`rounded-2xl p-5 sm:p-6 border shadow-[0_1px_3px_rgba(0,0,0,0.03)] ${cardBorder}`}>
                  <h2 className="text-base sm:text-lg font-bold text-[#111111] tracking-tight mb-4">
                    {getExpectedDate(
                      selectedOrder,
                      statusInfo,
                      selectedOrder.shipping_address?.deliveryTime || selectedOrder.shipping_address?.deliveryMethodTitle
                    )}
                  </h2>

                  {/* 4-Step Live Progress Bar for Active Paid/Confirmed Orders */}
                  {statusInfo.stepIndex >= 0 && (
                    <div className="mb-5">
                      <div className="grid grid-cols-4 gap-1.5">
                        {steps.map((label, idx) => {
                          const completed = idx <= statusInfo.stepIndex;
                          const isCurrent = idx === statusInfo.stepIndex;
                          return (
                            <div key={label} className="flex flex-col items-start">
                              <div
                                className={`h-1.5 w-full rounded-full transition-colors ${
                                  completed ? 'bg-[#2C1D13]' : 'bg-[#E5E7EB]'
                                }`}
                              />
                              <span
                                className={`text-[10.5px] sm:text-[11px] mt-1.5 leading-tight ${
                                  isCurrent
                                    ? 'font-bold text-[#111111]'
                                    : completed
                                    ? 'font-semibold text-[#5C4A3C]'
                                    : 'text-[#A1A1AA]'
                                }`}
                              >
                                {label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex items-start gap-3">
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 ${iconBg}`}>
                      {statusInfo.tone === 'warning' ? (
                        '!'
                      ) : statusInfo.tone === 'danger' ? (
                        '✕'
                      ) : (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-bold text-[#111111]">
                        {statusInfo.badgeText}
                      </h3>
                      <p className="text-xs sm:text-sm text-[#52525B] leading-relaxed mt-0.5">
                        {statusInfo.message}
                      </p>

                      {selectedOrder.tracking_number && (
                        <div className="mt-2.5 inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#FAF6F0] border border-[#E2D5C7] text-xs font-mono text-[#2C1D13]">
                          <span className="font-sans text-[11px] text-[#7A6F66]">AWB:</span>
                          <strong>{selectedOrder.tracking_number}</strong>
                        </div>
                      )}

                      {/* Live Courier Tracking Link Button */}
                      {(() => {
                        const rawLink =
                          selectedOrder.tracking_url ||
                          (typeof selectedOrder.shipping_address === 'object'
                            ? (selectedOrder.shipping_address as any)?.tracking_url
                            : null);

                        if (!rawLink) return null;
                        const validUrl = rawLink.startsWith('http') ? rawLink : `https://${rawLink}`;

                        return (
                          <div className="mt-3 pt-2.5 border-t border-[#F3F4F6]">
                            <a
                              href={validUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2C1D13] hover:bg-[#7B5B3A] text-white text-xs font-semibold tracking-wide transition-all shadow-xs"
                            >
                              <span>📦</span>
                              <span>Live Courier Tracking Link ↗</span>
                            </a>
                          </div>
                        );
                      })()}

                      <p className="text-xs text-[#A1A1AA] mt-2">
                        Last updated {formatDate(selectedOrder.updated_at || selectedOrder.created_at)}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ── 4. Order Items & Pricing Card ── */}
            <div className="bg-white rounded-2xl p-5 sm:p-6 border border-[#E5E7EB] shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
              {selectedOrder.items && selectedOrder.items.length > 0 ? (
                selectedOrder.items.map((item, itemIdx) => {
                  const itemColor = getOrderItemColor(selectedOrder.shipping_address, item, itemIdx);
                  return (
                  <div key={item.id} className="flex items-start justify-between gap-4 pb-4 border-b border-[#F3F4F6] last:border-b-0 last:pb-0">
                    <div className="flex items-start gap-3.5">
                      {/* Thumbnail with quantity pill badge */}
                      <div className="relative w-16 h-20 sm:w-18 sm:h-22 rounded-xl overflow-hidden bg-[#F4F4F5] shrink-0 border border-[#E4E4E7]">
                        {item.image_url ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={item.image_url}
                            alt={item.product_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-[#A1A1AA]">
                            ZARISH
                          </div>
                        )}
                        {/* Dark circle badge with item quantity in top-right corner */}
                        <div className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/90 text-white text-[11px] font-bold flex items-center justify-center shadow-xs">
                          {item.quantity}
                        </div>
                      </div>

                      <div>
                        <h4 className="text-sm font-semibold text-[#111111] leading-snug">
                          {item.product_name}
                        </h4>
                        <p className="text-xs text-[#71717A] mt-1 font-medium">
                          {item.size ? `Size: ${item.size}` : 'Standard'}
                          {itemColor ? ` • Color: ${itemColor}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="text-sm font-semibold text-[#111111] text-right shrink-0">
                      {formatPrice(item.total_price)}
                    </div>
                  </div>
                  );
                })
              ) : (
                <p className="text-xs text-[#71717A]">Order items registered.</p>
              )}

              {/* Price Breakdown */}
              {(() => {
                const rawShippingFee =
                  selectedOrder.shipping_address?.deliveryFee !== undefined &&
                  selectedOrder.shipping_address?.deliveryFee !== null
                    ? Number(selectedOrder.shipping_address.deliveryFee)
                    : selectedOrder.shipping_address?.state?.toLowerCase() === 'kerala'
                    ? 0
                    : 50;
                const itemsSum = (selectedOrder.items || []).reduce(
                  (sum, it) => sum + Number(it.total_price || 0),
                  0
                );
                const resolvedSubtotal =
                  itemsSum > 0
                    ? itemsSum
                    : Math.max(
                        0,
                        Number(selectedOrder.total_amount) +
                          Number(selectedOrder.discount_amount || 0) -
                          rawShippingFee
                      );

                return (
                  <div className="pt-3 border-t border-[#F3F4F6] space-y-2 text-sm">
                    <div className="flex items-center justify-between text-[#3F3F46]">
                      <span>Subtotal</span>
                      <span className="font-medium text-[#111111]">
                        {formatPrice(resolvedSubtotal)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[#3F3F46]">
                      <div>
                        <span>Shipping</span>
                        {selectedOrder.shipping_address?.deliveryMethodTitle && (
                          <span className="block text-[11px] text-[#71717A]">
                            {selectedOrder.shipping_address.deliveryMethodTitle}
                          </span>
                        )}
                      </div>
                      <span className="font-medium text-[#111111]">
                        {rawShippingFee === 0 ? 'Free' : formatPrice(rawShippingFee)}
                      </span>
                    </div>

                    {selectedOrder.discount_amount && Number(selectedOrder.discount_amount) > 0 ? (
                      <div className="flex items-center justify-between text-[#059669]">
                        <span>Discount {selectedOrder.coupon_code ? `(${selectedOrder.coupon_code})` : ''}</span>
                        <span>-{formatPrice(selectedOrder.discount_amount)}</span>
                      </div>
                    ) : null}

                    <div className="flex items-baseline justify-between pt-2 border-t border-[#F3F4F6]">
                      <span className="text-base font-bold text-[#111111]">Total</span>
                      <div className="text-right">
                        <span className="text-xs text-[#71717A] mr-1">INR</span>
                        <span className="text-lg font-bold text-[#111111]">
                          {formatPrice(selectedOrder.total_amount)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* ── 5. Contact & Shipping Address Card ── */}
            {(() => {
              const shippingAddr: any =
                typeof selectedOrder.shipping_address === 'string'
                  ? (() => {
                      try {
                        return JSON.parse(selectedOrder.shipping_address);
                      } catch {
                        return {};
                      }
                    })()
                  : selectedOrder.shipping_address || {};

              return (
                <div className="bg-white rounded-2xl p-5 sm:p-6 border border-[#E5E7EB] shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
                  {/* Contact */}
                  <div className="grid grid-cols-[80px_1fr] sm:grid-cols-[100px_1fr] text-xs sm:text-sm">
                    <span className="text-[#71717A]">Contact</span>
                    <span className="text-[#111111] font-medium break-all">
                      {user && (user.id === selectedOrder.user_id || user.email?.toLowerCase() === selectedOrder.customer_email?.toLowerCase())
                        ? selectedOrder.customer_email
                        : selectedOrder.customer_email
                        ? `${selectedOrder.customer_email.slice(0, 2)}•••@${selectedOrder.customer_email.split('@')[1] || ''}`
                        : '••••••••'}
                    </span>
                  </div>

                  {/* Ship to */}
                  <div className="grid grid-cols-[80px_1fr] sm:grid-cols-[100px_1fr] text-xs sm:text-sm pt-3 border-t border-[#F3F4F6]">
                    <span className="text-[#71717A]">Ship to</span>
                    <div className="text-[#111111] space-y-0.5 leading-relaxed font-normal">
                      <p className="font-semibold text-[#111111]">
                        {shippingAddr.fullName || selectedOrder.customer_name}
                      </p>
                      {shippingAddr.addressLine1 && (
                        <p>
                          {user && (user.id === selectedOrder.user_id || user.email?.toLowerCase() === selectedOrder.customer_email?.toLowerCase())
                            ? shippingAddr.addressLine1
                            : `${shippingAddr.addressLine1.slice(0, 4)}••••••••`}
                        </p>
                      )}
                      {shippingAddr.addressLine2 && (
                        <p>
                          {user && (user.id === selectedOrder.user_id || user.email?.toLowerCase() === selectedOrder.customer_email?.toLowerCase())
                            ? shippingAddr.addressLine2
                            : '••••••••'}
                        </p>
                      )}
                      <p>
                        {[shippingAddr.city, shippingAddr.state, shippingAddr.postalCode]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                      <p>{shippingAddr.country || 'India'}</p>
                      {(shippingAddr.phone || selectedOrder.customer_phone) && (
                        <p className="pt-1 font-mono text-xs text-[#52525B]">
                          📞{' '}
                          {user && (user.id === selectedOrder.user_id || user.email?.toLowerCase() === selectedOrder.customer_email?.toLowerCase())
                            ? (shippingAddr.phone || selectedOrder.customer_phone)
                            : (shippingAddr.phone || selectedOrder.customer_phone)?.slice(0, 4) + '••••••'}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}

export default function TrackOrderPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FDFBF7] flex items-center justify-center">
          <span className="w-8 h-8 border-2 border-[#7B5B3A] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <TrackOrderContent />
    </Suspense>
  );
}
