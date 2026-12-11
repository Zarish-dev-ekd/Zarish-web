import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { createClient } from '@/utils/supabase/server';
import { isAdminUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  try {
    // 0. Defense in Depth: Verify Admin Privileges
    const userClient = await createClient();
    const {
      data: { user },
    } = await userClient.auth.getUser();

    if (!user || !isAdminUser(user)) {
      return NextResponse.json(
        { error: 'Unauthorized. Admin privileges required.' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const range = searchParams.get('range') || 'all'; // 'all', '30d', '7d', 'today'

    const supabase = createAdminClient();

    // 1. Determine date filter threshold (IST Asia/Kolkata for "today")
    let dateThreshold: string | null = null;
    const now = new Date();
    if (range === 'today') {
      const todayISTDateStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      dateThreshold = new Date(`${todayISTDateStr}T00:00:00+05:30`).toISOString();
    } else if (range === '7d') {
      const past7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      dateThreshold = past7.toISOString();
    } else if (range === '30d') {
      const past30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      dateThreshold = past30.toISOString();
    }

    // 2. Fetch orders with their line items
    let ordersQuery = supabase
      .from('orders')
      .select('*, items:order_items(*)')
      .order('created_at', { ascending: false });

    if (dateThreshold) {
      ordersQuery = ordersQuery.gte('created_at', dateThreshold);
    }

    const { data: orders, error: ordersErr } = await ordersQuery;
    if (ordersErr) throw ordersErr;

    // 3. Fetch ALL products (paginated) with categories, images, and variants for exact real-time stock
    const products: any[] = [];
    const PRODUCT_PAGE_SIZE = 1000;
    let prodFrom = 0;
    while (true) {
      const { data: prodBatch, error: prodErr } = await supabase
        .from('products')
        .select(
          'id, name, slug, sku, price, stock_quantity, is_active, category_id, category:categories(id, name, slug), images:product_images(*), variants:product_variants(stock_quantity, is_active)'
        )
        .order('created_at', { ascending: false })
        .range(prodFrom, prodFrom + PRODUCT_PAGE_SIZE - 1);

      if (prodErr) throw prodErr;
      if (!prodBatch || prodBatch.length === 0) break;
      products.push(...prodBatch);
      if (prodBatch.length < PRODUCT_PAGE_SIZE) break;
      prodFrom += PRODUCT_PAGE_SIZE;
    }

    // Exact canonical per-product stock (variant sum when variants exist, else products.stock_quantity)
    const getProductCurrentStock = (prod: any): number => {
      if (!prod) return 0;
      if (Array.isArray(prod.variants) && prod.variants.length > 0) {
        return prod.variants.reduce((sum: number, v: any) => {
          if (v?.is_active === false) return sum;
          return sum + Math.max(0, Number(v?.stock_quantity) || 0);
        }, 0);
      }
      return Math.max(0, Number(prod.stock_quantity) || 0);
    };

    const productsMap = new Map<string, any>();
    let totalStockUnits = 0;
    let totalStockValue = 0;
    let inStockProductsCount = 0;
    let lowStockProductsCount = 0;
    let outOfStockProductsCount = 0;
    let draftStockUnits = 0;

    const inventoryProducts: Array<{
      id: string;
      name: string;
      sku: string;
      image_url: string;
      category_name: string;
      current_stock: number;
      price: number;
      stock_value: number;
    }> = [];

    for (const p of products) {
      productsMap.set(p.id, p);
      const stock = getProductCurrentStock(p);

      if (p.is_active === false) {
        draftStockUnits += stock;
        continue;
      }

      const unitPrice = Number(p.price) || 0;
      const stockValue = stock * unitPrice;
      totalStockUnits += stock;
      totalStockValue += stockValue;

      if (stock > 0) {
        inStockProductsCount += 1;
        if (stock <= 3) lowStockProductsCount += 1;
      } else {
        outOfStockProductsCount += 1;
      }

      const imgUrl =
        p.images?.find((img: any) => img.role === 'primary')?.secure_url ||
        p.images?.[0]?.secure_url ||
        '/zarish-luxury-card.webp';

      inventoryProducts.push({
        id: p.id,
        name: p.name || 'Untitled Product',
        sku: p.sku || '',
        image_url: imgUrl,
        category_name: p.category?.name || 'General',
        current_stock: stock,
        price: unitPrice,
        stock_value: stockValue,
      });
    }

    inventoryProducts.sort(
      (a, b) => b.current_stock - a.current_stock || a.name.localeCompare(b.name)
    );

    // 4. Calculate Analytics Metrics — strictly verified PAID & non-cancelled orders
    // (Never count unpaid, pending, failed Razorpay attempts, or cancelled orders in revenue/units/buyers)
    const validOrders = (orders || []).filter((o: any) => {
      const orderStatus = String(o.order_status || '').trim().toLowerCase();
      if (orderStatus === 'cancelled') return false;
      const payStatus = String(o.payment_status || '').trim().toLowerCase();
      return payStatus === 'paid' || payStatus === 'completed' || payStatus === 'captured';
    });

    let totalRevenue = 0;
    let totalUnitsSold = 0;

    // Product Aggregations
    const productStatsMap = new Map<
      string,
      {
        id: string;
        name: string;
        image_url: string;
        category_name: string;
        units_sold: number;
        total_revenue: number;
        current_stock: number;
        price: number;
      }
    >();

    // Category Aggregations
    const categoryStatsMap = new Map<
      string,
      {
        id: string;
        name: string;
        units_sold: number;
        total_revenue: number;
        order_count: number;
      }
    >();

    // Customer Aggregations
    const customerStatsMap = new Map<
      string,
      {
        name: string;
        email: string;
        phone: string;
        orders_count: number;
        total_spent: number;
        last_order_date: string;
      }
    >();

    for (const order of validOrders) {
      const orderTotal = Number(order.total_amount) || 0;
      totalRevenue += orderTotal;

      // Customer Tracking (group by email if exists, otherwise phone or name)
      const customerKey = (order.customer_email || order.customer_phone || order.customer_name || 'Guest')
        .trim()
        .toLowerCase();

      if (!customerStatsMap.has(customerKey)) {
        customerStatsMap.set(customerKey, {
          name: order.customer_name || 'Valued Customer',
          email: order.customer_email || '',
          phone: order.customer_phone || '',
          orders_count: 0,
          total_spent: 0,
          last_order_date: order.created_at,
        });
      }
      const cust = customerStatsMap.get(customerKey)!;
      cust.orders_count += 1;
      cust.total_spent += orderTotal;
      if (new Date(order.created_at) > new Date(cust.last_order_date)) {
        cust.last_order_date = order.created_at;
      }

      // Order Items Tracking
      const items = Array.isArray(order.items) ? order.items : [];
      const orderCategoriesSeen = new Set<string>();

      for (const item of items) {
        const q = Math.max(1, Number(item.quantity) || 1);
        const itemPrice = Number(item.unit_price) || (Number(item.total_price) / q) || 0;
        const itemTotal = Number(item.total_price) || itemPrice * q;
        totalUnitsSold += q;

        // Find linked product if available
        const prod = item.product_id ? productsMap.get(item.product_id) : null;
        const prodId = item.product_id || item.product_name || 'Unknown';
        const prodName = item.product_name || prod?.name || 'Standard Item';
        const prodImg =
          item.image_url ||
          prod?.images?.find((img: any) => img.role === 'primary')?.secure_url ||
          prod?.images?.[0]?.secure_url ||
          '/zarish-luxury-card.webp';
        const catName = prod?.category?.name || 'General';
        const currentStock = getProductCurrentStock(prod);

        if (!productStatsMap.has(prodId)) {
          productStatsMap.set(prodId, {
            id: prodId,
            name: prodName,
            image_url: prodImg,
            category_name: catName,
            units_sold: 0,
            total_revenue: 0,
            current_stock: currentStock,
            price: itemPrice || Number(prod?.price) || 0,
          });
        }
        const pStat = productStatsMap.get(prodId)!;
        pStat.units_sold += q;
        pStat.total_revenue += itemTotal;

        // Category Tracking
        const catKey = catName.trim() || 'General';
        if (!categoryStatsMap.has(catKey)) {
          categoryStatsMap.set(catKey, {
            id: prod?.category_id || catKey,
            name: catKey,
            units_sold: 0,
            total_revenue: 0,
            order_count: 0,
          });
        }
        const cStat = categoryStatsMap.get(catKey)!;
        cStat.units_sold += q;
        cStat.total_revenue += itemTotal;
        if (!orderCategoriesSeen.has(catKey)) {
          cStat.order_count += 1;
          orderCategoriesSeen.add(catKey);
        }
      }
    }

    // Top Products sorted by units sold, then revenue
    const topProducts = Array.from(productStatsMap.values()).sort(
      (a, b) => b.units_sold - a.units_sold || b.total_revenue - a.total_revenue
    );

    // Top Categories sorted by units sold
    const topCategories = Array.from(categoryStatsMap.values())
      .map((cat) => ({
        ...cat,
        percentage: totalUnitsSold > 0 ? Math.round((cat.units_sold / totalUnitsSold) * 100) : 0,
      }))
      .sort((a, b) => b.units_sold - a.units_sold);

    // Most Active Buyers sorted by total orders count, then total spend
    const topBuyers = Array.from(customerStatsMap.values())
      .map((cust) => ({
        ...cust,
        aov: cust.orders_count > 0 ? Math.round(cust.total_spent / cust.orders_count) : 0,
        tier:
          cust.orders_count >= 3
            ? 'VIP Buyer'
            : cust.orders_count === 2
            ? 'Repeat Buyer'
            : 'New Buyer',
      }))
      .sort((a, b) => b.orders_count - a.orders_count || b.total_spent - a.total_spent);

    const totalOrdersCount = validOrders.length;
    const aov = totalOrdersCount > 0 ? Math.round(totalRevenue / totalOrdersCount) : 0;
    const uniqueCustomersCount = customerStatsMap.size;
    const repeatBuyersCount = Array.from(customerStatsMap.values()).filter(
      (c) => c.orders_count >= 2
    ).length;
    const repeatRate =
      uniqueCustomersCount > 0 ? Math.round((repeatBuyersCount / uniqueCustomersCount) * 100) : 0;

    return NextResponse.json(
      {
        success: true,
        summary: {
          totalRevenue,
          totalOrders: totalOrdersCount,
          totalUnitsSold,
          aov,
          uniqueCustomers: uniqueCustomersCount,
          repeatRate,
          totalStockUnits,
          totalStockValue,
          inStockProductsCount,
          lowStockProductsCount,
          outOfStockProductsCount,
          draftStockUnits,
        },
        topProducts,
        topCategories,
        topBuyers,
        inventoryProducts,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          Pragma: 'no-cache',
        },
      }
    );
  } catch (err: any) {
    console.error('Analytics API error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to compute analytics' },
      { status: 500 }
    );
  }
}
