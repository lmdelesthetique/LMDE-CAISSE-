import { NextRequest, NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/services/shopifyService';
import { createAdminClient } from '@/lib/supabase/admin';

const STORE_DOMAIN = process.env.SHOPIFY_STORE_DOMAIN ?? '';
const API_VERSION = '2024-10';

// POST /api/shopify/repair-product-ids
// For every linked POS product that has shopify_variant_id but is missing
// shopify_product_id OR shopify_inventory_item_id, fetches both from Shopify
// and saves them. One variant API call covers both fields.
export async function POST(_req: NextRequest) {
  const token = await getAccessToken();
  if (!token || !STORE_DOMAIN) {
    return NextResponse.json({ error: 'Shopify non connecté' }, { status: 503 });
  }

  const supabase = createAdminClient();

  // Products with a variant_id but missing either product_id or inventory_item_id
  const { data: products, error } = await supabase
    .from('products')
    .select('id, name, shopify_variant_id, shopify_product_id, shopify_inventory_item_id')
    .not('shopify_variant_id', 'is', null)
    .or('shopify_product_id.is.null,shopify_inventory_item_id.is.null');

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!products?.length) {
    return NextResponse.json({ repaired: 0, message: 'Tous les produits liés ont déjà shopify_product_id et shopify_inventory_item_id.' });
  }

  let repaired = 0;
  let failed = 0;
  const errors: string[] = [];

  const CONCURRENCY = 4;
  for (let i = 0; i < products.length; i += CONCURRENCY) {
    const batch = products.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async (p) => {
      if (!p.shopify_variant_id) return;
      try {
        const url = `https://${STORE_DOMAIN}/admin/api/${API_VERSION}/variants/${p.shopify_variant_id}.json?fields=id,product_id,inventory_item_id`;
        const res = await fetch(url, { headers: { 'X-Shopify-Access-Token': token } });
        if (!res.ok) {
          failed++;
          errors.push(`${p.name}: variant ${p.shopify_variant_id} non trouvé (${res.status})`);
          return;
        }
        const json = await res.json();
        const productId = json.variant?.product_id;
        const inventoryItemId = json.variant?.inventory_item_id;

        if (!productId) {
          failed++;
          errors.push(`${p.name}: product_id absent dans la réponse Shopify`);
          return;
        }

        const patch: Record<string, string> = {};
        if (!p.shopify_product_id) patch.shopify_product_id = String(productId);
        if (!p.shopify_inventory_item_id && inventoryItemId) patch.shopify_inventory_item_id = String(inventoryItemId);

        if (!Object.keys(patch).length) { repaired++; return; } // already complete

        const { error: upErr } = await supabase
          .from('products')
          .update(patch)
          .eq('id', p.id);

        if (upErr) {
          failed++;
          errors.push(`${p.name}: erreur DB: ${upErr.message}`);
        } else {
          repaired++;
        }
      } catch (e: any) {
        failed++;
        errors.push(`${p.name}: ${e.message}`);
      }
    }));
  }

  return NextResponse.json({
    total: products.length,
    repaired,
    failed,
    errors: errors.slice(0, 20),
  });
}

// GET — dry-run: count how many products need repair (either field missing)
export async function GET(_req: NextRequest) {
  const supabase = createAdminClient();

  const [{ count: missingProductId }, { count: missingInventoryId }] = await Promise.all([
    supabase
      .from('products')
      .select('id', { count: 'exact', head: true })
      .not('shopify_variant_id', 'is', null)
      .is('shopify_product_id', null),
    supabase
      .from('products')
      .select('id', { count: 'exact', head: true })
      .not('shopify_variant_id', 'is', null)
      .is('shopify_inventory_item_id', null),
  ]);

  return NextResponse.json({
    missing_shopify_product_id: missingProductId ?? 0,
    missing_shopify_inventory_item_id: missingInventoryId ?? 0,
  });
}
