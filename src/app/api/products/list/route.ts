import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

// GET /api/products/list
// Returns all products with no RLS restriction (admin client).
// Query params:
//   status       — comma-separated status values to filter (omit = all statuses)
//   all          — if "true", return all products regardless of status
//   supplierId   — filter by supplier_id UUID
//   supplierName — filter by supplier text name (case-insensitive), used as fallback
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const statusParam = searchParams.get('status');
  const returnAll = searchParams.get('all') === 'true';
  const supplierId = searchParams.get('supplierId');
  const supplierName = searchParams.get('supplierName');

  const supabase = createAdminClient();
  const PAGE = 1000;
  const result: any[] = [];

  let from = 0;
  while (true) {
    let q = supabase
      .from('products')
      .select('*')
      .order('name')
      .range(from, from + PAGE - 1);

    if (!returnAll && statusParam) {
      const statuses = statusParam.split(',').map(s => s.trim()).filter(Boolean);
      q = q.in('status', statuses);
    }

    if (supplierId && supplierName) {
      // Build flexible OR filter: match by supplier_id FK, or by supplier text field.
      // Double-quotes around ilike values prevent PostgREST from treating commas inside
      // the name as OR-condition separators (e.g. "PODO DISQUE , LAMPE PRO").
      //
      // We also derive a "keyword" by stripping common supplier prefixes so that products
      // stored as "LIME A ONGLE" are found even when the supplier record is named
      // "FOURNISSEUR LIME A ONGLE".
      const PREFIXES = ['FOURNISSEUR ', 'DISTRIBUTEUR ', 'IMPORTATEUR ', 'GROSSISTE '];
      let keyword = supplierName.trim();
      for (const p of PREFIXES) {
        if (keyword.toUpperCase().startsWith(p)) { keyword = keyword.substring(p.length).trim(); break; }
      }
      const safeName    = supplierName.replace(/"/g, '""');
      const safeKeyword = keyword.replace(/"/g, '""');
      const orParts = [
        `supplier_id.eq.${supplierId}`,
        `supplier.ilike."%${safeName}%"`,
      ];
      // Add keyword condition only when it differs from the full name
      if (safeKeyword.toLowerCase() !== safeName.toLowerCase()) {
        orParts.push(`supplier.ilike."%${safeKeyword}%"`);
      }
      q = (q as any).or(orParts.join(','));
    } else if (supplierId) {
      q = q.eq('supplier_id', supplierId);
    }

    const { data, error } = await q;
    if (error) {
      console.error('[api/products/list]', error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data?.length) break;
    result.push(...data);
    if (data.length < PAGE) break;
    from += PAGE;
  }

  return NextResponse.json(result);
}
