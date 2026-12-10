import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncColorStocksToTotal } from '@/lib/utils/syncColorStock';

const PAGE = 1000;

async function fetchAllCompleted(supabase: ReturnType<typeof createAdminClient>) {
  const all: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('reservations')
      .select('id, reservation_number, items, reservation_status, deposits')
      .eq('reservation_status', 'completed')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error || !data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

// Returns the set of reservation references that DO have a stock movement log entry
async function fetchDeductedRefs(supabase: ReturnType<typeof createAdminClient>): Promise<Set<string>> {
  const refs = new Set<string>();
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('stock_movements_log')
      .select('reference, source')
      .eq('movement_type', 'sale')
      .in('source', ['reservation', 'pos_sale'])
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error || !data?.length) break;
    for (const row of data) {
      if (row.reference) refs.add(row.reference as string);
    }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return refs;
}

function hasBalanceDeposit(deposits: any[]): boolean {
  return deposits.some((d: any) => d.is_balance === true);
}

// A reservation needs repair if:
// - it has items with product IDs
// - no stock_movements_log entry with reference = reservation_number (record-balance path)
// - no stock_movements_log entry with reference = 'RES-' + id.slice(0,8).toUpperCase() (mark-completed path)
// - no is_balance deposit entry (record-balance sets one)
// The only completed reservations without any log entry are those auto-completed via the add-deposit bug.
function needsRepair(res: any, deductedRefs: Set<string>): boolean {
  const resNumber = res.reservation_number as string | null;
  const idPrefix = `RES-${(res.id as string).slice(0, 8).toUpperCase()}`;
  const deposits: any[] = Array.isArray(res.deposits) ? res.deposits : [];

  // If record-balance was used → has is_balance deposit AND log entry with reservation_number
  if (hasBalanceDeposit(deposits)) return false;
  // If log entry found by reservation_number → record-balance path
  if (resNumber && deductedRefs.has(resNumber)) return false;
  // If log entry found by id prefix → mark-completed front-end path
  if (deductedRefs.has(idPrefix)) return false;

  // Check items — only flag if there are actual products to deduct
  const items: any[] = Array.isArray(res.items) ? res.items : [];
  const hasProducts = items.some((i: any) => i.productId || i.product_id);
  return hasProducts;
}

async function deductStockForReservation(
  supabase: ReturnType<typeof createAdminClient>,
  res: any
): Promise<{ repaired: number; errors: string[] }> {
  const errors: string[] = [];
  let repaired = 0;
  const reservationRef = res.reservation_number || res.id;
  const items: any[] = Array.isArray(res.items) ? res.items : [];

  const deductOne = async (productId: string, productName: string, qty: number) => {
    const { data: prod } = await supabase
      .from('products')
      .select('id, name, stock')
      .eq('id', productId)
      .maybeSingle();
    if (!prod) { errors.push(`Produit introuvable: ${productId}`); return; }

    const stockBefore = Number(prod.stock) || 0;
    const stockAfter = Math.max(0, stockBefore - qty);

    const { error: stockErr } = await supabase.from('products')
      .update({ stock: stockAfter, updated_at: new Date().toISOString() })
      .eq('id', productId);
    if (stockErr) { errors.push(`Stock update failed: ${productId} — ${stockErr.message}`); return; }

    await syncColorStocksToTotal(supabase, productId, stockAfter);

    if (stockAfter === 0) {
      await supabase.from('products')
        .update({ status: 'rupture', product_status: 'rupture' })
        .eq('id', productId)
        .neq('product_status', 'inactive');
    }

    await supabase.from('stock_movements_log').insert({
      product_id: productId,
      product_name: prod.name || productName,
      movement_type: 'sale',
      quantity_before: stockBefore,
      quantity_after: stockAfter,
      quantity_change: -qty,
      reason: `Réparation déstockage — Réservation complétée ${reservationRef}`,
      performed_by: 'Réparation auto',
      source: 'reservation',
      reference: reservationRef,
      created_at: new Date().toISOString(),
    });

    repaired++;
  };

  for (const item of items) {
    const productId = item.productId || item.product_id;
    if (!productId) continue;
    const qty = Number(item.qty || item.quantity) || 1;
    const name = item.name || '';
    const isKit = Boolean(item.isKit);
    const kitComponents: any[] = Array.isArray(item.kitComponents) ? item.kitComponents : [];

    try {
      if (isKit || kitComponents.length > 0) {
        let components = kitComponents;
        if (components.length === 0) {
          const { data: kitRows } = await supabase
            .from('product_kits')
            .select('component_id, quantity')
            .eq('product_id', productId);
          components = (kitRows ?? []) as any[];
        }
        for (const comp of components) {
          const compId = comp.componentId ?? comp.component_id;
          const compQty = Number(comp.quantity ?? 1) * qty;
          if (compId) await deductOne(compId, comp.name || '', compQty);
        }
      } else {
        await deductOne(productId, name, qty);
      }
    } catch (e: any) {
      errors.push(`Exception ${productId}: ${e.message}`);
    }
  }

  return { repaired, errors };
}

// GET — dry run by default; ?run=1 triggers the actual repair (browser-friendly)
export async function GET(req: NextRequest) {
  const run = req.nextUrl.searchParams.get('run') === '1';
  const supabase = createAdminClient();
  const [reservations, deductedRefs] = await Promise.all([
    fetchAllCompleted(supabase),
    fetchAllDeductedRefs(supabase),
  ]);

  const toRepair = reservations.filter(r => needsRepair(r, deductedRefs));

  if (!run) {
    return NextResponse.json({
      total_completed: reservations.length,
      need_repair: toRepair.length,
      reservations: toRepair.map(r => ({
        id: r.id,
        reservation_number: r.reservation_number,
        items: (Array.isArray(r.items) ? r.items : [])
          .filter((i: any) => i.productId || i.product_id)
          .map((i: any) => ({ name: i.name, qty: i.qty || i.quantity, productId: i.productId || i.product_id })),
      })),
    });
  }

  // ?run=1 — apply the repair
  let totalRepaired = 0;
  const allErrors: string[] = [];
  const repaired: Array<{ reservation_number: string; products_repaired: number }> = [];

  for (const res of toRepair) {
    const { repaired: count, errors } = await deductStockForReservation(supabase, res);
    totalRepaired += count;
    if (errors.length) allErrors.push(...errors.map((e: string) => `[${res.reservation_number}] ${e}`));
    repaired.push({ reservation_number: res.reservation_number, products_repaired: count });
  }

  return NextResponse.json({
    success: true,
    reservations_repaired: toRepair.length,
    stock_lines_deducted: totalRepaired,
    errors: allErrors.length > 0 ? allErrors : undefined,
    detail: repaired,
  });
}

// POST — actually repair: deduct missing stock for all affected reservations
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const dryRun = body.dryRun === true;

  const supabase = createAdminClient();
  const [reservations, deductedRefs] = await Promise.all([
    fetchAllCompleted(supabase),
    fetchAllDeductedRefs(supabase),
  ]);

  const toRepair = reservations.filter(r => needsRepair(r, deductedRefs));

  if (dryRun) {
    return NextResponse.json({
      dryRun: true,
      total_completed: reservations.length,
      need_repair: toRepair.length,
      reservations: toRepair.map(r => ({
        id: r.id,
        reservation_number: r.reservation_number,
        items_count: (Array.isArray(r.items) ? r.items : []).filter((i: any) => i.productId || i.product_id).length,
      })),
    });
  }

  let totalRepaired = 0;
  const allErrors: string[] = [];
  const repaired: Array<{ reservation_number: string; products_repaired: number }> = [];

  for (const res of toRepair) {
    const { repaired: count, errors } = await deductStockForReservation(supabase, res);
    totalRepaired += count;
    if (errors.length) allErrors.push(...errors.map(e => `[${res.reservation_number}] ${e}`));
    repaired.push({ reservation_number: res.reservation_number, products_repaired: count });
  }

  return NextResponse.json({
    success: true,
    reservations_repaired: toRepair.length,
    stock_lines_deducted: totalRepaired,
    errors: allErrors.length > 0 ? allErrors : undefined,
    detail: repaired,
  });
}

// Alias used in both GET and POST above
async function fetchAllDeductedRefs(supabase: ReturnType<typeof createAdminClient>) {
  return fetchDeductedRefs(supabase);
}
