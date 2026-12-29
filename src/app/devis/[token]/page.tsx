'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Image from 'next/image';

// ── Budget Pro tiers (same as ProDevisPanel) ──────────────────────────────────
const TIERS = [
  { min: 150, bonus: 15 }, { min: 200, bonus: 25 }, { min: 300, bonus: 40 },
  { min: 400, bonus: 55 }, { min: 500, bonus: 70 }, { min: 600, bonus: 85 },
  { min: 750, bonus: 110 }, { min: 1000, bonus: 150 }, { min: 1250, bonus: 190 },
  { min: 1500, bonus: 225 }, { min: 2000, bonus: 290 }, { min: 2500, bonus: 350 },
] as const;

function getNextTier(total: number) {
  for (const t of TIERS) { if (total < t.min) return t; }
  return null;
}

// ── Types ──────────────────────────────────────────────────────────────────────
interface Item {
  id: string;
  name: string;
  price: number;
  discountPct: number;
  qty: number;
  imageUrl?: string | null;
  isBonus: boolean;
  isCustom: boolean;
}

interface ColorVariant {
  id: string;
  color_name: string;
  color_hex: string | null;
  quantity: number;
}

interface CatalogProduct {
  id: string;
  name: string;
  ref: string;
  sell_price_ttc: number;
  image_url: string | null;
  stock: number;
  category?: string;
  colors?: ColorVariant[];
}

interface CatalogCategory {
  name: string;
  count: number;
  images: string[];
}

interface DevisData {
  id: string;
  numero: string;
  items: any[];
  discount_pct: number;
  credit: number;
  total_ttc: number;
  client_pays: number;
  paye_total: number;
  free_shipping: boolean;
  statut: string;
  client_response: string | null;
  notes: string | null;
  type_expedition: 'livraison' | 'retrait' | null;
  adresse_livraison: string | null;
  is_general: boolean;
  draft_cart?: any[] | null;
  client: { first_name: string; last_name: string } | null;
}

interface CopyDevis {
  id: string;
  numero: string;
  statut: string;
  client_token: string;
  items: any[];
  discount_pct: number;
  credit: number;
  total_ttc: number;
  client_pays: number;
  paye_total: number | null;
  client_response: string | null;
  type_expedition: string | null;
  adresse_livraison: string | null;
  created_at: string;
  notes: string | null;
}

function mapItems(raw: any[]): Item[] {
  return (raw ?? []).map((i: any) => ({
    id: i.id || i.productId || String(Math.random()),
    name: i.name || i.label || 'Article',
    price: Number(i.price ?? i.sell_price_ttc ?? i.sellPrice ?? 0),
    discountPct: Number(i.discountPct ?? 0),
    qty: Number(i.qty) || 1,
    imageUrl: i.imageUrl || i.image_url || null,
    isBonus: Boolean(i.isBonus),
    isCustom: Boolean(i.isCustom) || String(i.id || '').startsWith('custom-'),
  }));
}

// ── Component ─────────────────────────────────────────────────────────────────
export default function DevisClientPage() {
  const params = useParams();
  const token = params?.token as string;

  const [devis, setDevis] = useState<DevisData | null>(null);
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [categoryProducts, setCategoryProducts] = useState<CatalogProduct[]>([]);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [searchResults, setSearchResults] = useState<CatalogProduct[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [originalItems, setOriginalItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [expressCopyNumero, setExpressCopyNumero] = useState<string | null>(null);
  const [searchQ, setSearchQ] = useState('');
  const [showCatalog, setShowCatalog] = useState(false);
  const [catalogView, setCatalogView] = useState<'categories' | 'products'>('categories');
  const [pendingProduct, setPendingProduct] = useState<CatalogProduct | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [deliveryMode, setDeliveryMode] = useState<'retrait' | 'livraison'>('retrait');
  const [deliveryStreet, setDeliveryStreet] = useState('');
  const [deliveryCityPostal, setDeliveryCityPostal] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [activeCopy, setActiveCopy] = useState<CopyDevis | null>(null);
  const [copyHistory, setCopyHistory] = useState<CopyDevis[]>([]);
  const [submitToken, setSubmitToken] = useState<string | null>(null);
  const [copySubmittedBanner, setCopySubmittedBanner] = useState<string | null>(null);

  const lsKey = `devis-draft-${token}`;

  useEffect(() => {
    if (!token) return;
    fetch(`/api/devis/by-token/${token}`)
      .then(r => r.json())
      .then(data => {
        if (data.error) { setErr(data.error); return; }
        setDevis(data.devis);
        setCategories(data.categories ?? []);
        if (data.activeCopy) setActiveCopy(data.activeCopy);
        if (data.history) setCopyHistory(data.history ?? []);

        const mapped = mapItems(data.devis.items ?? []);
        const copy = data.activeCopy as CopyDevis | null;
        const isInteractive = !!(copy && copy.statut === 'envoye' && !copy.client_response);

        if (isInteractive && copy) {
          // Active devis sent by admin — load copy items for client to review/modify
          const copyMapped = mapItems(copy.items ?? []);
          setItems(copyMapped);
          setOriginalItems(copyMapped);
          setSubmitToken(copy.client_token);
          if (copy.type_expedition) setDeliveryMode(copy.type_expedition as 'retrait' | 'livraison');
          if (copy.adresse_livraison) {
            const lines = copy.adresse_livraison.split('\n');
            setDeliveryStreet(lines[0] ?? '');
            setDeliveryCityPostal(lines[1] ?? '');
            const telLine = lines.find((l: string) => l.startsWith('Tél:') || l.startsWith('Tel:'));
            if (telLine) setDeliveryPhone(telLine.replace(/^T[eé]l:\s*/i, '').trim());
          }
        } else {
          setOriginalItems(mapped);
          // Restore draft: localStorage takes priority over DB draft_cart
          let restored: Item[] | null = null;
          if (data.devis.is_general) {
            try {
              const ls = localStorage.getItem(`devis-draft-${token}`);
              if (ls) { const parsed = JSON.parse(ls); if (Array.isArray(parsed) && parsed.length > 0) restored = mapItems(parsed); }
            } catch {}
            if (!restored && Array.isArray(data.devis.draft_cart) && data.devis.draft_cart.length > 0) {
              restored = mapItems(data.devis.draft_cart);
            }
          }
          if (restored) { setItems(restored); setDraftRestored(true); } else { setItems(mapped); }
          if (data.devis.type_expedition) setDeliveryMode(data.devis.type_expedition);
          const cl = Array.isArray(data.devis.client) ? data.devis.client[0] : data.devis.client;
          if (data.devis.adresse_livraison) {
            const lines = data.devis.adresse_livraison.split('\n');
            setDeliveryStreet(lines[0] ?? '');
            setDeliveryCityPostal(lines[1] ?? '');
            const telLine = lines.find((l: string) => l.startsWith('Tél:') || l.startsWith('Tel:'));
            if (telLine) setDeliveryPhone(telLine.replace(/^T[eé]l:\s*/i, '').trim());
          } else {
            if (cl?.address) setDeliveryStreet(cl.address);
            if (cl?.city) setDeliveryCityPostal(cl.city);
          }
        }
        // General is never locked — always shows fresh for express ordering
        if (!data.devis.is_general && (data.devis.client_response || ['livre', 'annule'].includes(data.devis.statut))) setSubmitted(true);
      })
      .catch(() => setErr('Impossible de charger le devis.'))
      .finally(() => setLoading(false));
  }, [token]);

  // Debounced server-side catalog search
  useEffect(() => {
    if (!token || searchQ.length < 2) {
      setSearchResults([]);
      return;
    }
    setSearchLoading(true);
    const timer = setTimeout(() => {
      fetch(`/api/devis/by-token/${token}?q=${encodeURIComponent(searchQ)}`)
        .then(r => r.json())
        .then(data => setSearchResults(data.products ?? []))
        .catch(() => {})
        .finally(() => setSearchLoading(false));
    }, 300);
    return () => {
      clearTimeout(timer);
      setSearchLoading(false);
    };
  }, [token, searchQ]);

  // Auto-save items to localStorage for Général devis (debounced 1.5s, only when changed)
  useEffect(() => {
    if (!devis?.is_general || submitted || loading || submitToken) return;
    const origSig = originalItems.map(i => `${i.id}:${i.qty}`).sort().join('|');
    const currSig = items.map(i => `${i.id}:${i.qty}`).sort().join('|');
    if (origSig === currSig) {
      // Items back to original — clear draft so no false "restored" banner next visit
      try { localStorage.removeItem(lsKey); } catch {}
      return;
    }
    const timer = setTimeout(() => {
      try { localStorage.setItem(lsKey, JSON.stringify(items)); } catch {}
    }, 1500);
    return () => clearTimeout(timer);
  }, [items, originalItems, devis?.is_general, submitted, loading, lsKey, submitToken]);

  // Load products for a category
  const openCategory = useCallback(async (catName: string) => {
    setCategoryLoading(true);
    setCategoryProducts([]);
    setSelectedCategory(catName);
    setCatalogView('products');
    try {
      const res = await fetch(`/api/devis/by-token/${token}?category=${encodeURIComponent(catName)}`);
      const data = await res.json();
      setCategoryProducts(data.products ?? []);
    } catch { /* ignore */ } finally {
      setCategoryLoading(false);
    }
  }, [token]);

  // ── Calculations ──────────────────────────────────────────────────────────
  const discountPct = devis?.discount_pct ?? 0;
  const credit = devis?.credit ?? 0;
  const payableItems = items.filter(i => !i.isBonus);
  // Use effective price (catalog price minus item-level discount) for each item
  const effectivePrice = (i: Item) => i.price * (1 - i.discountPct / 100);
  const rawTotal = payableItems.reduce((s, i) => s + effectivePrice(i) * i.qty, 0);
  const totalAfterDiscount = rawTotal * (1 - discountPct / 100);
  // Bonus items (isBonus) are already excluded from rawTotal — never deduct credit again
  const clientPays = Math.max(0, totalAfterDiscount);
  const nextTier = getNextTier(rawTotal);
  const gapToNextTier = nextTier ? nextTier.min - rawTotal : 0;
  const isInteractiveCopy = !!(activeCopy && activeCopy.statut === 'envoye' && !activeCopy.client_response);
  const isWaitingCopy = !!(activeCopy && !isInteractiveCopy);
  const clientFirst = (() => {
    const f = devis?.client?.first_name?.trim() ?? '';
    const l = devis?.client?.last_name?.trim() ?? '';
    return (f && !/^\d+$/.test(f)) ? f : l || '';
  })();

  // ── Handlers ──────────────────────────────────────────────────────────────
  const changeQty = useCallback((id: string, delta: number) => {
    setItems(prev => {
      const updated = prev.map(i => {
        if (i.id !== id) return i;
        if (i.isBonus) return i; // bonus items are locked
        return { ...i, qty: Math.max(0, i.qty + delta) };
      });
      return updated.filter(i => i.qty > 0 || i.isBonus);
    });
  }, []);

  const addFromCatalogWithColor = useCallback((p: CatalogProduct, color?: ColorVariant) => {
    const itemId = color ? `${p.id}__${color.color_name}` : p.id;
    const itemName = color ? `${p.name} — ${color.color_name}` : p.name;
    const itemPrice = p.sell_price_ttc;
    setItems(prev => {
      const exists = prev.find(i => i.id === itemId);
      if (exists) return prev.map(i => i.id === itemId ? { ...i, qty: i.qty + 1 } : i);
      // If adding a color variant, check if base product exists (admin added without color).
      // Merge into the base item to preserve its discount, rather than creating a duplicate with no discount.
      if (color) {
        const base = prev.find(i => i.id === p.id);
        if (base) return prev.map(i => i.id === p.id ? { ...i, qty: i.qty + 1 } : i);
      }
      return [...prev, {
        id: itemId, name: itemName, price: itemPrice, discountPct: 0,
        qty: 1, imageUrl: p.image_url, isBonus: false, isCustom: false,
      }];
    });
  }, []);

  const addFromCatalog = useCallback((p: CatalogProduct) => {
    const activeColors = (p.colors ?? []).filter(c => c.quantity > 0);
    if (activeColors.length > 0) {
      setPendingProduct(p);
      return;
    }
    addFromCatalogWithColor(p);
  }, [addFromCatalogWithColor]);

  const saveDraft = async () => {
    if (!devis) return;
    setSavingDraft(true);
    try {
      const res = await fetch(`/api/devis/by-token/${token}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_draft',
          items: items.map(i => ({ id: i.id, name: i.name, price: i.price, discountPct: i.discountPct, qty: i.qty, imageUrl: i.imageUrl, isBonus: i.isBonus, isCustom: i.isCustom })),
        }),
      });
      if (res.ok) { setDraftSaved(true); setTimeout(() => setDraftSaved(false), 2500); }
    } catch {}
    finally { setSavingDraft(false); }
  };

  const downloadHistoryPdf = async (c: CopyDevis) => {
    const { default: jsPDF } = await import('jspdf');
    const { default: autoTable } = await import('jspdf-autotable');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const clientName = `${devis?.client?.first_name ?? ''} ${devis?.client?.last_name ?? ''}`.trim();
    doc.setFillColor(26, 26, 26);
    doc.rect(0, 0, 210, 40, 'F');
    doc.setFontSize(16); doc.setFont('helvetica', 'bold'); doc.setTextColor(184, 150, 12);
    doc.text('LE MONDE DE L\'ESTHÉTIQUE', 20, 20);
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(200, 200, 200);
    doc.text('Récapitulatif de commande', 20, 28);
    doc.setTextColor(0); doc.setFontSize(11); doc.setFont('helvetica', 'bold');
    doc.text(`Commande : ${c.numero}`, 20, 52);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(80);
    doc.text(`Client : ${clientName}`, 20, 60);
    doc.text(`Date : ${new Date(c.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`, 20, 67);
    doc.text(`Statut : ${c.statut === 'livre' ? 'Livré' : 'Annulé'}`, 20, 74);
    const rows = mapItems(c.items).map(item => [
      item.name, String(item.qty),
      item.discountPct > 0 ? `-${item.discountPct}%` : '—',
      `${(item.price * (1 - item.discountPct / 100) * item.qty).toFixed(2)} €`,
    ]);
    autoTable(doc, {
      startY: 84,
      head: [['Article', 'Qté', 'Remise', 'Total']],
      body: rows,
      headStyles: { fillColor: [184, 150, 12], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [253, 248, 240] },
      styles: { fontSize: 9, textColor: [30, 30, 30] },
      columnStyles: { 0: { cellWidth: 95 }, 1: { cellWidth: 18, halign: 'center' }, 2: { cellWidth: 25, halign: 'center' }, 3: { cellWidth: 32, halign: 'right' } },
    });
    const finalY = (doc as any).lastAutoTable?.finalY ?? 150;
    doc.setDrawColor(184, 150, 12); doc.setLineWidth(0.5);
    doc.line(130, finalY + 8, 190, finalY + 8);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(0);
    doc.text(`Total : ${(c.client_pays ?? 0).toFixed(2)} €`, 190, finalY + 16, { align: 'right' });
    doc.save(`${c.numero}.pdf`);
  };

  const submit = async (type: 'accepted' | 'modified') => {
    const payableCount = items.filter(i => !i.isBonus).length;
    if (payableCount === 0 && items.filter(i => i.isBonus).length === 0) {
      alert('Votre devis ne peut pas être vide.');
      return;
    }
    if (deliveryMode === 'livraison' && !deliveryStreet.trim()) {
      alert('Veuillez indiquer votre adresse de livraison (numéro et rue).');
      return;
    }
    setSubmitting(true);
    try {
      const apiItems = items.map(i => ({
        id: i.id, name: i.name, price: i.price, discountPct: i.discountPct ?? 0,
        qty: i.qty, imageUrl: i.imageUrl, isBonus: i.isBonus, isCustom: i.isCustom,
      }));
      const effectiveToken = submitToken || token;
      const res = await fetch(`/api/devis/by-token/${effectiveToken}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          response: type,
          items: apiItems,
          delivery_mode: deliveryMode,
          delivery_address: deliveryMode === 'livraison'
            ? [deliveryStreet.trim(), deliveryCityPostal.trim(), deliveryPhone.trim() ? `Tél: ${deliveryPhone.trim()}` : ''].filter(Boolean).join('\n')
            : null,
          delivery_street: deliveryMode === 'livraison' ? deliveryStreet.trim() : null,
          delivery_city_postal: deliveryMode === 'livraison' ? deliveryCityPostal.trim() : null,
        }),
      });
      if (!res.ok) {
        const j = await res.json();
        alert(j.error ?? 'Une erreur est survenue, veuillez réessayer.');
        return;
      }
      const resJson = await res.json();
      try { localStorage.removeItem(lsKey); } catch {}
      if (resJson.is_general) {
        // New express order from Général: show success + allow re-ordering
        setExpressCopyNumero(resJson.copy_numero ?? null);
        setSubmitted(true);
      } else if (submitToken && activeCopy) {
        // Interactive copy responded: update local state inline, no full-screen
        const newStatut = type === 'accepted' ? 'client_valide' : 'client_modifie';
        setActiveCopy({ ...activeCopy, statut: newStatut, client_response: type });
        setCopySubmittedBanner(activeCopy.numero);
        setSubmitToken(null);
        const generalMapped = mapItems(devis?.items ?? []);
        setItems(generalMapped);
        setOriginalItems(generalMapped);
      } else {
        setSubmitted(true);
      }
    } catch {
      alert('Erreur réseau, veuillez réessayer.');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Detect changes vs original ────────────────────────────────────────────
  const originalSig = originalItems.map(i => `${i.id}:${i.qty}`).sort().join('|');
  const currentSig = items.map(i => `${i.id}:${i.qty}`).sort().join('|');
  const hasChanges = originalSig !== currentSig;

  // ── States ────────────────────────────────────────────────────────────────
  if (loading) return (
    <div className="min-h-screen bg-[#FDF8F0] flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 border-4 border-[#B8960C] border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-gray-500">Chargement du devis…</p>
      </div>
    </div>
  );

  if (err) return (
    <div className="min-h-screen bg-[#F5F0E8] flex items-center justify-center p-6">
      <div className="text-center max-w-sm">
        <div className="text-5xl mb-4">😕</div>
        <h1 className="text-lg font-bold text-gray-800 mb-2">Devis non disponible</h1>
        <p className="text-sm text-gray-500">{err}</p>
        <p className="text-xs text-gray-400 mt-3">Contactez-nous si vous avez besoin d&apos;aide.</p>
      </div>
    </div>
  );

  if (submitted) {
    const clientFirst = (() => { const f = devis?.client?.first_name?.trim() ?? ''; const l = devis?.client?.last_name?.trim() ?? ''; return (f && !/^\d+$/.test(f)) ? f : l || ''; })();
    // General / express order: show success + allow re-ordering
    if (devis?.is_general) return (
      <div className="min-h-screen bg-[#F5F0E8] flex items-center justify-center p-6">
        <div className="text-center max-w-sm">
          <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-5">
            <svg className="w-10 h-10 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">Commande envoyée {clientFirst ? `, ${clientFirst}` : ''} !</h1>
          {expressCopyNumero && <p className="text-sm font-semibold text-gray-700 mb-1">Référence : {expressCopyNumero}</p>}
          <p className="text-gray-500 text-sm mb-6">
            L&apos;équipe Le Monde de l&apos;Esthétique prépare votre commande. 💅
          </p>
          <button
            onClick={() => {
              // Reset to allow another order from the Général
              setSubmitted(false);
              setExpressCopyNumero(null);
              setItems(originalItems);
              setDraftRestored(false);
              setDeliveryMode('retrait');
              setDeliveryStreet('');
              setDeliveryCityPostal('');
              setDeliveryPhone('');
              setShowCatalog(false);
              setSearchQ('');
              try { localStorage.removeItem(lsKey); } catch {}
            }}
            className="px-6 py-3 bg-[#B8960C] text-white rounded-2xl font-bold text-sm hover:opacity-90 transition-opacity"
          >
            🛒 Passer une nouvelle commande
          </button>
        </div>
      </div>
    );
    // Standard devis: permanent thank-you page
    return (
      <div className="min-h-screen bg-[#F5F0E8] flex items-center justify-center p-6">
        <div className="text-center max-w-sm">
          <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-5">
            <svg className="w-10 h-10 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">Merci {clientFirst} !</h1>
          <p className="text-gray-600 mb-1">Nous avons bien reçu votre réponse.</p>
          <p className="text-sm text-gray-400 mt-2">
            L&apos;équipe Le Monde de l&apos;Esthétique prépare votre commande et vous contactera très prochainement. 💅
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F0E8]">
      {/* Header premium */}
      <div className="bg-[#1a1a1a] px-4 py-3 sticky top-0 z-10">
        <div className="max-w-lg mx-auto flex items-center justify-between">
          <div>
            <p className="text-[10px] text-[#B8960C] uppercase tracking-widest font-bold">Le Monde de l&apos;Esthétique</p>
            <p className="text-[11px] text-white/40 mt-0.5">Espace client</p>
          </div>
          <div className="w-9 h-9 rounded-full bg-[#B8960C] flex items-center justify-center shadow-lg">
            <span className="text-sm font-bold text-white">
              {((devis?.client?.first_name?.[0] ?? devis?.client?.last_name?.[0] ?? '?')).toUpperCase()}
            </span>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 pb-52">
        {/* Hero welcome */}
        <div className="bg-gradient-to-br from-[#1a1a1a] via-[#2a1f08] to-[#1a1a1a] rounded-b-3xl px-6 pt-6 pb-8 mb-5 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-40 h-40 bg-[#B8960C]/8 rounded-full -translate-y-1/2 translate-x-1/4 pointer-events-none" />
          <div className="absolute bottom-0 left-6 w-24 h-24 bg-[#B8960C]/5 rounded-full translate-y-1/2 pointer-events-none" />
          <div className="relative">
            <p className="text-[#B8960C] text-[11px] font-bold uppercase tracking-widest mb-2">✦ Votre espace privilégié</p>
            <h2 className="text-white text-2xl font-bold mb-4">
              {clientFirst ? `Bonjour, ${clientFirst} 👑` : 'Bonjour 👑'}
            </h2>
            {/* Status pill */}
            {isInteractiveCopy ? (
              <div className="inline-flex items-center gap-2 bg-blue-500/20 border border-blue-400/30 rounded-full px-3 py-1.5">
                <div className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                <span className="text-blue-300 text-xs font-semibold">Devis en attente — {activeCopy?.numero}</span>
              </div>
            ) : isWaitingCopy ? (
              <div className="inline-flex items-center gap-2 bg-orange-500/20 border border-orange-400/30 rounded-full px-3 py-1.5">
                <div className="w-2 h-2 rounded-full bg-orange-400 animate-pulse" />
                <span className="text-orange-300 text-xs font-semibold">
                  {activeCopy?.statut === 'pret' ? '✅ Commande prête !' : '⏳ En préparation'} — {activeCopy?.numero}
                </span>
              </div>
            ) : copySubmittedBanner ? (
              <div className="inline-flex items-center gap-2 bg-emerald-500/20 border border-emerald-400/30 rounded-full px-3 py-1.5">
                <div className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-emerald-300 text-xs font-semibold">Commande envoyée — {copySubmittedBanner}</span>
              </div>
            ) : devis?.is_general ? (
              <div className="inline-flex items-center gap-2 bg-[#B8960C]/20 border border-[#B8960C]/30 rounded-full px-3 py-1.5">
                <div className="w-2 h-2 rounded-full bg-[#B8960C]" />
                <span className="text-[#B8960C] text-xs font-semibold">✨ Prête à commander</span>
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 bg-white/10 border border-white/20 rounded-full px-3 py-1.5">
                <span className="text-white/70 text-xs font-semibold">Devis personnalisé</span>
              </div>
            )}
          </div>
        </div>

        {/* Context message below hero */}
        {isInteractiveCopy && (
          <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 mb-5">
            <p className="text-sm text-blue-800 leading-relaxed">
              L&apos;équipe vous a préparé un devis. Vérifiez les articles, ajustez si besoin, puis validez directement depuis cette page.
            </p>
          </div>
        )}
        {isWaitingCopy && (
          <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4 mb-5">
            <p className="text-sm text-orange-800 leading-relaxed">
              {activeCopy?.statut === 'pret'
                ? 'Votre commande est prête ! L\'équipe vous contactera pour la livraison ou le retrait.'
                : 'Votre commande est en cours de préparation. L\'équipe vous contactera prochainement.'}
            </p>
          </div>
        )}
        {!devis?.is_general && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-5">
            <p className="text-sm text-amber-800 leading-relaxed">
              Voici votre devis personnalisé. Vérifiez les articles, ajustez si besoin, puis validez.
            </p>
          </div>
        )}

        {/* Draft restored banner */}
        {draftRestored && devis?.is_general && !isInteractiveCopy && (
          <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3 mb-4 flex items-center justify-between gap-3">
            <p className="text-sm text-blue-800">📌 Votre panier a été restauré depuis votre dernière visite.</p>
            <button
              onClick={() => {
                setItems(originalItems);
                setDraftRestored(false);
                try { localStorage.removeItem(lsKey); } catch {}
              }}
              className="text-xs font-semibold text-blue-600 hover:text-blue-800 whitespace-nowrap flex-shrink-0"
            >
              Recommencer
            </button>
          </div>
        )}

        {/* Next Budget Pro tier nudge */}
        {nextTier && gapToNextTier > 0 && gapToNextTier <= 80 && (
          <div className="bg-gradient-to-r from-amber-400/20 to-amber-300/10 border border-amber-300 rounded-2xl p-4 mb-5">
            <p className="text-sm font-bold text-amber-800">
              ✨ Plus que {gapToNextTier.toFixed(0)} € pour obtenir {nextTier.bonus} € offerts !
            </p>
            <p className="text-xs text-amber-700 mt-1">Ajoutez des produits depuis le catalogue pour atteindre {nextTier.min} €.</p>
          </div>
        )}

        {/* Notes */}
        {devis?.notes && (
          <div className="bg-white rounded-2xl border border-gray-100 p-4 mb-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Message de l&apos;équipe</p>
            <p className="text-sm text-gray-700">{devis.notes}</p>
          </div>
        )}

        {/* Items */}
        <div className="space-y-3 mb-5">
          {items.map(item => (
            <div key={item.id} className={`bg-white rounded-2xl border p-3 flex gap-3 items-center ${item.isBonus ? 'border-emerald-200 bg-emerald-50/30' : 'border-gray-100'}`}>
              {item.imageUrl ? (
                <div className="w-14 h-14 rounded-xl overflow-hidden flex-shrink-0 bg-gray-50">
                  <Image src={item.imageUrl} alt={item.name} width={56} height={56} className="w-full h-full object-cover" />
                </div>
              ) : (
                <div className="w-14 h-14 rounded-xl bg-gray-100 flex-shrink-0 flex items-center justify-center text-2xl">💅</div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-900 leading-tight">{item.name}</p>
                {item.isBonus ? (
                  <p className="text-xs text-emerald-600 font-semibold mt-0.5">✨ Offert — inclus dans votre formule</p>
                ) : item.discountPct > 0 ? (
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <p className="text-xs text-gray-400 line-through">{(item.price * item.qty).toFixed(2)} €</p>
                    <p className="text-sm text-[#B8960C] font-bold">{(effectivePrice(item) * item.qty).toFixed(2)} €</p>
                    <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-full">-{item.discountPct}%</span>
                  </div>
                ) : (
                  <p className="text-sm text-[#B8960C] font-bold mt-0.5">{(item.price * item.qty).toFixed(2)} €</p>
                )}
              </div>

              {/* Controls — bonus items locked */}
              {item.isBonus ? (
                <div className="flex-shrink-0">
                  <span className="text-xs bg-emerald-100 text-emerald-700 px-2 py-1 rounded-full font-semibold">Offert 🎁</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={() => changeQty(item.id, -1)}
                    className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-600 hover:bg-red-100 hover:text-red-600 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" />
                    </svg>
                  </button>
                  <span className="text-sm font-bold text-gray-800 w-5 text-center">{item.qty}</span>
                  <button
                    onClick={() => changeQty(item.id, +1)}
                    className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-600 hover:bg-green-100 hover:text-green-600 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Delivery mode */}
        <div className="bg-white rounded-2xl border border-gray-100 p-4 mb-5">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Mode de livraison</p>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => setDeliveryMode('retrait')}
              className={`py-3 px-3 rounded-xl border-2 text-center transition-all ${
                deliveryMode === 'retrait'
                  ? 'border-emerald-500 bg-emerald-50'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <div className="text-2xl mb-1">🏪</div>
              <p className={`text-sm font-bold ${deliveryMode === 'retrait' ? 'text-emerald-800' : 'text-gray-700'}`}>Retrait</p>
              <p className="text-xs text-gray-400">En boutique</p>
            </button>
            <button
              onClick={() => setDeliveryMode('livraison')}
              className={`py-3 px-3 rounded-xl border-2 text-center transition-all ${
                deliveryMode === 'livraison'
                  ? 'border-[#B8960C] bg-amber-50'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <div className="text-2xl mb-1">🚚</div>
              <p className={`text-sm font-bold ${deliveryMode === 'livraison' ? 'text-amber-800' : 'text-gray-700'}`}>Livraison</p>
              <p className="text-xs text-gray-400">À domicile</p>
            </button>
          </div>
          {deliveryMode === 'livraison' && (
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-gray-500 block mb-1">🏠 Numéro et rue <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  value={deliveryStreet}
                  onChange={e => setDeliveryStreet(e.target.value)}
                  placeholder="Ex : 23 rue Victor Hugo"
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#B8960C]"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-500 block mb-1">🏙️ Code postal et ville</label>
                <input
                  type="text"
                  value={deliveryCityPostal}
                  onChange={e => setDeliveryCityPostal(e.target.value)}
                  placeholder="Ex : 97200 Fort-de-France"
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#B8960C]"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-500 block mb-1">📞 Téléphone (pour le livreur)</label>
                <input
                  type="tel"
                  value={deliveryPhone}
                  onChange={e => setDeliveryPhone(e.target.value)}
                  placeholder="Ex : 0696 10 07 54"
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#B8960C]"
                />
              </div>
            </div>
          )}
        </div>

        {/* Add product */}
        <button
          onClick={() => setShowCatalog(!showCatalog)}
          style={showCatalog ? undefined : { animation: 'lmde-attract 2.8s ease-in-out infinite' }}
          className="w-full py-4 rounded-2xl bg-gradient-to-r from-pink-500 to-rose-500 text-white font-bold text-sm flex items-center justify-center gap-2 hover:from-pink-600 hover:to-rose-600 active:scale-[.98] transition-all mb-5 shadow-md"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
          </svg>
          ✨ Ajouter un produit depuis le catalogue
        </button>

        {/* Catalog panel — full-screen overlay on mobile */}
        {showCatalog && (
          <div className="fixed inset-0 z-40 bg-[#FDF8F0] flex flex-col">
            {/* Sticky header */}
            <div className="bg-white border-b border-gray-100 px-4 pt-4 pb-3 sticky top-0 z-10">
              <div className="flex items-center gap-3 mb-3">
                <button
                  onClick={() => {
                    if (catalogView === 'products' && searchQ.length < 2) {
                      setCatalogView('categories');
                      setSelectedCategory(null);
                      setCategoryProducts([]);
                    } else {
                      setShowCatalog(false);
                      setSearchQ('');
                      setCatalogView('categories');
                      setSelectedCategory(null);
                      setCategoryProducts([]);
                    }
                  }}
                  className="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center flex-shrink-0"
                >
                  <svg className="w-4 h-4 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <div className="flex-1">
                  <p className="text-sm font-bold text-gray-900">
                    {searchQ.length >= 2
                      ? 'Résultats de recherche'
                      : catalogView === 'products' && selectedCategory
                        ? selectedCategory
                        : 'Catalogue'}
                  </p>
                  <p className="text-[11px] text-gray-400">
                    {searchQ.length >= 2
                      ? `${searchResults.length} produit${searchResults.length > 1 ? 's' : ''} trouvé${searchResults.length > 1 ? 's' : ''}`
                      : catalogView === 'products'
                        ? `${categoryProducts.length} produit${categoryProducts.length > 1 ? 's' : ''}`
                        : 'Sélectionne une catégorie'}
                  </p>
                </div>
              </div>
              <div className="relative">
                <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0" />
                </svg>
                <input
                  type="text"
                  placeholder="Rechercher par nom ou référence…"
                  value={searchQ}
                  onChange={e => setSearchQ(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#B8960C] bg-gray-50"
                />
                {(searchLoading || categoryLoading) && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 inline-block w-4 h-4 border-2 border-[#B8960C] border-t-transparent rounded-full animate-spin" />
                )}
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-3 py-4">

              {/* Search mode */}
              {searchQ.length > 0 && searchQ.length < 2 ? (
                <p className="text-sm text-gray-400 text-center py-10">Tapez au moins 2 caractères…</p>
              ) : searchQ.length >= 2 ? (
                searchLoading ? (
                  <p className="text-sm text-gray-400 text-center py-10">Recherche…</p>
                ) : searchResults.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-10">Aucun produit trouvé</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    {searchResults.map(p => {
                      const alreadyInCart = items.find(i => i.id === p.id);
                      return (
                        <button key={p.id} onClick={() => addFromCatalog(p)}
                          className={`relative flex flex-col rounded-2xl overflow-hidden border text-left transition-all active:scale-95 ${
                            alreadyInCart ? 'border-[#B8960C] bg-amber-50' : 'border-gray-100 bg-white hover:border-[#B8960C]/40'
                          }`}
                        >
                          {alreadyInCart && (
                            <div className="absolute top-2 right-2 z-10 bg-[#B8960C] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">×{alreadyInCart.qty}</div>
                          )}
                          <div className="w-full aspect-square bg-gray-50 flex-shrink-0 relative">
                            {p.image_url ? <Image src={p.image_url} alt={p.name} fill className="object-cover" sizes="(max-width: 768px) 50vw, 200px" /> : <div className="w-full h-full flex items-center justify-center text-4xl">💅</div>}
                          </div>
                          <div className="p-2.5 flex flex-col gap-0.5">
                            <p className="text-xs font-semibold text-gray-900 leading-tight line-clamp-2">{p.name}</p>
                            {(p.sell_price_ttc ?? 0) > 0
                              ? <p className="text-sm font-bold text-[#B8960C] mt-0.5">{p.sell_price_ttc.toFixed(2)} €</p>
                              : <p className="text-xs text-gray-400 mt-0.5 italic">Prix sur demande</p>}
                            <p className={`text-[10px] font-medium ${p.stock <= 0 ? 'text-red-400' : p.stock <= 3 ? 'text-orange-400' : 'text-gray-400'}`}>
                              {p.stock <= 0 ? 'Rupture' : `${p.stock} en stock`}
                            </p>
                          </div>
                          <div className={`mx-2.5 mb-2.5 py-1.5 rounded-xl text-[11px] font-bold text-center transition-colors ${alreadyInCart ? 'bg-[#B8960C] text-white' : 'bg-gray-100 text-gray-500'}`}>
                            {alreadyInCart ? '✓ Ajouté' : '+ Ajouter'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )

              /* Categories view */
              ) : catalogView === 'categories' ? (
                categories.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-10">Catalogue indisponible</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    {categories.map(cat => (
                      <button
                        key={cat.name}
                        onClick={() => openCategory(cat.name)}
                        className="flex flex-col rounded-2xl overflow-hidden border border-gray-100 bg-white text-left transition-all active:scale-95 hover:border-[#B8960C]/40"
                      >
                        {/* Image collage 2×2 */}
                        <div className="w-full aspect-square bg-gray-50 overflow-hidden">
                          {cat.images.length === 0 ? (
                            <div className="w-full h-full flex items-center justify-center text-4xl">💅</div>
                          ) : cat.images.length === 1 ? (
                            <div className="relative w-full h-full">
                              <Image src={cat.images[0]} alt={cat.name} fill className="object-cover" sizes="50vw" />
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 grid-rows-2 gap-0.5 w-full h-full">
                              {cat.images.slice(0, 4).map((url, idx) => (
                                <div key={idx} className="relative overflow-hidden bg-gray-100">
                                  <Image src={url} alt={cat.name} fill className="object-cover" sizes="25vw" />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="p-2.5">
                          <p className="text-xs font-bold text-gray-900 leading-tight">{cat.name}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">{cat.count} produit{cat.count > 1 ? 's' : ''}</p>
                        </div>
                        <div className="mx-2.5 mb-2.5 py-1.5 rounded-xl text-[11px] font-bold text-center bg-gray-100 text-gray-500">
                          Voir les produits →
                        </div>
                      </button>
                    ))}
                  </div>
                )

              /* Products in category */
              ) : categoryLoading ? (
                <p className="text-sm text-gray-400 text-center py-10">Chargement…</p>
              ) : categoryProducts.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-10">Aucun produit dans cette catégorie</p>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {categoryProducts.map(p => {
                    const alreadyInCart = items.find(i => i.id === p.id);
                    return (
                      <button key={p.id} onClick={() => addFromCatalog(p)}
                        className={`relative flex flex-col rounded-2xl overflow-hidden border text-left transition-all active:scale-95 ${
                          alreadyInCart ? 'border-[#B8960C] bg-amber-50' : 'border-gray-100 bg-white hover:border-[#B8960C]/40'
                        }`}
                      >
                        {alreadyInCart && (
                          <div className="absolute top-2 right-2 z-10 bg-[#B8960C] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">×{alreadyInCart.qty}</div>
                        )}
                        <div className="w-full aspect-square bg-gray-50 flex-shrink-0 relative">
                          {p.image_url ? <Image src={p.image_url} alt={p.name} fill className="object-cover" sizes="(max-width: 768px) 50vw, 200px" /> : <div className="w-full h-full flex items-center justify-center text-4xl">💅</div>}
                        </div>
                        <div className="p-2.5 flex flex-col gap-0.5">
                          <p className="text-xs font-semibold text-gray-900 leading-tight line-clamp-2">{p.name}</p>
                          {(p.sell_price_ttc ?? 0) > 0
                            ? <p className="text-sm font-bold text-[#B8960C] mt-0.5">{p.sell_price_ttc.toFixed(2)} €</p>
                            : <p className="text-xs text-gray-400 mt-0.5 italic">Prix sur demande</p>}
                          <p className={`text-[10px] font-medium ${p.stock <= 0 ? 'text-red-400' : p.stock <= 3 ? 'text-orange-400' : 'text-gray-400'}`}>
                            {p.stock <= 0 ? 'Rupture' : `${p.stock} en stock`}
                          </p>
                        </div>
                        <div className={`mx-2.5 mb-2.5 py-1.5 rounded-xl text-[11px] font-bold text-center transition-colors ${alreadyInCart ? 'bg-[#B8960C] text-white' : 'bg-gray-100 text-gray-500'}`}>
                          {alreadyInCart ? '✓ Ajouté' : '+ Ajouter'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Summary */}
        <div className="bg-white rounded-2xl border border-gray-100 p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Récapitulatif</p>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between text-gray-600">
              <span>Sous-total ({payableItems.length} article{payableItems.length > 1 ? 's' : ''})</span>
              <span>{rawTotal.toFixed(2)} €</span>
            </div>
            {discountPct > 0 && (
              <div className="flex justify-between text-emerald-600 font-medium">
                <span>Remise client ({discountPct}%)</span>
                <span>-{(rawTotal * discountPct / 100).toFixed(2)} €</span>
              </div>
            )}
            {items.filter(i => i.isBonus).length > 0 && (
              <div className="flex justify-between text-emerald-600 font-medium">
                <span>✨ Bonus Budget Pro</span>
                <span>+{credit > 0 ? `${credit.toFixed(2)} €` : `${items.filter(i => i.isBonus).length} article${items.filter(i => i.isBonus).length > 1 ? 's' : ''}`} offert{items.filter(i => i.isBonus).length > 1 ? 's' : ''}</span>
              </div>
            )}
            <div className="flex justify-between text-gray-600">
              <span>Mode</span>
              <span className="font-medium">{deliveryMode === 'livraison' ? '🚚 Livraison' : '🏪 Retrait boutique'}</span>
            </div>
            <div className="flex justify-between text-gray-600">
              <span>Frais de port</span>
              <span>{devis?.free_shipping ? '✅ Gratuits' : deliveryMode === 'retrait' ? '✅ Gratuit' : 'À définir'}</span>
            </div>
            <div className="border-t border-gray-100 pt-2 flex justify-between font-bold text-gray-900">
              <span>Total</span>
              <span className="text-xl text-[#B8960C]">{clientPays.toFixed(2)} €</span>
            </div>
            {(devis?.paye_total ?? 0) > 0 && (
              <>
                <div className="flex justify-between text-emerald-600 font-medium">
                  <span>Acompte versé</span>
                  <span>-{(devis!.paye_total).toFixed(2)} €</span>
                </div>
                <div className="flex justify-between font-bold text-orange-600 border-t border-gray-100 pt-2">
                  <span>Reste à payer</span>
                  <span>{Math.max(0, clientPays - devis!.paye_total).toFixed(2)} €</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Order history — accordion */}
        {copyHistory.length > 0 && (
          <div className="mt-8">
            <div className="flex items-center gap-2 mb-4">
              <div className="w-1 h-5 bg-[#B8960C] rounded-full" />
              <p className="text-sm font-bold text-gray-900">Historique des commandes</p>
              <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full font-semibold">{copyHistory.length}</span>
            </div>
            <div className="space-y-2">
              {copyHistory.map(c => (
                <div key={c.id} className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
                  <button
                    onClick={() => setExpandedHistoryId(expandedHistoryId === c.id ? null : c.id)}
                    className="w-full px-4 py-4 flex items-center gap-3 text-left active:bg-gray-50 transition-colors"
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg flex-shrink-0 ${c.statut === 'livre' ? 'bg-emerald-50' : 'bg-gray-50'}`}>
                      {c.statut === 'livre' ? '✅' : '❌'}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-900">{c.numero}</p>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {new Date(c.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                        {' · '}
                        {(c.items ?? []).length} article{(c.items ?? []).length > 1 ? 's' : ''}
                      </p>
                    </div>
                    <div className="flex flex-col items-end flex-shrink-0">
                      <p className="text-sm font-bold text-[#B8960C]">{(c.client_pays ?? 0).toFixed(2)} €</p>
                      <svg className={`w-4 h-4 text-gray-400 mt-1 transition-transform duration-200 ${expandedHistoryId === c.id ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </button>
                  {expandedHistoryId === c.id && (
                    <div className="border-t border-gray-50 px-4 pb-4">
                      <div className="space-y-3 mt-3">
                        {mapItems(c.items).map((item, idx) => (
                          <div key={idx} className="flex items-center gap-3">
                            {item.imageUrl ? (
                              <div className="w-11 h-11 rounded-xl overflow-hidden flex-shrink-0 bg-gray-50 border border-gray-100">
                                <Image src={item.imageUrl} alt={item.name} width={44} height={44} className="w-full h-full object-cover" />
                              </div>
                            ) : (
                              <div className="w-11 h-11 rounded-xl bg-gray-100 flex-shrink-0 flex items-center justify-center text-xl">💅</div>
                            )}
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-semibold text-gray-800 leading-tight">{item.name}</p>
                              <p className="text-xs text-gray-400 mt-0.5">
                                x{item.qty}
                                {item.discountPct > 0 && <span className="ml-1 text-emerald-600">-{item.discountPct}%</span>}
                                {' · '}{(item.price * (1 - item.discountPct / 100) * item.qty).toFixed(2)} €
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button
                        onClick={() => downloadHistoryPdf(c)}
                        className="mt-4 w-full py-3 rounded-xl bg-[#1a1a1a] text-white text-xs font-bold flex items-center justify-center gap-2 hover:bg-gray-800 active:scale-[.98] transition-all"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        Télécharger le récapitulatif PDF
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Footer CTAs */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-100 p-4">
        <div className="max-w-lg mx-auto space-y-3">
          {isWaitingCopy ? (
            <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 text-center">
              <p className="text-sm font-semibold text-orange-800">⏳ Commande {activeCopy?.numero} en cours</p>
              <p className="text-xs text-orange-600 mt-1">
                {activeCopy?.statut === 'pret'
                  ? 'Votre commande est prête !'
                  : 'En attente de confirmation de notre équipe.'}
              </p>
            </div>
          ) : items.filter(i => !i.isBonus).length === 0 && items.filter(i => i.isBonus).length === 0 ? (
            <p className="text-center text-sm text-gray-400 py-2">Ajoutez au moins un produit pour valider.</p>
          ) : !hasChanges ? (
            <button
              onClick={() => submit('accepted')}
              disabled={submitting}
              className="w-full py-4 rounded-2xl bg-emerald-500 text-white font-bold text-base flex items-center justify-center gap-2 hover:bg-emerald-600 transition-colors disabled:opacity-50"
            >
              {submitting
                ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                : <><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>Accepter le devis</>
              }
            </button>
          ) : (
            <>
              <button
                onClick={() => submit('modified')}
                disabled={submitting}
                className="w-full py-4 rounded-2xl bg-[#B8960C] text-white font-bold text-base flex items-center justify-center gap-2 hover:bg-[#9B7A08] transition-colors disabled:opacity-50"
              >
                {submitting
                  ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  : <><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>Valider mes modifications — {clientPays.toFixed(2)} €</>
                }
              </button>
              <button
                onClick={() => submit('accepted')}
                disabled={submitting}
                className="w-full py-3 rounded-2xl border border-emerald-300 text-emerald-700 font-semibold text-sm hover:bg-emerald-50 transition-colors"
              >
                Accepter le devis sans modification
              </button>
            </>
          )}
          {devis?.is_general && items.length > 0 && !isWaitingCopy && !submitToken && (
            <button
              onClick={saveDraft}
              disabled={savingDraft}
              className="w-full py-3 rounded-2xl border border-gray-200 text-gray-500 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-gray-50 transition-colors disabled:opacity-50"
            >
              {savingDraft
                ? <div className="w-4 h-4 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
                : draftSaved
                  ? <>✅ Panier enregistré</>
                  : <>💾 Enregistrer mon panier pour plus tard</>
              }
            </button>
          )}
          <p className="text-[11px] text-center text-gray-400">
            En validant, vous confirmez votre commande auprès de Le Monde de l&apos;Esthétique.
          </p>
        </div>
      </div>

      {/* ── Color variant picker bottom-sheet ───────────────────────────────── */}
      {pendingProduct && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setPendingProduct(null)} />
          <div className="relative bg-white rounded-t-3xl w-full max-w-lg p-6 pb-10 shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              {pendingProduct.image_url && (
                <div className="relative w-14 h-14 rounded-xl overflow-hidden flex-shrink-0 bg-gray-50">
                  <Image src={pendingProduct.image_url} alt={pendingProduct.name} fill className="object-cover" sizes="56px" />
                </div>
              )}
              <div>
                <p className="text-sm font-bold text-gray-900 leading-tight">{pendingProduct.name}</p>
                <p className="text-xs text-gray-400 mt-0.5">Choisissez une couleur / déclinaison</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto">
              {(pendingProduct.colors ?? []).filter(c => c.quantity > 0).map(color => (
                <button
                  key={color.id}
                  onClick={() => { addFromCatalogWithColor(pendingProduct, color); setPendingProduct(null); }}
                  className="flex items-center justify-between p-3 rounded-xl border border-gray-100 bg-gray-50 hover:border-[#B8960C] hover:bg-amber-50 active:scale-95 transition-all text-left"
                >
                  <div>
                    <p className="text-sm font-semibold text-gray-900 leading-tight">{color.color_name}</p>
                    <p className="text-[11px] text-gray-400 mt-0.5">{color.quantity} en stock</p>
                  </div>
                  <p className="text-sm font-bold text-[#B8960C]">
                    {pendingProduct.sell_price_ttc.toFixed(2)} €
                  </p>
                </button>
              ))}
            </div>
            <button
              onClick={() => setPendingProduct(null)}
              className="mt-4 w-full py-3 rounded-xl border border-gray-200 text-sm text-gray-500 hover:bg-gray-50 transition-colors"
            >
              Annuler
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
