'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Image from 'next/image';
import { Playfair_Display, Jost } from 'next/font/google';

const playfair = Playfair_Display({
  subsets: ['latin'],
  variable: '--font-playfair',
  display: 'swap',
  style: ['normal', 'italic'],
  weight: ['400', '600'],
});

const jost = Jost({
  subsets: ['latin'],
  variable: '--font-jost',
  display: 'swap',
  weight: ['400', '500', '600'],
});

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
  const fonts = `${playfair.variable} ${jost.variable}`;

  if (loading) return (
    <div className={`${fonts} min-h-screen flex items-center justify-center`} style={{background:'#FFF8F4'}}>
      <div className="flex flex-col items-center gap-4">
        <div className="w-10 h-10 rounded-full border-2 animate-spin" style={{borderColor:'#C5A572',borderTopColor:'transparent'}} />
        <p className="text-sm" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>Chargement…</p>
      </div>
    </div>
  );

  if (err) return (
    <div className={`${fonts} min-h-screen flex items-center justify-center p-6`} style={{background:'#FFF8F4'}}>
      <div className="text-center max-w-sm">
        <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-5" style={{background:'#F8E1E5'}}>
          <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="#5E1F36"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" /></svg>
        </div>
        <h1 className="text-xl mb-2" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36',fontStyle:'italic'}}>Lien non disponible</h1>
        <p className="text-sm mb-1" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{err}</p>
        <p className="text-xs mt-3" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.45}}>Contactez-nous si vous avez besoin d&apos;aide.</p>
      </div>
    </div>
  );

  if (submitted) {
    // General / express order: success + allow re-ordering
    if (devis?.is_general) return (
      <div className={`${fonts} min-h-screen flex flex-col items-center justify-center p-6`} style={{background:'#FFF8F4'}}>
        <div className="text-center max-w-sm w-full">
          <div className="w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6" style={{background:'#F8E1E5'}}>
            <svg className="w-9 h-9" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="#5E1F36"><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
          </div>
          <p className="text-[10px] uppercase tracking-widest mb-3" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.18em'}}>Le Monde de l&apos;Esthétique</p>
          <h1 className="text-2xl mb-2" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36',fontStyle:'italic'}}>
            Merci{clientFirst ? `, ${clientFirst}` : ''}&nbsp;!
          </h1>
          {expressCopyNumero && <p className="text-sm font-medium mb-1" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>Réf.&nbsp;{expressCopyNumero}</p>}
          <p className="text-sm mb-8 leading-relaxed" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.65}}>
            Votre commande est bien reçue. Notre équipe prépare tout avec soin.
          </p>
          <button
            onClick={() => {
              setSubmitted(false); setExpressCopyNumero(null); setItems(originalItems);
              setDraftRestored(false); setDeliveryMode('retrait'); setDeliveryStreet('');
              setDeliveryCityPostal(''); setDeliveryPhone(''); setShowCatalog(false);
              setSearchQ(''); try { localStorage.removeItem(lsKey); } catch {}
            }}
            className="w-full py-4 rounded-2xl text-sm uppercase tracking-widest transition-opacity hover:opacity-90"
            style={{background:'#5E1F36',color:'#F5EFE6',fontFamily:'var(--font-jost)',fontWeight:500,border:'1px solid #C5A572',letterSpacing:'0.12em'}}
          >
            Passer une nouvelle commande
          </button>
        </div>
      </div>
    );
    // Standard devis: permanent thank-you page
    return (
      <div className={`${fonts} min-h-screen flex items-center justify-center p-6`} style={{background:'#FFF8F4'}}>
        <div className="text-center max-w-sm">
          <div className="w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6" style={{background:'#F8E1E5'}}>
            <svg className="w-9 h-9" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="#5E1F36"><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
          </div>
          <p className="text-[10px] uppercase tracking-widest mb-3" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.18em'}}>Le Monde de l&apos;Esthétique</p>
          <h1 className="text-2xl mb-2" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36',fontStyle:'italic'}}>
            Merci, {clientFirst}&nbsp;!
          </h1>
          <p className="text-sm mb-1 leading-relaxed" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>Nous avons bien reçu votre réponse.</p>
          <p className="text-sm mt-2 leading-relaxed" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.6}}>Notre équipe prépare votre commande et vous contactera très prochainement.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${fonts} min-h-screen`} style={{background:'#FFF8F4'}}>

      {/* ── Header ───────────────────────────────────────────────────────── */}
      <div className="px-4 py-3 sticky top-0 z-10" style={{background:'#FFF8F4',borderBottom:'1px solid #C5A572'}}>
        <div className="max-w-lg mx-auto flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold tracking-wide" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36'}}>Le Monde de l&apos;Esthétique</p>
            <p className="text-[10px] uppercase tracking-widest mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.18em'}}>Espace Client</p>
          </div>
          <div className="w-9 h-9 rounded-full flex items-center justify-center" style={{background:'#5E1F36'}}>
            <span className="text-sm font-semibold" style={{fontFamily:'var(--font-jost)',color:'#F5EFE6'}}>
              {((devis?.client?.first_name?.[0] ?? devis?.client?.last_name?.[0] ?? '?')).toUpperCase()}
            </span>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 pb-52">

        {/* ── Hero (bordeaux) ───────────────────────────────────────────── */}
        <div className="rounded-b-3xl px-6 pt-7 pb-8 mb-6 relative overflow-hidden" style={{background:'#5E1F36'}}>
          <div className="absolute top-0 right-0 w-40 h-40 rounded-full -translate-y-1/3 translate-x-1/4 pointer-events-none" style={{background:'#C5A572',opacity:0.1}} />
          <div className="absolute bottom-0 left-0 w-24 h-24 rounded-full translate-y-1/3 -translate-x-1/4 pointer-events-none" style={{background:'#F5EFE6',opacity:0.06}} />
          <div className="relative">
            <p className="text-[10px] uppercase font-medium mb-3" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.2em'}}>✦ Votre espace privilégié</p>
            <h2 className="text-2xl font-semibold mb-4" style={{fontFamily:'var(--font-playfair)',color:'#F5EFE6'}}>
              {clientFirst ? `Bonjour, ${clientFirst}` : 'Bonjour'}
            </h2>

            {/* Privilege badges — always visible */}
            <div className="flex flex-wrap gap-2 mb-5">
              <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1" style={{background:'rgba(197,165,114,0.18)',border:'1px solid rgba(197,165,114,0.4)'}}>
                <span style={{color:'#C5A572',fontSize:'11px'}}>💎</span>
                <span className="text-[10px] font-medium" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.06em'}}>Tarif professionnel</span>
              </span>
              {devis?.free_shipping && (
                <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1" style={{background:'rgba(245,239,230,0.12)',border:'1px solid rgba(245,239,230,0.3)'}}>
                  <span style={{fontSize:'11px'}}>🚚</span>
                  <span className="text-[10px] font-medium" style={{fontFamily:'var(--font-jost)',color:'#F5EFE6',opacity:0.9,letterSpacing:'0.06em'}}>Livraison offerte</span>
                </span>
              )}
              {(devis?.discount_pct ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1" style={{background:'rgba(197,165,114,0.18)',border:'1px solid rgba(197,165,114,0.4)'}}>
                  <span style={{fontSize:'11px'}}>✂️</span>
                  <span className="text-[10px] font-medium" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.06em'}}>−{devis!.discount_pct}% sur tout</span>
                </span>
              )}
              {(devis?.credit ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1" style={{background:'rgba(245,239,230,0.12)',border:'1px solid rgba(245,239,230,0.3)'}}>
                  <span style={{fontSize:'11px'}}>🎁</span>
                  <span className="text-[10px] font-medium" style={{fontFamily:'var(--font-jost)',color:'#F5EFE6',opacity:0.9,letterSpacing:'0.06em'}}>{devis!.credit.toFixed(0)} € offerts</span>
                </span>
              )}
            </div>

            {/* Status pill */}
            {isInteractiveCopy ? (
              <div className="inline-flex items-center gap-2 rounded-full px-3 py-1.5" style={{background:'rgba(197,165,114,0.15)',border:'1px solid rgba(197,165,114,0.35)'}}>
                <div className="w-1.5 h-1.5 rounded-full animate-pulse" style={{background:'#C5A572'}} />
                <span className="text-xs font-medium" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>Devis en attente — {activeCopy?.numero}</span>
              </div>
            ) : isWaitingCopy ? (
              <div className="inline-flex items-center gap-2 rounded-full px-3 py-1.5" style={{background:'rgba(245,239,230,0.12)',border:'1px solid rgba(245,239,230,0.25)'}}>
                <div className="w-1.5 h-1.5 rounded-full animate-pulse" style={{background:'#F5EFE6',opacity:0.7}} />
                <span className="text-xs font-medium" style={{fontFamily:'var(--font-jost)',color:'#F5EFE6',opacity:0.75}}>
                  {activeCopy?.statut === 'pret' ? 'Commande prête' : 'En préparation'} — {activeCopy?.numero}
                </span>
              </div>
            ) : copySubmittedBanner ? (
              <div className="inline-flex items-center gap-2 rounded-full px-3 py-1.5" style={{background:'rgba(197,165,114,0.15)',border:'1px solid rgba(197,165,114,0.35)'}}>
                <div className="w-1.5 h-1.5 rounded-full" style={{background:'#C5A572'}} />
                <span className="text-xs font-medium" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>Commande envoyée — {copySubmittedBanner}</span>
              </div>
            ) : devis?.is_general ? (
              <div className="inline-flex items-center gap-2 rounded-full px-3 py-1.5" style={{background:'rgba(197,165,114,0.15)',border:'1px solid rgba(197,165,114,0.35)'}}>
                <div className="w-1.5 h-1.5 rounded-full" style={{background:'#C5A572'}} />
                <span className="text-xs font-medium" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>Prête à commander</span>
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 rounded-full px-3 py-1.5" style={{background:'rgba(245,239,230,0.1)',border:'1px solid rgba(245,239,230,0.2)'}}>
                <span className="text-xs font-medium" style={{fontFamily:'var(--font-jost)',color:'#F5EFE6',opacity:0.7}}>Devis personnalisé</span>
              </div>
            )}
          </div>
        </div>

        {/* Context messages */}
        {isInteractiveCopy && (
          <div className="rounded-2xl p-4 mb-5" style={{background:'#F8E1E5',border:'1px solid #E8C9C9'}}>
            <p className="text-sm leading-relaxed" style={{fontFamily:'var(--font-jost)',color:'#5E1F36'}}>
              Nous avons préparé un devis pour vous. Vérifiez les articles, ajustez si besoin, puis validez.
            </p>
          </div>
        )}
        {isWaitingCopy && (
          <div className="rounded-2xl p-4 mb-5" style={{background:'#F5EFE6',borderLeft:'3px solid #C5A572',border:'1px solid rgba(197,165,114,0.4)'}}>
            <p className="text-sm leading-relaxed" style={{fontFamily:'var(--font-jost)',color:'#5E1F36'}}>
              {activeCopy?.statut === 'pret'
                ? 'Votre commande est prête ! Notre équipe vous contactera pour la livraison ou le retrait.'
                : 'Votre commande est en cours de préparation. Notre équipe vous contactera prochainement.'}
            </p>
          </div>
        )}
        {!devis?.is_general && (
          <div className="rounded-2xl p-4 mb-5" style={{background:'#F8E1E5',border:'1px solid #E8C9C9'}}>
            <p className="text-sm leading-relaxed" style={{fontFamily:'var(--font-jost)',color:'#5E1F36'}}>
              Voici votre devis personnalisé. Vérifiez les articles, ajustez si besoin, puis validez.
            </p>
          </div>
        )}

        {/* Draft restored banner */}
        {draftRestored && devis?.is_general && !isInteractiveCopy && (
          <div className="rounded-2xl p-3.5 mb-4 flex items-center justify-between gap-3" style={{background:'#F8E1E5',border:'1px solid #E8C9C9'}}>
            <p className="text-sm" style={{fontFamily:'var(--font-jost)',color:'#5E1F36'}}>Votre panier a été restauré depuis votre dernière visite.</p>
            <button
              onClick={() => { setItems(originalItems); setDraftRestored(false); try { localStorage.removeItem(lsKey); } catch {} }}
              className="text-xs underline underline-offset-2 whitespace-nowrap flex-shrink-0 hover:opacity-70 transition-opacity"
              style={{fontFamily:'var(--font-jost)',color:'#C5A572',background:'none',border:'none'}}
            >
              Recommencer
            </button>
          </div>
        )}

        {/* Budget Pro nudge — with real progress bar */}
        {nextTier && gapToNextTier > 0 && gapToNextTier <= 80 && (
          <div className="rounded-2xl p-4 mb-5" style={{background:'#F5EFE6',border:'1px solid rgba(197,165,114,0.4)'}}>
            <p className="text-sm mb-3" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36'}}>
              Plus que <strong>{gapToNextTier.toFixed(0)} €</strong> pour obtenir {nextTier.bonus} € offerts
            </p>
            <div className="rounded-full overflow-hidden h-1.5" style={{background:'#E8C9C9'}}>
              <div className="h-full rounded-full transition-all duration-500" style={{background:'#C5A572',width:`${Math.min(100,(rawTotal/nextTier.min)*100).toFixed(1)}%`}} />
            </div>
            <div className="flex justify-between mt-1.5">
              <p className="text-[10px]" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>{rawTotal.toFixed(0)} €</p>
              <p className="text-[10px]" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>{nextTier.min} €</p>
            </div>
          </div>
        )}

        {/* Notes */}
        {devis?.notes && (
          <div className="rounded-2xl p-4 mb-4" style={{background:'#FFFFFF',border:'1px solid #F5EFE6',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}>
            <p className="text-[10px] uppercase tracking-widest mb-2" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.15em'}}>Message de l&apos;équipe</p>
            <p className="text-sm leading-relaxed" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{devis.notes}</p>
          </div>
        )}

        {/* ── Items ───────────────────────────────────────────────────── */}
        <div className="space-y-3 mb-5">
          {items.map(item => (
            <div key={item.id} className="rounded-2xl p-3 flex gap-3 items-center" style={{background:'#FFFFFF',border:item.isBonus?'1px solid rgba(197,165,114,0.4)':'1px solid #F5EFE6',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}>
              {item.imageUrl ? (
                <div className="w-14 h-14 rounded-xl overflow-hidden flex-shrink-0" style={{background:'#F5EFE6'}}>
                  <Image src={item.imageUrl} alt={item.name} width={56} height={56} className="w-full h-full object-cover" />
                </div>
              ) : (
                <div className="w-14 h-14 rounded-xl flex-shrink-0 flex items-center justify-center text-2xl" style={{background:'#F5EFE6'}}>💅</div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium uppercase leading-tight" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',letterSpacing:'0.06em'}}>{item.name}</p>
                {item.isBonus ? (
                  <p className="text-xs mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>— Offert avec votre commande</p>
                ) : item.discountPct > 0 ? (
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <p className="text-xs line-through" style={{fontFamily:'var(--font-jost)',color:'#3A1A26',opacity:0.35}}>{(item.price * item.qty).toFixed(2)} €</p>
                    <p className="text-sm font-semibold" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>{(effectivePrice(item) * item.qty).toFixed(2)} €</p>
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full" style={{background:'#F8E1E5',color:'#5E1F36'}}>−{item.discountPct}%</span>
                  </div>
                ) : (
                  <p className="text-sm font-semibold mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>{(item.price * item.qty).toFixed(2)} €</p>
                )}
              </div>
              {item.isBonus ? (
                <div className="flex-shrink-0">
                  <span className="text-xs font-medium px-2.5 py-1.5 rounded-full" style={{background:'#F5EFE6',color:'#C5A572',fontFamily:'var(--font-jost)'}}>Offert</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button onClick={() => changeQty(item.id, -1)} className="w-8 h-8 rounded-full flex items-center justify-center transition-colors hover:opacity-70" style={{border:'1px solid #C5A572',color:'#5E1F36',background:'transparent'}}>
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M20 12H4" /></svg>
                  </button>
                  <span className="text-sm font-semibold text-center" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',minWidth:'20px'}}>{item.qty}</span>
                  <button onClick={() => changeQty(item.id, +1)} className="w-8 h-8 rounded-full flex items-center justify-center transition-opacity hover:opacity-80" style={{background:'#5E1F36'}}>
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="#F5EFE6" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* ── Livraison ─────────────────────────────────────────────────── */}
        <div className="rounded-2xl p-4 mb-5" style={{background:'#FFFFFF',border:'1px solid #F5EFE6',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}>
          <p className="text-[10px] uppercase tracking-widest mb-3" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.15em'}}>Mode de livraison</p>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={() => setDeliveryMode('retrait')} className="py-3 px-3 rounded-xl text-center transition-all" style={{border:deliveryMode==='retrait'?'2px solid #5E1F36':'1.5px solid #E8C9C9',background:deliveryMode==='retrait'?'#FFF8F4':'transparent'}}>
              <div className="text-xl mb-1">🏪</div>
              <p className="text-sm font-medium" style={{fontFamily:'var(--font-jost)',color:'#5E1F36'}}>Retrait</p>
              <p className="text-xs mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>En boutique</p>
            </button>
            <button onClick={() => setDeliveryMode('livraison')} className="py-3 px-3 rounded-xl text-center transition-all" style={{border:deliveryMode==='livraison'?'2px solid #5E1F36':'1.5px solid #E8C9C9',background:deliveryMode==='livraison'?'#FFF8F4':'transparent'}}>
              <div className="text-xl mb-1">🚚</div>
              <p className="text-sm font-medium" style={{fontFamily:'var(--font-jost)',color:'#5E1F36'}}>Livraison</p>
              <p className="text-xs mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>À domicile</p>
            </button>
          </div>
          {deliveryMode === 'livraison' && (
            <div className="mt-4 space-y-3">
              {[
                {label:'Numéro et rue',req:true,value:deliveryStreet,set:setDeliveryStreet,ph:'Ex : 23 rue Victor Hugo',type:'text'},
                {label:'Code postal et ville',req:false,value:deliveryCityPostal,set:setDeliveryCityPostal,ph:'Ex : 97200 Fort-de-France',type:'text'},
                {label:'Téléphone (pour le livreur)',req:false,value:deliveryPhone,set:setDeliveryPhone,ph:'Ex : 0696 10 07 54',type:'tel'},
              ].map(({label,req,value,set,ph,type}) => (
                <div key={label}>
                  <label className="text-xs font-medium block mb-1.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.7}}>
                    {label}{req && <span style={{color:'#C2456E'}}> *</span>}
                  </label>
                  <input
                    type={type}
                    value={value}
                    onChange={e => set(e.target.value)}
                    placeholder={ph}
                    className="w-full px-4 py-3 rounded-xl text-sm outline-none transition-all"
                    style={{border:'1px solid #E8C9C9',fontFamily:'var(--font-jost)',color:'#3A1A26',background:'#FFF8F4'}}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── Add product button ─────────────────────────────────────────── */}
        <button
          onClick={() => setShowCatalog(!showCatalog)}
          className="w-full py-4 rounded-2xl text-sm flex items-center justify-center gap-2 transition-all mb-5 uppercase tracking-widest"
          style={{background:'#5E1F36',color:'#F5EFE6',fontFamily:'var(--font-jost)',fontWeight:500,border:'1px solid #C5A572',letterSpacing:'0.12em',...(showCatalog?{}:{animation:'lmde-attract 2.8s ease-in-out infinite'})}}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
          Ajouter un produit
        </button>

        {/* Catalog panel — full-screen overlay on mobile */}
        {showCatalog && (
          <div className="fixed inset-0 z-40 flex flex-col" style={{background:'#FFF8F4'}}>
            {/* Sticky header */}
            <div className="px-4 pt-4 pb-3 sticky top-0 z-10" style={{background:'#FFF8F4',borderBottom:'1px solid #E8C9C9'}}>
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
                  className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 transition-opacity hover:opacity-70"
                  style={{background:'#F5EFE6'}}
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="#5E1F36">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <div className="flex-1">
                  <p className="text-sm font-semibold" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36'}}>
                    {searchQ.length >= 2
                      ? 'Résultats'
                      : catalogView === 'products' && selectedCategory
                        ? selectedCategory
                        : 'Catalogue'}
                  </p>
                  <p className="text-[10px] uppercase tracking-widest mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.15em'}}>
                    {searchQ.length >= 2
                      ? `${searchResults.length} produit${searchResults.length > 1 ? 's' : ''}`
                      : catalogView === 'products'
                        ? `${categoryProducts.length} produit${categoryProducts.length > 1 ? 's' : ''}`
                        : 'Sélectionne une catégorie'}
                  </p>
                </div>
              </div>
              <div className="relative">
                <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="#C5A572">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0" />
                </svg>
                <input
                  type="text"
                  placeholder="Rechercher par nom ou référence…"
                  value={searchQ}
                  onChange={e => setSearchQ(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 rounded-xl text-sm outline-none transition-all"
                  style={{border:'1px solid #E8C9C9',fontFamily:'var(--font-jost)',color:'#3A1A26',background:'#FFFFFF'}}
                />
                {(searchLoading || categoryLoading) && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 inline-block w-4 h-4 rounded-full border-2 animate-spin" style={{borderColor:'#C5A572',borderTopColor:'transparent'}} />
                )}
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-3 py-4">

              {/* Search mode */}
              {searchQ.length > 0 && searchQ.length < 2 ? (
                <p className="text-sm text-center py-10" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>Tapez au moins 2 caractères…</p>
              ) : searchQ.length >= 2 ? (
                searchLoading ? (
                  <p className="text-sm text-center py-10" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>Recherche…</p>
                ) : searchResults.length === 0 ? (
                  <p className="text-sm text-center py-10" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>Aucun produit trouvé</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    {searchResults.map(p => {
                      const alreadyInCart = items.find(i => i.id === p.id);
                      return (
                        <button key={p.id} onClick={() => addFromCatalog(p)}
                          className="relative flex flex-col rounded-2xl overflow-hidden text-left transition-all active:scale-95"
                          style={{border:alreadyInCart?'1.5px solid #C5A572':'1px solid #F5EFE6',background:alreadyInCart?'#FFF8F4':'#FFFFFF',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}
                        >
                          {alreadyInCart && (
                            <div className="absolute top-2 right-2 z-10 text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{background:'#C5A572',color:'#FFFFFF',fontFamily:'var(--font-jost)'}}>×{alreadyInCart.qty}</div>
                          )}
                          <div className="w-full aspect-square flex-shrink-0 relative" style={{background:'#F5EFE6'}}>
                            {p.image_url ? <Image src={p.image_url} alt={p.name} fill className="object-cover" sizes="(max-width: 768px) 50vw, 200px" /> : <div className="w-full h-full flex items-center justify-center text-4xl">💅</div>}
                          </div>
                          <div className="p-2.5 flex flex-col gap-0.5">
                            <p className="text-xs font-semibold leading-tight line-clamp-2" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{p.name}</p>
                            {(p.sell_price_ttc ?? 0) > 0
                              ? <p className="text-sm font-bold mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>{p.sell_price_ttc.toFixed(2)} €</p>
                              : <p className="text-xs mt-0.5 italic" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.35}}>Prix sur demande</p>}
                            <p className="text-[10px] font-medium" style={{fontFamily:'var(--font-jost)',color:p.stock<=0?'#C2456E':p.stock<=3?'#C5A572':'#5E1F36',opacity:p.stock>3?0.4:1}}>
                              {p.stock <= 0 ? 'Rupture' : `${p.stock} en stock`}
                            </p>
                          </div>
                          <div className="mx-2.5 mb-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-center uppercase" style={{background:alreadyInCart?'#C5A572':'#F5EFE6',color:alreadyInCart?'#FFFFFF':'#5E1F36',fontFamily:'var(--font-jost)',letterSpacing:'0.08em'}}>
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
                  <p className="text-sm text-center py-10" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>Catalogue indisponible</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    {categories.map(cat => (
                      <button
                        key={cat.name}
                        onClick={() => openCategory(cat.name)}
                        className="flex flex-col rounded-2xl overflow-hidden text-left transition-all active:scale-95"
                        style={{border:'1px solid #F5EFE6',background:'#FFFFFF',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}
                      >
                        {/* Image collage 2×2 */}
                        <div className="w-full aspect-square overflow-hidden" style={{background:'#F5EFE6'}}>
                          {cat.images.length === 0 ? (
                            <div className="w-full h-full flex items-center justify-center text-4xl">💅</div>
                          ) : cat.images.length === 1 ? (
                            <div className="relative w-full h-full">
                              <Image src={cat.images[0]} alt={cat.name} fill className="object-cover" sizes="50vw" />
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 grid-rows-2 gap-0.5 w-full h-full">
                              {cat.images.slice(0, 4).map((url, idx) => (
                                <div key={idx} className="relative overflow-hidden" style={{background:'#F5EFE6'}}>
                                  <Image src={url} alt={cat.name} fill className="object-cover" sizes="25vw" />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="p-2.5">
                          <p className="text-xs font-bold leading-tight" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{cat.name}</p>
                          <p className="text-[11px] mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>{cat.count} produit{cat.count > 1 ? 's' : ''}</p>
                        </div>
                        <div className="mx-2.5 mb-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-center uppercase" style={{background:'#F5EFE6',color:'#5E1F36',fontFamily:'var(--font-jost)',letterSpacing:'0.06em'}}>
                          Voir les produits →
                        </div>
                      </button>
                    ))}
                  </div>
                )

              /* Products in category */
              ) : categoryLoading ? (
                <p className="text-sm text-center py-10" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>Chargement…</p>
              ) : categoryProducts.length === 0 ? (
                <p className="text-sm text-center py-10" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>Aucun produit dans cette catégorie</p>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {categoryProducts.map(p => {
                    const alreadyInCart = items.find(i => i.id === p.id);
                    return (
                      <button key={p.id} onClick={() => addFromCatalog(p)}
                        className="relative flex flex-col rounded-2xl overflow-hidden text-left transition-all active:scale-95"
                        style={{border:alreadyInCart?'1.5px solid #C5A572':'1px solid #F5EFE6',background:alreadyInCart?'#FFF8F4':'#FFFFFF',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}
                      >
                        {alreadyInCart && (
                          <div className="absolute top-2 right-2 z-10 text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{background:'#C5A572',color:'#FFFFFF',fontFamily:'var(--font-jost)'}}>×{alreadyInCart.qty}</div>
                        )}
                        <div className="w-full aspect-square flex-shrink-0 relative" style={{background:'#F5EFE6'}}>
                          {p.image_url ? <Image src={p.image_url} alt={p.name} fill className="object-cover" sizes="(max-width: 768px) 50vw, 200px" /> : <div className="w-full h-full flex items-center justify-center text-4xl">💅</div>}
                        </div>
                        <div className="p-2.5 flex flex-col gap-0.5">
                          <p className="text-xs font-semibold leading-tight line-clamp-2" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{p.name}</p>
                          {(p.sell_price_ttc ?? 0) > 0
                            ? <p className="text-sm font-bold mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>{p.sell_price_ttc.toFixed(2)} €</p>
                            : <p className="text-xs mt-0.5 italic" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.35}}>Prix sur demande</p>}
                          <p className="text-[10px] font-medium" style={{fontFamily:'var(--font-jost)',color:p.stock<=0?'#C2456E':p.stock<=3?'#C5A572':'#5E1F36',opacity:p.stock>3?0.4:1}}>
                            {p.stock <= 0 ? 'Rupture' : `${p.stock} en stock`}
                          </p>
                        </div>
                        <div className="mx-2.5 mb-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-center uppercase" style={{background:alreadyInCart?'#C5A572':'#F5EFE6',color:alreadyInCart?'#FFFFFF':'#5E1F36',fontFamily:'var(--font-jost)',letterSpacing:'0.08em'}}>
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
        <div className="rounded-2xl p-4 mb-5" style={{background:'#FFFFFF',border:'1px solid #F5EFE6',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}>
          <p className="text-[10px] uppercase tracking-widest mb-3" style={{fontFamily:'var(--font-jost)',color:'#C5A572',letterSpacing:'0.15em'}}>Récapitulatif</p>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between" style={{color:'#5E1F36',opacity:0.7}}>
              <span style={{fontFamily:'var(--font-jost)'}}>Sous-total ({payableItems.length} article{payableItems.length > 1 ? 's' : ''})</span>
              <span style={{fontFamily:'var(--font-jost)'}}>{rawTotal.toFixed(2)} €</span>
            </div>
            {discountPct > 0 && (
              <div className="flex justify-between font-medium" style={{color:'#C5A572'}}>
                <span style={{fontFamily:'var(--font-jost)'}}>Remise client ({discountPct}%)</span>
                <span style={{fontFamily:'var(--font-jost)'}}>-{(rawTotal * discountPct / 100).toFixed(2)} €</span>
              </div>
            )}
            {items.filter(i => i.isBonus).length > 0 && (
              <div className="flex justify-between font-medium" style={{color:'#C5A572'}}>
                <span style={{fontFamily:'var(--font-jost)'}}>✨ Bonus Budget Pro</span>
                <span style={{fontFamily:'var(--font-jost)'}}>+{credit > 0 ? `${credit.toFixed(2)} €` : `${items.filter(i => i.isBonus).length} article${items.filter(i => i.isBonus).length > 1 ? 's' : ''}`} offert{items.filter(i => i.isBonus).length > 1 ? 's' : ''}</span>
              </div>
            )}
            <div className="flex justify-between" style={{color:'#5E1F36',opacity:0.7}}>
              <span style={{fontFamily:'var(--font-jost)'}}>Mode</span>
              <span className="font-medium" style={{fontFamily:'var(--font-jost)'}}>{deliveryMode === 'livraison' ? '🚚 Livraison' : '🏪 Retrait boutique'}</span>
            </div>
            <div className="flex justify-between" style={{color:'#5E1F36',opacity:0.7}}>
              <span style={{fontFamily:'var(--font-jost)'}}>Frais de port</span>
              <span style={{fontFamily:'var(--font-jost)'}}>{devis?.free_shipping ? '✅ Gratuits' : deliveryMode === 'retrait' ? '✅ Gratuit' : 'À définir'}</span>
            </div>
            <div className="pt-2 flex justify-between font-bold" style={{borderTop:'1px solid #F5EFE6'}}>
              <span style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>Total</span>
              <span className="text-xl" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36'}}>{clientPays.toFixed(2)} €</span>
            </div>
            {(devis?.paye_total ?? 0) > 0 && (
              <>
                <div className="flex justify-between font-medium" style={{color:'#C5A572'}}>
                  <span style={{fontFamily:'var(--font-jost)'}}>Acompte versé</span>
                  <span style={{fontFamily:'var(--font-jost)'}}>-{(devis!.paye_total).toFixed(2)} €</span>
                </div>
                <div className="flex justify-between font-bold pt-2" style={{borderTop:'1px solid #F5EFE6',color:'#5E1F36'}}>
                  <span style={{fontFamily:'var(--font-jost)'}}>Reste à payer</span>
                  <span style={{fontFamily:'var(--font-jost)'}}>{Math.max(0, clientPays - devis!.paye_total).toFixed(2)} €</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Order history — accordion */}
        {copyHistory.length > 0 && (
          <div className="mt-8 mb-5">
            <div className="flex items-center gap-2.5 mb-4">
              <div className="w-1 h-5 rounded-full" style={{background:'#C5A572'}} />
              <p className="text-sm font-semibold" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36'}}>Historique des commandes</p>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{fontFamily:'var(--font-jost)',background:'#F5EFE6',color:'#C5A572'}}>{copyHistory.length}</span>
            </div>
            <div className="space-y-2">
              {copyHistory.map(c => (
                <div key={c.id} className="rounded-2xl overflow-hidden" style={{background:'#FFFFFF',border:'1px solid #F5EFE6',boxShadow:'0 1px 6px rgba(94,31,54,0.04)'}}>
                  <button
                    onClick={() => setExpandedHistoryId(expandedHistoryId === c.id ? null : c.id)}
                    className="w-full px-4 py-4 flex items-center gap-3 text-left transition-opacity hover:opacity-80"
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center text-lg flex-shrink-0" style={{background:c.statut==='livre'?'#F8E1E5':'#F5EFE6'}}>
                      {c.statut === 'livre' ? '✅' : '❌'}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{c.numero}</p>
                      <p className="text-xs mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>
                        {new Date(c.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                        {' · '}
                        {(c.items ?? []).length} article{(c.items ?? []).length > 1 ? 's' : ''}
                      </p>
                    </div>
                    <div className="flex flex-col items-end flex-shrink-0">
                      <p className="text-sm font-bold" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>{(c.client_pays ?? 0).toFixed(2)} €</p>
                      <svg className={`w-4 h-4 mt-1 transition-transform duration-200 ${expandedHistoryId === c.id ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="#C5A572">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </button>
                  {expandedHistoryId === c.id && (
                    <div className="px-4 pb-4" style={{borderTop:'1px solid #F5EFE6'}}>
                      <div className="space-y-3 mt-3">
                        {mapItems(c.items).map((item, idx) => (
                          <div key={idx} className="flex items-center gap-3">
                            {item.imageUrl ? (
                              <div className="w-11 h-11 rounded-xl overflow-hidden flex-shrink-0" style={{background:'#F5EFE6',border:'1px solid #F5EFE6'}}>
                                <Image src={item.imageUrl} alt={item.name} width={44} height={44} className="w-full h-full object-cover" />
                              </div>
                            ) : (
                              <div className="w-11 h-11 rounded-xl flex-shrink-0 flex items-center justify-center text-xl" style={{background:'#F5EFE6'}}>💅</div>
                            )}
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-semibold leading-tight" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{item.name}</p>
                              <p className="text-xs mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>
                                x{item.qty}
                                {item.discountPct > 0 && <span className="ml-1" style={{color:'#C5A572'}}>-{item.discountPct}%</span>}
                                {' · '}{(item.price * (1 - item.discountPct / 100) * item.qty).toFixed(2)} €
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button
                        onClick={() => downloadHistoryPdf(c)}
                        className="mt-4 w-full py-3 rounded-xl text-xs font-semibold uppercase tracking-widest flex items-center justify-center gap-2 transition-opacity hover:opacity-80"
                        style={{background:'#5E1F36',color:'#F5EFE6',fontFamily:'var(--font-jost)',border:'1px solid #C5A572',letterSpacing:'0.1em'}}
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        Télécharger PDF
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
      <div className="fixed bottom-0 left-0 right-0 p-4" style={{background:'#FFF8F4',borderTop:'1px solid #C5A572'}}>
        <div className="max-w-lg mx-auto space-y-3">
          {isWaitingCopy ? (
            <div className="rounded-xl p-4 text-center" style={{background:'#F5EFE6',border:'1px solid rgba(197,165,114,0.4)'}}>
              <p className="text-sm font-semibold" style={{fontFamily:'var(--font-jost)',color:'#5E1F36'}}>Commande {activeCopy?.numero} en cours</p>
              <p className="text-xs mt-1" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.6}}>
                {activeCopy?.statut === 'pret'
                  ? 'Votre commande est prête !'
                  : 'En attente de confirmation de notre équipe.'}
              </p>
            </div>
          ) : items.filter(i => !i.isBonus).length === 0 && items.filter(i => i.isBonus).length === 0 ? (
            <p className="text-center text-sm py-2" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>Ajoutez au moins un produit pour valider.</p>
          ) : !hasChanges ? (
            <button
              onClick={() => submit('accepted')}
              disabled={submitting}
              className="w-full py-4 rounded-2xl text-sm uppercase tracking-widest flex items-center justify-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{background:'#5E1F36',color:'#F5EFE6',fontFamily:'var(--font-jost)',fontWeight:500,border:'1px solid #C5A572',letterSpacing:'0.12em'}}
            >
              {submitting
                ? <div className="w-5 h-5 border-2 rounded-full animate-spin" style={{borderColor:'#F5EFE6',borderTopColor:'transparent'}} />
                : <><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>Valider la commande — {clientPays.toFixed(2)} €</>
              }
            </button>
          ) : (
            <>
              <button
                onClick={() => submit('modified')}
                disabled={submitting}
                className="w-full py-4 rounded-2xl text-sm uppercase tracking-widest flex items-center justify-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{background:'#5E1F36',color:'#F5EFE6',fontFamily:'var(--font-jost)',fontWeight:500,border:'1px solid #C5A572',letterSpacing:'0.12em'}}
              >
                {submitting
                  ? <div className="w-5 h-5 border-2 rounded-full animate-spin" style={{borderColor:'#F5EFE6',borderTopColor:'transparent'}} />
                  : <><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>Valider mes modifications — {clientPays.toFixed(2)} €</>
                }
              </button>
              <button
                onClick={() => submit('accepted')}
                disabled={submitting}
                className="w-full py-3 rounded-2xl text-sm uppercase tracking-widest transition-opacity hover:opacity-80"
                style={{border:'1px solid rgba(94,31,54,0.3)',color:'#5E1F36',fontFamily:'var(--font-jost)',fontWeight:500,background:'transparent',letterSpacing:'0.1em'}}
              >
                Accepter sans modification
              </button>
            </>
          )}
          {devis?.is_general && items.length > 0 && !isWaitingCopy && !submitToken && (
            <button
              onClick={saveDraft}
              disabled={savingDraft}
              className="w-full py-3 rounded-2xl text-sm flex items-center justify-center gap-2 transition-opacity hover:opacity-80 disabled:opacity-50"
              style={{border:'1px solid #E8C9C9',color:'#5E1F36',fontFamily:'var(--font-jost)',background:'transparent'}}
            >
              {savingDraft
                ? <div className="w-4 h-4 border-2 rounded-full animate-spin" style={{borderColor:'#C5A572',borderTopColor:'transparent'}} />
                : draftSaved
                  ? <>✅ Panier enregistré</>
                  : <>💾 Enregistrer mon panier</>
              }
            </button>
          )}
          <p className="text-[11px] text-center" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.35}}>
            En validant, vous confirmez votre commande auprès de Le Monde de l&apos;Esthétique.
          </p>
        </div>
      </div>

      {/* ── Color variant picker bottom-sheet ───────────────────────────────── */}
      {pendingProduct && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setPendingProduct(null)} />
          <div className="relative rounded-t-3xl w-full max-w-lg p-6 pb-10 shadow-2xl" style={{background:'#FFF8F4'}}>
            <div className="flex items-center gap-3 mb-5">
              {pendingProduct.image_url && (
                <div className="relative w-14 h-14 rounded-xl overflow-hidden flex-shrink-0" style={{background:'#F5EFE6'}}>
                  <Image src={pendingProduct.image_url} alt={pendingProduct.name} fill className="object-cover" sizes="56px" />
                </div>
              )}
              <div>
                <p className="text-sm font-semibold leading-tight" style={{fontFamily:'var(--font-playfair)',color:'#5E1F36'}}>{pendingProduct.name}</p>
                <p className="text-xs mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.5}}>Choisissez une couleur / déclinaison</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto">
              {(pendingProduct.colors ?? []).filter(c => c.quantity > 0).map(color => (
                <button
                  key={color.id}
                  onClick={() => { addFromCatalogWithColor(pendingProduct, color); setPendingProduct(null); }}
                  className="flex items-center justify-between p-3 rounded-xl transition-all active:scale-95 text-left"
                  style={{border:'1px solid #E8C9C9',background:'#FFFFFF'}}
                >
                  <div>
                    <p className="text-sm font-semibold leading-tight" style={{fontFamily:'var(--font-jost)',color:'#3A1A26'}}>{color.color_name}</p>
                    <p className="text-[11px] mt-0.5" style={{fontFamily:'var(--font-jost)',color:'#5E1F36',opacity:0.4}}>{color.quantity} en stock</p>
                  </div>
                  <p className="text-sm font-bold" style={{fontFamily:'var(--font-jost)',color:'#C5A572'}}>
                    {pendingProduct.sell_price_ttc.toFixed(2)} €
                  </p>
                </button>
              ))}
            </div>
            <button
              onClick={() => setPendingProduct(null)}
              className="mt-4 w-full py-3 rounded-xl text-sm uppercase tracking-widest transition-opacity hover:opacity-70"
              style={{border:'1px solid #E8C9C9',color:'#5E1F36',fontFamily:'var(--font-jost)',fontWeight:500,background:'transparent',letterSpacing:'0.1em'}}
            >
              Annuler
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
