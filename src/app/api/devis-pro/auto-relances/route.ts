import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendWhatsApp, sendEmailNotification } from '@/lib/whatsappService';
import { normalizePhone } from '@/lib/utils/phoneUtils';
import { randomBytes } from 'crypto';

export const maxDuration = 60;

// Generate unique DEV-YYMM-RAND5 numero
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

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// GET — preview (default) or run relances (?send=1, called by Vercel cron)
export async function GET(req: NextRequest) {
  const send = req.nextUrl.searchParams.get('send') === '1';
  const supabase = createAdminClient();
  const today = new Date().toISOString().split('T')[0];
  const cutoff = new Date(Date.now() - 25 * 24 * 3600 * 1000).toISOString();

  if (!send) {
    // Preview only — count due relances (regular + généraux)
    const { data, error } = await supabase
      .from('devis_pro')
      .select('id, numero, date_reassort, relance_auto_sent_at, is_general, client:clients(first_name, last_name, phone, whatsapp)')
      .lte('date_reassort', today)
      .not('date_reassort', 'is', null)
      .or(`relance_auto_sent_at.is.null,relance_auto_sent_at.lt.${cutoff}`)
      .or('is_general.eq.true,statut.in.(envoye,brouillon)');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ due: data?.length ?? 0, devis: data ?? [] });
  }

  // ?send=1 — actually run (called by Vercel cron daily at 9h UTC)
  const syntheticReq = new Request(req.url, { method: 'POST', headers: req.headers });
  return POST(new NextRequest(syntheticReq));
}

// POST — run relances (called by cron or manually)
// Body (optional): { devisId: string } to send for a single devis regardless of date
export async function POST(req: NextRequest) {
  const supabase = createAdminClient();
  const today = new Date().toISOString().split('T')[0];
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://lmdecaisse.com';

  let forceDevisId: string | null = null;
  try {
    const body = await req.json().catch(() => ({}));
    forceDevisId = body?.devisId ?? null;
  } catch { /* no body */ }

  let query = supabase
    .from('devis_pro')
    .select(`
      id, numero, date_reassort, items, client_token, created_at,
      is_general, client_id, discount_pct, credit, total_ttc, client_pays,
      free_shipping, type_expedition, badge, created_by_employee_id,
      client:clients(id, first_name, last_name, phone, whatsapp, email)
    `);

  if (forceDevisId) {
    // Force send for a specific devis (manual from dashboard) — allow any non-annulé
    query = query.eq('id', forceDevisId).not('statut', 'eq', 'annule');
  } else {
    // Auto: standard devis (envoye/brouillon) + Généraux (always eligible when date due)
    query = query
      .lte('date_reassort', today)
      .not('date_reassort', 'is', null)
      .or(`relance_auto_sent_at.is.null,relance_auto_sent_at.lt.${new Date(Date.now() - 25 * 24 * 3600 * 1000).toISOString()}`)
      .or('is_general.eq.true,statut.in.(envoye,brouillon)');
  }

  const { data: dueDevis, error } = await query;

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!dueDevis?.length) return NextResponse.json({ ok: true, sent: 0, message: 'Aucune relance à envoyer' });

  let sent = 0;
  let errors = 0;
  const results: { id: string; numero: string; status: 'sent' | 'no_phone' | 'error'; detail?: string }[] = [];

  for (const devis of dueDevis) {
    const client = devis.client as any;
    const phone = client?.whatsapp ?? client?.phone;
    const rawFirst = (client?.first_name as string | null)?.trim() ?? '';
    const rawLast = (client?.last_name as string | null)?.trim() ?? '';
    const firstName = (rawFirst && !/^\d+$/.test(rawFirst)) ? rawFirst : rawLast || 'Madame';

    const clientEmail = client?.email as string | undefined;

    if (!phone && !clientEmail) {
      results.push({ id: devis.id, numero: devis.numero ?? devis.id, status: 'no_phone' });
      errors++;
      continue;
    }

    const itemLines = (devis.items as any[])
      .filter(i => !i.isBonus)
      .slice(0, 8)
      .map((i: any) => `• ${i.name}${i.qty > 1 ? ` x${i.qty}` : ''}`)
      .join('\n');

    // ── GÉNÉRAL: create a copy, send copy link, advance date_reassort ──────────
    if ((devis as any).is_general) {
      const now = new Date();
      const monthLabel = now.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
      const copyToken = randomBytes(20).toString('hex');
      const copyNumero = await generateNumero(supabase);
      const { data: copy, error: copyErr } = await supabase.from('devis_pro').insert({
        client_id: (devis as any).client_id,
        client_token: copyToken,
        numero: copyNumero,
        statut: 'envoye',
        sent_at: now.toISOString(),
        items: devis.items,
        discount_pct: (devis as any).discount_pct ?? 0,
        credit: (devis as any).credit ?? 0,
        total_ttc: (devis as any).total_ttc ?? 0,
        client_pays: (devis as any).client_pays ?? 0,
        free_shipping: (devis as any).free_shipping ?? false,
        type_expedition: (devis as any).type_expedition ?? 'retrait',
        badge: (devis as any).badge ?? null,
        created_by_employee_id: (devis as any).created_by_employee_id ?? null,
        is_general: false,
        notes: `Commande du mois de ${monthLabel}`,
      }).select('id, numero').single();

      if (copyErr || !copy) {
        console.error('[auto-relances] général copy failed:', copyErr?.message, 'général id:', devis.id);
        results.push({ id: devis.id, numero: devis.numero ?? devis.id, status: 'error', detail: copyErr?.message ?? 'copy failed' });
        errors++;
        continue;
      }

      // Advance date_reassort by 1 month on the Général + mark relance sent
      const nextReassort = new Date(devis.date_reassort!);
      nextReassort.setMonth(nextReassort.getMonth() + 1);
      await supabase.from('devis_pro').update({
        relance_auto_sent_at: now.toISOString(),
        date_reassort: nextReassort.toISOString().split('T')[0],
      }).eq('id', devis.id);

      // Send using COPY token link
      const copyLink = `${siteUrl}/devis/${copyToken}`;
      const waMessage = `${firstName}, ta commande du mois est prête ! 🌸\n\n👉 Consulte et valide ta commande ici :\n${copyLink}\n\nRetire ce que tu ne veux pas ce mois-ci, et on s'occupe du reste 💅`;
      const emailSubject = `${firstName}, ta commande de ${monthLabel} est prête`;
      const emailHtml = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#fdf5f9;font-family:Georgia,serif">
<div style="max-width:580px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.07)">
<div style="background:#e91e8c;padding:24px 32px"><p style="margin:0;font-size:13px;font-weight:bold;color:#fff;letter-spacing:1px;text-transform:uppercase">Le Monde de l'Esthétique</p></div>
<div style="padding:32px">
<p style="font-size:15px;color:#444;line-height:1.8;margin:0 0 16px">Coucou ${firstName},</p>
<p style="font-size:15px;color:#444;line-height:1.8;margin:0 0 16px">Ta commande de ${monthLabel} est prête. Voici ce qu'on a prévu pour toi :</p>
<p style="font-size:14px;color:#666;line-height:2;margin:0 0 16px;white-space:pre-line">${itemLines}</p>
<p style="font-size:15px;color:#444;line-height:1.8;margin:0 0 24px">Retire ce dont tu n'as pas besoin ce mois-ci et confirme. On s'occupe du reste 💕</p>
<div style="text-align:center;margin:28px 0"><a href="${copyLink}" style="display:inline-block;background:#e91e8c;color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-size:15px;font-weight:bold">✅ Voir ma commande du mois →</a></div>
</div>
<div style="background:#fdf5f9;padding:16px 32px;text-align:center;border-top:1px solid #f0d6e8"><p style="font-size:11px;color:#aaa;margin:0">Christy — LMDE Martinique 🇲🇶</p></div>
</div></body></html>`;

      try {
        const [waResult, emailResult] = await Promise.all([
          phone ? sendWhatsApp({ to: normalizePhone(phone), message: waMessage, email: clientEmail }) : Promise.resolve({ ok: false, error: 'no_phone' } as { ok: boolean; error?: string }),
          clientEmail ? sendEmailNotification(clientEmail, firstName, emailSubject, waMessage, emailHtml) : Promise.resolve({ ok: false, error: 'no_email' } as { ok: boolean; error?: string }),
        ]);
        const anyOk = waResult.ok || emailResult.ok;
        if (anyOk) {
          results.push({ id: devis.id, numero: `${devis.numero ?? devis.id} → copie ${copy.numero}`, status: 'sent' });
          sent++;
        } else {
          const detail = [waResult.error, emailResult.error].filter(Boolean).join(' / ');
          results.push({ id: devis.id, numero: devis.numero ?? devis.id, status: 'error', detail });
          errors++;
        }
      } catch (e: any) {
        results.push({ id: devis.id, numero: devis.numero ?? devis.id, status: 'error', detail: e.message });
        errors++;
      }
      continue; // Skip regular relance logic
    }

    // Ensure the devis has a client_token — generate one if missing
    let token = devis.client_token as string | null;
    if (!token) {
      token = randomBytes(20).toString('hex');
      await supabase.from('devis_pro').update({ client_token: token }).eq('id', devis.id);
    }
    const devisLink = `${siteUrl}/devis/${token}`;

    // WhatsApp — message Séquence C J0 (personnel et chaleureux)
    const waMessage = `${firstName}, ta commande est prête ! Tu la récupères en boutique ou on te l'envoie ? Merci pour ta confiance, ça compte beaucoup pour moi.\n\n👉 Voir ta commande : ${devisLink}`;

    // Email — message Séquence C J-7 (fiche du mois prête)
    const reassortDate = devis.date_reassort ? new Date(devis.date_reassort).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }) : '';
    const emailBodyText = `Coucou ${firstName},

Ton mois est déjà préparé. Voici ce qu'on a prévu pour toi :
${itemLines}

La livraison est offerte dès 150 €.

Si quelque chose a changé dans ton mois (une nouvelle prestation, une cliente en plus, un produit en trop), dis-le-moi. Sinon, je prépare tout pour le ${reassortDate}.

C'est ça qui me fait plaisir dans ce métier : savoir que ton institut tourne sans que tu aies à y penser.

Christy`;

    const emailHtml = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#fdf5f9;font-family:Georgia,serif">
<div style="max-width:580px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.07)">
  <div style="background:#e91e8c;padding:24px 32px">
    <p style="margin:0;font-size:13px;font-weight:bold;color:#fff;letter-spacing:1px;text-transform:uppercase">Le Monde de l'Esthétique</p>
  </div>
  <div style="padding:32px">
    ${emailBodyText.split('\n\n').map(p =>
      `<p style="font-size:15px;color:#444;line-height:1.8;margin:0 0 16px">${p.replace(/\n/g, '<br/>')}</p>`
    ).join('')}
    <div style="text-align:center;margin:28px 0">
      <a href="${devisLink}" style="display:inline-block;background:#e91e8c;color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-size:15px;font-weight:bold">
        ✅ Voir ma commande →
      </a>
    </div>
  </div>
  <div style="background:#fdf5f9;padding:16px 32px;text-align:center;border-top:1px solid #f0d6e8">
    <p style="font-size:11px;color:#aaa;margin:0">Christy — LMDE Martinique 🇲🇶 · Pour se désabonner, répondre STOP.</p>
  </div>
</div>
</body>
</html>`;

    const emailSubject = `${firstName}, ta fiche du mois est prête`;

    try {
      // Send WhatsApp AND email in parallel
      const [waResult, emailResult] = await Promise.all([
        phone
          ? sendWhatsApp({ to: normalizePhone(phone), message: waMessage, email: clientEmail })
          : Promise.resolve({ ok: false, error: 'no_phone' } as { ok: boolean; error?: string }),
        clientEmail
          ? sendEmailNotification(clientEmail, firstName, emailSubject, waMessage, emailHtml)
          : Promise.resolve({ ok: false, error: 'no_email' } as { ok: boolean; error?: string }),
      ]);

      const anyOk = waResult.ok || emailResult.ok;

      if (anyOk) {
        await supabase.from('devis_pro')
          .update({ relance_auto_sent_at: new Date().toISOString() })
          .eq('id', devis.id);
        results.push({ id: devis.id, numero: devis.numero ?? devis.id, status: 'sent' });
        sent++;
      } else {
        const detail = [waResult.error, emailResult.error].filter(Boolean).join(' / ');
        results.push({ id: devis.id, numero: devis.numero ?? devis.id, status: 'error', detail });
        errors++;
      }
    } catch (e: any) {
      results.push({ id: devis.id, numero: devis.numero ?? devis.id, status: 'error', detail: e.message });
      errors++;
    }
  }

  console.log(`[devis-pro/auto-relances] sent=${sent} errors=${errors}`);
  return NextResponse.json({ ok: true, sent, errors, total: dueDevis.length, results });
}
