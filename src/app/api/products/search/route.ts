import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get('q') ?? '').trim();
  const refsParam = (searchParams.get('refs') ?? '').trim();
  const limit = Math.min(parseInt(searchParams.get('limit') ?? '8', 10), 200);

  let supabase: ReturnType<typeof createAdminClient>;
  try {
    supabase = createAdminClient();
  } catch (e: any) {
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  // refs= mode: lookup by ref array (for barcode batch lookup)
  if (refsParam) {
    const refs = refsParam.split(',').map(r => r.trim()).filter(Boolean);
    if (refs.length === 0) return NextResponse.json([]);
    const { data, error } = await supabase
      .from('products')
      .select('id, name, ref, barcode, buy_price, sell_price_ttc, stock, image_url, status, product_status, category, is_kit')
      .in('ref', refs);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data ?? []);
  }

  if (q.length < 2) return NextResponse.json({ products: [] });

  // Split into words — each word must match somewhere (AND semantics, order-independent)
  const words = q.split(/\s+/).filter(w => w.length >= 2);

  // Start with base query
  let query = supabase
    .from('products')
    .select('id, name, ref, barcode, sell_price_ttc, sell_price_ht, tva, stock, min_stock, image_url, status, product_status, category, is_kit, buy_price, purchase_price_supplier')
    .neq('product_status', 'inactive');

  // Apply one .or() per word — chained .or() calls are ANDed by PostgREST
  for (const word of words) {
    query = query.or(`name.ilike.%${word}%,ref.ilike.%${word}%,barcode.ilike.%${word}%,category.ilike.%${word}%`);
  }

  query = query.order('stock', { ascending: false }).order('name').limit(limit);

  const { data, error } = await query;

  if (error) {
    // Fallback: single-term search if multi-word query fails
    const { data: fallback } = await supabase
      .from('products')
      .select('id, name, ref, barcode, sell_price_ttc, sell_price_ht, tva, stock, min_stock, image_url, status, product_status, category, is_kit, buy_price, purchase_price_supplier')
      .neq('product_status', 'inactive')
      .or(`name.ilike.%${q}%,ref.ilike.%${q}%,barcode.ilike.%${q}%`)
      .order('stock', { ascending: false })
      .order('name')
      .limit(limit);
    return NextResponse.json({ products: fallback ?? [] });
  }

  return NextResponse.json({ products: data ?? [] });
}
