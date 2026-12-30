import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

// Martinique = UTC-4, pas d'heure d'été (DST)
const MTQ_OFFSET = '-04:00';

/** Retourne la date du jour en heure Martinique (YYYY-MM-DD). */
function todayDate(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Martinique' });
}

/** Début de journée en heure Martinique → timestamp ISO avec offset. */
function dayStart(date: string): string { return `${date}T00:00:00${MTQ_OFFSET}`; }

/** Fin de journée en heure Martinique → timestamp ISO avec offset. */
function dayEnd(date: string): string { return `${date}T23:59:59${MTQ_OFFSET}`; }

/**
 * Calcule la portion espèces reçue d'une vente selon son mode de paiement.
 * - "Espèces" / "cash" → montant total
 * - "Mixte|CB|cash"    → uniquement la partie cash (3e segment)
 * - "Mixte" / "mixed"  → montant total (tout en espèces)
 * - Autres             → 0
 */
function cashPortionOfReceipt(paymentMethod: string, totalAmount: number): number {
  const pm = String(paymentMethod ?? '').trim().toLowerCase();
  // Pure cash or Espèces|given|change format — case-insensitive
  if (pm === 'espèces' || pm === 'especes' || pm === 'cash' || pm.startsWith('espèces|') || pm.startsWith('especes|')) return totalAmount;
  // Full mixed (all cash) — case-insensitive
  if (pm === 'mixte' || pm === 'mixed') return totalAmount;
  // Split mixed: Mixte|<montant_cb>|<montant_cash> (original stored as mixed case)
  if (pm.startsWith('mixte|')) {
    const parts = String(paymentMethod ?? '').trim().split('|');
    return parseFloat(parts[2] ?? '0') || 0;
  }
  return 0;
}

// ─── GET /api/caisse/sessions?date=YYYY-MM-DD ─────────────────────────────────
// Returns the open session for the date, with correct cash_in_today
export async function GET(req: NextRequest) {
  const date = new URL(req.url).searchParams.get('date') ?? todayDate();
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('caisse_sessions')
    .select('*')
    .eq('date', date)
    .eq('statut', 'ouverte')
    .maybeSingle();

  if (error) {
    if (error.code === '42P01') return NextResponse.json(null);
    console.error('[api/caisse/sessions GET]', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!data) {
    // Session not yet open — return suggested fond from last closed session
    const { data: last } = await supabase
      .from('caisse_sessions')
      .select('fond_demain, date')
      .eq('statut', 'cloturee')
      .not('fond_demain', 'is', null)
      .order('date', { ascending: false })
      .limit(1)
      .maybeSingle();
    return NextResponse.json({ suggested_fond: last?.fond_demain ?? null, suggested_from_date: last?.date ?? null });
  }

  // Fetch ALL real (non-demo) receipts of the day
  // Use 'or' filter so null is_demo also passes (not yet set = real sale)
  const { data: allReceipts } = await supabase
    .from('receipts')
    .select('total_amount, payment_method')
    .gte('created_at', dayStart(date))
    .lte('created_at', dayEnd(date))
    .eq('status', 'completed')
    .or('is_demo.is.null,is_demo.eq.false');

  const cashIn = (allReceipts ?? []).reduce((sum, r) => {
    const amount = parseFloat(String(r.total_amount ?? 0));
    return sum + cashPortionOfReceipt(r.payment_method, amount);
  }, 0);

  // Subtract cash expenses paid from the drawer
  const { data: cashExpenses } = await supabase
    .from('daily_expenses')
    .select('amount')
    .eq('expense_date', date)
    .in('payment_method', ['cash', 'Espèces']);

  const cashOut = (cashExpenses ?? []).reduce(
    (sum, e) => sum + parseFloat(String(e.amount ?? 0)),
    0
  );

  return NextResponse.json({
    ...data,
    cash_in_today: cashIn,
    cash_expenses_today: cashOut,
  });
}

// ─── POST /api/caisse/sessions — open session ─────────────────────────────────
export async function POST(req: NextRequest) {
  let body: { fond_ouverture: number; fond_detail?: Record<string, number>; caissier_name?: string };
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const supabase = createAdminClient();
  const date = todayDate();

  const { data: existing } = await supabase
    .from('caisse_sessions')
    .select('id')
    .eq('date', date)
    .eq('statut', 'ouverte')
    .maybeSingle();

  if (existing) return NextResponse.json(existing);

  // Fetch fond_demain from last closed session to include in response for validation
  const { data: lastSession } = await supabase
    .from('caisse_sessions')
    .select('fond_demain')
    .eq('statut', 'cloturee')
    .not('fond_demain', 'is', null)
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle();
  const suggestedFond = lastSession?.fond_demain ?? null;

  const { data, error } = await supabase
    .from('caisse_sessions')
    .insert({
      date,
      caissier_name: body.caissier_name ?? 'Caisse',
      fond_ouverture: body.fond_ouverture,
      fond_detail_ouverture: body.fond_detail ?? null,
      statut: 'ouverte',
    })
    .select()
    .single();

  if (error) {
    console.error('[api/caisse/sessions POST]', error);
    return NextResponse.json({ error: error.message, code: error.code }, { status: 500 });
  }

  return NextResponse.json({ ...data, suggested_fond: suggestedFond }, { status: 201 });
}

// ─── PATCH /api/caisse/sessions — close session ───────────────────────────────
export async function PATCH(req: NextRequest) {
  let body: {
    date?: string;
    fond_compte: number;
    fond_theorique: number;
    fond_demain: number;
    montant_a_deposer: number;
  };
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const supabase = createAdminClient();
  const date = body.date ?? todayDate();

  // Retrieve session to get fond_ouverture
  const { data: session } = await supabase
    .from('caisse_sessions')
    .select('fond_ouverture')
    .eq('date', date)
    .eq('statut', 'ouverte')
    .maybeSingle();

  // Recompute fond_theorique server-side for reliability
  let fondTheorique = body.fond_theorique;
  if (session?.fond_ouverture != null) {
    const { data: allReceipts } = await supabase
      .from('receipts')
      .select('total_amount, payment_method')
      .gte('created_at', dayStart(date))
      .lte('created_at', dayEnd(date))
      .eq('status', 'completed')
      .or('is_demo.is.null,is_demo.eq.false');

    const cashIn = (allReceipts ?? []).reduce((sum, r) => {
      const amount = parseFloat(String(r.total_amount ?? 0));
      return sum + cashPortionOfReceipt(r.payment_method, amount);
    }, 0);

    const { data: cashExpenses } = await supabase
      .from('daily_expenses')
      .select('amount')
      .eq('expense_date', date)
      .in('payment_method', ['cash', 'Espèces']);

    const cashOut = (cashExpenses ?? []).reduce(
      (sum, e) => sum + parseFloat(String(e.amount ?? 0)),
      0
    );

    fondTheorique = session.fond_ouverture + cashIn - cashOut;
  }

  const ecart = body.fond_compte - fondTheorique;

  const { data, error } = await supabase
    .from('caisse_sessions')
    .update({
      heure_cloture: new Date().toISOString(),
      fond_compte: body.fond_compte,
      fond_theorique: fondTheorique,
      ecart,
      fond_demain: body.fond_demain,
      montant_a_deposer: body.montant_a_deposer,
      statut: 'cloturee',
      updated_at: new Date().toISOString(),
    })
    .eq('date', date)
    .eq('statut', 'ouverte')
    .select()
    .single();

  if (error) {
    console.error('[api/caisse/sessions PATCH]', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}
