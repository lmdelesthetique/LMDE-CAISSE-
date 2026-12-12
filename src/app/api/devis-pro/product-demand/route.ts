import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

const PAGE = 1000;

// GET /api/devis-pro/product-demand?scope=active|all
// Returns all products aggregated from devis, ranked by demand
export async function GET(req: NextRequest) {
  const scope = req.nextUrl.searchParams.get('scope') ?? 'active';
  const supabase = createAdminClient();

  // Fetch all relevant devis (paginated)
  const all: any[] = [];
  let from = 0;
  while (true) {
    let query = supabase
      .from('devis_pro')
      .select('id, numero, statut, items, client:clients(first_name, last_name)')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);

    // Only count devis that have been sent to the client (not drafts or cancelled)
    if (scope === 'active') {
      query = query.not('statut', 'in', '(brouillon,en_discussion,annule,livre)');
    } else {
      query = query.not('statut', 'in', '(brouillon,en_discussion,annule)');
    }

    const { data, error } = await query;
    if (error || !data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }

  // Aggregate products
  const agg: Record<string, {
    productId: string;
    name: string;
    imageUrl: string | null;
    ref: string | null;
    devisCount: number;
    totalQty: number;
    devisRefs: string[];
    statuts: Record<string, number>;
  }> = {};

  for (const devis of all) {
    const items: any[] = Array.isArray(devis.items) ? devis.items : [];
    for (const item of items) {
      if (item.isCustom || item.isBonus) continue;
      const productId = item.productId ?? item.id;
      if (!productId || String(productId).startsWith('custom-')) continue;

      if (!agg[productId]) {
        agg[productId] = {
          productId,
          name: item.name || '',
          imageUrl: item.imageUrl || item.image_url || null,
          ref: item.sku || item.ref || null,
          devisCount: 0,
          totalQty: 0,
          devisRefs: [],
          statuts: {},
        };
      }

      agg[productId].totalQty += Number(item.qty) || 1;
      agg[productId].devisCount++;
      const ref = devis.numero || devis.id;
      if (!agg[productId].devisRefs.includes(ref)) agg[productId].devisRefs.push(ref);
      agg[productId].statuts[devis.statut] = (agg[productId].statuts[devis.statut] ?? 0) + 1;
    }
  }

  if (Object.keys(agg).length === 0) {
    return NextResponse.json({ products: [], total_devis: all.length });
  }

  // Fetch current stock + min_stock for all products
  const productIds = Object.keys(agg);
  const stockMap: Record<string, { stock: number; minStock: number; ref: string | null; imageUrl: string | null }> = {};

  let stockFrom = 0;
  while (stockFrom < productIds.length) {
    const batch = productIds.slice(stockFrom, stockFrom + 200);
    const { data: prods } = await supabase
      .from('products')
      .select('id, stock, min_stock, ref, image_url')
      .in('id', batch);
    for (const p of prods ?? []) {
      stockMap[p.id] = {
        stock: Number(p.stock) ?? 0,
        minStock: Number(p.min_stock) ?? 0,
        ref: p.ref || null,
        imageUrl: p.image_url || null,
      };
    }
    stockFrom += 200;
  }

  // Build final list
  const products = Object.values(agg)
    .map(p => {
      const st = stockMap[p.productId];
      return {
        productId: p.productId,
        name: p.name,
        imageUrl: st?.imageUrl || p.imageUrl,
        ref: st?.ref || p.ref,
        devisCount: p.devisRefs.length, // unique devis count (not line-item count)
        totalQty: p.totalQty,
        devisRefs: p.devisRefs,
        statuts: p.statuts,
        stock: st?.stock ?? null,
        minStock: st?.minStock ?? null,
      };
    })
    .sort((a, b) => b.devisCount - a.devisCount || b.totalQty - a.totalQty);

  return NextResponse.json({ products, total_devis: all.length });
}
