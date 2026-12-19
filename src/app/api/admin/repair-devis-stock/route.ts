import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncColorStocksToTotal } from '@/lib/utils/syncColorStock';

const PAGE = 1000;

async function fetchAllLivreDevis(supabase: ReturnType<typeof createAdminClient>) {
  const all: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('devis_pro')
      .select('id, numero, items')
      .eq('statut', 'livre')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error || !data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

async function fetchDevisDeductedRefs(supabase: ReturnType<typeof createAdminClient>): Promise<Set<string>> {
  const refs = new Set<string>();
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('stock_movements_log')
      .select('reference')
      .eq('source', 'devis_pro')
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

function devisNeedsRepair(devis: any, deductedRefs: Set<string>): boolean {
  const ref = devis.numero || devis.id;
  if (deductedRefs.has(ref)) return false;
  if (deductedRefs.has(devis.id)) return false;
  const items: any[] = Array.isArray(devis.items) ? devis.items : [];
  const hasRealProducts = items.some((i: any) => {
    const id = i.productId ?? i.id;
    return id && !String(id).startsWith('custom-');
  });
  return hasRealProducts;
}

async function deductStockForDevis(
  supabase: ReturnType<typeof createAdminClient>,
  devis: any
): Promise<{ repaired: number; errors: string[] }> {
  const errors: string[] = [];
  let repaired = 0;
  const devisRef = devis.numero || devis.id;
  const items: any[] = Array.isArray(devis.items) ? devis.items : [];

  // Idempotency: skip if another concurrent repair run already processed this devis
  const { data: alreadyDeducted } = await supabase
    .from('stock_movements_log')
    .select('id')
    .eq('source', 'devis_pro')
    .eq('reference', devisRef)
    .limit(1);
  if (alreadyDeducted?.length) return { repaired: 0, errors: [] };

  for (const item of items) {
    const isCustom = String(item.id || '').startsWith('custom-');
    if (isCustom) continue;
    const productId = item.productId ?? item.id;
    if (!productId) continue;
    const qty = Number(item.qty) || 1;

    try {
      const { data: product } = await supabase
        .from('products')
        .select('id, name, stock')
        .eq('id', productId)
        .maybeSingle();
      if (!product) { errors.push(`Produit introuvable: ${productId}`); continue; }

      let stockBefore = Number(product.stock) || 0;
      let stockAfter = Math.max(0, stockBefore - qty);

      // Optimistic locking: retry once on concurrent modification
      let { data: updated } = await supabase.from('products')
        .update({ stock: stockAfter, updated_at: new Date().toISOString() })
        .eq('id', productId)
        .eq('stock', stockBefore)
        .select('id');

      if (!updated?.length) {
        const { data: fresh } = await supabase.from('products').select('id, name, stock').eq('id', productId).maybeSingle();
        if (!fresh) { errors.push(`Produit introuvable au retry: ${productId}`); continue; }
        stockBefore = Number(fresh.stock) || 0;
        stockAfter = Math.max(0, stockBefore - qty);
        const { data: retried, error: retryErr } = await supabase.from('products')
          .update({ stock: stockAfter, updated_at: new Date().toISOString() })
          .eq('id', productId)
          .eq('stock', stockBefore)
          .select('id');
        if (retryErr || !retried?.length) { errors.push(`Stock update failed: ${productId} — ${retryErr?.message ?? 'concurrent write'}`); continue; }
      }

      await syncColorStocksToTotal(supabase, productId, stockAfter);

      if (stockAfter === 0) {
        await supabase.from('products')
          .update({ status: 'rupture', product_status: 'rupture' })
          .eq('id', productId)
          .neq('product_status', 'inactive');
      }

      await supabase.from('stock_movements_log').insert({
        product_id: productId,
        product_name: product.name,
        movement_type: 'sale',
        quantity_before: stockBefore,
        quantity_after: stockAfter,
        quantity_change: -qty,
        reason: `Réparation déstockage — Devis livré ${devisRef}`,
        performed_by: 'Réparation auto',
        source: 'devis_pro',
        reference: devisRef,
        created_at: new Date().toISOString(),
      });

      repaired++;
    } catch (e: any) {
      errors.push(`Exception ${productId}: ${e.message}`);
    }
  }

  return { repaired, errors };
}

// GET — audit: list devis livré without stock deduction; ?run=1 triggers repair
export async function GET(req: NextRequest) {
  const run = req.nextUrl.searchParams.get('run') === '1';
  const supabase = createAdminClient();

  const [livreDevis, deductedRefs] = await Promise.all([
    fetchAllLivreDevis(supabase),
    fetchDevisDeductedRefs(supabase),
  ]);

  const toRepair = livreDevis.filter(d => devisNeedsRepair(d, deductedRefs));

  if (!run) {
    return NextResponse.json({
      total_livre: livreDevis.length,
      need_repair: toRepair.length,
      devis: toRepair.map(d => ({
        id: d.id,
        numero: d.numero,
        items: (Array.isArray(d.items) ? d.items : [])
          .filter((i: any) => !String(i.id || '').startsWith('custom-') && (i.productId ?? i.id))
          .map((i: any) => ({ name: i.name, qty: i.qty, productId: i.productId ?? i.id })),
      })),
    });
  }

  // ?run=1 — apply the repair
  let totalRepaired = 0;
  const allErrors: string[] = [];
  const repaired: Array<{ numero: string; products_repaired: number }> = [];

  for (const devis of toRepair) {
    const { repaired: count, errors } = await deductStockForDevis(supabase, devis);
    totalRepaired += count;
    if (errors.length) allErrors.push(...errors.map((e: string) => `[${devis.numero}] ${e}`));
    repaired.push({ numero: devis.numero || devis.id, products_repaired: count });
  }

  return NextResponse.json({
    success: true,
    devis_repaired: toRepair.length,
    stock_lines_deducted: totalRepaired,
    errors: allErrors.length > 0 ? allErrors : undefined,
    detail: repaired,
  });
}
