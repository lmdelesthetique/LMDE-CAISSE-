import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

const PAGE = 1000;

async function fetchAllReceipts(supabase: ReturnType<typeof createAdminClient>, since90d: string) {
  const all: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('receipts')
      .select('items, created_at')
      .gte('created_at', since90d)
      .neq('is_demo', true)
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error || !data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

async function fetchAllMoves(supabase: ReturnType<typeof createAdminClient>, since90d: string) {
  const all: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('stock_movements_log')
      .select('product_id, quantity_change, created_at')
      .eq('movement_type', 'sale')
      .not('source', 'in', '(pos_sale,devis_pro)')
      .gte('created_at', since90d)
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error || !data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

export async function POST() {
  const supabase = createAdminClient();
  const now = new Date();
  const since7d  = new Date(now.getTime() -  7 * 24 * 60 * 60 * 1000).toISOString();
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since90d = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();

  // Step 1: Fetch all receipts + movements (paginated — Supabase caps at 1000/request)
  const [receiptRows, otherMoves] = await Promise.all([
    fetchAllReceipts(supabase, since90d),
    fetchAllMoves(supabase, since90d),
  ]);

  // Step 2: Reset ALL active products to 0
  let resetFrom = 0;
  while (true) {
    const { data: batch } = await supabase
      .from('products')
      .select('id')
      .neq('product_status', 'inactive')
      .range(resetFrom, resetFrom + PAGE - 1);
    if (!batch?.length) break;
    const batchIds = batch.map((r: any) => r.id);
    await supabase.from('products')
      .update({ sales_7d: 0, sales_30d: 0, sales_90d: 0 })
      .in('id', batchIds);
    if (batch.length < PAGE) break;
    resetFrom += PAGE;
  }

  // Step 3: Aggregate real sales per product for 7d / 30d / 90d windows
  const counters: Record<string, { s7: number; s30: number; s90: number }> = {};

  for (const receipt of receiptRows) {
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

  for (const m of otherMoves) {
    const id = m.product_id as string;
    if (!id) continue;
    if (!counters[id]) counters[id] = { s7: 0, s30: 0, s90: 0 };
    const qty = Math.abs(Number(m.quantity_change) || 0);
    const createdAt = m.created_at as string;
    counters[id].s90 += qty;
    if (createdAt >= since30d) counters[id].s30 += qty;
    if (createdAt >= since7d)  counters[id].s7  += qty;
  }

  // Step 4: Write computed values for products with sales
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

  return NextResponse.json({
    success: true,
    updated,
    receipts: receiptRows.length,
    message: `${updated} produits mis à jour — depuis ${receiptRows.length} tickets (90 jours)`,
  });
}
