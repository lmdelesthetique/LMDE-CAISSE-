import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { updateLastSyncAt } from '@/lib/services/shopifyService';
import { syncColorStocksToTotal } from '@/lib/utils/syncColorStock';

const CLIENT_SECRET = process.env.SHOPIFY_CLIENT_SECRET!;

interface ShopifyAddress {
  name?: string;
  address1?: string;
  address2?: string;
  city?: string;
  zip?: string;
  country?: string;
  phone?: string;
}

interface ShopifyLineItem {
  product_id?: number | null;
  variant_id: number;
  quantity: number;
  title?: string;
  name?: string;
  sku?: string;
  price?: string;
  image?: { src?: string } | null;
}

interface ShopifyOrder {
  id: number;
  name: string;
  order_number: number;
  phone?: string | null;
  note?: string | null;
  total_price?: string;
  customer?: { email?: string | null; phone?: string | null } | null;
  shipping_address?: ShopifyAddress | null;
  billing_address?: ShopifyAddress | null;
  shipping_lines?: Array<{ code?: string; title?: string }>;
  line_items?: ShopifyLineItem[];
}

// ── Fulfillment classification ─────────────────────────────────────────────────

type FulfillmentType = 'local_delivery' | 'expedition' | 'pickup';

const PICKUP_KEYWORDS = ['pickup', 'retrait', 'click', 'collect', 'magasin', 'sur place', 'store'];
const LOCAL_KEYWORDS  = ['local', 'domicile', 'coursier', 'livraison locale', 'express', 'same day', 'same-day'];

function classifyFulfillment(order: ShopifyOrder): FulfillmentType {
  const ship = order.shipping_address;
  if (!ship || !ship.address1?.trim()) return 'pickup';
  const shippingText = (order.shipping_lines ?? [])
    .map((sl) => `${sl.code ?? ''} ${sl.title ?? ''}`.toLowerCase())
    .join(' ');
  if (PICKUP_KEYWORDS.some((kw) => shippingText.includes(kw))) return 'pickup';
  if (LOCAL_KEYWORDS.some((kw) => shippingText.includes(kw))) return 'local_delivery';
  return 'expedition';
}

function buildAddress(ship: ShopifyAddress): string {
  return [ship.address1, ship.address2, ship.city, ship.zip, ship.country].filter(Boolean).join(', ');
}

function getPhone(order: ShopifyOrder): string | null {
  return order.phone || order.shipping_address?.phone || order.billing_address?.phone || null;
}

// ── Name-based matching (same algorithm as backfill) ──────────────────────────

function normName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordOverlapScore(a: string, b: string): number {
  const wa = normName(a).split(' ').filter(w => w.length >= 3);
  const nb = normName(b);
  if (!wa.length) return 0;
  return wa.filter(w => nb.includes(w)).length / wa.length;
}

type POSProduct = { id: string; name: string; stock: number; shopify: boolean; shopify_product_id: string | null; shopify_variant_id: string | null };

export async function POST(req: NextRequest) {
  const rawBody = await req.text();

  const hmac = req.headers.get('x-shopify-hmac-sha256');
  const digest = crypto.createHmac('sha256', CLIENT_SECRET).update(rawBody).digest('base64');
  if (!hmac || digest !== hmac) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const topic = req.headers.get('x-shopify-topic');
  if (topic !== 'orders/paid') {
    return NextResponse.json({ ok: true });
  }

  let order: ShopifyOrder;
  try {
    order = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const lineItems = order.line_items ?? [];
  if (!lineItems.length) return NextResponse.json({ ok: true });

  const supabase = createAdminClient();
  const shopifyOrderId = String(order.id);
  const orderRef = String(order.order_number);

  // ── Stock deduction ────────────────────────────────────────────────────────
  // Lazy cache: load ALL POS products only if ID-based matching fails for any item.
  // This avoids a heavy DB fetch when all products are already properly linked.
  let allPosProducts: POSProduct[] | null = null;

  async function loadAllPosProducts(): Promise<POSProduct[]> {
    if (allPosProducts !== null) return allPosProducts;
    const { data } = await supabase
      .from('products')
      .select('id, name, stock, shopify, shopify_product_id, shopify_variant_id')
      .neq('product_status', 'inactive')
      .range(0, 4999);
    allPosProducts = (data ?? []) as POSProduct[];
    return allPosProducts;
  }

  for (const item of lineItems) {
    if (!item.quantity) continue;

    let product: { id: string; name: string; stock: number } | null = null;

    // Level 1: shopify_variant_id (fastest, most precise)
    if (item.variant_id) {
      const { data } = await supabase
        .from('products')
        .select('id, name, stock')
        .eq('shopify_variant_id', String(item.variant_id))
        .maybeSingle();
      product = data;
    }

    // Level 2: ref/SKU
    if (!product && item.sku) {
      const { data } = await supabase
        .from('products')
        .select('id, name, stock')
        .eq('ref', item.sku)
        .maybeSingle();
      product = data;
    }

    // Level 3: shopify_product_id — use limit(1) to handle duplicates safely
    if (!product && item.product_id) {
      const { data: rows } = await supabase
        .from('products')
        .select('id, name, stock')
        .eq('shopify_product_id', String(item.product_id))
        .limit(1);
      product = rows?.[0] ?? null;
    }

    // Level 4: name-based matching — same algorithm as backfill
    // Prioritises already-linked products (shopify:true) at a lower threshold (0.30)
    // so that "TOP COAT SUPER BRILLANT BORN PRETTY" → "BORN PRETTY TOP COAT MATTE" works.
    // Falls back to any product at a stricter threshold (0.50).
    // On match: auto-writes Shopify IDs to POS product so future webhooks use Level 1-3.
    if (!product) {
      const searchTitle = item.name || item.title || '';
      if (searchTitle) {
        const allProducts = await loadAllPosProducts();

        let bestLinked: POSProduct | null = null;
        let bestLinkedScore = 0;
        let bestAny: POSProduct | null = null;
        let bestAnyScore = 0;

        for (const p of allProducts) {
          const score = wordOverlapScore(searchTitle, p.name);
          if (p.shopify && score > bestLinkedScore) { bestLinkedScore = score; bestLinked = p; }
          if (score > bestAnyScore) { bestAnyScore = score; bestAny = p; }
        }

        const match = (bestLinked && bestLinkedScore >= 0.30)
          ? bestLinked
          : (bestAny && bestAnyScore >= 0.50 ? bestAny : null);

        if (match) {
          // Auto-link: write Shopify IDs back so the next order skips this fallback
          const linkFields: Record<string, string | boolean> = { shopify: true };
          if (item.product_id) linkFields.shopify_product_id = String(item.product_id);
          if (item.variant_id)  linkFields.shopify_variant_id  = String(item.variant_id);
          await supabase.from('products').update(linkFields).eq('id', match.id);
          product = match;
          console.log(`[webhook] auto-linked "${searchTitle}" → "${match.name}" (order #${orderRef})`);
        } else {
          console.warn(`[webhook] no match for "${searchTitle}" (variant:${item.variant_id}, sku:${item.sku ?? '-'}) in order #${orderRef}`);
        }
      }
    }

    if (!product) continue;

    // Per-product idempotency: skip if already deducted for this order
    const { data: existingLog } = await supabase
      .from('stock_movements_log')
      .select('id')
      .eq('source', 'shopify_sale')
      .eq('reference', orderRef)
      .eq('product_id', product.id)
      .maybeSingle();
    if (existingLog) continue;

    const stockBefore = Number(product.stock) || 0;
    const newStock = Math.max(0, stockBefore - item.quantity);

    const { error: updateErr } = await supabase
      .from('products')
      .update({ stock: newStock, updated_at: new Date().toISOString() })
      .eq('id', product.id);

    if (updateErr) {
      console.error(`[webhook] stock update failed for "${product.name}":`, updateErr.message);
      continue;
    }

    await syncColorStocksToTotal(supabase, product.id, newStock);

    const { error: logErr } = await supabase.from('stock_movements_log').insert({
      product_id: product.id,
      product_name: product.name,
      movement_type: 'sale',
      quantity_before: stockBefore,
      quantity_after: newStock,
      quantity_change: -item.quantity,
      reason: `Vente Shopify — commande #${order.order_number}`,
      reference: orderRef,
      performed_by: 'Shopify',
      source: 'shopify_sale',
      created_at: new Date().toISOString(),
    });

    if (logErr) {
      console.error(`[webhook] log insert failed for "${product.name}":`, logErr.message);
    }

    if (newStock === 0) {
      await supabase
        .from('products')
        .update({ status: 'rupture', product_status: 'rupture' })
        .eq('id', product.id)
        .neq('product_status', 'inactive');
    }
  }

  // ── Receipt creation ───────────────────────────────────────────────────────
  const totalAmount = order.total_price ? parseFloat(order.total_price) : null;
  if (totalAmount && totalAmount > 0) {
    const { data: existingReceipt } = await supabase
      .from('receipts')
      .select('id')
      .eq('notes', `Commande Shopify ${order.name}`)
      .maybeSingle();

    if (!existingReceipt) {
      const now = new Date();
      const yy = now.getFullYear().toString().slice(-2);
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const rand = Math.floor(Math.random() * 9000) + 1000;
      const ticketNumber = `TKT-${yy}${mm}${dd}-${rand}`;
      const subtotalHT = Math.round((totalAmount / 1.085) * 100) / 100;
      const totalTVA = Math.round((totalAmount - subtotalHT) * 100) / 100;
      const clientName = order.shipping_address?.name || order.billing_address?.name || order.customer?.email || 'Client Shopify';

      const { error: receiptErr } = await supabase.from('receipts').insert({
        ticket_number: ticketNumber,
        items: lineItems.map((item) => ({
          name: item.name || item.title || '',
          qty: item.quantity,
          quantity: item.quantity,
          price: item.price ? parseFloat(item.price) : 0,
          total: item.price ? parseFloat(item.price) * item.quantity : 0,
          sku: item.sku || undefined,
        })),
        items_count: lineItems.length,
        subtotal_ht: subtotalHT,
        total_tva: totalTVA,
        total_amount: totalAmount,
        discount_amount: 0,
        payment_method: 'CB',
        payment_type: 'sale',
        client_name: clientName,
        cashier_name: 'Shopify',
        notes: `Commande Shopify ${order.name}`,
        status: 'completed',
        is_demo: false,
        created_at: now.toISOString(),
      });

      if (receiptErr) {
        console.error('[webhook] receipt insert error:', receiptErr.message);
      }
    }
  }

  // ── Fulfillment routing ────────────────────────────────────────────────────
  const fulfillmentType = classifyFulfillment(order);
  const fulfillmentProducts = lineItems.map((item) => ({
    name: item.name || item.title || '',
    qty: item.quantity,
    sku: item.sku || undefined,
    price: item.price ? parseFloat(item.price) : undefined,
    imageUrl: item.image?.src || undefined,
  }));
  const clientPhone = getPhone(order);

  if (fulfillmentType === 'local_delivery') {
    const ship = order.shipping_address!;
    const { error: err } = await supabase.from('deliveries').insert({
      shopify_order_id: shopifyOrderId,
      shopify_order_number: order.name,
      client_name: ship.name || '',
      client_phone: clientPhone,
      delivery_address: buildAddress(ship),
      delivery_notes: order.note || null,
      products: fulfillmentProducts,
      total_amount: totalAmount,
      status: 'pending',
      created_at: new Date().toISOString(),
    });
    if (err && !err.code?.includes('23505')) console.error('[webhook] delivery insert error:', err.message);

  } else if (fulfillmentType === 'expedition') {
    const ship = order.shipping_address!;
    const { error: err } = await supabase.from('expeditions').insert({
      shopify_order_id: shopifyOrderId,
      shopify_order_number: order.name,
      client_name: ship.name || '',
      client_phone: clientPhone,
      shipping_address: buildAddress(ship),
      carrier: (order.shipping_lines ?? [])[0]?.title || 'Colissimo',
      products: fulfillmentProducts,
      total_amount: totalAmount,
      notes: order.note || null,
      status: 'pending',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    if (err && !err.code?.includes('23505')) console.error('[webhook] expedition insert error:', err.message);

  } else {
    const { error: err } = await supabase.from('pickup_notifications').insert({
      shopify_order_id: shopifyOrderId,
      shopify_order_number: order.name,
      client_name: order.shipping_address?.name || order.customer?.email || '',
      client_phone: clientPhone,
      client_email: order.customer?.email || null,
      products: fulfillmentProducts,
      total_amount: totalAmount,
      notes: order.note || null,
      status: 'pending',
      created_at: new Date().toISOString(),
    });
    if (err && !err.code?.includes('23505')) console.error('[webhook] pickup insert error:', err.message);
  }

  updateLastSyncAt().catch(() => {});
  return NextResponse.json({ ok: true });
}
