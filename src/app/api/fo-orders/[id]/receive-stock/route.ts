import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { setInventoryLevel } from '@/lib/services/shopifyService';
import { syncColorStocksToTotal } from '@/lib/utils/syncColorStock';

// POST — integrates stock for a received supplier order:
// - Adds qty_received (delta) to products.stock
// - Updates fo_order_lines.qty_received (cumulative), qty_missing, qty_damaged
// - Updates products.buy_price with real per-unit cost (proportional fee allocation)
// - Marks fo_orders.stock_updated = true after full reception
// Pass force=true in body to bypass the idempotency guard
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  const body = await req.json().catch(() => ({}));
  // qtysToAdd: delta quantities to add to stock (not cumulative total) — sanitize to non-negative integers
  const rawQtys: Record<string, unknown> = body.qtysToAdd ?? {};
  const qtysToAdd: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawQtys)) {
    const n = Math.floor(Number(v));
    if (n > 0) qtysToAdd[k] = n; // silently ignore 0 or negative values
  }
  // optional missing/damaged per line: { lineId: number }
  const qtysMissing: Record<string, number> = body.qtysMissing ?? {};
  const qtysDamaged: Record<string, number> = body.qtysDamaged ?? {};
  const force: boolean = body.force === true;
  // isPartial: partial reception won't lock stock_updated, allowing future partial receptions
  const isPartial: boolean = body.isPartial === true;

  const supabase = createAdminClient();

  // Idempotency guard (only blocks if full reception already done)
  const { data: order } = await supabase
    .from('fo_orders')
    .select('id, order_number, stock_updated, subtotal, total_real_cost, transport_cost, customs_cost, vat_import, freight_forwarder_cost, bank_fees, exchange_fees, local_delivery, other_costs')
    .eq('id', id)
    .single();

  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  if (order.stock_updated && !force) return NextResponse.json({ ok: true, updated: 0, alreadyDone: true });

  const { data: lines } = await supabase
    .from('fo_order_lines')
    .select('id, product_id, product_ref, product_name, qty_ordered, qty_received, unit_price, confirmed_unit_price, color')
    .eq('order_id', id);

  if (!lines?.length) return NextResponse.json({ error: 'No lines found' }, { status: 400 });

  const subtotal = lines.reduce((s, l) => s + Number(l.unit_price || 0) * Number(l.qty_ordered || 0), 0);
  const totalFees = Number(order.total_real_cost || 0) - subtotal;
  const feeRatio = subtotal > 0 ? Math.max(0, totalFees / subtotal) : 0;

  let updated = 0;
  let totalReceived = 0;
  let totalOrdered = 0;
  const now = new Date().toISOString();
  const unmatchedLines: Array<{ lineId: string; productRef: string; productName: string; qty: number }> = [];

  for (const line of lines) {
    totalOrdered += Number(line.qty_ordered || 0);
    const prevQtyReceived = Number(line.qty_received || 0);

    const qty = qtysToAdd[line.id] ?? Number(line.qty_ordered || 0);
    if (qty <= 0) {
      // Even if no stock added, update missing/damaged if provided
      const missing = qtysMissing[line.id];
      const damaged = qtysDamaged[line.id];
      if (missing !== undefined || damaged !== undefined) {
        const lineUpdate: any = {};
        if (missing !== undefined) lineUpdate.qty_missing = missing;
        if (damaged !== undefined) lineUpdate.qty_damaged = damaged;
        await supabase.from('fo_order_lines').update(lineUpdate).eq('id', line.id);
      }
      totalReceived += prevQtyReceived;
      continue;
    }

    const baseUnitPrice = Number(line.confirmed_unit_price || line.unit_price || 0);
    const realUnitCost = baseUnitPrice > 0 ? baseUnitPrice * (1 + feeRatio) : 0;

    let productId: string | null = line.product_id ?? null;
    let currentStock = 0;

    let shopifyInventoryItemId: string | null = null;
    if (productId) {
      const { data: p } = await supabase.from('products').select('id, stock, shopify, shopify_inventory_item_id').eq('id', productId).maybeSingle();
      currentStock = Number(p?.stock || 0);
      if (p?.shopify && p.shopify_inventory_item_id) shopifyInventoryItemId = p.shopify_inventory_item_id;
    } else if (line.product_ref) {
      const { data: rows } = await supabase.from('products').select('id, stock, shopify, shopify_inventory_item_id').eq('ref', line.product_ref).limit(1);
      const p = rows?.[0];
      if (p) {
        productId = p.id;
        currentStock = Number(p.stock || 0);
        if (p.shopify && p.shopify_inventory_item_id) shopifyInventoryItemId = p.shopify_inventory_item_id;
      }
    }

    if (!productId) {
      unmatchedLines.push({
        lineId: line.id,
        productRef: line.product_ref || '',
        productName: line.product_name || line.product_ref || '',
        qty: Number(line.qty_ordered || 0),
      });
      totalReceived += prevQtyReceived;
      continue;
    }

    const newStock = currentStock + qty;
    const newQtyReceived = prevQtyReceived + qty;

    // Per-line idempotency: skip if this line was already logged (prevents double-entry on re-run)
    const lineRef = `fo_${order.order_number || id}_line_${line.id}`;
    const { data: alreadyLogged } = await supabase
      .from('stock_movements_log')
      .select('id')
      .eq('reference', lineRef)
      .limit(1);
    if (alreadyLogged?.length) { updated++; totalReceived += prevQtyReceived; continue; }

    totalReceived += newQtyReceived;

    // Update product stock
    const { error: stockUpdateErr } = await supabase
      .from('products')
      .update({ stock: newStock, updated_at: now })
      .eq('id', productId);
    if (stockUpdateErr) {
      console.error('[receive-stock] stock update failed:', productId, stockUpdateErr.message);
      continue;
    }

    // Non-blocking Shopify inventory push (absolute value — most reliable)
    if (shopifyInventoryItemId) {
      setInventoryLevel(shopifyInventoryItemId, newStock).catch(e =>
        console.error('[receive-stock] shopify push error:', e.message)
      );
    }

    if (realUnitCost > 0) {
      await supabase
        .from('products')
        .update({ buy_price: realUnitCost, purchase_price_supplier: baseUnitPrice, updated_at: now })
        .eq('id', productId)
        .neq('product_status', 'inactive');
    }

    if (newStock > 0 && currentStock <= 0) {
      await supabase.from('products')
        .update({ status: 'active', product_status: 'active' })
        .eq('id', productId)
        .neq('product_status', 'inactive');
    }

    if (line.color) {
      // Specific color on order line — update only that color variant
      const { data: varRow } = await supabase
        .from('product_color_stock').select('id, quantity')
        .eq('product_id', productId).ilike('color_name', line.color).maybeSingle();
      if (varRow) {
        await supabase.from('product_color_stock').update({ quantity: Number(varRow.quantity || 0) + qty }).eq('id', varRow.id);
      }
    } else {
      // No color specified — proportionally redistribute to keep color totals in sync
      await syncColorStocksToTotal(supabase, productId, newStock);
    }

    // Update fo_order_lines.qty_received (cumulative), missing, damaged
    const lineUpdate: any = { qty_received: newQtyReceived };
    if (qtysMissing[line.id] !== undefined) lineUpdate.qty_missing = qtysMissing[line.id];
    if (qtysDamaged[line.id] !== undefined) lineUpdate.qty_damaged = qtysDamaged[line.id];
    await supabase.from('fo_order_lines').update(lineUpdate).eq('id', line.id);

    // Movement log (best-effort)
    await supabase.from('stock_movements_log').insert({
      product_id: productId,
      product_name: line.product_name || line.product_ref || '',
      movement_type: 'supplier_reception',
      quantity_before: currentStock,
      quantity_after: newStock,
      quantity_change: qty,
      reason: `Réception commande fournisseur ${order.order_number || id}`,
      performed_by: 'Admin',
      source: 'fo_receive',
      reference: lineRef,
    }).then(({ error }) => { if (error) console.error('[receive-stock log]', error.message); });

    updated++;
  }

  const fullyReceived = totalReceived >= totalOrdered;
  const notMatched = unmatchedLines.length;
  // Only lock as stock_integrated when ALL lines were matched — otherwise keep open for retry
  if (updated > 0) {
    const orderUpdate: any = { updated_at: now };
    if (notMatched === 0 && (!isPartial || fullyReceived)) {
      orderUpdate.stock_updated = true;
      orderUpdate.stock_updated_at = now;
      orderUpdate.order_status = 'stock_integrated';
    }
    await supabase.from('fo_orders').update(orderUpdate).eq('id', id);
  }

  return NextResponse.json({ ok: true, updated, notMatched, unmatchedLines, fullyReceived });
}
