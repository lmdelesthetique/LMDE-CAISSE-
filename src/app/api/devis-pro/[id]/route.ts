import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncColorStocksToTotal } from '@/lib/utils/syncColorStock';

type Ctx = { params: Promise<{ id: string }> };

function generateTicketNumber(): string {
  const now = new Date();
  const yy = now.getFullYear().toString().slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(Math.random() * 9000) + 1000;
  return `TKT-${yy}${mm}${dd}-${rand}`;
}

// Decrements stock for all real items in a devis — idempotent via stock_movements_log
async function deductStockForDevis(supabase: ReturnType<typeof createAdminClient>, devisId: string) {
  const { data: devis } = await supabase
    .from('devis_pro')
    .select('id, numero, items')
    .eq('id', devisId)
    .single();
  if (!devis) return;

  const items: any[] = Array.isArray(devis.items) ? devis.items : [];
  const devisRef = devis.numero || devisId;

  const { data: alreadyDeducted } = await supabase
    .from('stock_movements_log')
    .select('id')
    .eq('source', 'devis_pro')
    .eq('reference', devisRef)
    .limit(1);
  if (alreadyDeducted?.length) return;

  for (const item of items) {
    const isCustom = String(item.id || '').startsWith('custom-');
    if (isCustom) continue;
    const productId = item.productId ?? item.id;
    if (!productId) continue;
    const qty = Number(item.qty) || 1;

    const { data: product } = await supabase
      .from('products')
      .select('id, name, stock')
      .eq('id', productId)
      .maybeSingle();
    if (!product) continue;

    let stockBefore = Number(product.stock) || 0;
    let stockAfter = Math.max(0, stockBefore - qty);

    // Optimistic locking: only update if stock hasn't changed since we read it
    let { data: updated } = await supabase
      .from('products')
      .update({ stock: stockAfter, updated_at: new Date().toISOString() })
      .eq('id', productId)
      .eq('stock', stockBefore)
      .select('id');

    if (!updated?.length) {
      // Concurrent modification — retry once with fresh read + optimistic lock
      const { data: fresh } = await supabase.from('products').select('id, name, stock').eq('id', productId).maybeSingle();
      if (!fresh) continue;
      stockBefore = Number(fresh.stock) || 0;
      stockAfter = Math.max(0, stockBefore - qty);
      const { data: retried, error: retryErr } = await supabase.from('products')
        .update({ stock: stockAfter, updated_at: new Date().toISOString() })
        .eq('id', productId)
        .eq('stock', stockBefore)
        .select('id');
      if (retryErr || !retried?.length) {
        console.error(`[devis-pro] stock update retry failed for ${fresh.name}:`, retryErr?.message ?? 'concurrent write');
        continue;
      }
    }

    if (stockAfter === 0) {
      await supabase.from('products')
        .update({ status: 'rupture', product_status: 'rupture' })
        .eq('id', productId)
        .neq('product_status', 'inactive');
    }
    await syncColorStocksToTotal(supabase, productId, stockAfter);

    await supabase.from('stock_movements_log').insert({
      product_id: productId,
      product_name: product.name,
      movement_type: 'sale',
      quantity_before: stockBefore,
      quantity_after: stockAfter,
      quantity_change: -qty,
      reason: `Vente devis ${devisRef}`,
      performed_by: 'Devis Pro',
      source: 'devis_pro',
      reference: devisRef,
      created_at: new Date().toISOString(),
    });
  }
  console.log('[devis-pro] stock deducted for devis', devisRef);
}

// Reverses stock deduction when a devis is cancelled after reaching pret
async function restoreStockForDevis(supabase: ReturnType<typeof createAdminClient>, devisId: string) {
  const { data: devis } = await supabase
    .from('devis_pro')
    .select('id, numero')
    .eq('id', devisId)
    .single();
  if (!devis) return;

  const devisRef = devis.numero || devisId;

  // Find the original deduction movements
  const { data: movements } = await supabase
    .from('stock_movements_log')
    .select('*')
    .eq('source', 'devis_pro')
    .eq('reference', devisRef);

  if (!movements?.length) return;

  // Idempotency: skip if stock was already restored for this devis
  const { data: alreadyRestored } = await supabase
    .from('stock_movements_log')
    .select('id')
    .eq('source', 'devis_pro_annule')
    .eq('reference', devisRef)
    .limit(1);
  if (alreadyRestored?.length) {
    console.log('[devis-pro] stock already restored for', devisRef);
    return;
  }

  for (const mv of movements) {
    const { data: product } = await supabase
      .from('products')
      .select('id, name, stock')
      .eq('id', mv.product_id)
      .maybeSingle();
    if (!product) continue;

    const stockBefore = Number(product.stock) || 0;
    const restoreQty = Math.abs(Number(mv.quantity_change));
    const stockAfter = stockBefore + restoreQty;

    await supabase.from('products')
      .update({ stock: stockAfter, updated_at: new Date().toISOString() })
      .eq('id', mv.product_id);

    // Re-activate if it was set to rupture by this deduction
    if (stockAfter > 0) {
      await supabase.from('products')
        .update({ status: 'active', product_status: 'active' })
        .eq('id', mv.product_id)
        .eq('product_status', 'rupture');
    }
    await syncColorStocksToTotal(supabase, mv.product_id, stockAfter);

    await supabase.from('stock_movements_log').insert({
      product_id: mv.product_id,
      product_name: mv.product_name || product.name,
      movement_type: 'return',
      quantity_before: stockBefore,
      quantity_after: stockAfter,
      quantity_change: restoreQty,
      reason: `Annulation devis ${devisRef}`,
      performed_by: 'Devis Pro',
      source: 'devis_pro_annule',
      reference: devisRef,
      created_at: new Date().toISOString(),
    });
  }
  console.log('[devis-pro] stock restored for cancelled devis', devisRef);
}

// Creates a receipt + decrements stock when a devis is delivered
async function createReceiptFromDevis(supabase: ReturnType<typeof createAdminClient>, devisId: string) {
  const { data: devis, error: fetchErr } = await supabase
    .from('devis_pro')
    .select(`*, client:clients(id, first_name, last_name, store_credit, total_spent)`)
    .eq('id', devisId)
    .maybeSingle();

  if (fetchErr || !devis) {
    console.error('[devis-pro receipt] fetch error:', fetchErr?.message);
    return;
  }

  // Idempotency for receipt only: if a receipt already exists, skip receipt creation
  // but ALWAYS call deductStockForDevis — it has its own idempotency via stock_movements_log
  if ((devis as any).receipt_id) {
    console.log('[devis-pro receipt] receipt already exists — skipping receipt creation, checking stock deduction');
    await deductStockForDevis(supabase, devisId);
    return;
  }

  const items: any[] = Array.isArray(devis.items) ? devis.items : [];
  const paiements: any[] = Array.isArray(devis.paiements) ? devis.paiements : [];

  const clientPays = Number(devis.client_pays) || Number(devis.total_ttc) || 0;
  const payeTotal = Number(devis.paye_total) || 0;
  const totalAmount = payeTotal > 0 ? Math.min(payeTotal, clientPays) : clientPays;
  const hasAmount = totalAmount > 0;

  // Avoir (store credit) used — must be deducted from client balance
  const avoirUsed = paiements
    .filter((p: any) => p.method === 'avoir')
    .reduce((s: number, p: any) => s + Number(p.amount || 0), 0);

  // Build payment_method in POS-compatible format for correct cash counting
  // POS cash format: 'especes' or 'Mixte|<autres_total>|<especes_total>'
  const especesTotal = paiements
    .filter((p: any) => p.method === 'especes')
    .reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
  const nonEspecesTotal = Math.max(0, totalAmount - especesTotal);

  let paymentMethod: string;
  if (especesTotal > 0 && nonEspecesTotal > 0) {
    paymentMethod = `Mixte|${nonEspecesTotal.toFixed(2)}|${especesTotal.toFixed(2)}`;
  } else if (especesTotal > 0) {
    paymentMethod = 'especes';
  } else {
    // Exclude 'avoir' from primary method — it's tracked separately in store_credit_used
    // e.g. {avoir: 30, CB: 70} → paymentMethod = 'CB', store_credit_used = 30
    const nonAvoirMethods = [...new Set(paiements.map((p: any) => p.method).filter((m: any) => m && m !== 'avoir'))];
    const m = nonAvoirMethods.length > 0 ? nonAvoirMethods[0] : (avoirUsed > 0 ? 'avoir' : 'virement');
    paymentMethod = m === 'carte' ? 'CB' : m === 'sumup' ? 'SumUp' : m === 'stripe' ? 'CB' : m === 'avoir' ? 'store_credit' : m === 'virement' ? 'transfer' : m === 'alma' ? 'Alma' : m;
  }

  const clientName = devis.client
    ? `${devis.client.first_name || ''} ${devis.client.last_name || ''}`.trim()
    : null;

  const receiptItems = items.map((item: any) => {
    const isCustom = String(item.id || '').startsWith('custom-');
    const p = Number(item.price ?? item.sellPrice ?? item.sell_price_ttc) || 0;
    const itemDisc = Number(item.discountPct ?? item.discount ?? 0);
    return {
      product_id: isCustom ? null : (item.productId ?? item.id),
      name: item.name || item.label || 'Article',
      sku: item.sku || '',
      price: p,
      qty: Number(item.qty) || 1,
      quantity: Number(item.qty) || 1,
      discount: itemDisc,
      discount_type: item.discountType || item.discount_type || 'percent',
      tva: Number(item.tva) || 0.085,
      is_free_price: false,
      image_url: item.imageUrl || item.image_url || null,
      total: Math.max(0, p * (1 - itemDisc / 100) * (Number(item.qty) || 1)),
    };
  });

  const totalTTC = totalAmount;
  const totalHT = Math.round((totalTTC / 1.085) * 100) / 100;
  const totalTVA = Math.round((totalTTC - totalHT) * 100) / 100;
  const discountPct = Number(devis.discount_pct) || 0;
  // Item-level discount savings (each item's discountPct applied to its price)
  const itemDiscountSavings = receiptItems.reduce((s: number, i: any) => {
    return s + i.price * (i.discount / 100) * i.qty;
  }, 0);
  // Global discount savings: total_ttc = afterDiscount + bonusTotal, so subtract bonus
  // before back-calculating the pre-discount base to avoid inflating savings
  const bonusItemsTotal = items.filter((i: any) => i.isBonus)
    .reduce((s: number, i: any) => s + Number(i.price ?? i.sellPrice ?? 0) * Number(i.qty || 1), 0);
  const afterDiscountBase = Math.max(0, Number(devis.total_ttc) - bonusItemsTotal);
  const globalDiscountSavings = discountPct > 0 && discountPct < 100
    ? Math.round(afterDiscountBase * discountPct / (100 - discountPct) * 100) / 100
    : 0;
  const discountAmount = Math.round((itemDiscountSavings + globalDiscountSavings) * 100) / 100;

  const ticketNumber = generateTicketNumber();

  const receiptInsert: any = {
    ticket_number: ticketNumber,
    items: receiptItems,
    items_count: receiptItems.length,
    subtotal_ht: totalHT,
    total_tva: totalTVA,
    total_amount: totalAmount,
    discount_amount: discountAmount,
    payment_method: paymentMethod,
    payment_type: 'sale',
    client_id: devis.client_id || null,
    client_name: clientName,
    cashier_name: 'Devis Pro',
    notes: `Devis ${devis.numero || devisId}`,
    status: 'completed',
  };
  if (avoirUsed > 0) receiptInsert.store_credit_used = avoirUsed;

  // Only create receipt when there's money involved
  let receipt: { id: string; ticket_number: string } | null = null;
  if (hasAmount) {
    const { data: receiptData, error: receiptErr } = await supabase
      .from('receipts')
      .insert(receiptInsert)
      .select('id, ticket_number')
      .single();

    if (receiptErr) {
      console.error('[devis-pro receipt] insert error:', receiptErr.message);
    } else {
      receipt = receiptData;
      console.log('[devis-pro receipt] created', receipt.ticket_number, 'for devis', devis.numero);
      // Atomic conditional update: only links receipt_id if still null — prevents duplicate linking on concurrent requests
      const { data: claimed } = await supabase
        .from('devis_pro')
        .update({ receipt_id: receipt.id })
        .eq('id', devisId)
        .is('receipt_id', null)
        .select('id')
        .maybeSingle();
      if (!claimed) {
        // A concurrent request already linked a receipt — delete this duplicate
        console.warn('[devis-pro receipt] concurrent duplicate detected — removing receipt', receipt.id);
        supabase.from('receipts').delete().eq('id', receipt.id).then(() => {});
        receipt = null;
      }
    }
  }

  // Decrement stock at livre — deductStockForDevis is idempotent via stock_movements_log
  await deductStockForDevis(supabase, devisId);

  if (devis.client_id) {
    const currentCredit = parseFloat(String(devis.client?.store_credit ?? 0));
    const currentSpent = parseFloat(String(devis.client?.total_spent ?? 0));
    const clientUpdates: any = { last_purchase_at: new Date().toISOString() };
    if (hasAmount) clientUpdates.total_spent = Math.round((currentSpent + totalAmount) * 100) / 100;
    if (avoirUsed > 0) clientUpdates.store_credit = Math.max(0, Math.round((currentCredit - avoirUsed) * 100) / 100);
    await supabase.from('clients').update(clientUpdates).eq('id', devis.client_id);
  }

  // If livraison: mark existing delivery as delivered, or create one for records
  if (devis.type_expedition === 'livraison' && devis.adresse_livraison) {
    const existingDeliveryId = (devis as any).delivery_id;
    if (existingDeliveryId) {
      await supabase.from('deliveries').update({
        status: 'delivered',
        delivered_at: new Date().toISOString(),
        ...(receipt ? { receipt_id: receipt.id } : {}),
      }).eq('id', existingDeliveryId);
    } else {
      // Create a delivered record (shortcut flow — was marked livre directly)
      await supabase.from('deliveries').insert({
        client_name: clientName,
        client_phone: devis.client?.phone || devis.client?.whatsapp || null,
        client_id: devis.client_id || null,
        delivery_address: devis.adresse_livraison,
        delivery_notes: devis.notes_preparation || null,
        products: items.filter((i: any) => !String(i.id || '').startsWith('custom-')).map((i: any) => ({
          name: i.name, qty: i.qty, sku: i.sku || '',
        })),
        total_amount: totalAmount,
        receipt_id: receipt?.id || null,
        status: 'delivered',
        delivered_at: new Date().toISOString(),
      });
    }
  }
}

// Creates a pending delivery when devis is ready for livraison
async function createLivraisonPending(supabase: ReturnType<typeof createAdminClient>, devisId: string) {
  const { data: devis } = await supabase
    .from('devis_pro')
    .select(`*, client:clients(id, first_name, last_name, phone, whatsapp)`)
    .eq('id', devisId)
    .single();

  if (!devis || devis.type_expedition !== 'livraison') return;

  // Check no delivery already exists for this devis
  const existingId = (devis as any).delivery_id;
  if (existingId) return;

  const items: any[] = Array.isArray(devis.items) ? devis.items : [];
  const clientName = devis.client
    ? `${devis.client.first_name || ''} ${devis.client.last_name || ''}`.trim()
    : null;
  const clientPhone = devis.client?.phone || devis.client?.whatsapp || null;

  const { data: delivery } = await supabase.from('deliveries').insert({
    client_name: clientName,
    client_phone: clientPhone,
    client_id: devis.client_id || null,
    delivery_address: devis.adresse_livraison,
    delivery_notes: devis.notes_preparation || null,
    products: items.filter((i: any) => !String(i.id || '').startsWith('custom-')).map((i: any) => ({
      name: i.name, qty: i.qty, sku: i.sku || '',
    })),
    total_amount: Number(devis.client_pays) || 0,
    status: 'pending',
  }).select('id').single();

  if (delivery?.id) {
    const { error: didErr } = await supabase.from('devis_pro').update({ delivery_id: delivery.id }).eq('id', devisId);
    if (didErr) console.error('[devis-pro livraison] delivery_id save failed:', didErr.message);
    else console.log('[devis-pro livraison] created pending delivery', delivery.id, 'for devis', devis.numero);
  }
}

// GET /api/devis-pro/[id]
export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('devis_pro')
    .select(`*, client:clients(id, firstName:first_name, lastName:last_name, phone, whatsapp, clientType:client_type, address, city, country), created_by:employees!created_by_employee_id(id, first_name, last_name, avatar_initials)`)
    .eq('id', id)
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ devis: data });
}

// PATCH /api/devis-pro/[id]
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const supabase = createAdminClient();

  const { data: current } = await supabase
    .from('devis_pro')
    .select('statut, type_expedition, adresse_livraison, delivery_id, client_id, paiements')
    .eq('id', id)
    .maybeSingle();

  // Guard: never change statut of an annulé devis (prevents stale UI from marking it livre)
  if (current?.statut === 'annule' && 'statut' in body && body.statut !== 'annule') {
    return NextResponse.json({ error: 'Ce devis est annulé — impossible de modifier le statut.' }, { status: 400 });
  }
  // Guard: never go from livre → active state
  if (current?.statut === 'livre' && 'statut' in body && body.statut !== 'livre') {
    return NextResponse.json({ error: 'Ce devis est déjà livré — impossible de revenir en arrière.' }, { status: 400 });
  }

  const allowed = [
    'items', 'discount_pct', 'credit', 'total_ttc', 'client_pays', 'free_shipping',
    'statut', 'type_expedition', 'adresse_livraison', 'notes', 'notes_preparation',
    'pdf_url', 'paiements', 'paye_total', 'delivery_id',
    'sent_at', 'validated_at', 'ready_at', 'delivered_at',
    'date_reassort', 'relance_auto_sent_at',
    'created_by_employee_id',
    'badge',
    'is_general',
  ];

  const patch: Record<string, any> = { updated_at: new Date().toISOString() };
  for (const key of allowed) {
    if (key in body) patch[key] = body[key];
  }

  // Compute avoir delta — used for validation AND post-update re-credit
  let toReCredit = 0;
  let avoirAdded = 0;
  if ('paiements' in body && current?.client_id) {
    const oldPaiements: any[] = Array.isArray(current.paiements) ? current.paiements : [];
    const newPaiements: any[] = Array.isArray(body.paiements) ? body.paiements : [];
    const oldAvoir = oldPaiements.filter((p: any) => p.method === 'avoir').reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
    const newAvoir = newPaiements.filter((p: any) => p.method === 'avoir').reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
    toReCredit = oldAvoir - newAvoir;
    avoirAdded = newAvoir - oldAvoir;

    // Validate: total avoir in devis must not exceed client's available store_credit
    if (avoirAdded > 0.005) {
      const { data: cl } = await supabase.from('clients').select('store_credit').eq('id', current.client_id).maybeSingle();
      if (cl && newAvoir > Number(cl.store_credit) + 0.01) {
        return NextResponse.json({ error: `Avoir insuffisant : ${Number(cl.store_credit).toFixed(2)} € disponible, ${newAvoir.toFixed(2)} € demandé.` }, { status: 400 });
      }
    }
  }

  const { data, error } = await supabase.from('devis_pro').update(patch).eq('id', id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Re-credit avoir only after devis update confirmed, and only if NOT already livre
  // (at livre time, createReceiptFromDevis deducts avoir — re-crediting after would double-credit)
  if (toReCredit > 0.005 && current?.client_id && current.statut !== 'livre') {
    const { data: cl } = await supabase.from('clients').select('store_credit').eq('id', current.client_id).maybeSingle();
    if (cl) {
      const newCredit = Math.round((Number(cl.store_credit) + toReCredit) * 100) / 100;
      const { error: creditErr } = await supabase.from('clients').update({ store_credit: newCredit }).eq('id', current.client_id);
      if (creditErr) console.error('[devis-pro] avoir re-credit failed:', creditErr.message);
    }
  }

  const wasAlreadyLivre = current?.statut === 'livre';
  const becomesLivre = body.statut === 'livre';
  if (!wasAlreadyLivre && becomesLivre) {
    try {
      await createReceiptFromDevis(supabase, id);
    } catch (e) {
      console.error('[devis-pro receipt] unexpected error:', e);
    }
    // Refetch to include receipt_id written by createReceiptFromDevis
    const { data: refreshed } = await supabase
      .from('devis_pro')
      .select(`*, client:clients(id, firstName:first_name, lastName:last_name, phone, whatsapp, clientType:client_type, address, city, country), created_by:employees!created_by_employee_id(id, first_name, last_name, avatar_initials)`)
      .eq('id', id)
      .single();
    return NextResponse.json({ devis: refreshed ?? data });
  }

  const wasAlreadyPret = current?.statut === 'pret';
  const becomesPret = body.statut === 'pret';
  const typeExp = body.type_expedition ?? current?.type_expedition;
  const newAddr = body.adresse_livraison ?? current?.adresse_livraison;
  const hasNoDelivery = !current?.delivery_id;
  // Create pending delivery when status becomes 'pret' OR when the livraison address
  // is saved on a devis that is already 'pret' (address added after status was set)
  const isPretNowOrStaying = becomesPret || (wasAlreadyPret && !becomesLivre);
  if (typeExp === 'livraison' && isPretNowOrStaying && hasNoDelivery) {
    createLivraisonPending(supabase, id).catch((e) =>
      console.error('[devis-pro livraison] unexpected error:', e)
    );
  }

  // Stock is deducted at 'livre' only (inside createReceiptFromDevis above).
  // Restore stock if devis is cancelled before livre
  const becomesAnnule = body.statut === 'annule';
  const wasAlreadyAnnule = current?.statut === 'annule';
  if (!wasAlreadyAnnule && becomesAnnule) {
    try {
      await restoreStockForDevis(supabase, id);
    } catch (e) {
      console.error('[devis-pro] restore stock on annule error:', e);
    }
  }

  return NextResponse.json({ devis: data });
}

// DELETE /api/devis-pro/[id]
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const supabase = createAdminClient();

  const { data: existing } = await supabase
    .from('devis_pro')
    .select('statut')
    .eq('id', id)
    .maybeSingle();

  if (existing?.statut === 'livre') {
    return NextResponse.json({ error: 'Ce devis est livré — suppression impossible. Annulez-le si nécessaire.' }, { status: 400 });
  }

  const { error } = await supabase.from('devis_pro').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
