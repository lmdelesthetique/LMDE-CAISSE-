import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const maxDuration = 120;

// GET — preview: list all active Stripe subscriptions
// POST — execute: cancel every active Stripe subscription + mark DB inactive
export async function GET(_req: NextRequest) {
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return NextResponse.json({ error: 'STRIPE_SECRET_KEY manquant' }, { status: 500 });

  const Stripe = (await import('stripe')).default;
  const stripe = new Stripe(stripeKey);

  const active: any[] = [];
  let hasMore = true;
  let startingAfter: string | undefined;

  while (hasMore) {
    const page = await stripe.subscriptions.list({
      status: 'active',
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const sub of page.data) {
      active.push({
        id: sub.id,
        customer: sub.customer,
        email: (sub as any).customer_details?.email ?? null,
        created: new Date((sub as any).created * 1000).toISOString().substring(0, 10),
        current_period_end: new Date((sub as any).current_period_end * 1000).toISOString().substring(0, 10),
      });
    }
    hasMore = page.has_more;
    if (page.data.length > 0) startingAfter = page.data[page.data.length - 1].id;
  }

  return NextResponse.json({ total_active: active.length, subscriptions: active });
}

export async function POST(req: NextRequest) {
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return NextResponse.json({ error: 'STRIPE_SECRET_KEY manquant' }, { status: 500 });

  const body = await req.json().catch(() => ({}));
  if (body.confirm !== 'OUI_ANNULER_TOUT') {
    return NextResponse.json({ error: 'Confirmation requise : { "confirm": "OUI_ANNULER_TOUT" }' }, { status: 400 });
  }

  const supabase = createAdminClient();
  const Stripe = (await import('stripe')).default;
  const stripe = new Stripe(stripeKey);

  // 1. Fetch ALL active Stripe subscriptions
  const allActive: string[] = [];
  let hasMore = true;
  let startingAfter: string | undefined;

  while (hasMore) {
    const page = await stripe.subscriptions.list({
      status: 'active',
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const sub of page.data) allActive.push(sub.id);
    hasMore = page.has_more;
    if (page.data.length > 0) startingAfter = page.data[page.data.length - 1].id;
  }

  // Also fetch trialing
  hasMore = true;
  startingAfter = undefined;
  while (hasMore) {
    const page = await stripe.subscriptions.list({
      status: 'trialing',
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const sub of page.data) allActive.push(sub.id);
    hasMore = page.has_more;
    if (page.data.length > 0) startingAfter = page.data[page.data.length - 1].id;
  }

  // 2. Cancel every one on Stripe
  const cancelled: string[] = [];
  const errors: { id: string; error: string }[] = [];

  for (const stripeId of allActive) {
    try {
      await stripe.subscriptions.cancel(stripeId);
      cancelled.push(stripeId);
      console.log('[cancel-all-stripe] cancelled:', stripeId);
    } catch (err: any) {
      if (err.code === 'resource_missing') {
        cancelled.push(stripeId); // already gone
      } else {
        errors.push({ id: stripeId, error: err.message });
        console.error('[cancel-all-stripe] error:', stripeId, err.message);
      }
    }
  }

  // 3. Mark ALL client_subscriptions as inactive in DB
  const { error: dbErr } = await supabase
    .from('client_subscriptions')
    .update({ status: 'inactive', cancelled_at: new Date().toISOString(), cancellation_reason: 'cancel_all_admin' })
    .in('status', ['active', 'pending', 'suspended']);

  console.log('[cancel-all-stripe] DB update error:', dbErr?.message ?? 'none');

  return NextResponse.json({
    ok: true,
    stripe_cancelled: cancelled.length,
    stripe_errors: errors.length,
    db_error: dbErr?.message ?? null,
    error_details: errors,
  });
}
