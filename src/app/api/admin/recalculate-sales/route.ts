import { NextRequest, NextResponse } from 'next/server';
import { requireAdminSecret } from '@/lib/utils/adminGuard';
import { createAdminClient } from '@/lib/supabase/admin';

function getSupabase() {
  return createAdminClient();
}

export async function POST(req: NextRequest) {
  const denied = requireAdminSecret(req);
  if (denied) return denied;
  const supabase = getSupabase();
  const now = new Date();
  const since7d  = new Date(now.getTime() -  7 * 24 * 60 * 60 * 1000).toISOString();
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since90d = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();

  // Fetch all POS+devis receipts + non-POS/non-devis movements in last 90 days
  const [{ data: receiptRows, error: rcErr }, { data: otherMoves }] = await Promise.all([
    supabase
      .from('receipts')
      .select('items, created_at')
      .gte('created_at', since90d)
      .neq('is_demo', true)
      .limit(200000),
    // pos_sale and devis_pro are already in receipts — exclude to avoid double counting
    supabase
      .from('stock_movements_log')
      .select('product_id, quantity_change, created_at')
      .eq('movement_type', 'sale')
      .not('source', 'in', '(pos_sale,devis_pro)')
      .gte('created_at', since90d)
      .limit(100000),
  ]);

  if (rcErr) return NextResponse.json({ error: rcErr.message }, { status: 500 });

  // Step 1: Reset ALL active products to 0 so products with no recent sales are correct
  // Do in batches of 1000 to avoid query limits
  let resetFrom = 0;
  const BATCH = 1000;
  while (true) {
    const { data: batch } = await supabase
      .from('products')
      .select('id')
      .neq('product_status', 'inactive')
      .range(resetFrom, resetFrom + BATCH - 1);
    if (!batch?.length) break;
    const batchIds = batch.map((r: any) => r.id);
    await supabase.from('products')
      .update({ sales_7d: 0, sales_30d: 0, sales_90d: 0 })
      .in('id', batchIds);
    if (batch.length < BATCH) break;
    resetFrom += BATCH;
  }

  // Step 2: Aggregate real sales per product for 7d, 30d, 90d windows
  const counters: Record<string, { s7: number; s30: number; s90: number }> = {};

  // Source 1: receipts (POS + devis-pro) — items JSONB contains { product_id, qty }
  for (const receipt of receiptRows ?? []) {
    const items = Array.isArray(receipt.items) ? receipt.items : [];
    const createdAt = receipt.created_at as string;
    for (const item of items) {
      const id = item.product_id as string;
      if (!id || item.is_free_price) continue;
      if (!counters[id]) counters[id] = { s7: 0, s30: 0, s90: 0 };
      const qty = Number(item.qty) || Number(item.quantity) || 0;
      counters[id].s90 += qty;
      if (createdAt >= since30d) counters[id].s30 += qty;
      if (createdAt >= since7d)  counters[id].s7  += qty;
    }
  }

  // Source 2: other movements (Shopify, subscriptions, B2B) not in receipts
  for (const m of otherMoves ?? []) {
    const id = m.product_id as string;
    if (!id) continue;
    if (!counters[id]) counters[id] = { s7: 0, s30: 0, s90: 0 };
    const qty = Math.abs(Number(m.quantity_change) || 0);
    const createdAt = m.created_at as string;
    counters[id].s90 += qty;
    if (createdAt >= since30d) counters[id].s30 += qty;
    if (createdAt >= since7d)  counters[id].s7  += qty;
  }

  // Step 3: Write computed values (only products with sales)
  const productIds = Object.keys(counters);
  let updated = 0;

  await Promise.all(
    productIds.map(async id => {
      const { error } = await supabase
        .from('products')
        .update({ sales_7d: counters[id].s7, sales_30d: counters[id].s30, sales_90d: counters[id].s90 })
        .eq('id', id);
      if (!error) updated++;
    })
  );

  const totalProducts = resetFrom + (resetFrom % BATCH === 0 ? 0 : 0); // approx
  return NextResponse.json({
    success: true,
    updated,
    receipts: receiptRows?.length ?? 0,
    message: `${updated} produits avec ventes mis à jour, tous les autres remis à 0 — depuis ${receiptRows?.length ?? 0} tickets`,
  });
}
