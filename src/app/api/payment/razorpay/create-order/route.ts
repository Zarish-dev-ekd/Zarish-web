import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { createRazorpayOrder, getRazorpayKeyId } from '@/lib/razorpay';
import { resolveDeliveryDetails } from '@/lib/delivery';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      items,
      productId,
      quantity = 1,
      size = 'Standard',
      color = null,
      customer,
      shippingAddress,
      couponCode = null,
      notes = null,
    } = body;

    // Validate customer contact
    if (!customer?.email || !customer?.fullName) {
      return NextResponse.json(
        { error: 'Customer name and email are required.' },
        { status: 400 }
      );
    }

    // Validate shipping address
    if (!shippingAddress?.addressLine1 || !shippingAddress?.city || !shippingAddress?.postalCode) {
      return NextResponse.json(
        { error: 'Complete shipping address (address, city, pincode) is required.' },
        { status: 400 }
      );
    }

    // Get authenticated user ID if logged in (guest checkouts will have userId = null)
    let userId: string | null = null;
    try {
      const authClient = await createClient();
      const {
        data: { user },
      } = await authClient.auth.getUser();
      userId = user?.id || null;
    } catch {
      userId = null;
    }

    // Service-role admin client for secure backend queries and order recording (bypasses RLS)
    const adminSupabase = createAdminClient();

    let calculatedTotal = 0;
    const orderItemsToInsert: Array<{
      product_id: string;
      product_name: string;
      size: string;
      quantity: number;
      unit_price: number;
      total_price: number;
      image_url?: string;
    }> = [];
    const itemVariantMeta: Array<{
      productId: string;
      size: string;
      color: string | null;
      quantity: number;
    }> = [];

    // Helper: check available stock for a product's requested (size, color) variant
    const checkAvailableStock = (
      prod: any,
      requestedSize: string | null | undefined,
      requestedColor: string | null | undefined
    ): number => {
      const activeVariants = Array.isArray(prod.variants)
        ? prod.variants.filter((v: any) => v.is_active !== false)
        : [];
      if (activeVariants.length === 0) {
        return Number(prod.stock_quantity ?? 0);
      }

      let matched = activeVariants;
      const cleanColor = requestedColor ? String(requestedColor).trim().toLowerCase() : '';
      const cleanSize = requestedSize ? String(requestedSize).trim().toLowerCase() : '';

      if (cleanColor) {
        const byColor = matched.filter(
          (v: any) => (v.color || '').trim().toLowerCase() === cleanColor
        );
        if (byColor.length > 0) matched = byColor;
      }

      if (cleanSize && cleanSize !== 'standard') {
        const bySize = matched.filter(
          (v: any) => (v.size?.name || '').trim().toLowerCase() === cleanSize
        );
        if (bySize.length > 0) {
          matched = bySize;
        } else {
          // Requested size exists on variants list? If not found at all, return 0
          return 0;
        }
      }

      return matched.reduce((sum: number, v: any) => sum + Number(v.stock_quantity ?? 0), 0);
    };

    // Case 1: Single direct purchase (from Product detail page)
    if (productId) {
      const cleanId = String(productId).trim();
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
      let query = adminSupabase
        .from('products')
        .select(`*, images:product_images(*), variants:product_variants(*, size:sizes(name))`);
      if (isUUID) {
        query = query.eq('id', cleanId);
      } else {
        query = query.eq('slug', cleanId);
      }
      const { data: product, error: prodErr } = await query.maybeSingle();

      if (prodErr || !product) {
        return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
      }

      // Security: Validate price and live stock strictly from database
      const unitPrice = Number(product.price);
      const q = Math.max(1, Number(quantity));
      const available = checkAvailableStock(product, size, color);
      if (available <= 0) {
        return NextResponse.json(
          { error: `Sorry, ${product.name}${size && size !== 'Standard' ? ` (Size ${size})` : ''} is currently out of stock.` },
          { status: 400 }
        );
      }
      if (q > available) {
        return NextResponse.json(
          { error: `Sorry, only ${available} piece${available === 1 ? '' : 's'} of ${product.name}${size && size !== 'Standard' ? ` (Size ${size})` : ''} left in stock.` },
          { status: 400 }
        );
      }

      const totalItemPrice = unitPrice * q;
      calculatedTotal += totalItemPrice;

      const primaryImg =
        product.images?.find((img: any) => img.role === 'primary')?.secure_url ||
        product.images?.[0]?.secure_url ||
        '';

      orderItemsToInsert.push({
        product_id: product.id,
        product_name: product.name,
        size: size || 'Standard',
        quantity: q,
        unit_price: unitPrice,
        total_price: totalItemPrice,
        image_url: primaryImg,
      });
      itemVariantMeta.push({
        productId: product.id,
        size: size || 'Standard',
        color: color ? String(color).trim() : null,
        quantity: q,
      });
    } else if (Array.isArray(items) && items.length > 0) {
      // Case 2: Multi-item cart purchase
      for (const it of items) {
        const cleanProdId = String(it.productId).trim();
        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanProdId);
        let prodQuery = adminSupabase
          .from('products')
          .select(`*, images:product_images(*), variants:product_variants(*, size:sizes(name))`);
        if (isUUID) {
          prodQuery = prodQuery.eq('id', cleanProdId);
        } else {
          prodQuery = prodQuery.eq('slug', cleanProdId);
        }
        const { data: prod } = await prodQuery.maybeSingle();

        if (prod) {
          // Security: Validate price and live stock strictly from database
          const unitPrice = Number(prod.price);
          const q = Math.max(1, Number(it.quantity || 1));
          const reqSize = it.size || 'Standard';
          const reqColor = it.color ? String(it.color).trim() : null;
          const available = checkAvailableStock(prod, reqSize, reqColor);

          if (available <= 0) {
            return NextResponse.json(
              { error: `Sorry, ${prod.name}${reqSize !== 'Standard' ? ` (Size ${reqSize})` : ''} is currently out of stock.` },
              { status: 400 }
            );
          }
          if (q > available) {
            return NextResponse.json(
              { error: `Sorry, only ${available} piece${available === 1 ? '' : 's'} of ${prod.name}${reqSize !== 'Standard' ? ` (Size ${reqSize})` : ''} left in stock.` },
              { status: 400 }
            );
          }

          const totalItemPrice = unitPrice * q;
          calculatedTotal += totalItemPrice;

          const primaryImg =
            prod.images?.find((img: any) => img.role === 'primary')?.secure_url ||
            prod.images?.[0]?.secure_url ||
            '';

          orderItemsToInsert.push({
            product_id: prod.id,
            product_name: prod.name,
            size: reqSize,
            quantity: q,
            unit_price: unitPrice,
            total_price: totalItemPrice,
            image_url: primaryImg,
          });
          itemVariantMeta.push({
            productId: prod.id,
            size: reqSize,
            color: reqColor,
            quantity: q,
          });
        }
      }
    } else {
      return NextResponse.json({ error: 'No items provided for purchase.' }, { status: 400 });
    }

    if (calculatedTotal <= 0) {
      return NextResponse.json({ error: 'Invalid order amount.' }, { status: 400 });
    }

    // Process coupon code if provided (Strict backend verification)
    let discountAmount = 0;
    let appliedCouponCode: string | null = null;

    if (couponCode && typeof couponCode === 'string') {
      const cleanCode = couponCode.trim().toUpperCase();
      const { data: coupon } = await adminSupabase
        .from('coupons')
        .select('*')
        .eq('code', cleanCode)
        .eq('is_active', true)
        .maybeSingle();

      if (coupon) {
        const isExpired = coupon.valid_until && new Date(coupon.valid_until) < new Date();
        const minMet = !coupon.min_order_value || calculatedTotal >= Number(coupon.min_order_value);

        if (!isExpired && minMet) {
          if (coupon.discount_type === 'percentage') {
            discountAmount = Math.round((calculatedTotal * Number(coupon.discount_value)) / 100);
          } else {
            discountAmount = Math.min(calculatedTotal, Number(coupon.discount_value));
          }
          appliedCouponCode = coupon.code;
        }
      }
    }

    // Fetch dynamic courier delivery settings if configured in admin panel
    let customDeliveryConfig = null;
    try {
      const { data: policyData } = await adminSupabase
        .from('store_policies')
        .select('content')
        .eq('slug', 'delivery-settings')
        .maybeSingle();

      if (policyData?.content) {
        customDeliveryConfig =
          typeof policyData.content === 'string'
            ? JSON.parse(policyData.content)
            : policyData.content;
      }
    } catch {
      // Fallback to defaults
    }

    const totalPieces =
      orderItemsToInsert.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0) || 1;

    const deliveryDetails = resolveDeliveryDetails(
      shippingAddress?.state || '',
      body.deliveryMethod || shippingAddress?.deliveryMethod,
      customDeliveryConfig,
      totalPieces
    );
    const deliveryFee = deliveryDetails.deliveryFee;
    const finalPayableTotal = Math.max(1, calculatedTotal - discountAmount + deliveryFee);

    const enrichedShippingAddress = {
      ...shippingAddress,
      deliveryMethod: deliveryDetails.methodId,
      deliveryMethodTitle: deliveryDetails.deliveryMethodTitle,
      deliveryFee: deliveryDetails.deliveryFee,
      deliveryTime: deliveryDetails.deliveryTime,
      ...(itemVariantMeta.some((m) => m.color) ? { _itemMeta: itemVariantMeta } : {}),
    };

    // Generate readable order number: ZR-XXXXXX
    const orderNumber = `ZR-${Date.now().toString().slice(-6)}-${Math.floor(
      Math.random() * 899 + 100
    )}`;

    // Create authoritative order on Razorpay servers (Amount in paise: ₹1 = 100 paise)
    const amountInPaise = Math.round(finalPayableTotal * 100);
    const rzpOrder = await createRazorpayOrder({
      amountInPaise,
      currency: 'INR',
      receipt: orderNumber,
      notes: {
        customerEmail: customer.email,
        customerName: customer.fullName,
        orderNumber,
        couponCode: appliedCouponCode || 'none',
        deliveryMethod: deliveryDetails.deliveryMethodTitle,
        deliveryFee: String(deliveryDetails.deliveryFee),
      },
    });

    // Save pending order record to Supabase
    const { data: savedOrder, error: orderErr } = await adminSupabase
      .from('orders')
      .insert([
        {
          order_number: orderNumber,
          user_id: userId,
          customer_name: customer.fullName.trim(),
          customer_email: customer.email.trim().toLowerCase(),
          customer_phone: customer.phone || shippingAddress?.phone || null,
          shipping_address: enrichedShippingAddress,
          total_amount: finalPayableTotal,
          currency: 'INR',
          payment_method: 'razorpay',
          payment_status: 'pending',
          razorpay_order_id: rzpOrder.id,
          order_status: 'placed',
          coupon_code: appliedCouponCode,
          discount_amount: discountAmount,
          notes: notes || null,
        },
      ])
      .select()
      .single();

    if (orderErr || !savedOrder) {
      console.error('Error saving order in database:', orderErr);
      return NextResponse.json(
        { error: 'Failed to record order in database.' },
        { status: 500 }
      );
    }

    // Insert order items
    if (orderItemsToInsert.length > 0) {
      const itemsWithOrderId = orderItemsToInsert.map((item) => ({
        ...item,
        order_id: savedOrder.id,
      }));
      const { error: itemsErr } = await adminSupabase.from('order_items').insert(itemsWithOrderId);
      if (itemsErr) {
        console.error('Error inserting order items:', itemsErr);
      }
    }

    return NextResponse.json({
      success: true,
      orderId: savedOrder.id,
      orderNumber,
      razorpayOrderId: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      keyId: getRazorpayKeyId(),
      subtotal: calculatedTotal,
      discountAmount,
      finalAmount: finalPayableTotal,
      couponCode: appliedCouponCode,
    });
  } catch (err: any) {
    console.error('Error creating Razorpay order:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to initiate Razorpay transaction' },
      { status: 500 }
    );
  }
}
