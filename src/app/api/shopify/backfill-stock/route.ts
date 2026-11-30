import { NextRequest, NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/services/shopifyService';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncColorStocksToTotal } from '@/lib/utils/syncColorStock';

const STORE_DOMAIN = process.env.SHOPIFY_STORE_DOMAIN ?? '';
const API_VERSION = '2024-10';

function parseNextUrl(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const m = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
  return m ? m[1] : null;
}

interface ShopifyLineItem {
  product_id?: number | null;
  variant_id: number | null;
  quantity: number;
  title?: string;
  name?: string;
  sku?: string;
  price?: string;
}

interface ShopifyOrder {
  id: number;
  name: string;
  order_number: number;
  created_at: string;
  total_price?: string;
  line_items: ShopifyLineItem[];
}

interface LineResult {
  title: string;
  sku: string | null;
  variant_id: number | null;
  qty: number;
  matched_by: 'variant_id' | 'sku' | null;
  product_id: string | null;
  product_name: string | null;
  stock_before: number | null;
  stock_after: number | null;
  deducted: boolean;
  reason: string;
  pos_suggestion_name?: string;
  pos_suggestion_id?: string;
  shopify_order_product_id?: number | null;
}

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
  const hits = wa.filter(w => nb.includes(w)).length;
  return hits / wa.length;
}

interface OrderResult {
  order_number: string;
  order_name: string;
  created_at: string;
  already_processed: boolean;
  lines: LineResult[];
  deducted_count: number;
  skipped_count: number;
}

// GET: dry-run analysis (no stock changes)
// POST: actually apply the backfill
export async function GET(req: NextRequest) {
  return runBackfill(req, true);
}

export async function POST(req: NextRequest) {
  let body: any = {};
  try { body = await req.json(); } catch { /* no body */ }
  if (body.deductLine) return deductSingleLine(body.deductLine);
  return runBackfill(req, false);
}

// Direct line deduction after inline "Lier" — no Shopify API call needed
async function deductSingleLine(params: {
  posProductId: string;
  qty: number;
  orderRef: string;
  orderName?: string;
}): Promise<NextResponse> {
  const { posProductId, qty, orderRef, orderName } = params;
  if (!posProductId || !qty || !orderRef) {
    return NextResponse.json({ error: 'posProductId, qty, orderRef requis' }, { status: 400 });
  }

  const supabase = createAdminClient();

  const { data: alreadyInDb } = await supabase
    .from('stock_movements_log')
    .select('id')
    .eq('source', 'shopify_sale')
    .eq('reference', orderRef)
    .eq('product_id', posProductId)
    .maybeSingle();

  if (alreadyInDb) {
    return NextResponse.json({ ok: true, deducted: false, reason: 'Déjà traité' });
  }

  const { data: product } = await supabase
    .from('products')
    .select('id, name, stock')
    .eq('id', posProductId)
    .maybeSingle();

  if (!product) return NextResponse.json({ error: 'Produit non trouvé' }, { status: 404 });

  const stockBefore = Number(product.stock) || 0;
  const newStock = Math.max(0, stockBefore - qty);

  const { data: updatedRows, error: updateError } = await supabase
    .from('products')
    .update({ stock: newStock, updated_at: new Date().toISOString() })
    .eq('id', posProductId)
    .select('id, stock');

  if (updateError) {
    console.error('[deductSingleLine] update error:', updateError.message);
    return NextResponse.json({ error: `Erreur mise à jour stock: ${updateError.message}`, deducted: false }, { status: 500 });
  }
  if (!updatedRows?.length) {
    return NextResponse.json({ error: 'Aucune ligne modifiée — ID invalide?', deducted: false }, { status: 404 });
  }

  // Verify the value was actually saved (a DB trigger could override it)
  const savedStock = Number(updatedRows[0].stock);
  if (savedStock !== newStock) {
    console.warn(`[deductSingleLine] stock written=${newStock} but DB has ${savedStock} — trigger override?`);
  }

  await syncColorStocksToTotal(supabase, posProductId, newStock);

  const { error: logError } = await supabase.from('stock_movements_log').insert({
    product_id: posProductId,
    product_name: product.name,
    movement_type: 'sale',
    quantity_before: stockBefore,
    quantity_after: newStock,
    quantity_change: -qty,
    reason: `Rattrapage stock — Vente Shopify #${orderRef}${orderName ? ` (${orderName})` : ''} — lié manuellement`,
    reference: orderRef,
    performed_by: 'Backfill Shopify',
    source: 'shopify_sale',
    created_at: new Date().toISOString(),
  });

  if (logError) {
    console.error('[deductSingleLine] log insert error:', logError.message);
  }

  if (newStock === 0) {
    await supabase.from('products')
      .update({ status: 'rupture', product_status: 'rupture' })
      .eq('id', posProductId)
      .neq('product_status', 'inactive');
  }

  return NextResponse.json({
    ok: true,
    deducted: true,
    stock_before: stockBefore,
    stock_after: savedStock,
    product_name: product.name,
    ...(logError ? { warning: 'Log non enregistré: ' + logError.message } : {}),
  });
}

async function runBackfill(req: NextRequest, dryRun: boolean) {
  const token = await getAccessToken();
  if (!token || !STORE_DOMAIN) {
    return NextResponse.json({ error: 'Shopify non connecté' }, { status: 503 });
  }

  const { searchParams } = new URL(req.url);
  const days = Math.min(parseInt(searchParams.get('days') ?? '90'), 365);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const supabase = createAdminClient();

  // 1. Fetch all paid Shopify orders in the period (paginated)
  const allOrders: ShopifyOrder[] = [];
  let url: string | null =
    `https://${STORE_DOMAIN}/admin/api/${API_VERSION}/orders.json` +
    `?status=any&financial_status=paid&created_at_min=${encodeURIComponent(since)}&limit=250` +
    `&fields=id,name,order_number,created_at,total_price,line_items&order=created_at+asc`;

  try {
    while (url) {
      const res = await fetch(url, {
        headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        const text = await res.text();
        return NextResponse.json({ error: `Shopify API ${res.status}: ${text}` }, { status: 500 });
      }
      const json = await res.json();
      allOrders.push(...(json.orders ?? []));
      url = parseNextUrl(res.headers.get('Link'));
    }
  } catch (e: any) {
    return NextResponse.json({ error: `Shopify fetch error: ${e.message}` }, { status: 500 });
  }

  // 2. Get all already-processed (order_ref, product_id) pairs from stock_movements_log.
  // Use per-product idempotency so that an order with SOME products missing can be re-run
  // without re-deducting the products that were already processed.
  const { data: processedRows, error: processedError } = await supabase
    .from('stock_movements_log')
    .select('reference, product_id')
    .eq('source', 'shopify_sale')
    .range(0, 9999);

  // "orderRef:productId" — skip this specific combination only, not the whole order
  const processedKeys = new Set(
    (processedRows ?? [])
      .filter((r: any) => r.product_id)
      .map((r: any) => `${r.reference}:${r.product_id}`)
  );
  // Order refs that have at least one processed product (for reporting only)
  const processedOrderRefs = new Set((processedRows ?? []).map((r: any) => String(r.reference)));

  // 3. Load ALL products — Supabase default cap is 1000 rows; range(0,9999) fetches all.
  //    A product marked inactive might still have a valid Shopify link.
  const { data: allProducts } = await supabase
    .from('products')
    .select('id, name, stock, shopify, shopify_variant_id, shopify_product_id, ref, barcode')
    .range(0, 9999);

  const byVariantId = new Map<string, { id: string; name: string; stock: number }>();
  const bySku = new Map<string, { id: string; name: string; stock: number }>();
  // Fallback: match by Shopify product_id — catches orders where the variant sold
  // differs from the stored shopify_variant_id (e.g. multi-variant products)
  const byProductId = new Map<string, { id: string; name: string; stock: number }>();

  for (const p of (allProducts ?? []) as any[]) {
    if (p.shopify_variant_id) byVariantId.set(String(p.shopify_variant_id), p);
    // First-wins: don't overwrite — prevents non-deterministic matching when multiple
    // POS products share the same shopify_product_id (e.g. colour variants)
    if (p.shopify_product_id && !byProductId.has(String(p.shopify_product_id))) {
      byProductId.set(String(p.shopify_product_id), p);
    }
    if (p.ref) bySku.set(p.ref.toLowerCase().trim(), p);
    if (p.barcode) bySku.set(p.barcode.toLowerCase().trim(), p);
  }

  // 4. Process each order
  const results: OrderResult[] = [];
  let totalDeducted = 0;
  let totalSkipped = 0;

  // Cache for Shopify product→variants lookups (level-4 fallback) to avoid duplicate API calls
  const shopifyVariantsCache = new Map<string, number[]>();
  async function fetchShopifyVariantIds(shopifyProductId: string): Promise<number[]> {
    if (shopifyVariantsCache.has(shopifyProductId)) return shopifyVariantsCache.get(shopifyProductId)!;
    try {
      const res = await fetch(
        `https://${STORE_DOMAIN}/admin/api/${API_VERSION}/products/${shopifyProductId}/variants.json?fields=id`,
        { headers: { 'X-Shopify-Access-Token': token! } }
      );
      if (!res.ok) { shopifyVariantsCache.set(shopifyProductId, []); return []; }
      const json = await res.json();
      const ids: number[] = (json.variants ?? []).map((v: any) => Number(v.id));
      shopifyVariantsCache.set(shopifyProductId, ids);
      return ids;
    } catch { shopifyVariantsCache.set(shopifyProductId, []); return []; }
  }

  for (const order of allOrders) {
    const orderRef = String(order.order_number);
    const orderResult: OrderResult = {
      order_number: orderRef,
      order_name: order.name,
      created_at: order.created_at,
      already_processed: false, // determined after scanning all lines
      lines: [],
      deducted_count: 0,
      skipped_count: 0,
    };

    for (const item of order.line_items) {
      if (!item.quantity) continue;

      const lineResult: LineResult = {
        title: item.name || item.title || '',
        sku: item.sku || null,
        variant_id: item.variant_id || null,
        qty: item.quantity,
        matched_by: null,
        product_id: null,
        product_name: null,
        stock_before: null,
        stock_after: null,
        deducted: false,
        reason: '',
        shopify_order_product_id: item.product_id ?? null,
      };

      // Match product — 4 levels of fallback
      let product: { id: string; name: string; stock: number } | null = null;
      if (item.variant_id) {
        const found = byVariantId.get(String(item.variant_id));
        if (found) { product = found; lineResult.matched_by = 'variant_id'; }
      }
      if (!product && item.sku) {
        const found = bySku.get(item.sku.toLowerCase().trim());
        if (found) { product = found; lineResult.matched_by = 'sku'; }
      }
      // Level 3: match by Shopify product_id — tentative only when the found POS product has
      // no shopify_variant_id (imprecise link). Level 4 runs regardless to find a better match.
      let level3Tentative: { id: string; name: string; stock: number } | null = null;
      if (!product && item.product_id) {
        const found = byProductId.get(String(item.product_id));
        if (found) {
          if ((found as any).shopify_variant_id) {
            // Precise link: trust it
            product = found; lineResult.matched_by = 'variant_id';
          } else {
            // Imprecise link: keep as fallback, let Level 4 try first
            level3Tentative = found;
          }
        }
      }
      // Level 4: fetch ALL variants of the Shopify product and check if any are in our POS.
      // Runs even when Level 3 found a tentative match — finds the correct variant-linked product
      // (e.g. "5 IN 1 BUILDER" linked via shopify_variant_id when sold order has a sibling variant)
      if (!product && item.product_id) {
        const variantIds = await fetchShopifyVariantIds(String(item.product_id));
        for (const vid of variantIds) {
          const found = byVariantId.get(String(vid));
          if (found) { product = found; lineResult.matched_by = 'variant_id'; break; }
        }
      }
      // Level 3 fallback: use tentative match only if Level 4 also failed
      if (!product && level3Tentative) {
        product = level3Tentative; lineResult.matched_by = 'variant_id';
      }

      if (!product) {
        // Level 5: name-based match
        const searchTitle = item.name || item.title || '';
        let bestCandidate: { id: string; name: string; stock: number; shopify_product_id?: string | null; shopify_variant_id?: string | null } | null = null;
        let bestScore = 0;
        if (searchTitle) {
          for (const p of (allProducts ?? []) as any[]) {
            const score = wordOverlapScore(searchTitle, p.name);
            if (score > bestScore) { bestScore = score; bestCandidate = p; }
          }
        }

        // Separate: find best LINKED candidate (shopify:true) — prioritized over unlinked
        let bestLinked: typeof bestCandidate = null;
        let bestLinkedScore = 0;
        for (const p of (allProducts ?? []) as any[]) {
          if (!p.shopify) continue;
          const score = wordOverlapScore(searchTitle, p.name);
          if (score > bestLinkedScore) { bestLinkedScore = score; bestLinked = p; }
        }

        // Choose which candidate to use:
        // - Linked product with score >= 0.25 → strong preference (it's already tracked)
        // - Any product with score >= 0.50 as fallback
        const autoCandidate = (bestLinked && bestLinkedScore >= 0.25)
          ? bestLinked
          : (bestCandidate && bestScore >= 0.50 ? bestCandidate : null);
        const autoCandidateScore = (bestLinked && bestLinkedScore >= 0.25) ? bestLinkedScore : bestScore;

        // POST mode → auto-correct the Shopify link and deduct
        if (!dryRun && autoCandidate && item.product_id) {
          const newProductId = String(item.product_id);
          const newVariantId = item.variant_id ? String(item.variant_id) : null;

          // Fetch inventory_item_id from Shopify so push-stock can sync back later
          let newInventoryItemId: string | null = null;
          if (newVariantId) {
            try {
              const varRes = await fetch(
                `https://${STORE_DOMAIN}/admin/api/${API_VERSION}/variants/${newVariantId}.json?fields=id,inventory_item_id`,
                { headers: { 'X-Shopify-Access-Token': token! } }
              );
              if (varRes.ok) {
                const varJson = await varRes.json();
                const iid = varJson.variant?.inventory_item_id;
                if (iid) newInventoryItemId = String(iid);
              }
            } catch { /* non-blocking */ }
          }

          // Don't overwrite an existing shopify_variant_id — it represents a good existing link
          // that could be a sibling variant; overwriting would corrupt Level 1 matching for other orders.
          const hasExistingVariantId = !!autoCandidate.shopify_variant_id;
          await supabase.from('products').update({
            shopify_product_id: newProductId,
            ...(!hasExistingVariantId && newVariantId ? { shopify_variant_id: newVariantId } : {}),
            ...(newInventoryItemId && !autoCandidate.shopify_inventory_item_id ? { shopify_inventory_item_id: newInventoryItemId } : {}),
            shopify: true,
          }).eq('id', autoCandidate.id);
          // Do NOT mutate byVariantId/byProductId in-memory — keeps matching stable for the whole run
          product = autoCandidate;
          lineResult.matched_by = 'sku';
          lineResult.reason = `Auto-lié par nom (score ${Math.round(autoCandidateScore * 100)}%) — liens Shopify corrigés`;
        }

        // Still no product (dry run or no candidate) → show suggestion and skip
        if (!product) {
          const displayCandidate = bestLinked ?? bestCandidate;
          const displayScore = bestLinked ? bestLinkedScore : bestScore;
          if (displayCandidate && displayScore >= 0.25) {
            lineResult.pos_suggestion_name = displayCandidate.name;
            lineResult.pos_suggestion_id = displayCandidate.id;
            const orderPid = item.product_id ? String(item.product_id) : null;
            const linkedPid = displayCandidate.shopify_product_id ? String(displayCandidate.shopify_product_id) : null;
            const linkedVid = displayCandidate.shopify_variant_id ? String(displayCandidate.shopify_variant_id) : null;
            const isLinked = !!(linkedPid || linkedVid);
            if (dryRun && orderPid) {
              lineResult.reason = `Sera auto-lié par nom (score ${Math.round(displayScore * 100)}%) avec "${displayCandidate.name}" → stock sera décompté automatiquement en cliquant Appliquer`;
            } else if (linkedPid && orderPid && linkedPid !== orderPid) {
              lineResult.reason = `Produit POS similaire : "${displayCandidate.name}" — lié à un AUTRE produit Shopify → sera corrigé automatiquement en cliquant Appliquer`;
            } else if (isLinked && !linkedPid) {
              lineResult.reason = `Produit POS similaire : "${displayCandidate.name}" — shopify_product_id manquant → cliquer 🔧 Réparer les liens manquants`;
            } else if (!isLinked) {
              lineResult.reason = `Produit POS similaire : "${displayCandidate.name}" — non encore lié à Shopify → aller dans l'onglet Non liés pour l'associer`;
            } else {
              lineResult.reason = `Produit POS similaire : "${displayCandidate.name}" (score ${Math.round(displayScore * 100)}%) — vérifier le lien dans Sync Shopify`;
            }
          } else {
            lineResult.reason = `Produit introuvable (variant_id=${item.variant_id ?? '—'}, product_id=${item.product_id ?? '—'}, sku=${item.sku ?? '—'}) — lier ce produit dans Sync Shopify`;
          }
          orderResult.lines.push(lineResult);
          orderResult.skipped_count++;
          totalSkipped++;
          continue;
        }
      }

      lineResult.product_id = product.id;
      lineResult.product_name = product.name;
      lineResult.stock_before = Number(product.stock) || 0;
      lineResult.stock_after = Math.max(0, lineResult.stock_before - item.quantity);

      // Per-product idempotency: skip if this exact product was already deducted for this order
      const productKey = `${orderRef}:${product.id}`;
      if (processedKeys.has(productKey)) {
        lineResult.deducted = false;
        lineResult.reason = 'Déjà traité';
        orderResult.lines.push(lineResult);
        continue;
      }

      if (!dryRun) {
        // Hard DB check: prevent double-deduction even if processedKeys was stale/empty
        const { data: alreadyInDb } = await supabase
          .from('stock_movements_log')
          .select('id')
          .eq('source', 'shopify_sale')
          .eq('reference', orderRef)
          .eq('product_id', product.id)
          .maybeSingle();

        if (alreadyInDb) {
          lineResult.deducted = false;
          lineResult.reason = 'Déjà traité';
          orderResult.lines.push(lineResult);
          continue;
        }

        // Fetch fresh stock before deducting (avoid stale cache)
        const { data: fresh } = await supabase
          .from('products')
          .select('stock')
          .eq('id', product.id)
          .maybeSingle();

        const freshStock = Number((fresh as any)?.stock) || 0;
        const newStock = Math.max(0, freshStock - item.quantity);
        lineResult.stock_before = freshStock;
        lineResult.stock_after = newStock;

        await supabase
          .from('products')
          .update({ stock: newStock, updated_at: new Date().toISOString() })
          .eq('id', product.id);

        await syncColorStocksToTotal(supabase, product.id, newStock);

        await supabase.from('stock_movements_log').insert({
          product_id: product.id,
          product_name: product.name,
          movement_type: 'sale',
          quantity_before: freshStock,
          quantity_after: newStock,
          quantity_change: -item.quantity,
          reason: `Rattrapage stock — Vente Shopify #${order.order_number} (${order.name})`,
          reference: orderRef,
          performed_by: 'Backfill Shopify',
          source: 'shopify_sale',
          created_at: new Date().toISOString(),
        });

        if (newStock === 0) {
          await supabase
            .from('products')
            .update({ status: 'rupture', product_status: 'rupture' })
            .eq('id', product.id)
            .neq('product_status', 'inactive');
        }

        // Update local cache for subsequent orders
        product.stock = newStock;
      }

      lineResult.deducted = true;
      lineResult.reason = dryRun ? 'Sera décompté' : 'Décompté';
      orderResult.lines.push(lineResult);
      orderResult.deducted_count++;
      totalDeducted++;
    }

    results.push(orderResult);
  }

  // Recalculate sales_7d/sales_30d for all deducted products
  if (!dryRun && totalDeducted > 0) {
    const deductedProductIds = [...new Set(
      results.flatMap(r => r.lines.filter(l => l.deducted && l.product_id).map(l => l.product_id!))
    )];
    if (deductedProductIds.length > 0) {
      const nowTs = new Date();
      const since7d = new Date(nowTs.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const since30d = new Date(nowTs.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data: mvs } = await supabase
        .from('stock_movements_log')
        .select('product_id, quantity_change, created_at')
        .in('product_id', deductedProductIds)
        .eq('movement_type', 'sale')
        .gte('created_at', since30d);
      const cnt: Record<string, { s7: number; s30: number }> = {};
      for (const id of deductedProductIds) cnt[id] = { s7: 0, s30: 0 };
      for (const m of mvs ?? []) {
        const id = m.product_id as string;
        if (!cnt[id]) continue;
        const qty = Math.abs(Number(m.quantity_change) || 0);
        cnt[id].s30 += qty;
        if ((m.created_at as string) >= since7d) cnt[id].s7 += qty;
      }
      await Promise.all(deductedProductIds.map(id =>
        supabase.from('products').update({ sales_7d: cnt[id].s7, sales_30d: cnt[id].s30 }).eq('id', id)
      ));
    }
  }

  const ordersWithNewDeductions = results.filter((r) => r.deducted_count > 0);
  const ordersFullyAlreadyDone = results.filter((r) =>
    r.lines.length > 0 && r.lines.every((l) => l.reason === 'Déjà traité')
  );
  const ordersWithIntrouvable = results.filter((r) => r.skipped_count > 0);
  const ordersNeedingAttention = results.filter((r) => r.deducted_count > 0 || r.skipped_count > 0);

  // Count lines already done in PREVIOUS runs (not just fully-processed orders)
  const totalLinesAlreadyDone = results.reduce(
    (sum, r) => sum + r.lines.filter((l: any) => l.reason === 'Déjà traité').length, 0
  );
  // Count lines truly introuvable (no POS match at all)
  const totalLinesIntrouvable = results.reduce(
    (sum, r) => sum + r.lines.filter((l: any) => !l.deducted && l.reason !== 'Déjà traité').length, 0
  );

  return NextResponse.json({
    dry_run: dryRun,
    period_days: days,
    since,
    summary: {
      total_shopify_orders: allOrders.length,
      already_processed: ordersFullyAlreadyDone.length,
      lines_already_done: totalLinesAlreadyDone,
      orders_needing_backfill: ordersNeedingAttention.length,
      orders_with_deduction: ordersWithNewDeductions.length,
      orders_unmatched: ordersWithIntrouvable.length,
      total_lines_deducted: totalDeducted,
      total_lines_skipped: totalSkipped,
      total_lines_introuvable: totalLinesIntrouvable,
      debug_processed_keys_count: processedKeys.size,
      debug_processed_query_error: processedError?.message ?? null,
    },
    orders_needing_backfill: ordersNeedingAttention,
  });
}
