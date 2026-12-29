import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ token: string }> };

// Stop active A/B relance sequences for a client after they validate
async function stopABSequences(supabase: ReturnType<typeof createAdminClient>, clientId: string) {
  const { data: activeSeqs } = await supabase
    .from('client_relance_sequences')
    .select('id')
    .eq('client_id', clientId)
    .in('sequence', ['A', 'B'])
    .eq('statut', 'active');
  for (const seq of activeSeqs ?? []) {
    supabase.from('client_relance_sequences')
      .update({ statut: 'complete', updated_at: new Date().toISOString() })
      .eq('id', seq.id)
      .then(() => {});
  }
}

// GET /api/devis/by-token/[token]
// Initial load (no ?q, no ?category): returns devis + categories with representative images
// With ?q=term (≥ 2 chars): search across all products
// With ?category=X: returns products for that category
export async function GET(req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  const q = req.nextUrl.searchParams.get('q')?.trim() ?? '';
  // Do NOT trim category — the value comes from the DB and must match exactly (trailing spaces included)
  const category = req.nextUrl.searchParams.get('category') ?? '';
  const supabase = createAdminClient();

  // Validate token for category/search-only modes
  if (q.length >= 2 || category) {
    const { data: tokenCheck } = await supabase
      .from('devis_pro')
      .select('id')
      .eq('client_token', token)
      .maybeSingle();

    if (!tokenCheck) return NextResponse.json({ error: 'Devis introuvable' }, { status: 404 });

    // Category products — show all non-inactive products (no price or stock filter)
    if (category && !q) {
      const { data: products, error: catErr } = await supabase
        .from('products')
        .select('id, name, ref, sell_price_ttc, image_url, stock, category, colors:product_color_stock(id, color_name, color_hex, quantity)')
        .or('product_status.neq.inactive,product_status.is.null')
        .eq('category', category)
        .order('name')
        .limit(2000);
      if (catErr) console.error('[by-token category]', catErr.message);
      return NextResponse.json({ products: products ?? [] });
    }

    // Sanitize: escape LIKE wildcards, strip commas (PostgREST .or() uses comma as separator)
    const safeQ = q.replace(/[%_\\]/g, '\\$&').replace(/,/g, ' ');
    // Search — all non-inactive products
    const { data: products } = await supabase
      .from('products')
      .select('id, name, ref, sell_price_ttc, image_url, stock, category, colors:product_color_stock(id, color_name, color_hex, quantity)')
      .or('product_status.neq.inactive,product_status.is.null')
      .or(`name.ilike.%${safeQ}%,ref.ilike.%${safeQ}%`)
      .order('name')
      .limit(100);

    return NextResponse.json({ products: products ?? [] });
  }

  // Initial load: full devis + categories grouped with representative images
  const { data: devis, error } = await supabase
    .from('devis_pro')
    .select(`
      id, numero, items, discount_pct, credit, total_ttc, client_pays, paye_total,
      free_shipping, statut, client_response, client_responded_at, notes,
      type_expedition, adresse_livraison, client_id, is_general, draft_cart,
      client:clients(first_name, last_name, address, city)
    `)
    .eq('client_token', token)
    .maybeSingle();

  if (error || !devis) return NextResponse.json({ error: 'Devis introuvable' }, { status: 404 });

  // Fetch enough products to build category list (with images) — only active, priced, in-stock
  // All non-inactive products to build the category list — no price or stock filter
  const { data: catProducts } = await supabase
    .from('products')
    .select('category, image_url')
    .or('product_status.neq.inactive,product_status.is.null')
    .not('category', 'is', null)
    .order('category, name')
    .limit(5000);

  // Build category list: name, count, up to 4 representative images
  const catMap = new Map<string, { count: number; images: string[] }>();
  for (const p of catProducts ?? []) {
    if (!p.category) continue;
    const entry = catMap.get(p.category) ?? { count: 0, images: [] };
    entry.count++;
    if (p.image_url && entry.images.length < 4) entry.images.push(p.image_url);
    catMap.set(p.category, entry);
  }
  const categories = Array.from(catMap.entries())
    .map(([name, { count, images }]) => ({ name, count, images }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  if (devis.is_general && devis.client_id) {
    const { data: copies } = await supabase
      .from('devis_pro')
      .select('id, numero, statut, client_token, items, discount_pct, credit, total_ttc, client_pays, paye_total, client_response, type_expedition, adresse_livraison, created_at, notes')
      .eq('client_id', devis.client_id)
      .eq('is_general', false)
      .neq('statut', 'brouillon')
      .order('created_at', { ascending: false })
      .limit(24);
    const allCopies = copies ?? [];
    const activeCopy = allCopies.find(c => !['livre', 'annule'].includes(c.statut)) ?? null;
    const history = allCopies.filter(c => ['livre', 'annule'].includes(c.statut));
    return NextResponse.json({ devis, categories, activeCopy, history });
  }

  return NextResponse.json({ devis, categories });
}

// Helper: generate a unique DEV-YYMM-RAND5 numero
async function generateNumero(supabase: ReturnType<typeof createAdminClient>): Promise<string> {
  const now = new Date();
  const yy = now.getFullYear().toString().slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  for (let attempt = 0; attempt < 5; attempt++) {
    const rand = Math.floor(Math.random() * 90000) + 10000;
    const candidate = `DEV-${yy}${mm}-${rand}`;
    const { count } = await supabase.from('devis_pro').select('id', { count: 'exact', head: true }).eq('numero', candidate);
    if (!count) return candidate;
  }
  return `DEV-${yy}${mm}-${Math.floor(Math.random() * 90000) + 10000}`;
}

// When client submits via the Général's permanent link:
// — creates a copy devis with the client's chosen items
// — notifies admin on the COPY
// — the Général itself is never touched
async function handleGeneralSubmit(
  supabase: ReturnType<typeof createAdminClient>,
  general: any,
  body: any,
): Promise<Response> {
  const { randomBytes } = await import('crypto');
  const response: 'accepted' | 'modified' = body.response ?? 'modified';
  const submittedItems: any[] = Array.isArray(body.items) ? body.items : general.items ?? [];
  const discountPct = Number(general.discount_pct) || 0;
  const now = new Date();
  const monthLabel = now.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

  // Calculate totals from submitted items
  const bonusItems = submittedItems.filter((i: any) => i.isBonus);
  const baseItems = submittedItems.filter((i: any) => !i.isBonus);
  const baseCatalogTotal = baseItems.reduce((s: number, i: any) => s + Number(i.price || 0) * Number(i.qty || 1), 0);
  const rawBase = baseItems.reduce((s: number, i: any) => {
    const d = Number(i.discountPct ?? 0);
    return s + (Number(i.price) || 0) * (1 - d / 100) * (Number(i.qty) || 1);
  }, 0);
  const afterDiscount = Math.round(rawBase * (1 - discountPct / 100) * 100) / 100;
  const TIERS = [
    { min: 150, bonus: 15 }, { min: 200, bonus: 25 }, { min: 300, bonus: 40 },
    { min: 400, bonus: 55 }, { min: 500, bonus: 70 }, { min: 600, bonus: 85 },
    { min: 750, bonus: 110 }, { min: 1000, bonus: 150 }, { min: 1250, bonus: 190 },
    { min: 1500, bonus: 225 }, { min: 2000, bonus: 290 }, { min: 2500, bonus: 350 },
  ];
  let newCredit = 0;
  for (const t of TIERS) { if (baseCatalogTotal >= t.min) newCredit = t.bonus; }
  const bonusTotal = bonusItems.reduce((s: number, i: any) => s + Number(i.price || 0) * Number(i.qty || 1), 0);
  const bonusOverflow = Math.max(0, bonusTotal - newCredit);
  const totalTtc = Math.round((afterDiscount + bonusTotal) * 100) / 100;
  const clientPays = Math.max(0, Math.round((afterDiscount + bonusOverflow) * 100) / 100);

  const newToken = randomBytes(20).toString('hex');
  const numero = await generateNumero(supabase);

  const copyPatch: Record<string, any> = {
    statut: response === 'accepted' ? 'client_valide' : 'client_modifie',
    client_response: response,
    client_responded_at: now.toISOString(),
    sent_at: now.toISOString(),
    items: submittedItems,
    notes: `Commande du mois de ${monthLabel} (depuis Général ${general.numero ?? ''})`.trim(),
    is_general: false,
  };
  if (body.delivery_mode === 'livraison' || body.delivery_mode === 'retrait') {
    copyPatch.type_expedition = body.delivery_mode;
    copyPatch.adresse_livraison = body.delivery_mode === 'livraison' ? (body.delivery_address ?? null) : null;
  }
  if (body.delivery_mode === 'livraison' && general.client_id) {
    const clientUpdate: Record<string, string> = {};
    if (body.delivery_street) clientUpdate.address = body.delivery_street;
    if (body.delivery_city_postal) clientUpdate.city = body.delivery_city_postal;
    if (Object.keys(clientUpdate).length > 0) {
      supabase.from('clients').update(clientUpdate).eq('id', general.client_id).then(() => {});
    }
  }

  const { data: copy, error: copyErr } = await supabase.from('devis_pro').insert({
    client_id: general.client_id,
    client_token: newToken,
    numero,
    discount_pct: discountPct,
    credit: newCredit,
    total_ttc: totalTtc,
    client_pays: clientPays,
    free_shipping: general.free_shipping ?? false,
    ...copyPatch,
  }).select('id, numero, client_pays').single();

  if (copyErr || !copy) {
    console.error('[by-token general] copy insert error:', copyErr?.message);
    return NextResponse.json({ error: 'Impossible de créer votre commande. Réessayez.' }, { status: 500 });
  }

  // Clear draft on the Général now that order is placed
  supabase.from('devis_pro').update({ draft_cart: null }).eq('id', general.id).then(() => {});

  // Stop A/B relance sequences — client has just placed their order
  if (general.client_id) stopABSequences(supabase, general.client_id);

  // Push notification to admin
  try {
    if (process.env.VAPID_PRIVATE_KEY && process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_SUBJECT) {
      const webpush = (await import('web-push')).default;
      webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
      const { data: adminSubs } = await supabase.from('push_subscriptions').select('endpoint, p256dh, auth').eq('is_admin', true);
      const clientObj = Array.isArray(general.client) ? general.client[0] : general.client;
      const clientName = `${clientObj?.first_name ?? ''} ${clientObj?.last_name ?? ''}`.trim() || 'Une cliente';
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://lmdecaisse.com';
      const payload = JSON.stringify({
        title: `🛒 Commande express — ${clientName}`,
        body: `${copy.numero} · ${(copy.client_pays ?? 0).toFixed(2)} €`,
        url: `${siteUrl}/devis-pro`,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
      });
      for (const sub of adminSubs ?? []) {
        try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload); }
        catch { await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); }
      }
    }
  } catch (e: any) { console.warn('[by-token general] push failed:', e.message); }

  return NextResponse.json({ ok: true, is_general: true, copy_numero: copy.numero });
}

// PATCH /api/devis/by-token/[token] — client submits their response
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const supabase = createAdminClient();

  const { data: devis } = await supabase
    .from('devis_pro')
    .select('id, numero, statut, discount_pct, credit, client_pays, client_response, client_id, is_general, client:clients(first_name, last_name)')
    .eq('client_token', token)
    .maybeSingle();

  if (!devis) return NextResponse.json({ error: 'Devis introuvable' }, { status: 404 });

  // ── Save draft (no submit — just persist current cart) ──────────────────────
  if (body.action === 'save_draft') {
    const { error } = await supabase
      .from('devis_pro')
      .update({ draft_cart: body.items ?? null, updated_at: new Date().toISOString() })
      .eq('id', devis.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  // ── GÉNÉRAL flow: create a copy instead of modifying the template ──────────
  if ((devis as any).is_general) {
    return handleGeneralSubmit(supabase, devis, body);
  }

  // Already responded — idempotent, return OK
  if ((devis as any).client_response) return NextResponse.json({ ok: true });

  // Devis closed — friendly message
  if (['livre', 'annule'].includes(devis.statut)) {
    return NextResponse.json({ error: 'Ce devis a déjà été traité. Contactez-nous si vous avez une question.' }, { status: 400 });
  }

  const response: 'accepted' | 'modified' = body.response;
  if (response !== 'accepted' && response !== 'modified') {
    return NextResponse.json({ error: 'Réponse invalide' }, { status: 400 });
  }
  const newStatut = response === 'accepted' ? 'client_valide' : 'client_modifie';

  const patch: Record<string, any> = {
    client_response: response,
    client_responded_at: new Date().toISOString(),
    statut: newStatut,
    updated_at: new Date().toISOString(),
  };

  // Save delivery choice regardless of response type
  if (body.delivery_mode === 'livraison' || body.delivery_mode === 'retrait') {
    patch.type_expedition = body.delivery_mode;
    patch.adresse_livraison = body.delivery_mode === 'livraison' ? (body.delivery_address ?? null) : null;
  }

  // Persist structured delivery address to client record so future devis pre-fill it
  const clientId = (devis as any).client_id;
  if (body.delivery_mode === 'livraison' && clientId) {
    const clientUpdate: Record<string, string> = {};
    if (body.delivery_street) clientUpdate.address = body.delivery_street;
    if (body.delivery_city_postal) clientUpdate.city = body.delivery_city_postal;
    if (Object.keys(clientUpdate).length > 0) {
      supabase.from('clients').update(clientUpdate).eq('id', clientId).then(() => {});
    }
  }

  if (response === 'modified' && Array.isArray(body.items)) {
    const items = body.items;
    patch.items = items;
    const discountPct = Number((devis as any).discount_pct) || 0;

    const bonusItems = items.filter((i: any) => i.isBonus);
    const baseItems = items.filter((i: any) => !i.isBonus);

    // Budget Pro tier is based on catalog prices (before discounts) — consistent with ProDevisPanel
    const baseCatalogTotal = baseItems.reduce((s: number, i: any) => {
      return s + Number(i.price || 0) * Number(i.qty || 1);
    }, 0);

    // After-discount base (item discounts + global discount)
    const rawBase = baseItems.reduce((s: number, i: any) => {
      const itemDiscount = Number(i.discountPct ?? 0);
      return s + (Number(i.price) || 0) * (1 - itemDiscount / 100) * (Number(i.qty) || 1);
    }, 0);
    const afterDiscount = Math.round(rawBase * (1 - discountPct / 100) * 100) / 100;

    // Budget Pro credit recalculated from catalog prices
    const TIERS = [
      { min: 150, bonus: 15 }, { min: 200, bonus: 25 }, { min: 300, bonus: 40 },
      { min: 400, bonus: 55 }, { min: 500, bonus: 70 }, { min: 600, bonus: 85 },
      { min: 750, bonus: 110 }, { min: 1000, bonus: 150 }, { min: 1250, bonus: 190 },
      { min: 1500, bonus: 225 }, { min: 2000, bonus: 290 }, { min: 2500, bonus: 350 },
    ];
    let newCredit = 0;
    for (const t of TIERS) { if (baseCatalogTotal >= t.min) newCredit = t.bonus; }

    // Bonus items: total value and overflow beyond the credit
    const bonusTotal = bonusItems.reduce((s: number, i: any) => s + Number(i.price || 0) * Number(i.qty || 1), 0);
    const bonusOverflow = Math.max(0, bonusTotal - newCredit);

    patch.total_ttc = Math.round((afterDiscount + bonusTotal) * 100) / 100;
    patch.client_pays = Math.max(0, Math.round((afterDiscount + bonusOverflow) * 100) / 100);
    patch.credit = newCredit;
  }

  const { error } = await supabase.from('devis_pro').update(patch).eq('id', devis.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Clear draft now that client has submitted
  supabase.from('devis_pro').update({ draft_cart: null }).eq('id', devis.id).then(() => {});

  // Stop A/B relance sequences — client has validated
  if (clientId) stopABSequences(supabase, clientId);

  // ── Push notification to admin ─────────────────────────────────────────────
  try {
    if (process.env.VAPID_PRIVATE_KEY && process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_SUBJECT) {
      const webpush = (await import('web-push')).default;
      webpush.setVapidDetails(
        process.env.VAPID_SUBJECT,
        process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
      );

      const { data: adminSubs } = await supabase
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth')
        .eq('is_admin', true);

      const clientName = (() => {
        const c = (devis as any).client;
        if (!c) return 'Une cliente';
        const obj = Array.isArray(c) ? c[0] : c;
        const f = (obj?.first_name ?? '').trim();
        const l = (obj?.last_name ?? '').trim();
        const first = (f && !/^\d+$/.test(f)) ? f : '';
        return `${first} ${l}`.trim() || 'Une cliente';
      })();

      const responseLabel = response === 'accepted' ? 'a accepté' : 'a modifié';
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://lmdecaisse.com';

      const payload = JSON.stringify({
        title: `📬 ${clientName} ${responseLabel} son devis`,
        body: `Devis ${(devis as any).numero ?? ''} — ${(patch.client_pays ?? (devis as any).client_pays ?? 0).toFixed(2)} €`,
        url: `${siteUrl}/devis-pro`,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
      });

      for (const sub of adminSubs ?? []) {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload
          );
        } catch {
          await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        }
      }
    }
  } catch (pushErr: any) {
    console.warn('[devis/by-token] push notification failed (non-blocking):', pushErr.message);
  }

  return NextResponse.json({ ok: true });
}
