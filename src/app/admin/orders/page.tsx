'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { createClient } from '@/utils/supabase/client';
import { formatPrice } from '@/lib/utils';
import type { Order } from '@/lib/types';
import { IconX } from '@/components/icons';
import ShippingLabelPrintModal from '@/components/admin/ShippingLabelPrintModal';
import BarcodeSvg from '@/components/admin/BarcodeSvg';

function renderCourierBadge(shippingAddress?: any) {
  if (!shippingAddress) return null;

  const addr = typeof shippingAddress === 'string'
    ? (() => { try { return JSON.parse(shippingAddress); } catch { return {}; } })()
    : shippingAddress;

  const methodStr = (
    addr.deliveryMethodTitle ||
    addr.deliveryMethod ||
    ''
  ).toLowerCase();

  const title = addr.deliveryMethodTitle || '';
  const time = addr.deliveryTime || (title.match(/\(([^)]+)\)/)?.[1] || '');

  // 1. DTDC Express (Purple highlight)
  if (methodStr.includes('dtdc')) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold mt-1.5 bg-[#FAF5FF] text-[#7E22CE] border border-[#D8B4FE] shadow-xs">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/courier-dtdc.png" alt="DTDC" className="h-3.5 w-auto object-contain max-w-[40px]" />
        <span>DTDC Express</span>
        {time && <span className="text-[10px] font-semibold text-[#9333EA]">({time})</span>}
      </div>
    );
  }

  // 2. EMS Speed Post (Blue highlight)
  if (methodStr.includes('speed') || methodStr.includes('ems')) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold mt-1.5 bg-[#EFF6FF] text-[#1D4ED8] border border-[#93C5FD] shadow-xs">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/courier-ems.jpg" alt="EMS" className="h-3 w-auto object-contain rounded-[2px]" />
        <span>EMS Speed Post</span>
        {time && <span className="text-[10px] font-semibold text-[#2563EB]">({time})</span>}
      </div>
    );
  }

  // 3. India Post Parcel (Emerald Green highlight)
  if (methodStr.includes('india_post') || methodStr.includes('parcel')) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold mt-1.5 bg-[#ECFDF5] text-[#065F46] border border-[#6EE7B7] shadow-xs">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/courier-india-post.webp" alt="India Post" className="h-3.5 w-auto object-contain rounded-[2px]" />
        <span>India Post Parcel</span>
        {time && <span className="text-[10px] font-semibold text-[#059669]">({time})</span>}
      </div>
    );
  }

  // 4. Custom named courier
  if (addr.deliveryMethodTitle) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold mt-1.5 bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] shadow-xs">
        <span className="text-xs">🚚</span>
        <span>{addr.deliveryMethodTitle}</span>
      </div>
    );
  }

  // 5. Older order fallback based on state
  const isKerala = addr.state?.toLowerCase().trim() === 'kerala';
  if (isKerala) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold mt-1.5 bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/courier-india-post.webp" alt="India Post" className="h-3.5 w-auto object-contain rounded-[2px]" />
        <span>India Post Parcel (Kerala Standard)</span>
      </div>
    );
  } else if (addr.state) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold mt-1.5 bg-[#EFF6FF] text-[#1D4ED8] border border-[#93C5FD]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/courier-ems.jpg" alt="EMS" className="h-3 w-auto object-contain rounded-[2px]" />
        <span>EMS Speed Post (Interstate)</span>
      </div>
    );
  }

  return null;
}

function getOrderTrackingUrl(order: Order): string {
  if (order.tracking_url) return order.tracking_url;
  const addr = typeof order.shipping_address === 'string'
    ? (() => { try { return JSON.parse(order.shipping_address); } catch { return {}; } })()
    : (order.shipping_address || {});
  return addr.tracking_url || '';
}

export default function AdminOrdersPage() {
  const supabase = createClient();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterCourier, setFilterCourier] = useState<string>('all');
  const [filterDateMode, setFilterDateMode] = useState<'all' | 'cutoff_6pm' | 'today' | 'yesterday' | 'last_7_days' | 'custom'>('all');
  const [customFilterDate, setCustomFilterDate] = useState<string>('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [sendingEmailId, setSendingEmailId] = useState<string | null>(null);
  const [generatingLabelId, setGeneratingLabelId] = useState<string | null>(null);
  const [notificationToast, setNotificationToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Multi-Selection State for Bulk Status Updates & Printing
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [bulkBookingIP, setBulkBookingIP] = useState(false);
  const [bulkTargetStatus, setBulkTargetStatus] = useState<string>('processing');
  const [printingOrders, setPrintingOrders] = useState<Order[] | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setNotificationToast({ message, type });
    setTimeout(() => {
      setNotificationToast(null);
    }, 4000);
  };

  // Inspect Modal State
  const [inspectedOrder, setInspectedOrder] = useState<Order | null>(null);
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [modalTrackingInput, setModalTrackingInput] = useState('');
  const [modalTrackingUrlInput, setModalTrackingUrlInput] = useState('');
  const [savingTracking, setSavingTracking] = useState(false);

  // Close modal on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectedOrder(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const fetchOrders = async () => {
    try {
      setLoading(true);
      const { data, error: err } = await supabase
        .from('orders')
        .select(`
          *,
          items:order_items(*, product:products(sku))
        `)
        .order('created_at', { ascending: false });

      if (err) throw err;
      setOrders((data as Order[]) || []);
    } catch (err: any) {
      console.error('Error loading orders:', err);
      setError(err?.message || 'Failed to load orders from Supabase');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();

    // Realtime listener for incoming orders
    const channel = supabase
      .channel('admin_orders_feed')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        () => {
          fetchOrders();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase]);

  const handleSendShippingEmail = async (order: Order) => {
    try {
      setSendingEmailId(order.id);
      const res = await fetch('/api/admin/orders/notify-shipped', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          trackingNumber: order.tracking_number,
          trackingUrl: getOrderTrackingUrl(order),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`✓ Shipment email dispatched to ${order.customer_email}!`);
      } else {
        showToast(`Failed: ${data?.error || data?.warning || 'Could not send email'}`, 'error');
      }
    } catch (err: any) {
      showToast(`Error sending email: ${err.message}`, 'error');
    } finally {
      setSendingEmailId(null);
    }
  };

  const handleUpdateStatus = async (orderId: string, newStatus: string) => {
    try {
      setUpdatingId(orderId);
      const { error: updateErr } = await supabase
        .from('orders')
        .update({
          order_status: newStatus,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId);

      if (updateErr) throw updateErr;

      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, order_status: newStatus as any } : o))
      );

      if (inspectedOrder && inspectedOrder.id === orderId) {
        setInspectedOrder((prev) => (prev ? { ...prev, order_status: newStatus as any } : null));
      }

      // Automatically dispatch shipping email when status transitions to 'shipped'
      if (newStatus === 'shipped') {
        const currentOrder = orders.find((o) => o.id === orderId) || inspectedOrder;
        const trackingNumber = currentOrder?.tracking_number || null;
        const trackingUrl = currentOrder ? getOrderTrackingUrl(currentOrder) : null;

        fetch('/api/admin/orders/notify-shipped', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId,
            trackingNumber,
            trackingUrl,
          }),
        })
          .then((res) => res.json())
          .then((data) => {
            if (data?.success && data?.emailSent) {
              showToast(`✓ Status: Shipped & Dispatch Email sent to customer!`);
            } else {
              showToast(`✓ Order marked as Shipped`);
            }
          })
          .catch(() => {
            showToast(`✓ Order marked as Shipped`);
          });
      } else {
        showToast(`✓ Status updated to ${newStatus}`);
      }
    } catch (err: any) {
      showToast('Failed to update status: ' + err.message, 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const isConfirmedPaidOrder = (order: Order) => {
    const isPaid = order.payment_status?.toLowerCase() === 'paid';
    const isConfirmedStatus = ['confirmed', 'processing', 'shipped'].includes(
      order.order_status?.toLowerCase()
    );
    return (isPaid || isConfirmedStatus) && order.order_status?.toLowerCase() !== 'cancelled';
  };

  // Unshipped confirmed/paid orders waiting for packing & dispatch (catches after-6 PM carryover + today's orders, excludes already shipped/delivered)
  const isReadyToShipOrder = (order: Order) => {
    const status = order.order_status?.toLowerCase() || '';
    if (['shipped', 'delivered', 'cancelled'].includes(status)) return false;
    const isPaid = order.payment_status?.toLowerCase() === 'paid';
    const isConfirmedOrProcessing = ['confirmed', 'processing'].includes(status);
    return isPaid || isConfirmedOrProcessing;
  };

  const toggleSelectOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const toggleSelectAll = (targetOrders: Order[], confirmedOnly: boolean = true) => {
    const candidates = confirmedOnly
      ? targetOrders.filter(isConfirmedPaidOrder)
      : targetOrders;
    const candidateIds = candidates.map((o) => o.id);
    const allSelected =
      candidateIds.length > 0 && candidateIds.every((id) => selectedOrderIds.includes(id));

    if (allSelected) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(candidateIds);
      const skippedPending = targetOrders.length - candidates.length;
      if (confirmedOnly && skippedPending > 0) {
        showToast(
          `✓ Selected ${candidateIds.length} Confirmed orders (${skippedPending} unpaid pending orders excluded)`,
          'success'
        );
      } else {
        showToast(`✓ Selected ${candidateIds.length} orders`, 'success');
      }
    }
  };

  const handleBulkUpdateStatus = async (statusOverride?: string, orderIdsOverride?: string[]) => {
    const targetStatus = statusOverride || bulkTargetStatus;
    const targetIds = orderIdsOverride && orderIdsOverride.length > 0 ? orderIdsOverride : selectedOrderIds;
    if (targetIds.length === 0) {
      showToast('Please select at least one order to update', 'error');
      return;
    }

    try {
      setBulkUpdating(true);
      const { error: updateErr } = await supabase
        .from('orders')
        .update({
          order_status: targetStatus,
          updated_at: new Date().toISOString(),
        })
        .in('id', targetIds);

      if (updateErr) throw updateErr;

      // If updating to shipped, trigger shipping email dispatch for each selected order
      if (targetStatus === 'shipped') {
        const ordersToNotify = orders.filter((o) => targetIds.includes(o.id));
        ordersToNotify.forEach((ord) => {
          fetch('/api/admin/orders/notify-shipped', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderId: ord.id,
              trackingNumber: ord.tracking_number,
              trackingUrl: getOrderTrackingUrl(ord),
            }),
          }).catch(() => {});
        });
      }

      setOrders((prev) =>
        prev.map((o) =>
          targetIds.includes(o.id)
            ? { ...o, order_status: targetStatus as any }
            : o
        )
      );

      if (inspectedOrder && targetIds.includes(inspectedOrder.id)) {
        setInspectedOrder((prev) => (prev ? { ...prev, order_status: targetStatus as any } : null));
      }

      showToast(
        targetStatus === 'shipped'
          ? `🚀 Marked ${targetIds.length} order(s) as Shipped! Ready to Ship queue updated.`
          : `✓ Updated ${targetIds.length} orders to ${targetStatus}!`
      );
      setSelectedOrderIds((prev) => prev.filter((id) => !targetIds.includes(id)));
    } catch (err: any) {
      showToast('Bulk update failed: ' + err.message, 'error');
    } finally {
      setBulkUpdating(false);
    }
  };

  const handleBulkBookIndiaPost = async () => {
    const unbooked = orders.filter(
      (o) => selectedOrderIds.includes(o.id) && !o.tracking_number && isConfirmedPaidOrder(o)
    );
    if (unbooked.length === 0) {
      showToast('All selected confirmed orders already have India Post barcodes assigned', 'success');
      return;
    }

    setBulkBookingIP(true);
    let successCount = 0;

    for (const ord of unbooked) {
      try {
        const res = await fetch('/api/admin/shipping/indiapost/create-label', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: ord.id }),
        });
        const data = await res.json();
        if (res.ok && data.success) {
          successCount++;
          setOrders((prev) =>
            prev.map((o) =>
              o.id === ord.id
                ? {
                    ...o,
                    tracking_number: data.barcode,
                    order_status: 'shipped',
                  }
                : o
            )
          );
        }
      } catch (err) {
        console.error(`Failed to book order ${ord.order_number}:`, err);
      }
    }

    setBulkBookingIP(false);
    showToast(
      `✓ Successfully booked ${successCount} of ${unbooked.length} orders with India Post!`,
      successCount > 0 ? 'success' : 'error'
    );
  };

  const handleUpdateTracking = async (orderId: string, trackingNumber: string) => {
    try {
      const cleanTracking = trackingNumber.trim() || null;
      const { error: updateErr } = await supabase
        .from('orders')
        .update({
          tracking_number: cleanTracking,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId);

      if (updateErr) throw updateErr;

      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, tracking_number: cleanTracking } : o))
      );

      if (inspectedOrder && inspectedOrder.id === orderId) {
        setInspectedOrder((prev) => (prev ? { ...prev, tracking_number: cleanTracking } : null));
      }
    } catch (err: any) {
      alert('Failed to save tracking number: ' + err.message);
    }
  };

  const handleUpdateTrackingUrl = async (orderId: string, trackingUrl: string) => {
    try {
      const cleanUrl = trackingUrl.trim() || null;

      // 1. Attempt direct tracking_url column update
      let { error: updateErr } = await supabase
        .from('orders')
        .update({
          tracking_url: cleanUrl,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId);

      // 2. Resilient fallback if column does not exist yet on remote instance
      if (updateErr && (updateErr.message?.includes('column') || (updateErr as any).code === '42703')) {
        const currentOrder = orders.find((o) => o.id === orderId);
        const currentAddr = typeof currentOrder?.shipping_address === 'string'
          ? (() => { try { return JSON.parse(currentOrder.shipping_address); } catch { return {}; } })()
          : { ...(currentOrder?.shipping_address || {}) };
        currentAddr.tracking_url = cleanUrl;

        const res = await supabase
          .from('orders')
          .update({
            shipping_address: currentAddr,
            updated_at: new Date().toISOString(),
          })
          .eq('id', orderId);
        updateErr = res.error;
      }

      if (updateErr) throw updateErr;

      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, tracking_url: cleanUrl } : o))
      );

      if (inspectedOrder && inspectedOrder.id === orderId) {
        setInspectedOrder((prev) => (prev ? { ...prev, tracking_url: cleanUrl } : null));
      }
    } catch (err: any) {
      alert('Failed to save tracking link: ' + err.message);
    }
  };

  const handleInspectOrder = (order: Order) => {
    setInspectedOrder(order);
    setModalTrackingInput(order.tracking_number || '');
    setModalTrackingUrlInput(getOrderTrackingUrl(order));
    setCopiedAddress(false);
  };

  const handleCopyAddress = async (order: Order) => {
    try {
      const addr = typeof order.shipping_address === 'string'
        ? (() => { try { return JSON.parse(order.shipping_address); } catch { return {}; } })()
        : (order.shipping_address || {});

      const lines: string[] = [];
      const name = addr.fullName || order.customer_name;
      if (name) lines.push(name);
      if (addr.addressLine1) lines.push(addr.addressLine1);
      if (addr.addressLine2) lines.push(addr.addressLine2);

      const cityStatePin = [
        addr.city,
        addr.state,
        addr.postalCode ? `- ${addr.postalCode}` : '',
      ].filter(Boolean).join(', ').replace(', -', ' -');

      if (cityStatePin) lines.push(cityStatePin);
      if (addr.country) lines.push(addr.country);
      const phone = addr.phone || order.customer_phone;
      if (phone) lines.push(`Phone: ${phone}`);

      const fullText = lines.join('\n');
      await navigator.clipboard.writeText(fullText);
      setCopiedAddress(true);
      setTimeout(() => setCopiedAddress(false), 2200);
    } catch (err) {
      console.error('Failed to copy address:', err);
    }
  };

  const handleSaveModalTracking = async () => {
    if (!inspectedOrder) return;
    setSavingTracking(true);
    try {
      await Promise.all([
        handleUpdateTracking(inspectedOrder.id, modalTrackingInput),
        handleUpdateTrackingUrl(inspectedOrder.id, modalTrackingUrlInput),
      ]);
    } finally {
      setSavingTracking(false);
    }
  };

  const handleGenerateIndiaPostLabel = async (orderId: string, forceNew = false) => {
    try {
      setGeneratingLabelId(orderId);
      const res = await fetch('/api/admin/shipping/indiapost/create-label', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, forceNew }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate India Post label');
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                tracking_number: data.barcode,
                tracking_url: 'https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx',
                order_status: 'shipped',
              }
            : o
        )
      );

      if (inspectedOrder && inspectedOrder.id === orderId) {
        setInspectedOrder((prev) =>
          prev
            ? {
                ...prev,
                tracking_number: data.barcode,
                tracking_url: 'https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx',
                order_status: 'shipped',
              }
            : null
        );
        setModalTrackingInput(data.barcode);
        setModalTrackingUrlInput('https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx');
      }

      showToast(
        data.isSimulated
          ? `India Post Test Label assigned: ${data.barcode}`
          : `India Post Label generated: ${data.barcode}`,
        'success'
      );

      if (typeof window !== 'undefined') {
        window.open(`/admin/orders/label/${orderId}`, '_blank');
      }
    } catch (err: any) {
      console.error('Error generating India Post label:', err);
      showToast(err.message || 'Failed to generate India Post label', 'error');
    } finally {
      setGeneratingLabelId(null);
    }
  };

  const speedPostCount = orders.filter((o) => {
    const s = (o.shipping_address?.deliveryMethodTitle || o.shipping_address?.deliveryMethod || '').toLowerCase();
    const isKerala = o.shipping_address?.state?.toLowerCase().trim() === 'kerala';
    return s.includes('speed') || s.includes('ems') || (!s && !isKerala && Boolean(o.shipping_address?.state));
  }).length;

  const indiaPostCount = orders.filter((o) => {
    const s = (o.shipping_address?.deliveryMethodTitle || o.shipping_address?.deliveryMethod || '').toLowerCase();
    const isKerala = o.shipping_address?.state?.toLowerCase().trim() === 'kerala';
    return s.includes('india_post') || s.includes('parcel') || (!s && isKerala);
  }).length;

  const dtdcCount = orders.filter((o) => {
    const s = (o.shipping_address?.deliveryMethodTitle || o.shipping_address?.deliveryMethod || '').toLowerCase();
    return s.includes('dtdc');
  }).length;

  // Helper for Indian Standard Time YYYY-MM-DD
  const toISTDateString = (isoString?: string | null) => {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    } catch {
      return '';
    }
  };

  const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const yesterdayIST = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const sevenDaysAgoDate = new Date(Date.now() - 7 * 86400000);
  const yesterday6PMDate = new Date(`${yesterdayIST}T18:00:00+05:30`);

  // Ready-to-Ship Queue: ALL paid/confirmed unshipped orders (automatically includes after-6 PM carryover + today's orders)
  const readyToShipOrders = orders.filter(isReadyToShipOrder);
  const readyCarryoverOrders = readyToShipOrders.filter((o) => toISTDateString(o.created_at) !== todayIST);
  const readyTodayOrders = readyToShipOrders.filter((o) => toISTDateString(o.created_at) === todayIST);

  // 6 PM Cutoff Cycle (Yesterday 6:00 PM IST → Now)
  const cutoff6pmOrders = orders.filter((o) => {
    const d = new Date(o.created_at);
    return !isNaN(d.getTime()) && d >= yesterday6PMDate;
  });
  const cutoff6pmReadyOrders = cutoff6pmOrders.filter(isReadyToShipOrder);

  const todayOrders = orders.filter((o) => toISTDateString(o.created_at) === todayIST);
  const todayConfirmedOrders = todayOrders.filter(isConfirmedPaidOrder);

  const yesterdayOrders = orders.filter((o) => toISTDateString(o.created_at) === yesterdayIST);

  const last7DaysOrders = orders.filter((o) => {
    const d = new Date(o.created_at);
    return d >= sevenDaysAgoDate;
  });

  const filteredOrders = orders.filter((o) => {
    // 1. Status filter
    if (filterStatus === 'ready_to_ship') {
      if (!isReadyToShipOrder(o)) return false;
    } else if (filterStatus !== 'all' && o.order_status.toLowerCase() !== filterStatus.toLowerCase()) {
      return false;
    }

    // 2. Courier filter
    if (filterCourier !== 'all') {
      const s = (o.shipping_address?.deliveryMethodTitle || o.shipping_address?.deliveryMethod || '').toLowerCase();
      const isKerala = o.shipping_address?.state?.toLowerCase().trim() === 'kerala';

      if (filterCourier === 'speed_post') {
        const isSpeed = s.includes('speed') || s.includes('ems') || (!s && !isKerala && Boolean(o.shipping_address?.state));
        if (!isSpeed) return false;
      } else if (filterCourier === 'india_post') {
        const isIndiaPost = s.includes('india_post') || s.includes('parcel') || (!s && isKerala);
        if (!isIndiaPost) return false;
      } else if (filterCourier === 'dtdc') {
        if (!s.includes('dtdc')) return false;
      }
    }

    // 3. Date filter
    if (filterDateMode === 'cutoff_6pm') {
      const d = new Date(o.created_at);
      if (isNaN(d.getTime()) || d < yesterday6PMDate) return false;
    } else if (filterDateMode === 'today') {
      if (toISTDateString(o.created_at) !== todayIST) return false;
    } else if (filterDateMode === 'yesterday') {
      if (toISTDateString(o.created_at) !== yesterdayIST) return false;
    } else if (filterDateMode === 'last_7_days') {
      if (new Date(o.created_at) < sevenDaysAgoDate) return false;
    } else if (filterDateMode === 'custom' && customFilterDate) {
      if (toISTDateString(o.created_at) !== customFilterDate) return false;
    }

    return true;
  });

  const totalRevenue = orders
    .filter((o) => o.payment_status?.toLowerCase() === 'paid')
    .reduce((acc, o) => acc + Number(o.total_amount), 0);

  const paidCount = orders.filter((o) => o.payment_status?.toLowerCase() === 'paid').length;

  return (
    <div>
      {/* ─── Page Header ─── */}
      <div className="flex items-center justify-between mb-5 max-sm:flex-col max-sm:items-start max-sm:gap-3">
        <div>
          <h2 className="font-serif text-2xl sm:text-[26px] text-[#2C241E] m-0 mb-1 font-semibold">
            Customer Orders & Payments
          </h2>
          <p className="text-xs sm:text-sm text-[#7A6F66] m-0">
            Track customer orders, full shipping addresses, Razorpay transactions, and courier dispatches.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchOrders}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-sm font-medium rounded-lg border border-[#E8E0D5] bg-white text-[#2C241E] hover:bg-[#F8F5F0] transition-colors cursor-pointer shadow-xs active:scale-95"
        >
          <span>↺ Refresh</span>
        </button>
      </div>

      {error && (
        <div className="bg-[#FFEBEE] text-[#D32F2F] border border-[#FECACA] rounded-lg p-3.5 px-4 mb-4 text-xs sm:text-sm">
          {error}
        </div>
      )}

      {/* ─── KPI Stats Bar ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
        <div className="bg-white border border-[#E8E0D5] rounded-xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <span className="text-[11px] text-[#7A6F66] uppercase tracking-[0.05em] font-semibold">
            Total Orders
          </span>
          <div className="text-2xl font-bold text-[#2C241E] mt-0.5">
            {orders.length}
          </div>
        </div>

        <div className="bg-white border border-[#E8E0D5] rounded-xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <span className="text-[11px] text-[#7A6F66] uppercase tracking-[0.05em] font-semibold">
            Confirmed Paid Orders
          </span>
          <div className="text-2xl font-bold text-[#2E7D32] mt-0.5">
            {paidCount}
          </div>
        </div>

        <div className="bg-white border border-[#E8E0D5] rounded-xl p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <span className="text-[11px] text-[#7A6F66] uppercase tracking-[0.05em] font-semibold">
            Online Revenue (Razorpay)
          </span>
          <div className="text-2xl font-bold text-[#7B5B3A] mt-0.5">
            {formatPrice(totalRevenue)}
          </div>
        </div>
      </div>

      {/* ─── Status Filter Tabs ─── */}
      <div className="flex gap-1.5 sm:gap-2 mb-2.5 overflow-x-auto pb-1 sm:flex-wrap no-scrollbar">
        <button
          type="button"
          onClick={() => {
            setFilterStatus('ready_to_ship');
            setFilterDateMode('all');
          }}
          className={`px-3 py-1.5 text-xs font-bold rounded-lg whitespace-nowrap transition-all cursor-pointer inline-flex items-center gap-1.5 ${
            filterStatus === 'ready_to_ship'
              ? 'bg-[#065F46] text-white shadow-sm ring-2 ring-[#065F46]/25'
              : readyToShipOrders.length > 0
              ? 'border border-emerald-400 bg-emerald-50 text-[#065F46] hover:bg-emerald-100'
              : 'border border-[#E8E0D5] bg-white text-[#2C241E] hover:bg-[#F8F5F0]'
          }`}
          title="All confirmed/paid orders not yet shipped — includes yesterday's after-6 PM orders + today's orders"
        >
          <span>📦 Ready to Ship</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-mono font-black ${
              filterStatus === 'ready_to_ship'
                ? 'bg-white text-[#065F46]'
                : readyToShipOrders.length > 0
                ? 'bg-[#065F46] text-white'
                : 'bg-gray-100 text-gray-600'
            }`}
          >
            {readyToShipOrders.length}
          </span>
        </button>

        {['all', 'placed', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setFilterStatus(st)}
            className={`capitalize px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
              filterStatus === st
                ? 'bg-[#7B5B3A] text-white font-semibold shadow-xs'
                : 'border border-[#E8E0D5] bg-white text-[#2C241E] hover:bg-[#F8F5F0]'
            }`}
          >
            {st} ({st === 'all' ? orders.length : orders.filter((o) => o.order_status === st).length})
          </button>
        ))}
      </div>

      {/* ─── Courier Method Quick Filters ─── */}
      <div className="flex items-center gap-1.5 sm:gap-2 mb-4 overflow-x-auto pb-1 sm:flex-wrap text-xs no-scrollbar">
        <span className="text-[#7A6F66] font-semibold text-[11px] uppercase tracking-wider mr-1 whitespace-nowrap">
          Courier:
        </span>
        <button
          type="button"
          onClick={() => setFilterCourier('all')}
          className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
            filterCourier === 'all'
              ? 'bg-[#2C241E] text-white font-semibold shadow-xs'
              : 'border border-[#E8E0D5] bg-white text-[#6B5744] hover:bg-[#FAF8F5]'
          }`}
        >
          All ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterCourier('speed_post')}
          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer ${
            filterCourier === 'speed_post'
              ? 'bg-[#1D4ED8] text-white shadow-xs'
              : 'border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]'
          }`}
        >
          <span>⚡ Speed Post</span>
          <span className="text-[11px] opacity-80">({speedPostCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setFilterCourier('india_post')}
          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer ${
            filterCourier === 'india_post'
              ? 'bg-[#065F46] text-white shadow-xs'
              : 'border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]'
          }`}
        >
          <span>📦 India Post</span>
          <span className="text-[11px] opacity-80">({indiaPostCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setFilterCourier('dtdc')}
          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer ${
            filterCourier === 'dtdc'
              ? 'bg-[#7E22CE] text-white shadow-xs'
              : 'border border-[#E9D5FF] bg-[#FAF5FF] text-[#7E22CE] hover:bg-[#F3E8FF]'
          }`}
        >
          <span>🚀 DTDC Express</span>
          <span className="text-[11px] opacity-80">({dtdcCount})</span>
        </button>
      </div>

      {/* ─── Date-Wise Quick Filters ─── */}
      <div className="flex items-center gap-1.5 sm:gap-2 mb-4 overflow-x-auto pb-1 sm:flex-wrap text-xs no-scrollbar">
        <span className="text-[#7A6F66] font-semibold text-[11px] uppercase tracking-wider mr-1 whitespace-nowrap flex items-center gap-1">
          <span>📅 Date:</span>
        </span>
        <button
          type="button"
          onClick={() => setFilterDateMode('all')}
          className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
            filterDateMode === 'all'
              ? 'bg-[#2C241E] text-white font-semibold shadow-xs'
              : 'border border-[#E8E0D5] bg-white text-[#6B5744] hover:bg-[#FAF8F5]'
          }`}
        >
          All Dates ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterDateMode('cutoff_6pm')}
          className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer ${
            filterDateMode === 'cutoff_6pm'
              ? 'bg-[#B45309] text-white shadow-xs'
              : 'border border-amber-300 bg-amber-50 text-[#92400E] hover:bg-amber-100'
          }`}
          title="All orders placed since Yesterday 6:00 PM IST (matches your daily 6 PM shipping cutoff)"
        >
          <span>🕕 Since Yesterday 6 PM</span>
          <span className="text-[11px] opacity-90 font-mono">
            ({cutoff6pmOrders.length}{cutoff6pmReadyOrders.length > 0 ? ` • ${cutoff6pmReadyOrders.length} Ready` : ''})
          </span>
        </button>
        <button
          type="button"
          onClick={() => setFilterDateMode('today')}
          className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer ${
            filterDateMode === 'today'
              ? 'bg-[#065F46] text-white shadow-xs'
              : 'border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]'
          }`}
        >
          <span>⚡ Today</span>
          <span className="text-[11px] opacity-90 font-mono">
            ({todayOrders.length}{todayConfirmedOrders.length > 0 ? ` • ${todayConfirmedOrders.length} Confirmed` : ''})
          </span>
        </button>
        <button
          type="button"
          onClick={() => setFilterDateMode('yesterday')}
          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer ${
            filterDateMode === 'yesterday'
              ? 'bg-[#7B5B3A] text-white shadow-xs'
              : 'border border-[#E8E0D5] bg-white text-[#7B5B3A] hover:bg-[#FAF8F5]'
          }`}
        >
          <span>Yesterday ({yesterdayOrders.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setFilterDateMode('last_7_days')}
          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer ${
            filterDateMode === 'last_7_days'
              ? 'bg-[#2C241E] text-white shadow-xs'
              : 'border border-[#E8E0D5] bg-white text-[#6B5744] hover:bg-[#FAF8F5]'
          }`}
        >
          <span>Last 7 Days ({last7DaysOrders.length})</span>
        </button>

        {/* Custom Date Picker */}
        <div
          className={`inline-flex items-center gap-1.5 border rounded-full px-2.5 py-0.5 text-xs transition-all ${
            filterDateMode === 'custom'
              ? 'bg-[#7B5B3A]/10 border-[#7B5B3A] text-[#7B5B3A] font-bold shadow-xs'
              : 'bg-white border-[#E8E0D5] text-[#7A6F66]'
          }`}
        >
          <span className="text-[11px] font-semibold whitespace-nowrap">Pick Date:</span>
          <input
            type="date"
            value={customFilterDate}
            onChange={(e) => {
              setCustomFilterDate(e.target.value);
              if (e.target.value) {
                setFilterDateMode('custom');
              } else {
                setFilterDateMode('all');
              }
            }}
            className="text-xs bg-transparent text-[#2C241E] font-medium outline-none cursor-pointer"
          />
          {filterDateMode === 'custom' && customFilterDate && (
            <button
              type="button"
              onClick={() => {
                setCustomFilterDate('');
                setFilterDateMode('all');
              }}
              className="text-xs text-[#999] hover:text-[#2C241E] px-1 font-bold cursor-pointer"
              title="Clear custom date"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* ─── Orders Content Area ─── */}
      <div className="bg-white border border-[#E8E0D5] rounded-xl p-3 sm:p-5 mb-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
        {loading ? (
          <div className="text-center py-12">
            <span className="w-6 h-6 border-2 border-[#E8E0D5] border-t-[#7B5B3A] rounded-full animate-spin inline-block" />
            <p className="mt-3 text-sm text-[#7A6F66]">Loading orders...</p>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="text-center py-12 text-[#7A6F66]">
            <div className="text-3xl mb-2">{filterStatus === 'ready_to_ship' ? '🎉' : '📦'}</div>
            <p className="text-[15px] font-semibold text-[#2C241E]">
              {filterStatus === 'ready_to_ship'
                ? 'All caught up! Zero pending orders ready to ship.'
                : 'No orders found matching this filter.'}
            </p>
            <p className="text-xs mt-1">
              {filterStatus === 'ready_to_ship'
                ? 'Every confirmed order (including after-6 PM orders) has already been marked as shipped.'
                : 'When customers complete checkout via Razorpay or WhatsApp, their orders will show here.'}
            </p>
          </div>
        ) : (
          <>
            {/* ─── QUICK BULK SELECTION & DAILY DISPATCH BAR (Mobile + Desktop) ─── */}
            {(() => {
              const confirmedInFilter = filteredOrders.filter(isConfirmedPaidOrder);
              const allConfirmedSelected =
                confirmedInFilter.length > 0 &&
                confirmedInFilter.every((o) => selectedOrderIds.includes(o.id));

              const allReadySelected =
                readyToShipOrders.length > 0 &&
                readyToShipOrders.every((o) => selectedOrderIds.includes(o.id));

              const allTodayReadySelected =
                readyTodayOrders.length > 0 &&
                readyTodayOrders.every((o) => selectedOrderIds.includes(o.id));

              return (
                <div className="bg-[#FAF8F5] border border-[#E8E0D5] rounded-xl px-3.5 py-2.5 mb-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-[#2C241E] text-xs flex items-center gap-1.5">
                        <span>☑️ Quick Select:</span>
                      </span>

                      {/* #1 DAILY DISPATCH BUTTON: ALL READY TO SHIP (CATCHES AFTER-6 PM CARRYOVER + TODAY) */}
                      <button
                        type="button"
                        onClick={() => {
                          const readyIds = readyToShipOrders.map((o) => o.id);
                          if (allReadySelected) {
                            setSelectedOrderIds((prev) => prev.filter((id) => !readyIds.includes(id)));
                            showToast('Deselected Ready to Ship orders', 'success');
                          } else {
                            setSelectedOrderIds(readyIds);
                            setFilterStatus('ready_to_ship');
                            setFilterDateMode('all');
                            showToast(
                              readyCarryoverOrders.length > 0
                                ? `📦 Selected ${readyIds.length} Ready to Ship orders (${readyCarryoverOrders.length} from before today + ${readyTodayOrders.length} from today)`
                                : `📦 Selected ${readyIds.length} Ready to Ship orders`,
                              'success'
                            );
                          }
                        }}
                        disabled={readyToShipOrders.length === 0}
                        className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
                          allReadySelected
                            ? 'bg-[#065F46] text-white shadow-xs ring-2 ring-[#065F46]/30'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                        }`}
                        title="Select ALL unshipped confirmed/paid orders — includes yesterday's after-6 PM orders + today's orders, skips already shipped & unpaid"
                      >
                        <span>📦 Ready to Ship</span>
                        <span className="px-1.5 py-0.2 rounded-full text-[10.5px] font-mono font-black bg-white text-[#065F46]">
                          {readyToShipOrders.length}
                        </span>
                      </button>

                      {/* TODAY'S UNSHIPPED ONLY */}
                      <button
                        type="button"
                        onClick={() => {
                          const todayReadyIds = readyTodayOrders.map((o) => o.id);
                          if (allTodayReadySelected) {
                            setSelectedOrderIds((prev) => prev.filter((id) => !todayReadyIds.includes(id)));
                            showToast("Deselected Today's unshipped orders", 'success');
                          } else {
                            setSelectedOrderIds(todayReadyIds);
                            if (filterDateMode !== 'today' && filterDateMode !== 'all') {
                              setFilterDateMode('today');
                            }
                            showToast(
                              `⚡ Selected ${todayReadyIds.length} unshipped confirmed orders from Today (${todayIST})`,
                              'success'
                            );
                          }
                        }}
                        disabled={readyTodayOrders.length === 0}
                        className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
                          allTodayReadySelected
                            ? 'bg-[#047857] text-white shadow-xs'
                            : 'bg-emerald-50 hover:bg-emerald-100 text-[#065F46] border border-emerald-300'
                        }`}
                        title="Select only Today's unshipped confirmed orders (excludes orders already shipped earlier today)"
                      >
                        <span>⚡ Today&apos;s Unshipped</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-mono font-black ${
                            allTodayReadySelected
                              ? 'bg-white text-[#065F46]'
                              : 'bg-emerald-200 text-[#065F46]'
                          }`}
                        >
                          {readyTodayOrders.length}
                        </span>
                      </button>

                      {/* SELECT CONFIRMED IN CURRENT VIEW */}
                      <button
                        type="button"
                        onClick={() => toggleSelectAll(filteredOrders, true)}
                        className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 ${
                          allConfirmedSelected
                            ? 'bg-[#2E7D32] text-white shadow-xs'
                            : 'bg-white hover:bg-[#E8F5E9] text-[#2E7D32] border border-[#C8E6C9]'
                        }`}
                        title="Select all confirmed/paid orders in current filter, skipping unpaid checkout attempts"
                      >
                        <span>✓ Confirmed In View</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-mono ${
                            allConfirmedSelected
                              ? 'bg-white text-[#2E7D32] font-black'
                              : 'bg-[#E8F5E9] text-[#2E7D32]'
                          }`}
                        >
                          {confirmedInFilter.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleSelectAll(filteredOrders, false)}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-gray-100 text-[#5C4A3C] border border-[#E8E0D5] font-semibold text-xs transition-colors cursor-pointer active:scale-95"
                        title="Select all orders in current filter including unpaid"
                      >
                        All In View ({filteredOrders.length})
                      </button>

                      {selectedOrderIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedOrderIds([])}
                          className="px-2.5 py-1.5 text-[#7A6F66] hover:text-[#2C241E] text-xs font-semibold transition-colors cursor-pointer"
                        >
                          Clear Selection
                        </button>
                      )}
                    </div>

                    {/* 1-CLICK DIRECT PRINT READY TO SHIP LABELS */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {readyToShipOrders.length > 0 && (
                        <>
                          <a
                            href={`/admin/orders/label/bulk?ids=${readyToShipOrders.map((o) => o.id).join(',')}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-3 py-1.5 rounded-lg bg-[#C4161C] hover:bg-[#A31217] text-white font-bold text-xs transition-all cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95"
                            title="1-click print India Post 4x6 barcode labels for ALL Ready to Ship orders (includes yesterday after-6 PM + today)"
                          >
                            <span>📮 Print Ready IP Labels</span>
                            <span className="bg-white text-[#C4161C] px-1.5 py-0.2 rounded-full text-[10.5px] font-mono font-black">
                              {readyToShipOrders.length}
                            </span>
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              setPrintingOrders(readyToShipOrders);
                              showToast(
                                `🖨️ Loaded ${readyToShipOrders.length} Ready to Ship orders for printing`,
                                'success'
                              );
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#2C241E] hover:bg-[#43362A] text-white font-bold text-xs transition-all cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95"
                            title="Open Box Label print preview directly for ALL Ready to Ship orders"
                          >
                            <span>🖨️ Print Ready Box Labels</span>
                            <span className="bg-[#E5D2BA] text-[#2C241E] px-1.5 py-0.2 rounded-full text-[10.5px] font-mono font-black">
                              {readyToShipOrders.length}
                            </span>
                          </button>
                        </>
                      )}

                      {selectedOrderIds.length > 0 && (
                        <div className="text-xs text-[#7B5B3A] font-bold">
                          {selectedOrderIds.length} of {filteredOrders.length} selected
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Friendly Carryover Notice when previous-day (after-6 PM) orders are waiting */}
                  {readyCarryoverOrders.length > 0 && (
                    <div className="flex items-center justify-between gap-2 flex-wrap pt-1.5 border-t border-[#E8E0D5]/80 text-[11px] text-[#92400E] bg-amber-50/70 -mx-1 px-2.5 py-1.5 rounded-lg">
                      <div className="flex items-center gap-1.5">
                        <span>🔔</span>
                        <span>
                          <strong>{readyCarryoverOrders.length}</strong> unshipped confirmed{' '}
                          {readyCarryoverOrders.length === 1 ? 'order' : 'orders'} carried over from before today (e.g. after 6 PM cutoff) +{' '}
                          <strong>{readyTodayOrders.length}</strong> from today — all included in{' '}
                          <strong>Ready to Ship ({readyToShipOrders.length})</strong> so nothing is missed.
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* ─── MOBILE VIEW: Touch-Friendly Responsive Card List (< md) ─── */}
            <div className="md:hidden space-y-3">
              {filteredOrders.map((order) => {
                const isPaid = order.payment_status?.toLowerCase() === 'paid';
                const isSelected = selectedOrderIds.includes(order.id);
                const dateStr = new Date(order.created_at).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                });
                const cleanPhone = (order.customer_phone || '').replace(/\D/g, '');
                const addr = typeof order.shipping_address === 'string'
                  ? (() => { try { return JSON.parse(order.shipping_address); } catch { return {}; } })()
                  : (order.shipping_address || {});

                return (
                  <div
                    key={order.id}
                    className={`border rounded-xl p-3.5 transition-all ${
                      isSelected
                        ? 'bg-[#FAF6F0] border-[#7B5B3A] shadow-sm'
                        : 'bg-white border-[#E8E0D5] shadow-xs hover:border-[#D1C2B0]'
                    }`}
                  >
                    {/* Top Row: Checkbox + Order # + Date + Paid Badge */}
                    <div className="flex items-start justify-between gap-2 border-b border-[#F0EBE1] pb-2.5 mb-2.5">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectOrder(order.id)}
                          className="w-4 h-4 mt-0.5 rounded border-[#D8C8BA] text-[#7B5B3A] focus:ring-[#7B5B3A] cursor-pointer accent-[#7B5B3A] shrink-0"
                          aria-label={`Select order ${order.order_number}`}
                        />
                        <div>
                          <div className="font-mono font-bold text-xs sm:text-sm text-[#2C241E]">
                            {order.order_number}
                          </div>
                          <div className="text-[11px] text-[#7A6F66]">{dateStr}</div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-sm text-[#2C241E]">
                          {formatPrice(order.total_amount)}
                        </div>
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded uppercase mt-0.5 ${
                            isPaid ? 'bg-[#E8F5E9] text-[#2E7D32]' : 'bg-[#FFF3E0] text-[#E65100]'
                          }`}
                        >
                          {isPaid ? 'Paid' : 'Pending'}
                        </span>
                      </div>
                    </div>

                    {/* Customer & Location */}
                    <div className="flex items-center justify-between gap-2 text-xs mb-2">
                      <div className="min-w-0">
                        <strong className="text-[#2C241E] truncate block text-[13px]">
                          {order.customer_name}
                        </strong>
                        {(addr.city || addr.state) && (
                          <span className="text-[11px] text-[#7A6F66]">
                            📍 {addr.city ? `${addr.city}, ` : ''}{addr.state || ''}
                          </span>
                        )}
                      </div>

                      {/* Quick Contact Buttons */}
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        {order.customer_phone && (
                          <a
                            href={`tel:${order.customer_phone}`}
                            className="px-2 py-1 bg-[#FAF6F0] border border-[#E8E0D5] rounded-md text-[11px] text-[#7B5B3A] font-medium no-underline hover:bg-[#7B5B3A] hover:text-white transition-colors"
                            title="Call customer"
                          >
                            📞 Call
                          </a>
                        )}
                        {cleanPhone && (
                          <a
                            href={`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(
                              `Hello ${order.customer_name}, this is ZARISH customer support regarding your order #${order.order_number}.`
                            )}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2 py-1 bg-[#ECFDF5] border border-[#A7F3D0] rounded-md text-[11px] text-[#065F46] font-medium no-underline hover:bg-[#065F46] hover:text-white transition-colors"
                            title="WhatsApp customer"
                          >
                            💬 WA
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Courier Badge */}
                    <div className="mb-2.5">
                      {renderCourierBadge(order.shipping_address)}
                    </div>

                    {/* Items Preview */}
                    <div className="bg-[#FAF8F5] border border-[#EFEBE4] rounded-lg p-2 mb-3 text-xs">
                      <div className="flex items-center gap-2 overflow-x-auto py-0.5">
                        {order.items && order.items.length > 0 ? (
                          order.items.slice(0, 3).map((it) => (
                            <div key={it.id} className="flex items-center gap-1.5 flex-shrink-0">
                              {it.image_url ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={it.image_url}
                                  alt=""
                                  className="w-7 h-8 object-cover rounded-[3px] border border-[#E8E0D5]"
                                />
                              ) : (
                                <div className="w-7 h-8 bg-[#E8E0D5] rounded-[3px] flex items-center justify-center text-[10px]">
                                  👗
                                </div>
                              )}
                              <span className="text-[11px] text-[#5C4A3C]">
                                <strong>{it.quantity}x</strong> {it.size || 'Std'}
                              </span>
                            </div>
                          ))
                        ) : (
                          <span className="text-[11px] text-[#7A6F66]">Order items</span>
                        )}
                        {order.items && order.items.length > 3 && (
                          <span className="text-[10px] text-[#7A6F66] font-semibold">
                            +{order.items.length - 3} more
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Order Status & Actions */}
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      <div>
                        <label className="text-[10px] font-semibold uppercase text-[#7A6F66] tracking-wider block mb-1">
                          Status
                        </label>
                        <select
                          className="w-full text-xs px-2 py-1.5 border border-[#E8E0D5] rounded-md bg-white text-[#2C241E] font-medium outline-none focus:border-[#7B5B3A]"
                          value={order.order_status}
                          disabled={updatingId === order.id}
                          onChange={(e) => handleUpdateStatus(order.id, e.target.value)}
                        >
                          <option value="placed">Placed</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="processing">Processing (Handcrafting)</option>
                          <option value="shipped">Shipped</option>
                          <option value="delivered">Delivered</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] font-semibold uppercase text-[#7A6F66] tracking-wider block mb-1">
                          Courier AWB #
                        </label>
                        <input
                          type="text"
                          placeholder="AWB / Tracking #"
                          defaultValue={order.tracking_number || ''}
                          className="w-full text-xs px-2 py-1.5 border border-[#E8E0D5] rounded-md bg-[#FAF8F5] text-[#2C241E] outline-none focus:bg-white focus:border-[#7B5B3A]"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleUpdateTracking(order.id, (e.target as HTMLInputElement).value);
                            }
                          }}
                          onBlur={(e) => {
                            if (e.target.value !== (order.tracking_number || '')) {
                              handleUpdateTracking(order.id, e.target.value);
                            }
                          }}
                        />
                      </div>
                    </div>

                    {/* Shipment Tracking Link Field */}
                    <div className="mb-3">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-semibold uppercase text-[#7A6F66] tracking-wider flex items-center gap-1">
                          <span>🔗 Shipment Tracking Link</span>
                        </label>
                        {order.order_status === 'processing' && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]">
                            Processing Order
                          </span>
                        )}
                      </div>
                      <div className="relative flex items-center">
                        <input
                          type="url"
                          placeholder={
                            order.order_status === 'processing'
                              ? 'Paste live tracking URL (Processing)...'
                              : 'https://track.dtdc.com/... or indiapost.gov.in'
                          }
                          defaultValue={getOrderTrackingUrl(order)}
                          className={`w-full text-xs px-2.5 py-1.5 pr-7 border rounded-md outline-none transition-colors ${
                            order.order_status === 'processing'
                              ? 'border-[#F59E0B]/50 bg-[#FFFBEB] text-[#92400E] placeholder:text-[#B45309]/60 focus:bg-white focus:border-[#7B5B3A]'
                              : 'border-[#E8E0D5] bg-[#FAF8F5] text-[#2C241E] focus:bg-white focus:border-[#7B5B3A]'
                          }`}
                          title="Press Enter or click away to save tracking URL link"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleUpdateTrackingUrl(order.id, (e.target as HTMLInputElement).value);
                            }
                          }}
                          onBlur={(e) => {
                            if (e.target.value !== getOrderTrackingUrl(order)) {
                              handleUpdateTrackingUrl(order.id, e.target.value);
                            }
                          }}
                        />
                        {getOrderTrackingUrl(order) && (
                          <a
                            href={
                              getOrderTrackingUrl(order).startsWith('http')
                                ? getOrderTrackingUrl(order)
                                : `https://${getOrderTrackingUrl(order)}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="absolute right-2 text-xs font-bold text-[#7B5B3A] hover:text-[#2C241E]"
                            title="Open tracking link in new tab"
                          >
                            ↗
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Actions: Print Label & Inspect */}
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setPrintingOrders([order])}
                        className="py-2.5 px-2 rounded-lg border border-[#2C241E] bg-[#FAF6F0] hover:bg-[#F3EADF] text-[#2C241E] text-xs font-bold flex items-center justify-center gap-1 shadow-xs transition-colors cursor-pointer active:scale-[0.99]"
                        title="Print delivery box shipping seal label"
                      >
                        <span>🖨️</span>
                        <span>Box Label</span>
                      </button>
                      {order.tracking_number ? (
                        <a
                          href={`/admin/orders/label/${order.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="py-2.5 px-2 rounded-lg border border-[#C4161C] bg-[#FEF2F2] hover:bg-[#C4161C] text-[#C4161C] hover:text-white text-xs font-bold flex items-center justify-center gap-1 shadow-xs transition-colors cursor-pointer active:scale-[0.99] text-center"
                          title={`Print India Post official A6 shipping label (${order.tracking_number})`}
                        >
                          <span>📮</span>
                          <span>IP Label</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleGenerateIndiaPostLabel(order.id)}
                          disabled={generatingLabelId === order.id}
                          className="py-2.5 px-2 rounded-lg border border-[#C4161C] bg-[#C4161C] text-white hover:bg-[#9E1217] text-xs font-bold flex items-center justify-center gap-1 shadow-xs transition-colors cursor-pointer active:scale-[0.99] text-center disabled:opacity-50"
                          title="Generate official India Post Barcode & Label via API"
                        >
                          <span>📮</span>
                          <span>{generatingLabelId === order.id ? 'Booking...' : 'Book IP'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleInspectOrder(order)}
                        className="py-2.5 px-2 rounded-lg bg-[#2C241E] hover:bg-[#43362A] text-white text-xs font-semibold flex items-center justify-center gap-1 shadow-xs transition-colors cursor-pointer active:scale-[0.99]"
                        title="Inspect full address & order details"
                      >
                        <span>🔍</span>
                        <span>Inspect</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ─── DESKTOP VIEW: Full Structured Table (>= md) ─── */}
            <div className="hidden md:block overflow-x-auto border border-[#E8E0D5] rounded-lg">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="bg-[#FAF8F5]">
                    {/* Checkbox Column Header */}
                    <th className="w-12 px-3 py-3.5 border-b border-[#E8E0D5] text-center">
                      <input
                        type="checkbox"
                        checked={
                          filteredOrders.filter(isConfirmedPaidOrder).length > 0 &&
                          filteredOrders.filter(isConfirmedPaidOrder).every((o) => selectedOrderIds.includes(o.id))
                        }
                        onChange={() => toggleSelectAll(filteredOrders, true)}
                        className="w-4 h-4 rounded border-[#D8C8BA] text-[#7B5B3A] focus:ring-[#7B5B3A] cursor-pointer accent-[#7B5B3A]"
                        title={
                          filteredOrders.filter(isConfirmedPaidOrder).length > 0 &&
                          filteredOrders.filter(isConfirmedPaidOrder).every((o) => selectedOrderIds.includes(o.id))
                            ? 'Deselect Confirmed Orders'
                            : `Select All Confirmed Orders (${filteredOrders.filter(isConfirmedPaidOrder).length}) — Pending orders skipped`
                        }
                      />
                    </th>
                    <th className="px-4 py-3.5 font-semibold text-xs uppercase tracking-[0.05em] text-[#7A6F66] border-b border-[#E8E0D5]">
                      Order #
                    </th>
                    <th className="px-4 py-3.5 font-semibold text-xs uppercase tracking-[0.05em] text-[#7A6F66] border-b border-[#E8E0D5]">
                      Customer & Delivery
                    </th>
                    <th className="px-4 py-3.5 font-semibold text-xs uppercase tracking-[0.05em] text-[#7A6F66] border-b border-[#E8E0D5]">
                      Items
                    </th>
                    <th className="px-4 py-3.5 font-semibold text-xs uppercase tracking-[0.05em] text-[#7A6F66] border-b border-[#E8E0D5]">
                      Amount
                    </th>
                    <th className="px-4 py-3.5 font-semibold text-xs uppercase tracking-[0.05em] text-[#7A6F66] border-b border-[#E8E0D5]">
                      Payment
                    </th>
                    <th className="px-4 py-3.5 font-semibold text-xs uppercase tracking-[0.05em] text-[#7A6F66] border-b border-[#E8E0D5]">
                      Status & Tracking
                    </th>
                    <th className="px-4 py-3.5 font-semibold text-xs uppercase tracking-[0.05em] text-[#7A6F66] border-b border-[#E8E0D5] text-center">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.map((order) => {
                    const isPaid = order.payment_status?.toLowerCase() === 'paid';
                    const isSelected = selectedOrderIds.includes(order.id);
                    const dateStr = new Date(order.created_at).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    const addr = typeof order.shipping_address === 'string'
                      ? (() => { try { return JSON.parse(order.shipping_address); } catch { return {}; } })()
                      : (order.shipping_address || {});

                    return (
                      <tr
                        key={order.id}
                        className={`transition-colors ${
                          isSelected ? 'bg-[#FAF6F0]' : 'hover:bg-black/[0.01]'
                        }`}
                      >
                        {/* 0. Row Checkbox */}
                        <td className="w-12 px-3 py-3.5 border-b border-[#E8E0D5] align-middle text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectOrder(order.id)}
                            className="w-4 h-4 rounded border-[#D8C8BA] text-[#7B5B3A] focus:ring-[#7B5B3A] cursor-pointer accent-[#7B5B3A]"
                            aria-label={`Select order ${order.order_number}`}
                          />
                        </td>

                        {/* 1. Order Number & Date */}
                        <td className="px-4 py-3.5 border-b border-[#E8E0D5] align-middle">
                          <strong className="font-mono text-[#2C241E]">
                            {order.order_number}
                          </strong>
                          <div className="text-[11px] text-[#7A6F66]">{dateStr}</div>
                          {order.razorpay_payment_id && (
                            <div className="text-[10px] text-[#0E7064] font-mono mt-0.5">
                              RZP: {order.razorpay_payment_id}
                            </div>
                          )}
                        </td>

                        {/* 2. Customer & Courier */}
                        <td className="px-4 py-3.5 border-b border-[#E8E0D5] align-middle">
                          <strong>{order.customer_name}</strong>
                          <div className="text-xs text-[#7A6F66]">
                            {order.customer_email}
                          </div>
                          {order.customer_phone && (
                            <div className="text-xs text-[#7A6F66]">
                              📞 {order.customer_phone}
                            </div>
                          )}
                          {addr.city && (
                            <div className="text-[11px] text-[#6B5744] mt-0.5">
                              📍 {addr.city}, {addr.state}
                            </div>
                          )}
                          {renderCourierBadge(order.shipping_address)}
                        </td>

                        {/* 3. Items */}
                        <td className="px-4 py-3.5 border-b border-[#E8E0D5] align-middle">
                          <div className="max-w-[220px]">
                            {order.items && order.items.length > 0 ? (
                              order.items.map((it) => (
                                <div key={it.id} className="text-xs mb-1 flex items-center gap-1.5">
                                  {it.image_url && (
                                    /* eslint-disable-next-line @next/next/no-img-element */
                                    <img
                                      src={it.image_url}
                                      alt=""
                                      className="w-[22px] h-[26px] object-cover rounded-[3px]"
                                    />
                                  )}
                                  <span>
                                    <strong>{it.quantity}x</strong> {it.product_name} ({it.size || 'Std'})
                                  </span>
                                </div>
                              ))
                            ) : (
                              <span className="text-xs text-[#7A6F66]">Order details</span>
                            )}
                          </div>
                        </td>

                        {/* 4. Amount */}
                        <td className="px-4 py-3.5 border-b border-[#E8E0D5] align-middle">
                          <div className="font-bold text-sm">
                            {formatPrice(order.total_amount)}
                          </div>
                          {order.coupon_code && (
                            <div className="text-[11px] text-[#047857] font-semibold">
                              🏷️ {order.coupon_code} (-{formatPrice(order.discount_amount || 0)})
                            </div>
                          )}
                          <span className="text-[11px] text-[#7A6F66]">
                            via {order.payment_method}
                          </span>
                        </td>

                        {/* 5. Payment Status */}
                        <td className="px-4 py-3.5 border-b border-[#E8E0D5] align-middle">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded uppercase ${
                              isPaid ? 'bg-[#E8F5E9] text-[#2E7D32]' : 'bg-[#FFF3E0] text-[#E65100]'
                            }`}
                          >
                            {isPaid ? 'Paid' : 'Pending'}
                          </span>
                        </td>

                        {/* 6. Order Status & Tracking */}
                        <td className="px-4 py-3.5 border-b border-[#E8E0D5] align-middle">
                          <div className="flex flex-col gap-1.5 min-w-[170px] max-w-[220px]">
                            {/* Status Select */}
                            <select
                              className="w-full text-xs px-2.5 py-1.5 border border-[#E8E0D5] rounded-md bg-white text-[#2C241E] font-medium outline-none focus:border-[#7B5B3A] transition-colors"
                              value={order.order_status}
                              disabled={updatingId === order.id}
                              onChange={(e) => handleUpdateStatus(order.id, e.target.value)}
                            >
                              <option value="placed">Placed</option>
                              <option value="confirmed">Confirmed</option>
                              <option value="processing">Processing (Handcrafting)</option>
                              <option value="shipped">Shipped</option>
                              <option value="delivered">Delivered</option>
                              <option value="cancelled">Cancelled</option>
                            </select>

                            {/* Courier AWB # Input */}
                            <input
                              type="text"
                              placeholder="Courier / AWB #"
                              defaultValue={order.tracking_number || ''}
                              className="w-full text-[11px] px-2 py-1 border border-[#E8E0D5] rounded bg-[#FAF8F5] text-[#2C241E] outline-none focus:bg-white focus:border-[#7B5B3A] transition-colors"
                              title="Press Enter or click away to save tracking number"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleUpdateTracking(order.id, (e.target as HTMLInputElement).value);
                                }
                              }}
                              onBlur={(e) => {
                                if (e.target.value !== (order.tracking_number || '')) {
                                  handleUpdateTracking(order.id, e.target.value);
                                }
                              }}
                            />

                            {/* Shipment Tracking Link Input */}
                            <div className="relative flex items-center">
                              <input
                                type="url"
                                placeholder={
                                  order.order_status === 'processing'
                                    ? '🔗 Tracking Link (Processing)'
                                    : 'Tracking link (https://...)'
                                }
                                defaultValue={getOrderTrackingUrl(order)}
                                className={`w-full text-[11px] px-2 py-1 pr-6 border rounded outline-none transition-colors ${
                                  order.order_status === 'processing'
                                    ? 'border-[#D97706]/40 bg-[#FFFBEB] text-[#92400E] placeholder:text-[#B45309]/60 focus:bg-white focus:border-[#7B5B3A]'
                                    : 'border-[#E8E0D5] bg-[#FAF8F5] text-[#2C241E] focus:bg-white focus:border-[#7B5B3A]'
                                }`}
                                title="Press Enter or click away to save shipment tracking URL link"
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    handleUpdateTrackingUrl(order.id, (e.target as HTMLInputElement).value);
                                  }
                                }}
                                onBlur={(e) => {
                                  if (e.target.value !== getOrderTrackingUrl(order)) {
                                    handleUpdateTrackingUrl(order.id, e.target.value);
                                  }
                                }}
                              />
                              {getOrderTrackingUrl(order) && (
                                <a
                                  href={
                                    getOrderTrackingUrl(order).startsWith('http')
                                      ? getOrderTrackingUrl(order)
                                      : `https://${getOrderTrackingUrl(order)}`
                                  }
                                  target="_blank"
                                  rel="noreferrer"
                                  className="absolute right-1.5 p-0.5 text-[#7B5B3A] hover:text-[#2C241E] text-xs font-bold transition-colors"
                                  title="Open live tracking link in new tab"
                                >
                                  ↗
                                </a>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 7. Action: Print & Inspect Buttons */}
                        <td className="px-4 py-3.5 border-b border-[#E8E0D5] align-middle text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPrintingOrders([order])}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2C241E] bg-white text-[#2C241E] text-xs font-bold hover:bg-[#2C241E] hover:text-white transition-all shadow-xs cursor-pointer active:scale-95 whitespace-nowrap"
                              title="Print delivery box shipping slip / seal"
                            >
                              <span>🖨️</span>
                              <span>Print</span>
                            </button>
                            {order.tracking_number ? (
                              <a
                                href={`/admin/orders/label/${order.id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#C4161C] bg-[#FEF2F2] text-[#C4161C] text-xs font-bold hover:bg-[#C4161C] hover:text-white transition-all shadow-xs cursor-pointer active:scale-95 whitespace-nowrap"
                                title={`Print India Post A6 label (${order.tracking_number})`}
                              >
                                <span>📮</span>
                                <span>IP Label</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleGenerateIndiaPostLabel(order.id)}
                                disabled={generatingLabelId === order.id}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#C4161C] bg-[#C4161C] text-white text-xs font-bold hover:bg-[#9E1217] transition-all shadow-xs cursor-pointer active:scale-95 whitespace-nowrap disabled:opacity-50"
                                title="Book with India Post & Generate Label"
                              >
                                <span>📮</span>
                                <span>{generatingLabelId === order.id ? 'Booking...' : 'Book IP'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleInspectOrder(order)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#7B5B3A] bg-[#FAF6F0] text-[#7B5B3A] text-xs font-semibold hover:bg-[#7B5B3A] hover:text-white transition-all shadow-xs cursor-pointer active:scale-95 whitespace-nowrap"
                              title="Inspect full address & order details"
                            >
                              <span>🔍</span>
                              <span>Inspect</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ─── INSPECT ORDER MODAL (POPUP DIALOG) ─── */}
      {inspectedOrder && (() => {
        const isPaid = inspectedOrder.payment_status?.toLowerCase() === 'paid';
        const dateStr = new Date(inspectedOrder.created_at).toLocaleDateString('en-IN', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        const addr = typeof inspectedOrder.shipping_address === 'string'
          ? (() => { try { return JSON.parse(inspectedOrder.shipping_address); } catch { return {}; } })()
          : (inspectedOrder.shipping_address || {});
        const cleanPhone = (addr.phone || inspectedOrder.customer_phone || '').replace(/\D/g, '');

        // Calculate Subtotal
        const itemsSubtotal = (inspectedOrder.items || []).reduce(
          (sum, it) => sum + Number(it.total_price || 0),
          0
        );

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
            {/* Backdrop click to close */}
            <div
              className="fixed inset-0"
              onClick={() => setInspectedOrder(null)}
              aria-hidden="true"
            />

            {/* Modal Dialog Card */}
            <div className="relative bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-[#E8E0D5] flex flex-col max-h-[92vh] overflow-hidden z-10 animate-in zoom-in-95 duration-150">
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-[#E8E0D5] bg-[#FAF8F5] flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold font-mono text-[#2C241E]">
                      {inspectedOrder.order_number}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-bold rounded uppercase ${
                        isPaid ? 'bg-[#E8F5E9] text-[#2E7D32]' : 'bg-[#FFF3E0] text-[#E65100]'
                      }`}
                    >
                      {isPaid ? 'Paid (Razorpay)' : 'Payment Pending'}
                    </span>
                  </div>
                  <div className="text-xs text-[#7A6F66] mt-0.5">{dateStr}</div>
                </div>

                <button
                  type="button"
                  onClick={() => setInspectedOrder(null)}
                  className="p-1.5 rounded-lg text-[#7A6F66] hover:text-[#2C241E] hover:bg-black/5 transition-colors cursor-pointer"
                  aria-label="Close modal"
                >
                  <IconX size={20} />
                </button>
              </div>

              {/* Modal Body (Scrollable) */}
              <div className="p-4 sm:p-6 overflow-y-auto space-y-5">
                {/* 1. Full Shipping Address Box with 1-Click Copy */}
                <div className="bg-[#FAF8F5] border-2 border-[#E2D5C7] rounded-xl p-4 shadow-xs">
                  <div className="flex items-center justify-between mb-3 pb-2 border-b border-[#E8E0D5]">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">📍</span>
                      <span className="text-xs uppercase font-bold tracking-wider text-[#5C4A3C]">
                        Shipping & Delivery Address
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCopyAddress(inspectedOrder)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#2C241E] hover:bg-[#43362A] text-white transition-all shadow-xs cursor-pointer active:scale-95"
                      title="Copy complete address for India Post / DTDC shipping booking"
                    >
                      {copiedAddress ? (
                        <>
                          <span className="text-[#34D399] font-bold">✓</span>
                          <span className="text-[#34D399]">Copied to Clipboard!</span>
                        </>
                      ) : (
                        <>
                          <span>📋</span>
                          <span>Copy Full Address</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="text-sm text-[#2C241E] leading-relaxed space-y-1">
                    <div className="font-bold text-[15px] text-[#2C241E]">
                      {addr.fullName || inspectedOrder.customer_name}
                    </div>
                    {addr.addressLine1 && <div>{addr.addressLine1}</div>}
                    {addr.addressLine2 && <div>{addr.addressLine2}</div>}
                    <div>
                      {[
                        addr.city,
                        addr.state,
                        addr.postalCode ? `- ${addr.postalCode}` : '',
                      ]
                        .filter(Boolean)
                        .join(', ')
                        .replace(', -', ' -')}
                    </div>
                    <div>{addr.country || 'India'}</div>
                    <div className="font-semibold text-xs text-[#7B5B3A] pt-1">
                      Phone: {addr.phone || inspectedOrder.customer_phone || 'Not provided'}
                    </div>
                  </div>
                </div>

                {/* 2. Customer Contact & Direct Actions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white border border-[#E8E0D5] rounded-xl p-4">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider text-[#7A6F66] font-semibold block mb-1">
                      Customer Contact
                    </span>
                    <div className="font-semibold text-sm text-[#2C241E]">
                      {inspectedOrder.customer_name}
                    </div>
                    <a
                      href={`mailto:${inspectedOrder.customer_email}`}
                      className="text-xs text-[#7B5B3A] hover:underline block mt-0.5 truncate"
                    >
                      ✉️ {inspectedOrder.customer_email}
                    </a>
                    {inspectedOrder.customer_phone && (
                      <div className="text-xs text-[#5C4A3C] mt-0.5">
                        📞 {inspectedOrder.customer_phone}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col justify-center gap-2 pt-2 sm:pt-0 sm:border-l sm:border-[#E8E0D5] sm:pl-4">
                    {inspectedOrder.customer_phone && (
                      <a
                        href={`tel:${inspectedOrder.customer_phone}`}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E8E0D5] bg-[#FAF8F5] text-[#2C241E] text-xs font-semibold hover:bg-white transition-colors no-underline"
                      >
                        <span>📞</span>
                        <span>Call Customer</span>
                      </a>
                    )}
                    {cleanPhone && (
                      <a
                        href={`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(
                          `Hello ${inspectedOrder.customer_name}, this is ZARISH customer support regarding your order #${inspectedOrder.order_number}.`
                        )}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] text-xs font-semibold hover:bg-[#D1FAE5] transition-colors no-underline"
                      >
                        <span>💬</span>
                        <span>Direct WhatsApp</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* 3. Courier Partner & Tracking */}
                <div className="bg-white border border-[#E8E0D5] rounded-xl p-4">
                  <span className="text-[11px] uppercase tracking-wider text-[#7A6F66] font-semibold block mb-2">
                    Chosen Courier Partner
                  </span>
                  <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                    <div>{renderCourierBadge(inspectedOrder.shipping_address)}</div>
                    <div className="text-xs font-semibold text-[#5C4A3C]">
                      Courier Fee: {formatPrice(addr.deliveryFee || 0)}
                    </div>
                  </div>

                  {/* Automated India Post 1-Click Dispatch & Label */}
                  <div className="p-3.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] mb-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                      <div className="flex items-center gap-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/courier-india-post.webp"
                          alt="India Post"
                          className="h-4 w-auto object-contain rounded-[2px]"
                        />
                        <span className="text-xs font-bold text-[#92400E]">
                          India Post Automated Booking
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] font-bold border border-[#FDE68A]">
                          {(
                            (inspectedOrder.shipping_address as any)?.deliveryMethodTitle ||
                            (inspectedOrder.shipping_address as any)?.deliveryMethod ||
                            ''
                          ).toLowerCase().includes('speed')
                            ? 'EMS Speed Post'
                            : 'India Post Parcel'}
                        </span>
                      </div>

                      {inspectedOrder.tracking_number && (
                        <a
                          href={`/admin/orders/label/${inspectedOrder.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-md bg-[#2C241E] text-white hover:bg-[#43362A] transition-colors shadow-xs"
                        >
                          <span>🏷️</span>
                          <span>Print A6 Label</span>
                        </a>
                      )}
                    </div>

                    <p className="text-[11px] text-[#78350F] mb-2.5 leading-relaxed">
                      One-click booking: Generates official barcode, marks status as Shipped, notifies customer via email, and opens printable thermal label.
                    </p>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleGenerateIndiaPostLabel(inspectedOrder.id, Boolean(inspectedOrder.tracking_number))}
                        disabled={generatingLabelId === inspectedOrder.id}
                        className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-[#C4161C] hover:bg-[#9E1217] text-white transition-all shadow-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 active:scale-98"
                      >
                        <span>📮</span>
                        <span>
                          {generatingLabelId === inspectedOrder.id
                            ? 'Generating Barcode...'
                            : inspectedOrder.tracking_number
                            ? 'Re-generate India Post Barcode'
                            : 'Generate India Post Label & Barcode'}
                        </span>
                      </button>

                      {inspectedOrder.tracking_number && (
                        <a
                          href="https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx"
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#D97706] bg-white text-[#B45309] hover:bg-[#FEF3C7] transition-colors inline-flex items-center gap-1"
                        >
                          <span>🔍</span>
                          <span>Track on India Post</span>
                        </a>
                      )}
                    </div>
                  </div>

                  {/* AWB Tracking & Shipment Tracking Link Inputs */}
                  <div className="mt-3 pt-3 border-t border-[#F0EBE1] space-y-3">
                    <div>
                      <label className="text-xs font-semibold text-[#2C241E] block mb-1">
                        Courier AWB / Tracking Number:
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. ED123456789IN or DTDC789012"
                        value={modalTrackingInput}
                        onChange={(e) => setModalTrackingInput(e.target.value)}
                        className="w-full text-xs px-3 py-2 border border-[#E8E0D5] rounded-lg bg-[#FAF8F5] text-[#2C241E] outline-none focus:bg-white focus:border-[#7B5B3A]"
                      />
                      {modalTrackingInput.trim() && (
                        <div className="mt-2 p-2.5 bg-white border border-[#E8E0D5] rounded-lg text-center flex flex-col items-center justify-center">
                          <span className="text-[10px] text-gray-500 font-semibold uppercase tracking-wider mb-1">
                            Live Code 128 Barcode Preview
                          </span>
                          <BarcodeSvg
                            value={modalTrackingInput.trim()}
                            width={1.8}
                            height={42}
                            className="max-w-[240px] h-11"
                          />
                          <span className="text-[12px] font-mono font-bold mt-1 tracking-widest text-black">
                            {modalTrackingInput.trim()}
                          </span>
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-[#2C241E]">
                          Shipment Tracking Link (URL):
                        </label>
                        {modalTrackingUrlInput && (
                          <a
                            href={
                              modalTrackingUrlInput.startsWith('http')
                                ? modalTrackingUrlInput
                                : `https://${modalTrackingUrlInput}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-semibold text-[#7B5B3A] hover:underline"
                          >
                            Open Link ↗
                          </a>
                        )}
                      </div>
                      <input
                        type="url"
                        placeholder="e.g. https://www.indiapost.gov.in/... or https://track.dtdc.com/..."
                        value={modalTrackingUrlInput}
                        onChange={(e) => setModalTrackingUrlInput(e.target.value)}
                        className="w-full text-xs px-3 py-2 border border-[#E8E0D5] rounded-lg bg-[#FAF8F5] text-[#2C241E] outline-none focus:bg-white focus:border-[#7B5B3A]"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                      <div className="text-[11px] text-[#7A6F66]">
                        {inspectedOrder.tracking_number || getOrderTrackingUrl(inspectedOrder) ? (
                          <span className="text-[#0E7064] font-medium">
                            ✓ Saved: {inspectedOrder.tracking_number || 'Link set'}
                          </span>
                        ) : (
                          'No tracking details saved yet'
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleSendShippingEmail(inspectedOrder)}
                          disabled={sendingEmailId === inspectedOrder.id}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#0E7064] bg-[#F0FDFA] text-[#0E7064] hover:bg-[#0E7064] hover:text-white transition-all cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                          title="Send dispatch email notification with tracking link to customer"
                        >
                          <span>✉️</span>
                          <span>
                            {sendingEmailId === inspectedOrder.id
                              ? 'Sending Email...'
                              : 'Send Customer Dispatch Email'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={handleSaveModalTracking}
                          disabled={savingTracking}
                          className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#7B5B3A] text-white hover:bg-[#63472C] transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
                        >
                          {savingTracking ? 'Saving...' : 'Save Tracking Info'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 4. Ordered Items Breakdown */}
                <div className="bg-white border border-[#E8E0D5] rounded-xl p-4">
                  <span className="text-[11px] uppercase tracking-wider text-[#7A6F66] font-semibold block mb-3">
                    Ordered Items ({(inspectedOrder.items || []).length})
                  </span>
                  <div className="divide-y divide-[#F0EBE1]">
                    {(inspectedOrder.items || []).map((item) => (
                      <div key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-3">
                          {item.image_url ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={item.image_url}
                              alt=""
                              className="w-11 h-14 object-cover rounded-md border border-[#E8E0D5] bg-[#FAF8F5]"
                            />
                          ) : (
                            <div className="w-11 h-14 bg-[#FAF8F5] rounded-md border border-[#E8E0D5] flex items-center justify-center text-base">
                              👗
                            </div>
                          )}
                          <div>
                            <div className="font-semibold text-sm text-[#2C241E]">
                              {item.product_name}
                            </div>
                            <div className="text-[11px] text-[#7A6F66] mt-0.5">
                              Size: <strong className="text-[#2C241E]">{item.size || 'Standard'}</strong>
                            </div>
                            <div className="text-[11px] text-[#7A6F66]">
                              {formatPrice(item.unit_price)} × {item.quantity}
                            </div>
                          </div>
                        </div>

                        <div className="text-right font-bold text-sm text-[#2C241E]">
                          {formatPrice(item.total_price)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 5. Financial Summary & Razorpay */}
                <div className="bg-[#FAF8F5] border border-[#E8E0D5] rounded-xl p-4 space-y-1.5 text-xs">
                  <div className="flex justify-between text-[#7A6F66]">
                    <span>Items Subtotal</span>
                    <span>{formatPrice(itemsSubtotal || inspectedOrder.total_amount)}</span>
                  </div>
                  <div className="flex justify-between text-[#7A6F66]">
                    <span>Courier Delivery Fee</span>
                    <span>{formatPrice(addr.deliveryFee || 0)}</span>
                  </div>
                  {inspectedOrder.coupon_code && (
                    <div className="flex justify-between text-[#047857] font-semibold">
                      <span>Coupon ({inspectedOrder.coupon_code})</span>
                      <span>-{formatPrice(inspectedOrder.discount_amount || 0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-[#2C241E] pt-2 border-t border-[#E8E0D5]">
                    <span>Total Amount Paid</span>
                    <span className="text-base text-[#7B5B3A]">
                      {formatPrice(inspectedOrder.total_amount)}
                    </span>
                  </div>

                  <div className="pt-2 text-[11px] text-[#7A6F66]">
                    Payment Gateway: <strong className="text-[#2C241E]">{inspectedOrder.payment_method}</strong>
                    {inspectedOrder.razorpay_payment_id && (
                      <span className="block font-mono text-[10px] text-[#0E7064]">
                        Payment ID: {inspectedOrder.razorpay_payment_id}
                      </span>
                    )}
                    {inspectedOrder.razorpay_order_id && (
                      <span className="block font-mono text-[10px] text-[#7A6F66]">
                        Razorpay Order: {inspectedOrder.razorpay_order_id}
                      </span>
                    )}
                  </div>
                </div>

                {/* 6. Update Status Selector */}
                <div className="bg-white border border-[#E8E0D5] rounded-xl p-4">
                  <label className="text-xs font-semibold text-[#2C241E] block mb-1.5">
                    Update Order Status:
                  </label>
                  <select
                    className="w-full text-sm px-3 py-2 border border-[#E8E0D5] rounded-lg bg-white text-[#2C241E] font-medium outline-none focus:border-[#7B5B3A]"
                    value={inspectedOrder.order_status}
                    onChange={(e) => handleUpdateStatus(inspectedOrder.id, e.target.value)}
                  >
                    <option value="placed">Placed (Order Received)</option>
                    <option value="confirmed">Confirmed (Payment Verified)</option>
                    <option value="processing">Processing (Being Handcrafted)</option>
                    <option value="shipped">Shipped (Dispatched with Courier)</option>
                    <option value="delivered">Delivered (Completed)</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3 border-t border-[#E8E0D5] bg-[#FAF8F5] flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyAddress(inspectedOrder)}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E8E0D5] bg-white text-[#2C241E] hover:bg-[#F8F5F0] transition-colors cursor-pointer"
                  >
                    {copiedAddress ? '✓ Address Copied' : '📋 Copy Address'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setPrintingOrders([inspectedOrder])}
                    className="px-3.5 py-2 text-xs font-bold rounded-lg border border-[#7B5B3A] bg-[#FAF6F0] hover:bg-[#7B5B3A] text-[#7B5B3A] hover:text-white transition-all cursor-pointer flex items-center gap-1.5 shadow-xs"
                    title="Print delivery box seal label"
                  >
                    <span>🖨️</span>
                    <span>Print Box Label</span>
                  </button>

                  <a
                    href={`/admin/orders/label/${inspectedOrder.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3.5 py-2 text-xs font-bold rounded-lg border border-[#C4161C] bg-[#FEF2F2] hover:bg-[#C4161C] text-[#C4161C] hover:text-white transition-all cursor-pointer flex items-center gap-1.5 shadow-xs"
                    title="Print India Post official A6 thermal shipping label"
                  >
                    <span>📮</span>
                    <span>Print IP Label (A6)</span>
                  </a>
                </div>

                <button
                  type="button"
                  onClick={() => setInspectedOrder(null)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#2C241E] text-white hover:bg-[#43362A] transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Floating Bulk Actions Bar */}
      {selectedOrderIds.length > 0 && (() => {
        const selectedList = orders.filter((o) => selectedOrderIds.includes(o.id));
        const confirmedSelected = selectedList.filter(isConfirmedPaidOrder);
        const pendingSelectedCount = selectedList.length - confirmedSelected.length;

        return (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[99999] w-[95%] max-w-3xl bg-[#2C241E] text-white px-4 sm:px-6 py-3.5 rounded-2xl shadow-2xl border border-[#4A3B2C] flex flex-wrap items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-5 duration-200">
            <div className="flex items-center gap-2 sm:gap-3">
              <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#E5D2BA] text-[#2C241E] font-bold text-xs">
                {selectedOrderIds.length}
              </span>
              <div>
                <div className="text-xs sm:text-sm font-semibold tracking-wide flex items-center gap-1.5 flex-wrap">
                  <span>
                    {selectedOrderIds.length === 1
                      ? '1 order selected'
                      : `${selectedOrderIds.length} orders selected`}
                  </span>
                  {pendingSelectedCount > 0 ? (
                    <span className="bg-amber-500/25 text-amber-300 border border-amber-400/30 text-[10px] px-1.5 py-0.2 rounded font-medium">
                      ⚠️ {pendingSelectedCount} unpaid pending
                    </span>
                  ) : (
                    <span className="bg-emerald-500/25 text-emerald-300 border border-emerald-400/30 text-[10px] px-1.5 py-0.2 rounded font-medium">
                      ✓ All Confirmed
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[#C4B5A5] hidden sm:block">
                  {pendingSelectedCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setSelectedOrderIds(confirmedSelected.map((o) => o.id))}
                      className="text-amber-300 underline hover:text-white cursor-pointer font-bold"
                    >
                      Click to keep only Confirmed ({confirmedSelected.length})
                    </button>
                  ) : (
                    'Bulk status change & dispatch ready'
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Quick Status Buttons */}
              <div className="hidden md:flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={bulkUpdating}
                  onClick={() => handleBulkUpdateStatus('delivered')}
                  className="px-2.5 py-1.5 rounded-lg bg-[#0E7064] hover:bg-[#115E59] text-white text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer shadow-sm"
                  title="Mark all selected orders as Delivered"
                >
                  ✓ Delivered
                </button>
                <button
                  type="button"
                  disabled={bulkUpdating}
                  onClick={() => handleBulkUpdateStatus('shipped')}
                  className="px-2.5 py-1.5 rounded-lg bg-[#1E40AF] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer shadow-sm"
                  title="Mark as Shipped and notify customers"
                >
                  🚀 Shipped
                </button>
                <button
                  type="button"
                  disabled={bulkUpdating}
                  onClick={() => handleBulkUpdateStatus('processing')}
                  className="px-2.5 py-1.5 rounded-lg bg-[#854D0E] hover:bg-[#A16207] text-white text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer shadow-sm"
                  title="Mark as Processing"
                >
                  ⚙️ Processing
                </button>
              </div>

              {/* Status Dropdown + Apply Button */}
              <div className="flex items-center gap-1.5 bg-black/30 p-1 rounded-xl border border-[#4A3B2C]">
                <select
                  value={bulkTargetStatus}
                  onChange={(e) => setBulkTargetStatus(e.target.value)}
                  disabled={bulkUpdating}
                  className="bg-transparent text-white text-xs font-medium px-2 py-1 outline-none border-none cursor-pointer focus:ring-0"
                >
                  <option value="delivered" className="bg-[#2C241E] text-white">Delivered</option>
                  <option value="shipped" className="bg-[#2C241E] text-white">Shipped</option>
                  <option value="processing" className="bg-[#2C241E] text-white">Processing</option>
                  <option value="confirmed" className="bg-[#2C241E] text-white">Confirmed</option>
                  <option value="placed" className="bg-[#2C241E] text-white">Placed</option>
                  <option value="cancelled" className="bg-[#2C241E] text-white">Cancelled</option>
                </select>

                <button
                  type="button"
                  disabled={bulkUpdating}
                  onClick={() => handleBulkUpdateStatus()}
                  className="px-3 py-1.5 rounded-lg bg-[#E5D2BA] hover:bg-[#D4BEA3] text-[#2C241E] text-xs font-bold transition-all disabled:opacity-50 cursor-pointer"
                >
                  {bulkUpdating ? 'Updating...' : 'Apply'}
                </button>
              </div>

              {/* 1-Click Bulk Book with India Post */}
              {orders.some((o) => selectedOrderIds.includes(o.id) && !o.tracking_number && isConfirmedPaidOrder(o)) && (
                <button
                  type="button"
                  disabled={bulkBookingIP || bulkUpdating}
                  onClick={handleBulkBookIndiaPost}
                  className="px-3 py-1.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-bold transition-all disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shadow-sm"
                  title="Automatically book all selected unbooked confirmed orders with India Post in 1 click"
                >
                  <span>⚡</span>
                  <span>
                    {bulkBookingIP
                      ? 'Booking...'
                      : `Bulk Book IP (${
                          orders.filter((o) => selectedOrderIds.includes(o.id) && !o.tracking_number && isConfirmedPaidOrder(o)).length
                        })`}
                  </span>
                </button>
              )}

              {/* Bulk Print Official India Post Barcode Labels (Confirmed Only) */}
              <a
                href={`/admin/orders/label/bulk?ids=${(confirmedSelected.length > 0 ? confirmedSelected : selectedList).map((o) => o.id).join(',')}`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg bg-[#C4161C] hover:bg-[#A31217] text-white text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-sm"
                title="Bulk print official India Post A6/A4 labels with Code 128 barcodes & post office receipts"
              >
                <span>📮</span>
                <span>Print IP Labels ({confirmedSelected.length > 0 ? confirmedSelected.length : selectedList.length})</span>
              </a>

              {/* Bulk Print Delivery Box Labels (Confirmed Only) */}
              <button
                type="button"
                disabled={bulkUpdating}
                onClick={() => {
                  if (confirmedSelected.length > 0) {
                    if (pendingSelectedCount > 0) {
                      showToast(
                        `🛡️ Excluded ${pendingSelectedCount} unpaid pending order(s). Printing ${confirmedSelected.length} confirmed orders.`,
                        'success'
                      );
                    }
                    setPrintingOrders(confirmedSelected);
                  } else if (selectedList.length > 0) {
                    showToast('Selected orders are unpaid/pending. Opening with safety banner.', 'error');
                    setPrintingOrders(selectedList);
                  } else {
                    showToast('Please select orders to print', 'error');
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-[#FAF6F0] hover:bg-white text-[#2C241E] text-xs font-bold transition-all disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shadow-xs"
                title="Print delivery box seals (4x6 thermal roll or A4 sheets)"
              >
                <span>📦</span>
                <span>Box Labels ({confirmedSelected.length > 0 ? confirmedSelected.length : selectedList.length})</span>
              </button>

              {/* Clear selection */}
              <button
                type="button"
                disabled={bulkUpdating}
                onClick={() => setSelectedOrderIds([])}
                className="p-1.5 text-[#C4B5A5] hover:text-white transition-colors cursor-pointer text-xs"
                title="Deselect all"
              >
                ✕
              </button>
            </div>
          </div>
        );
      })()}

      {/* ─── PRINT SHIPPING LABELS MODAL ─── */}
      {printingOrders && printingOrders.length > 0 && (
        <ShippingLabelPrintModal
          orders={printingOrders}
          onClose={() => setPrintingOrders(null)}
          onMarkOrdersShipped={async (orderIds) => {
            await handleBulkUpdateStatus('shipped', orderIds);
            setPrintingOrders(null);
          }}
        />
      )}

      {/* Floating Toast Alert Notification */}
      {notificationToast && (
        <div
          className={`fixed bottom-6 right-6 z-[999999] px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2.5 text-xs sm:text-sm font-semibold transition-all ${
            notificationToast.type === 'success'
              ? 'bg-[#111111] text-white border border-[#3D2B1F]'
              : 'bg-[#DC2626] text-white border border-red-700'
          }`}
          role="alert"
        >
          <span>{notificationToast.type === 'success' ? '🚀' : '⚠️'}</span>
          <span>{notificationToast.message}</span>
        </div>
      )}
    </div>
  );
}
