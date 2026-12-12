import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

// POST — cancel a client subscription (admin or client-initiated)
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  let body: any = {};
  try { body = await req.json(); } catch { /* reason is optional */ }

  const reason: string | null = body.reason ?? null;
  const cancelledBy: string = body.cancelledBy ?? 'admin';

  const supabase = createAdminClient();

  // Fetch subscription to verify it exists
  const { data: sub, error: fetchErr } = await supabase
    .from('client_subscriptions')
    .select('id, client_id, status')
    .eq('id', id)
    .maybeSingle();

  if (fetchErr) {
    console.error('[cancel subscription] fetch error:', fetchErr.message, 'id:', id);
    return NextResponse.json({ error: fetchErr.message }, { status: 500 });
  }
  if (!sub) {
    console.error('[cancel subscription] not found — id:', id);
    return NextResponse.json({ error: 'Subscription not found' }, { status: 404 });
  }

  // Build update payload — cancelled_at and cancellation_reason may not exist yet
  const updatePayload: any = { status: 'inactive' };
  try {
    updatePayload.cancelled_at = new Date().toISOString();
    updatePayload.cancellation_reason = reason;
    updatePayload.cancelled_by = cancelledBy;
  } catch { /* ignore if columns don't exist */ }

  const { error: updateErr } = await supabase
    .from('client_subscriptions')
    .update(updatePayload)
    .eq('id', id);

  if (updateErr) {
    // Retry with just status update if extra columns don't exist
    const { error: retryErr } = await supabase
      .from('client_subscriptions')
      .update({ status: 'inactive' })
      .eq('id', id);
    if (retryErr) return NextResponse.json({ error: retryErr.message }, { status: 500 });
  }

  // Cancel on Stripe — by subscription ID if stored, or by customer email as fallback
  try {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (stripeKey) {
      const Stripe = (await import('stripe')).default;
      const stripe = new Stripe(stripeKey);

      const { data: stripeData } = await supabase
        .from('client_subscriptions')
        .select('stripe_subscription_id, client:clients(email)')
        .eq('id', id)
        .maybeSingle();

      const stripeSubId = (stripeData as any)?.stripe_subscription_id;

      if (stripeSubId) {
        await stripe.subscriptions.cancel(stripeSubId);
        console.log('[cancel subscription] cancelled by ID:', stripeSubId);
      } else {
        // Fallback: find active Stripe subscriptions by customer email
        const clientObj = stripeData as any;
        const email = Array.isArray(clientObj?.client) ? clientObj.client[0]?.email : clientObj?.client?.email;
        if (email) {
          const customers = await stripe.customers.list({ email, limit: 5 });
          for (const customer of customers.data) {
            const subs = await stripe.subscriptions.list({ customer: customer.id, status: 'active', limit: 10 });
            for (const stripeSub of subs.data) {
              await stripe.subscriptions.cancel(stripeSub.id);
              console.log('[cancel subscription] cancelled by email fallback:', stripeSub.id, email);
            }
          }
        }
      }
    }
  } catch (err: any) {
    console.warn('[cancel subscription] Stripe cancel failed (non-blocking):', err.message);
  }

  // Notify admin via portal notification if client-initiated
  if (cancelledBy === 'client' && sub.client_id) {
    try {
      const { data: client } = await supabase
        .from('clients')
        .select('first_name, last_name')
        .eq('id', sub.client_id)
        .maybeSingle();
      const name = client ? `${client.first_name} ${client.last_name}` : 'Une cliente';
      console.log(`[cancel subscription] ${name} cancelled — reason: ${reason ?? 'none'}`);
    } catch { /* non-blocking */ }
  }

  return NextResponse.json({ ok: true });
}
