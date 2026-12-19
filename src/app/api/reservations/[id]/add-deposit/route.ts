import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncColorStocksToTotal } from '@/lib/utils/syncColorStock';

// POST — add a partial deposit (does NOT complete the reservation)
// Body: { amount: number, method: string, cashierName?: string }
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  let body: any;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { amount, method, cashierName } = body;
  if (!amount || isNaN(Number(amount)) || Number(amount) <= 0) {
    return NextResponse.json({ error: 'Montant invalide' }, { status: 400 });
  }
  const amt = Number(amount);
  // Alma is not in the DB enum — map to 'card' for the constrained column;
  // full method stays in the deposits JSONB array.
  const dbMethod = method === 'alma' ? 'card' : method;

  const supabase = createAdminClient();

  const { data: existing, error: fetchErr } = await supabase
    .from('reservations')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (fetchErr || !existing) {
    return NextResponse.json({ error: 'Réservation introuvable' }, { status: 404 });
  }

  const currentDepositPaid = Number(existing.deposit_paid ?? 0);
  const balancePaid = Number(existing.balance_paid ?? 0);
  const totalAmount = Number(existing.total_amount ?? 0);
  const newTotal = currentDepositPaid + amt;

  // Compare as integer cents to avoid floating-point drift
  if (Math.round((newTotal + balancePaid) * 100) > Math.round(totalAmount * 100)) {
    return NextResponse.json({ error: 'Le montant total dépasse le montant de la commande' }, { status: 400 });
  }

  const today = new Date().toISOString().split('T')[0];
  const now = new Date().toISOString();

  const existingDeposits: any[] = Array.isArray(existing.deposits) ? existing.deposits : [];
  const newEntry = {
    id: crypto.randomUUID(),
    amount: amt,
    method,
    paid_at: now,
    accounting_date: today,
    cashier_name: cashierName || null,
  };

  const isNowFullyPaid = Math.round((newTotal + balancePaid) * 100) >= Math.round(totalAmount * 100);
  const wasAlreadyCompleted = existing.reservation_status === 'completed';

  const updatePayload: Record<string, any> = {
    deposit_paid: newTotal,
    deposits: [...existingDeposits, newEntry],
    deposit_payment_method: dbMethod,
    deposit_paid_at: now,
    updated_at: now,
  };

  // Set accounting date only on first deposit
  if (!existing.deposit_accounting_date) {
    updatePayload.deposit_accounting_date = today;
  }

  // If the total payments now cover the full amount → auto-complete
  if (isNowFullyPaid) {
    updatePayload.reservation_status = 'completed';
    updatePayload.completed_at = now;
    if (!existing.balance_accounting_date) {
      updatePayload.balance_accounting_date = today;
    }
  } else if (existing.reservation_status === 'pending') {
    // Advance from pending to deposit_paid on first deposit
    updatePayload.reservation_status = 'deposit_paid';
  }

  const { data, error } = await supabase
    .from('reservations')
    .update(updatePayload)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error('[add-deposit]', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Deduct stock when auto-completing (deposits covered full amount) — only if not already completed
  if (isNowFullyPaid && !wasAlreadyCompleted && Array.isArray(existing.items)) {
    const reservationRef = existing.reservation_number || id;
    // Idempotency: skip if stock was already deducted (protects against double-click race)
    const { data: alreadyDeducted } = await supabase
      .from('stock_movements_log')
      .select('id')
      .eq('source', 'reservation')
      .eq('reference', reservationRef)
      .limit(1);
    if (alreadyDeducted?.length) {
      return NextResponse.json(data);
    }
    const deductWithLog = async (productId: string, productName: string, qty: number) => {
      const { data: prod } = await supabase
        .from('products')
        .select('id, name, stock')
        .eq('id', productId)
        .maybeSingle();
      if (!prod) return;
      const stockBefore = Number(prod.stock) || 0;
      const stockAfter = Math.max(0, stockBefore - qty);
      await supabase.from('products')
        .update({ stock: stockAfter, updated_at: new Date().toISOString() })
        .eq('id', productId);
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
        reason: `Réservation complétée ${reservationRef}`,
        performed_by: cashierName || 'Caisse',
        source: 'reservation',
        reference: reservationRef,
        created_at: new Date().toISOString(),
      }).then(({ error: le }) => { if (le) console.error('[add-deposit] log error:', le.message); });
    };

    const stockItems = (existing.items as any[])
      .filter((item: any) => item.productId || item.product_id)
      .map((item: any) => ({
        productId: item.productId || item.product_id,
        name: item.name || '',
        qty: Number(item.qty || item.quantity) || 1,
        isKit: Boolean(item.isKit),
        kitComponents: Array.isArray(item.kitComponents) ? item.kitComponents : [],
      }));

    for (const item of stockItems) {
      try {
        if (item.isKit || item.kitComponents.length > 0) {
          let components: Array<{ componentId?: string; component_id?: string; quantity: number; name?: string }> = item.kitComponents;
          if (components.length === 0) {
            const { data: kitRows } = await supabase
              .from('product_kits')
              .select('component_id, quantity')
              .eq('product_id', item.productId);
            components = (kitRows ?? []) as any[];
          }
          for (const comp of components) {
            const compId = (comp as any).componentId ?? (comp as any).component_id;
            const compQty = Number((comp as any).quantity ?? 1) * item.qty;
            if (compId) await deductWithLog(compId, (comp as any).name || '', compQty);
          }
        } else {
          await deductWithLog(item.productId, item.name, item.qty);
        }
      } catch (e: any) {
        console.error('[add-deposit] stock deduction exception:', e.message);
      }
    }
  }

  return NextResponse.json(data);
}
