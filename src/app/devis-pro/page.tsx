'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import Icon from '@/components/ui/AppIcon';
import { toast } from 'sonner';
import dynamic from 'next/dynamic';
import FicheProModal from '@/components/FicheProModal';

const ProDevisPanel = dynamic(() => import('@/app/clients/components/ProDevisPanel'), { ssr: false });

// ─── Types ────────────────────────────────────────────────────────────────────

interface DevisItem {
  id: string;
  productId?: string;
  name: string;
  ref?: string;
  imageUrl?: string | null;
  qty: number;
  sellPrice: number;
  price?: number;
  isBonus: boolean;
  isCustom: boolean;
  discountPct?: number;
}

interface Paiement {
  id?: string;
  method: 'especes' | 'carte' | 'virement' | 'avoir' | 'sumup' | 'stripe' | 'alma';
  amount: number;
  note?: string;
  stripe_url?: string;
  date: string;
}

type Statut = 'brouillon' | 'en_discussion' | 'envoye' | 'client_valide' | 'client_modifie' | 'valide' | 'en_preparation' | 'pret' | 'livre' | 'annule';

interface DevisPro {
  id: string;
  client_id: string;
  numero?: string;
  items: DevisItem[];
  discount_pct: number;
  credit: number;
  total_ttc: number;
  client_pays: number;
  free_shipping: boolean;
  statut: Statut;
  type_expedition: 'livraison' | 'retrait';
  adresse_livraison?: string;
  notes?: string;
  notes_preparation?: string;
  pdf_url?: string;
  receipt_id?: string;
  delivery_id?: string;
  paiements: Paiement[];
  paye_total: number;
  sent_at?: string;
  validated_at?: string;
  ready_at?: string;
  delivered_at?: string;
  created_at: string;
  updated_at: string;
  client_token?: string;
  client_response?: string;
  client_responded_at?: string;
  date_reassort?: string | null;
  relance_auto_sent_at?: string | null;
  created_by_employee_id?: string | null;
  created_by?: { id: string; first_name: string; last_name: string; avatar_initials?: string } | null;
  badge?: string | null;
  is_general?: boolean;
  client?: {
    id: string;
    firstName: string;
    lastName: string;
    phone?: string;
    whatsapp?: string;
    email?: string;
    clientType?: string;
    address?: string;
    city?: string;
    country?: string;
  };
}

interface ProductStock {
  id: string;
  stock: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const STATUTS: { key: Statut | 'tous'; label: string; color: string; bg: string }[] = [
  { key: 'tous', label: 'Tous', color: 'text-gray-600', bg: 'bg-gray-100' },
  { key: 'brouillon', label: 'Brouillon', color: 'text-gray-500', bg: 'bg-gray-100' },
  { key: 'envoye', label: 'Envoyé', color: 'text-blue-600', bg: 'bg-blue-50' },
  { key: 'en_discussion', label: 'En discussion', color: 'text-orange-600', bg: 'bg-orange-50' },
  { key: 'client_valide', label: '✅ Accepté', color: 'text-emerald-700', bg: 'bg-emerald-100' },
  { key: 'client_modifie', label: '✏️ Modifié', color: 'text-amber-700', bg: 'bg-amber-100' },
  { key: 'valide', label: 'Validé', color: 'text-emerald-600', bg: 'bg-emerald-50' },
  { key: 'en_preparation', label: 'En prépa', color: 'text-violet-600', bg: 'bg-violet-50' },
  { key: 'pret', label: 'Prêt', color: 'text-indigo-600', bg: 'bg-indigo-50' },
  { key: 'livre', label: 'Livré', color: 'text-teal-700', bg: 'bg-teal-100' },
  { key: 'annule', label: 'Annulé', color: 'text-red-400', bg: 'bg-red-50' },
];

const STATUT_NEXT: Partial<Record<Statut, { label: string; next: Statut }>> = {
  brouillon: { label: 'Marquer comme envoyé', next: 'envoye' },
  envoye: { label: 'Valider le devis', next: 'valide' },
  en_discussion: { label: 'Valider le devis', next: 'valide' },
  client_valide: { label: '✅ Confirmer et préparer', next: 'valide' },
  client_modifie: { label: '✏️ Confirmer les modifications', next: 'valide' },
  valide: { label: 'Démarrer la préparation', next: 'en_preparation' },
  en_preparation: { label: 'Marquer comme prêt', next: 'pret' },
  pret: { label: 'Marquer comme livré', next: 'livre' },
};

const PAYMENT_METHODS = [
  { value: 'especes', label: 'Espèces', icon: 'BanknotesIcon' },
  { value: 'carte', label: 'Carte bancaire', icon: 'CreditCardIcon' },
  { value: 'virement', label: 'Virement', icon: 'ArrowRightCircleIcon' },
  { value: 'avoir', label: 'Avoir / Budget Pro', icon: 'GiftIcon' },
  { value: 'sumup', label: 'Lien SumUp', icon: 'LinkIcon' },
  { value: 'stripe', label: 'Paiement Stripe', icon: 'CreditCardIcon' },
  { value: 'alma', label: 'Alma — Paiement en plusieurs fois', icon: 'CreditCardIcon' },
];

const ALMA_FEE_RATE = 0.062;

const BADGES = [
  { key: 'express', label: 'Commande Express', color: 'text-orange-700', bg: 'bg-orange-100', emoji: '⚡' },
  { key: 'partenariat', label: 'Partenariat', color: 'text-blue-700', bg: 'bg-blue-100', emoji: '🤝' },
  { key: 'vip', label: 'VIP', color: 'text-yellow-700', bg: 'bg-yellow-100', emoji: '⭐' },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function statutBadge(statut: Statut) {
  const s = STATUTS.find((x) => x.key === statut);
  return s ?? STATUTS[0];
}

function daysSince(dateStr?: string) {
  if (!dateStr) return null;
  const diff = Date.now() - new Date(dateStr).getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24));
}

function fmtDate(dateStr?: string) {
  if (!dateStr) return '';
  return new Date(dateStr).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

function fmtMoney(n: number) {
  return n.toFixed(2).replace('.', ',') + ' €';
}

// Returns the best display name for a client — skips numeric-only codes stored in first_name
function clientFirstName(firstName?: string | null, lastName?: string | null): string {
  const f = firstName?.trim() ?? '';
  const l = lastName?.trim() ?? '';
  if (f && !/^\d+$/.test(f)) return f;
  return l || 'Madame';
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StockBadge({ qty, stock }: { qty: number; stock: number | null }) {
  if (stock === null) return <span className="text-[10px] text-gray-400">—</span>;
  if (stock >= qty) return (
    <span className="inline-flex items-center gap-0.5 text-[10px] font-600 text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-full">
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
      {stock} dispo
    </span>
  );
  if (stock > 0) return (
    <span className="inline-flex items-center gap-0.5 text-[10px] font-600 text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded-full">
      <span className="w-1.5 h-1.5 rounded-full bg-orange-400 inline-block" />
      {stock}/{qty}
    </span>
  );
  return (
    <span className="inline-flex items-center gap-0.5 text-[10px] font-600 text-red-600 bg-red-50 px-1.5 py-0.5 rounded-full">
      <span className="w-1.5 h-1.5 rounded-full bg-red-500 inline-block" />
      Rupture
    </span>
  );
}

// ─── RelanceSection component ─────────────────────────────────────────────────
function RelanceSection({
  title, devis, rowColor, onSelect, onSend, sendingId,
}: {
  title: string;
  devis: DevisPro[];
  rowColor: string;
  onSelect: (d: DevisPro) => void;
  onSend: (d: DevisPro) => Promise<void>;
  sendingId: string;
}) {
  const fmtD = (s: string) => new Date(s).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  return (
    <div>
      <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-2">{title}</p>
      <div className="space-y-2">
        {devis.map((d) => (
          <div key={d.id} className={`border ${rowColor} rounded-2xl px-4 py-3 flex items-center gap-3`}>
            <div className="flex-1 min-w-0 cursor-pointer" onClick={() => onSelect(d)}>
              <p className="text-sm font-700 text-foreground truncate">
                {d.client?.firstName} {d.client?.lastName}
              </p>
              <p className="text-[11px] text-muted-foreground flex items-center gap-1 flex-wrap">
                {d.is_general && <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-800 bg-amber-100 text-amber-700 border border-amber-200">📌 GÉNÉRAL</span>}
                {d.numero ?? '—'} · {d.items.length} art. · {(d as any).client_pays != null ? `${Number((d as any).client_pays).toFixed(2)} €` : ''}
                {d.created_by && <span className="ml-1 text-violet-600">· {d.created_by.first_name}</span>}
              </p>
              <p className="text-[11px] font-600 mt-0.5">
                📅 Réassort : {fmtD(d.date_reassort!)}
                {d.relance_auto_sent_at && <span className="ml-2 text-emerald-600">✅ Envoyée le {fmtD(d.relance_auto_sent_at)}</span>}
              </p>
            </div>
            {!d.relance_auto_sent_at && (
              <button
                onClick={() => onSend(d)}
                disabled={sendingId === '__any__'}
                className="shrink-0 flex items-center gap-1 px-3 py-1.5 text-[11px] font-700 bg-primary text-primary-foreground rounded-xl hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                📲 Envoyer
              </button>
            )}
            {d.relance_auto_sent_at && (
              <button
                onClick={() => onSend(d)}
                disabled={sendingId === '__any__'}
                className="shrink-0 flex items-center gap-1 px-3 py-1.5 text-[11px] font-700 border border-border text-muted-foreground rounded-xl hover:bg-muted disabled:opacity-50 transition-opacity"
              >
                🔄 Renvoyer
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function playValidationChime() {
  try {
    const ctx = new AudioContext();
    const times = [0, 0.18, 0.36];
    const freqs = [880, 1100, 1320];
    times.forEach((t, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], ctx.currentTime + t);
      gain.gain.setValueAtTime(0.25, ctx.currentTime + t);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.35);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + 0.35);
    });
  } catch { /* ignore — AudioContext may not be available */ }
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr.buffer;
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function DevisProPage() {
  const [devisList, setDevisList] = useState<DevisPro[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Statut | 'tous'>('tous');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<DevisPro | null>(null);
  const [showFicheProModal, setShowFicheProModal] = useState(false);
  const [selectedFichePro, setSelectedFichePro] = useState<any>(null);
  const [savingFichePro, setSavingFichePro] = useState(false);
  const [showFicheProPanel, setShowFicheProPanel] = useState(false);
  const [showRelancesView, setShowRelancesView] = useState(false);
  const [showProductDemand, setShowProductDemand] = useState(false);
  const [productDemandData, setProductDemandData] = useState<any[]>([]);
  const [productDemandTotal, setProductDemandTotal] = useState(0);
  const [productDemandLoading, setProductDemandLoading] = useState(false);
  const [productDemandScope, setProductDemandScope] = useState<'active' | 'all'>('active');
  const [productDemandSort, setProductDemandSort] = useState<'devis' | 'qty' | 'stock'>('devis');
  const [badgeFilter, setBadgeFilter] = useState<string | null>(null);
  const [paidFilter, setPaidFilter] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const knownStatuts = useRef<Record<string, string>>({});

  // Panel state
  const [stockMap, setStockMap] = useState<Record<string, number>>({});
  const [toCommander, setToCommander] = useState<Set<string>>(new Set());
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<string>('especes');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [almaInstallments, setAlmaInstallments] = useState<3 | 4>(4);
  const [cashGiven, setCashGiven] = useState('');
  const [editingPaymentIdx, setEditingPaymentIdx] = useState<number | null>(null);
  const [editPaymentAmount, setEditPaymentAmount] = useState('');
  const [editPaymentNote, setEditPaymentNote] = useState('');
  const [notesPrepa, setNotesPrepa] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [dateReassort, setDateReassort] = useState('');
  const [savingReassort, setSavingReassort] = useState(false);
  const [sendingAutoRelance, setSendingAutoRelance] = useState(false);
  const [employees, setEmployees] = useState<{ id: string; fullName: string; avatarInitials: string }[]>([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [savingEmployee, setSavingEmployee] = useState(false);
  const [employeeFilter, setEmployeeFilter] = useState<string | null>(null);
  const [typeExpedition, setTypeExpedition] = useState<'livraison' | 'retrait'>('retrait');
  const [adresseLivraison, setAdresseLivraison] = useState('');
  const [migrating, setMigrating] = useState(false);
  const [sendingToDelivery, setSendingToDelivery] = useState(false);
  const [showLivraisonModal, setShowLivraisonModal] = useState(false);
  const [livreurs, setLivreurs] = useState<{ id: string; first_name: string; last_name: string }[]>([]);
  const [selectedLivreurId, setSelectedLivreurId] = useState('');
  const [creatingLivraison, setCreatingLivraison] = useState(false);
  const [modalAddress, setModalAddress] = useState('');
  const [modalNotes, setModalNotes] = useState('');

  // ── Nouveau devis: client picker + ProDevisPanel overlay ────────────────────
  const [showNewDevis, setShowNewDevis] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  const [clientResults, setClientResults] = useState<any[]>([]);
  const [clientSearchLoading, setClientSearchLoading] = useState(false);
  const [newDevisClient, setNewDevisClient] = useState<any | null>(null);
  const clientSearchRef = useRef<HTMLInputElement>(null);
  const [editingDevisId, setEditingDevisId] = useState<string | null>(null);
  const [editingDiscountPct, setEditingDiscountPct] = useState(0);
  const [editingStatut, setEditingStatut] = useState<Statut>('brouillon');
  const [newDevisTab, setNewDevisTab] = useState<'devis' | 'fiche_pro'>('devis');
  const [ficheProData, setFicheProData] = useState<any>(null);
  const [ficheProSaving, setFicheProSaving] = useState(false);
  const [restoringItems, setRestoringItems] = useState(false);
  const [confirmAnnuler, setConfirmAnnuler] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingDevis, setDeletingDevis] = useState(false);
  const [generatingCopy, setGeneratingCopy] = useState(false);
  const [notesDevis, setNotesDevis] = useState('');
  const [savingNotesDevis, setSavingNotesDevis] = useState(false);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [clientLink, setClientLink] = useState<string | null>(null);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [generatingStripe, setGeneratingStripe] = useState(false);
  const [stripeLink, setStripeLink] = useState<string | null>(null);
  const [clientSequences, setClientSequences] = useState<any[]>([]);
  const [loadingSeq, setLoadingSeq] = useState(false);
  const [startingSeq, setStartingSeq] = useState<'A' | 'B' | null>(null);

  // ── Fetch product demand ────────────────────────────────────────────────────
  const fetchProductDemand = useCallback(async (scope: 'active' | 'all') => {
    setProductDemandLoading(true);
    try {
      const res = await fetch(`/api/devis-pro/product-demand?scope=${scope}`);
      const json = await res.json();
      setProductDemandData(json.products ?? []);
      setProductDemandTotal(json.total_devis ?? 0);
    } catch {
      toast.error('Erreur de chargement des produits');
    } finally {
      setProductDemandLoading(false);
    }
  }, []);

  // ── Fetch list ──────────────────────────────────────────────────────────────
  const fetchDevis = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/devis-pro?limit=1000');
      const json = await res.json();
      const list: DevisPro[] = json.devis ?? [];
      // Detect new client_valide / client_modifie — play chime on first poll after page load
      const isFirstLoad = Object.keys(knownStatuts.current).length === 0;
      if (!isFirstLoad) {
        const hasNewValidation = list.some(d =>
          ['client_valide', 'client_modifie'].includes(d.statut) &&
          knownStatuts.current[d.id] &&
          !['client_valide', 'client_modifie'].includes(knownStatuts.current[d.id])
        );
        if (hasNewValidation) playValidationChime();
      }
      knownStatuts.current = Object.fromEntries(list.map(d => [d.id, d.statut]));
      setDevisList(list);
    } catch {
      toast.error('Erreur de chargement');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchDevis(); }, [fetchDevis]);

  // ── Load employees once ─────────────────────────────────────────────────────
  useEffect(() => {
    fetch('/api/employees')
      .then(r => r.json())
      .then(j => setEmployees((j.employees ?? []).map((e: any) => ({
        id: e.id,
        fullName: e.fullName,
        avatarInitials: e.avatarInitials,
      }))))
      .catch(() => {});
  }, []);

  // ── Client search for new devis ─────────────────────────────────────────────
  useEffect(() => {
    if (!showNewDevis) { setClientSearch(''); setClientResults([]); setNewDevisClient(null); setFicheProData(null); setNewDevisTab('devis'); return; }
    setTimeout(() => clientSearchRef.current?.focus(), 100);
  }, [showNewDevis]);

  // Load fiche pro when client selected
  useEffect(() => {
    if (!newDevisClient) return;
    fetch(`/api/clients/${newDevisClient.id}/pro-profile`)
      .then(r => r.json())
      .then(d => setFicheProData(d.profile ?? {}))
      .catch(() => setFicheProData({}));
  }, [newDevisClient]);

  useEffect(() => {
    if (!showNewDevis || newDevisClient) return;
    const t = setTimeout(async () => {
      setClientSearchLoading(true);
      try {
        const res = await fetch(`/api/clients?search=${encodeURIComponent(clientSearch)}&limit=15`);
        const json = await res.json();
        const raw = Array.isArray(json) ? json : (json.clients ?? []);
        setClientResults(raw.map((c: any) => ({
          ...c,
          firstName: c.firstName ?? c.first_name ?? '',
          lastName: c.lastName ?? c.last_name ?? '',
          clientType: c.clientType ?? c.client_type ?? '',
        })));
      } catch { setClientResults([]); } finally { setClientSearchLoading(false); }
    }, 200);
    return () => clearTimeout(t);
  }, [clientSearch, showNewDevis, newDevisClient]);

  // ── Fetch stock for selected devis ─────────────────────────────────────────
  useEffect(() => {
    if (!selected) return;
    setNotesPrepa(selected.notes_preparation ?? '');
    setNotesDevis(selected.notes ?? '');
    setTypeExpedition(selected.type_expedition ?? 'retrait');
    setAdresseLivraison(selected.adresse_livraison ?? '');
    setDateReassort(selected.date_reassort ?? '');
    setSelectedEmployeeId(selected.created_by_employee_id ?? '');
    setConfirmAnnuler(false);
    setConfirmDelete(false);
    setToCommander(new Set());
    setClientLink(null);
    setGeneratingLink(false);
    // Restore pending stripe link if present in paiements
    const pendingStripe = selected.paiements?.find(p => String(p.note ?? '').startsWith('stripe-pending:'));
    setStripeLink(pendingStripe?.stripe_url ?? null);
    setClientSequences([]);
    setSelectedFichePro(null);
    setShowFicheProPanel(false);
    if (selected.client_id) {
      loadClientSequences(selected.client_id);
      fetch(`/api/clients/${selected.client_id}/pro-profile`)
        .then(r => r.json())
        .then(d => setSelectedFichePro(d.profile ?? {}))
        .catch(() => setSelectedFichePro({}));
    }

    // Auto-generate client_token for Devis Général that don't have one yet
    if (selected.is_general && !selected.client_token) {
      fetch(`/api/devis-pro/${selected.id}/generate-token`, { method: 'POST' })
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (data?.token) {
            setSelected(prev => prev ? { ...prev, client_token: data.token } : prev);
            setDevisList(prev => prev.map(d => d.id === selected.id ? { ...d, client_token: data.token } : d));
          }
        })
        .catch(() => {});
    }

    // In ProDevisPanel, item.id IS the product UUID for non-custom items
    const productIds = selected.items
      .filter((i) => !i.isCustom && i.id && !i.id.startsWith('custom-'))
      .map((i) => i.productId ?? i.id); // support both formats

    if (productIds.length === 0) { setStockMap({}); return; }

    fetch(`/api/products/batch?ids=${productIds.join(',')}`)
      .then((r) => r.json())
      .then(({ products }) => {
        const map: Record<string, number> = {};
        for (const p of products ?? []) map[p.id] = p.stock ?? 0;
        setStockMap(map);
      })
      .catch(() => setStockMap({}));
  }, [selected?.id]);

  // ── Notification sound (Shopify-style) ─────────────────────────────────────
  const playNotificationSound = useCallback(() => {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(800, ctx.currentTime);
      osc.frequency.setValueAtTime(600, ctx.currentTime + 0.12);
      osc.frequency.setValueAtTime(900, ctx.currentTime + 0.24);
      gain.gain.setValueAtTime(0.4, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.4);
    } catch { /* AudioContext not available */ }
  }, []);

  // ── Computed stats ──────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    const active = devisList.filter((d) => !['livre', 'annule'].includes(d.statut));
    const pipeline = active.reduce((s, d) => s + (d.client_pays ?? 0), 0);
    const aValider = devisList.filter((d) => d.statut === 'envoye' || d.statut === 'en_discussion').length;
    const aPrepa = devisList.filter((d) => d.statut === 'valide').length;
    const prets = devisList.filter((d) => d.statut === 'pret').length;
    const reponsesRecues = devisList.filter((d) => d.statut === 'client_valide' || d.statut === 'client_modifie').length;
    return { pipeline, aValider, aPrepa, prets, reponsesRecues };
  }, [devisList]);

  // Reset banner + play sound when new client responses arrive
  const prevReponsesRef = React.useRef(0);
  useEffect(() => {
    if (stats.reponsesRecues > prevReponsesRef.current) {
      setBannerDismissed(false);
      // Don't play on initial load (prevReponsesRef starts at 0)
      if (prevReponsesRef.current > 0) playNotificationSound();
    }
    prevReponsesRef.current = stats.reponsesRecues;
  }, [stats.reponsesRecues, playNotificationSound]);

  // Poll every 45s to detect new client_valide / client_modifie responses
  useEffect(() => {
    const id = setInterval(() => { fetchDevis(); }, 45_000);
    return () => clearInterval(id);
  }, [fetchDevis]);

  // ── Silently refresh admin push subscription on page load ───────────────────
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
    if (Notification.permission !== 'granted') return;
    (async () => {
      try {
        const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
        if (!vapidKey) return;
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        const sub = existing ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidKey) });
        const json = sub.toJSON();
        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys, isAdmin: true }),
        });
      } catch { /* non-blocking */ }
    })();
  }, []);

  // ── Top products ────────────────────────────────────────────────────────────
  const topProducts = useMemo(() => {
    const countMap: Record<string, { name: string; imageUrl?: string | null; count: number; qty: number }> = {};
    const activeDevis = devisList.filter((d) => !['annule', 'livre'].includes(d.statut));
    for (const d of activeDevis) {
      for (const item of d.items) {
        if (item.isCustom) continue;
        const key = item.productId ?? item.name;
        if (!countMap[key]) countMap[key] = { name: item.name, imageUrl: item.imageUrl, count: 0, qty: 0 };
        countMap[key].count++;
        countMap[key].qty += item.qty;
      }
    }
    return Object.entries(countMap)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 5)
      .map(([k, v]) => ({ key: k, ...v }));
  }, [devisList]);

  // ── Active employees (have non-cancelled devis) ─────────────────────────────
  const activeEmployees = useMemo(() => {
    const countMap: Record<string, number> = {};
    for (const d of devisList) {
      if (d.created_by_employee_id && d.statut !== 'annule') {
        countMap[d.created_by_employee_id] = (countMap[d.created_by_employee_id] ?? 0) + 1;
      }
    }
    return employees
      .filter((e) => countMap[e.id])
      .map((e) => ({ ...e, count: countMap[e.id] ?? 0 }))
      .sort((a, b) => b.count - a.count);
  }, [devisList, employees]);

  // ── Filtered list ───────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    let list = activeTab === 'tous' ? devisList : devisList.filter((d) => d.statut === activeTab);
    if (employeeFilter) {
      list = list.filter((d) => d.created_by_employee_id === employeeFilter && d.statut !== 'annule');
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((d) =>
        `${d.client?.firstName} ${d.client?.lastName}`.toLowerCase().includes(q) ||
        (d.numero ?? '').toLowerCase().includes(q) ||
        d.items.some((i) => i.name.toLowerCase().includes(q))
      );
    }
    if (badgeFilter === '__general__') {
      list = list.filter((d) => d.is_general === true);
    } else if (badgeFilter) {
      list = list.filter((d) => d.badge === badgeFilter);
    }
    if (paidFilter) {
      list = list.filter((d) => d.client_pays > 0 && (d.paye_total ?? 0) >= d.client_pays);
    }
    return list;
  }, [devisList, activeTab, search, badgeFilter, employeeFilter, paidFilter]);

  // ── Tab counts ──────────────────────────────────────────────────────────────
  const tabCounts = useMemo(() => {
    const m: Record<string, number> = { tous: devisList.length };
    for (const d of devisList) m[d.statut] = (m[d.statut] ?? 0) + 1;
    return m;
  }, [devisList]);

  // ── Relance computed views ───────────────────────────────────────────────────
  const relancesData = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const in7 = new Date(today); in7.setDate(today.getDate() + 7);
    const withDate = devisList.filter((d) => d.date_reassort && d.statut !== 'annule');
    const overdue = withDate.filter((d) => {
      const dr = new Date(d.date_reassort!); dr.setHours(0, 0, 0, 0);
      return dr <= today && !d.relance_auto_sent_at;
    });
    const upcoming = withDate.filter((d) => {
      const dr = new Date(d.date_reassort!); dr.setHours(0, 0, 0, 0);
      return dr > today && dr <= in7 && !d.relance_auto_sent_at;
    });
    const sent = withDate.filter((d) => !!d.relance_auto_sent_at);
    const planned = withDate.filter((d) => {
      const dr = new Date(d.date_reassort!); dr.setHours(0, 0, 0, 0);
      return dr > in7 && !d.relance_auto_sent_at;
    });
    return { overdue, upcoming, sent, planned, total: withDate.length };
  }, [devisList]);

  // ── Status update ────────────────────────────────────────────────────────────
  const updateStatut = async (devis: DevisPro, newStatut: Statut) => {
    if (devis.statut === 'annule') { toast.error('Ce devis est annulé — impossible de le modifier.'); return; }
    if (devis.statut === 'livre' && newStatut !== 'livre') { toast.error('Ce devis est déjà livré.'); return; }
    setStatusUpdating(true);
    try {
      const patch: any = { statut: newStatut };
      if (newStatut === 'envoye') patch.sent_at = new Date().toISOString();
      if (newStatut === 'valide') patch.validated_at = new Date().toISOString();
      if (newStatut === 'pret') patch.ready_at = new Date().toISOString();
      if (newStatut === 'livre') patch.delivered_at = new Date().toISOString();

      const res = await fetch(`/api/devis-pro/${devis.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error);

      const updated = json.devis;
      setDevisList((prev) => prev.map((d) => d.id === devis.id ? { ...d, ...updated } : d));
      setSelected((prev) => prev?.id === devis.id ? { ...prev, ...updated } : prev);

      // Auto-stop A/B relance sequences once client validates or order progresses
      if (['client_valide', 'pret', 'livre'].includes(newStatut) && devis.client_id) {
        const abSeqs = clientSequences.filter((s: any) => ['A', 'B'].includes(s.sequence) && s.statut === 'active');
        for (const seq of abSeqs) {
          fetch('/api/relances/sequences', {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: seq.id, statut: 'complete' }),
          }).catch(() => {});
        }
        if (abSeqs.length > 0) loadClientSequences(devis.client_id);
      }

      if (newStatut === 'livre') {
        if (updated?.receipt_id) {
          toast.success('Livré ✅ — Ticket de caisse créé');
        } else {
          toast.warning('Livré, mais ticket de caisse non généré — vérifier les logs');
        }
      } else {
        toast.success('Statut mis à jour');
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setStatusUpdating(false);
    }
  };

  // ── Delete cancelled devis ───────────────────────────────────────────────────
  const deleteDevis = async (id: string) => {
    setDeletingDevis(true);
    try {
      const res = await fetch(`/api/devis-pro/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      setDevisList((prev) => prev.filter((d) => d.id !== id));
      setSelected(null);
      setConfirmDelete(false);
      toast.success('Devis supprimé définitivement');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setDeletingDevis(false);
    }
  };

  // ── Generate monthly copy from a Général ────────────────────────────────────
  const generateCopyFromGeneral = async (devis: DevisPro) => {
    setGeneratingCopy(true);
    try {
      const now = new Date();
      const monthLabel = now.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
      const res = await fetch('/api/devis-pro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: devis.client_id,
          items: devis.items,
          discount_pct: devis.discount_pct,
          credit: devis.credit,
          total_ttc: devis.total_ttc,
          client_pays: devis.client_pays,
          free_shipping: devis.free_shipping,
          type_expedition: devis.type_expedition,
          notes: `Commande du mois de ${monthLabel}`,
          badge: devis.badge ?? null,
          created_by_employee_id: devis.created_by_employee_id ?? null,
          is_general: false,
        }),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      const copy = json.devis;
      setDevisList(prev => [copy, ...prev]);
      setSelected(copy);
      toast.success(`Commande ${copy.numero} créée depuis le Général`);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setGeneratingCopy(false);
    }
  };

  // ── Add payment ──────────────────────────────────────────────────────────────
  const addPayment = async () => {
    if (!selected) return;
    if (selected.statut === 'annule') { toast.error('Devis annulé — impossible d\'ajouter un paiement.'); return; }
    if (selected.statut === 'livre') { toast.error('Devis livré — les paiements sont verrouillés.'); return; }
    const remaining = Math.max(0, selected.client_pays - (selected.paye_total ?? 0));

    let amount: number;
    let noteAuto = paymentNote.trim();
    if (paymentMethod === 'especes' && cashGiven) {
      const given = parseFloat(cashGiven);
      amount = Math.min(given, remaining > 0 ? remaining : given);
      const change = given - amount;
      if (change > 0.005) {
        noteAuto = noteAuto ? `${noteAuto} — Donné: ${fmtMoney(given)}, Monnaie: ${fmtMoney(change)}` : `Donné: ${fmtMoney(given)}, Monnaie: ${fmtMoney(change)}`;
      }
    } else {
      amount = parseFloat(paymentAmount);
    }

    if (!amount || amount <= 0) { toast.error('Montant invalide'); return; }

    // ── Alma: add fees to devis total + record full amount ──────────────────
    let newClientPays = selected.client_pays;
    let newItems = selected.items;

    if (paymentMethod === 'alma') {
      // Base = entered amount (before fees). Remove any existing alma-frais item first.
      const baseItems = selected.items.filter((i: DevisItem) => !String(i.id || '').startsWith('custom-alma-frais'));
      const fees = Math.round(amount * ALMA_FEE_RATE * 100) / 100;
      const totalWithFees = Math.round((amount + fees) * 100) / 100;

      const almaItem: DevisItem = {
        id: `custom-alma-frais`,
        name: `Frais Alma ${almaInstallments}x (6,2%)`,
        price: fees,
        sellPrice: fees,
        qty: 1,
        isBonus: false,
        isCustom: true,
        discountPct: 0,
        imageUrl: null,
      };

      newItems = [...baseItems, almaItem];
      newClientPays = totalWithFees;
      amount = totalWithFees; // record the full amount with fees
      noteAuto = noteAuto
        ? `${noteAuto} — ${almaInstallments}x · Base: ${fmtMoney(amount - fees)}, Frais: ${fmtMoney(fees)}`
        : `Alma ${almaInstallments}x · Base: ${fmtMoney(totalWithFees - fees)}, Frais: ${fmtMoney(fees)}, Échéance: ${fmtMoney(Math.round(totalWithFees / almaInstallments * 100) / 100)}`;
    }

    const newPaiement: Paiement = {
      id: crypto.randomUUID(),
      method: paymentMethod as any,
      amount,
      note: noteAuto || undefined,
      date: new Date().toISOString(),
    };
    const paiements = [...(selected.paiements ?? []), newPaiement];
    const payeTotal = paiements.reduce((s, p) => s + p.amount, 0);

    const patch: Record<string, any> = { paiements, paye_total: payeTotal };
    if (paymentMethod === 'alma') {
      patch.items = newItems;
      patch.client_pays = newClientPays;
      // total_ttc intentionally NOT updated: it represents product value (afterDiscount + bonus),
      // not the payment amount. Alma fees inflate client_pays but not the product value given.
    }

    const res = await fetch(`/api/devis-pro/${selected.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = await res.json();
    if (json.error) { toast.error(json.error); return; }

    setSelected((prev) => prev ? { ...prev, paiements, paye_total: payeTotal, client_pays: newClientPays, items: newItems } : prev);
    setDevisList((prev) => prev.map((d) => d.id === selected.id ? { ...d, paiements, paye_total: payeTotal, client_pays: newClientPays } : d));
    setPaymentAmount(''); setPaymentNote(''); setCashGiven(''); setShowPaymentForm(false);
    toast.success(paymentMethod === 'alma' ? `Paiement Alma enregistré — total ${fmtMoney(newClientPays)}` : 'Paiement enregistré');
  };

  // ── Delete payment ───────────────────────────────────────────────────────────
  const deletePayment = async (idx: number) => {
    if (!selected) return;
    if (selected.statut === 'annule') { toast.error('Devis annulé — impossible de modifier les paiements.'); return; }
    if (selected.statut === 'livre') { toast.error('Devis livré — les paiements sont verrouillés.'); return; }
    const deleted = selected.paiements[idx];
    const paiements = selected.paiements.filter((_, i) => i !== idx);
    const payeTotal = paiements.reduce((s, p) => s + p.amount, 0);

    const patch: Record<string, any> = { paiements, paye_total: payeTotal };
    let newItems = selected.items;
    let newClientPays = selected.client_pays;

    // Alma: revert fees item and restore client_pays when payment is removed
    if (deleted?.method === 'alma') {
      newItems = selected.items.filter((i: DevisItem) => !String(i.id || '').startsWith('custom-alma-frais'));
      const globalDisc = Number(selected.discount_pct) || 0;
      const rawBase = newItems.reduce((s: number, i: DevisItem) => {
        if (i.isBonus) return s;
        const itemDisc = Number(i.discountPct ?? 0);
        return s + (Number(i.sellPrice ?? i.price ?? 0)) * (1 - itemDisc / 100) * (Number(i.qty) || 1);
      }, 0);
      const afterDisc = Math.round(rawBase * (1 - globalDisc / 100) * 100) / 100;
      const bonusTotal = newItems.filter((i: DevisItem) => i.isBonus).reduce((s: number, i: DevisItem) => s + Number(i.sellPrice ?? i.price ?? 0) * Number(i.qty || 1), 0);
      const credit = Number(selected.credit) || 0;
      const bonusOverflow = Math.max(0, bonusTotal - credit);
      newClientPays = Math.round((afterDisc + bonusOverflow) * 100) / 100;
      patch.items = newItems;
      patch.client_pays = newClientPays;
      // total_ttc unchanged: still afterDiscount + bonusTotal (product value, not payment amount)
    }

    const res = await fetch(`/api/devis-pro/${selected.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = await res.json();
    if (json.error) { toast.error(json.error); return; }
    setSelected((prev) => prev ? { ...prev, paiements, paye_total: payeTotal, items: newItems, client_pays: newClientPays } : prev);
    setDevisList((prev) => prev.map((d) => d.id === selected.id ? { ...d, paiements, paye_total: payeTotal, client_pays: newClientPays } : d));
    toast.success('Paiement supprimé');
  };

  // ── Edit payment ─────────────────────────────────────────────────────────────
  const saveEditPayment = async (idx: number) => {
    if (!selected) return;
    const amount = parseFloat(editPaymentAmount);
    if (!amount || amount <= 0) { toast.error('Montant invalide'); return; }
    const paiements = selected.paiements.map((p, i) =>
      i === idx ? { ...p, amount, note: editPaymentNote.trim() || p.note } : p
    );
    const payeTotal = paiements.reduce((s, p) => s + p.amount, 0);
    const res = await fetch(`/api/devis-pro/${selected.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paiements, paye_total: payeTotal }),
    });
    const json = await res.json();
    if (json.error) { toast.error(json.error); return; }
    setSelected((prev) => prev ? { ...prev, paiements, paye_total: payeTotal } : prev);
    setDevisList((prev) => prev.map((d) => d.id === selected.id ? { ...d, paiements, paye_total: payeTotal } : d));
    setEditingPaymentIdx(null);
    toast.success('Paiement modifié');
  };

  // ── Ouvrir modal livraison ────────────────────────────────────────────────────
  const handleSendToDelivery = async () => {
    if (!selected) return;
    setModalAddress(adresseLivraison || selected.client?.address || '');
    setModalNotes(notesPrepa || '');
    setSelectedLivreurId('');
    setShowLivraisonModal(true);
    setSendingToDelivery(true);
    try {
      const res = await fetch('/api/livreurs');
      const json = await res.json();
      setLivreurs(json.drivers ?? []);
    } catch {
      setLivreurs([]);
    } finally {
      setSendingToDelivery(false);
    }
  };

  // ── Confirmer la création de la livraison réelle ─────────────────────────────
  const confirmLivraison = async () => {
    if (!selected) return;
    if (!modalAddress.trim()) { toast.error('L\'adresse de livraison est requise'); return; }

    setCreatingLivraison(true);
    try {
      const clientName = selected.client
        ? `${selected.client.firstName} ${selected.client.lastName}`.trim()
        : 'Client';
      const clientPhone = selected.client?.whatsapp ?? selected.client?.phone ?? null;
      const products = selected.items
        .filter((i) => !i.isCustom && !i.id.startsWith('custom-'))
        .map((i) => ({ name: i.name, qty: i.qty, sku: i.ref || '' }));

      // 1. Create the real delivery via /api/livraisons
      const livraisonRes = await fetch('/api/livraisons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: clientName,
          client_phone: clientPhone,
          delivery_address: modalAddress.trim(),
          delivery_notes: modalNotes.trim() || null,
          products,
          total_amount: selected.client_pays,
          receipt_id: selected.receipt_id || null,
          assigned_to_driver: selectedLivreurId || undefined,
        }),
      });
      const livraisonJson = await livraisonRes.json();
      if (livraisonJson.error) throw new Error(livraisonJson.error);
      const delivery = livraisonJson.delivery;

      // 2. Save expedition info + delivery_id back to devis
      const patch: any = {
        type_expedition: 'livraison',
        adresse_livraison: modalAddress.trim(),
        notes_preparation: modalNotes.trim() || null,
        delivery_id: delivery.id,
      };
      const patchRes = await fetch(`/api/devis-pro/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
      const patchJson = await patchRes.json();

      // Non-fatal: delivery was created successfully even if delivery_id save fails
      const updated = patchJson.devis
        ? { ...patchJson.devis, delivery_id: delivery.id }
        : { ...selected, delivery_id: delivery.id, type_expedition: 'livraison' as const, adresse_livraison: modalAddress.trim() };
      setDevisList((prev) => prev.map((d) => d.id === selected.id ? { ...d, ...updated } : d));
      setSelected((prev) => prev ? { ...prev, ...updated } : prev);
      setAdresseLivraison(modalAddress.trim());
      setShowLivraisonModal(false);

      const driverLabel = selectedLivreurId
        ? ` — ${livreurs.find((l) => l.id === selectedLivreurId)?.first_name ?? 'livreur assigné'}`
        : '';
      toast.success(`🚚 Livraison créée${driverLabel} — visible dans le tableau de bord`);
    } catch (e: any) {
      toast.error(`Erreur : ${e instanceof Error ? e.message : 'Impossible'}`);
    } finally {
      setCreatingLivraison(false);
    }
  };

  // ── Save expedition + notes ──────────────────────────────────────────────────
  const savePrepaInfo = async () => {
    if (!selected) return;
    if (['annule', 'livre'].includes(selected.statut)) { toast.error('Devis clôturé — modification impossible.'); return; }
    setSavingNotes(true);
    try {
      const res = await fetch(`/api/devis-pro/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes_preparation: notesPrepa,
          type_expedition: typeExpedition,
          adresse_livraison: adresseLivraison || null,
        }),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      setSelected((prev) => prev ? { ...prev, notes_preparation: notesPrepa, type_expedition: typeExpedition, adresse_livraison: adresseLivraison } : prev);
      toast.success('Informations enregistrées');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSavingNotes(false);
    }
  };

  // ── Save date_reassort ───────────────────────────────────────────────────────
  const saveReassort = async () => {
    if (!selected) return;
    if (['annule', 'livre'].includes(selected.statut)) { toast.error('Devis clôturé — modification impossible.'); return; }
    setSavingReassort(true);
    try {
      const res = await fetch(`/api/devis-pro/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date_reassort: dateReassort || null }),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      const updatedSelected = { ...selected, date_reassort: dateReassort || null };
      setSelected((prev) => prev ? { ...prev, date_reassort: dateReassort || null } : prev);
      // Immediately send relance if not already sent
      if (dateReassort && !selected.relance_auto_sent_at) {
        await sendAutoRelanceNow(updatedSelected as any);
      } else {
        toast.success('Date de réassort enregistrée');
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSavingReassort(false);
    }
  };

  // ── Séquences de relance A/B ─────────────────────────────────────────────────
  const loadClientSequences = useCallback(async (clientId: string) => {
    setLoadingSeq(true);
    try {
      const res = await fetch(`/api/relances/sequences?client_id=${clientId}`);
      const data = await res.json();
      setClientSequences(data.sequences ?? []);
    } catch {}
    finally { setLoadingSeq(false); }
  }, []);

  const startSequence = async (sequence: 'A' | 'B') => {
    if (!selected) return;
    setStartingSeq(sequence);
    try {
      const res = await fetch('/api/relances/sequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: selected.client_id, sequence, devis_id: selected.id }),
      });
      const data = await res.json();
      if (data.error) { toast.error(data.error); return; }
      toast.success(`Séquence ${sequence} démarrée — visible dans Relances Pro`);
      loadClientSequences(selected.client_id);
    } catch { toast.error('Erreur réseau'); }
    finally { setStartingSeq(null); }
  };

  const stopSequence = async (seqId: string) => {
    if (!selected) return;
    const res = await fetch('/api/relances/sequences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: seqId, statut: 'stop' }),
    });
    const data = await res.json();
    if (data.error) { toast.error(data.error); return; }
    toast.success('Séquence arrêtée');
    loadClientSequences(selected.client_id);
  };

  // ── Save fiche pro from detail panel ────────────────────────────────────────
  const saveFichePro = async () => {
    if (!selected?.client_id || !selectedFichePro) return;
    setSavingFichePro(true);
    try {
      const res = await fetch(`/api/clients/${selected.client_id}/pro-profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          salon_name: selectedFichePro.salon_name,
          statut_commercial: selectedFichePro.statut_commercial,
          besoin_principal: selectedFichePro.besoin_principal ?? [],
          accompagnement: selectedFichePro.accompagnement ?? [],
          employe_referent: selectedFichePro.employe_referent,
          note_pro: selectedFichePro.note_pro,
        }),
      });
      const data = await res.json();
      if (data.error) { toast.error(data.error); return; }
      toast.success('Fiche Pro sauvegardée ✓');
      setShowFicheProPanel(false);
    } catch { toast.error('Erreur sauvegarde'); }
    finally { setSavingFichePro(false); }
  };

  // ── Save employee on devis ───────────────────────────────────────────────────
  const saveEmployee = async (empId: string) => {
    if (!selected) return;
    if (selected.statut === 'annule') { toast.error('Devis annulé — modification impossible.'); return; }
    setSavingEmployee(true);
    try {
      const res = await fetch(`/api/devis-pro/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ created_by_employee_id: empId || null }),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      const emp = employees.find(e => e.id === empId) ?? null;
      const createdBy = emp ? { id: emp.id, first_name: emp.fullName.split(' ')[0], last_name: emp.fullName.split(' ').slice(1).join(' '), avatar_initials: emp.avatarInitials } : null;
      setSelected((prev) => prev ? { ...prev, created_by_employee_id: empId || null, created_by: createdBy } : prev);
      setDevisList((prev) => prev.map((d) => d.id === selected.id ? { ...d, created_by_employee_id: empId || null, created_by: createdBy } : d));
      toast.success(emp ? `Devis attribué à ${emp.fullName}` : 'Attribution retirée');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSavingEmployee(false);
    }
  };

  // ── Send auto relance now (manual trigger for a specific devis) ──────────────
  const sendAutoRelanceNow = async (devis: DevisPro) => {
    if (devis.statut === 'annule') { toast.error('Devis annulé — impossible d\'envoyer une relance.'); return; }
    setSendingAutoRelance(true);
    try {
      const res = await fetch('/api/devis-pro/auto-relances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ devisId: devis.id }),
      });
      const json = await res.json();
      if (json.sent > 0) {
        toast.success(`Relance envoyée à ${devis.client?.firstName} ✓`);
        const now = new Date().toISOString();
        setDevisList((prev) => prev.map((d) => d.id === devis.id ? { ...d, relance_auto_sent_at: now } : d));
        setSelected((prev) => prev?.id === devis.id ? { ...prev, relance_auto_sent_at: now } : prev);
      } else {
        toast.error(json.results?.[0]?.detail ?? 'Envoi échoué — vérifier le numéro WhatsApp');
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSendingAutoRelance(false);
    }
  };

  // ── Save devis notes ─────────────────────────────────────────────────────────
  const saveNotesDevis = async () => {
    if (!selected) return;
    if (selected.statut === 'annule') { toast.error('Devis annulé — modification impossible.'); return; }
    setSavingNotesDevis(true);
    try {
      const res = await fetch(`/api/devis-pro/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: notesDevis }),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      setSelected((prev) => prev ? { ...prev, notes: notesDevis } : prev);
      toast.success('Notes enregistrées');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSavingNotesDevis(false);
    }
  };

  // ── Set badge on devis ───────────────────────────────────────────────────────
  const saveBadge = async (badge: string | null) => {
    if (!selected) return;
    if (selected.statut === 'annule') return;
    try {
      const res = await fetch(`/api/devis-pro/${selected.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ badge }),
      });
      const json = await res.json();
      if (json.error) { toast.error(json.error); return; }
      setSelected((prev) => prev ? { ...prev, badge } : prev);
      setDevisList((prev) => prev.map((d) => d.id === selected.id ? { ...d, badge } : d));
    } catch { toast.error('Erreur réseau'); }
  };

  // ── Migrate ──────────────────────────────────────────────────────────────────
  const runMigration = async () => {
    setMigrating(true);
    try {
      const res = await fetch('/api/admin/migrate-devis-to-table', { method: 'POST' });
      const json = await res.json();
      toast.success(`Migration : ${json.migrated} devis importés, ${json.skipped} déjà présents`);
      if (json.errors?.length) console.warn('Migration errors:', json.errors);
      fetchDevis();
    } catch {
      toast.error('Erreur de migration');
    } finally {
      setMigrating(false);
    }
  };

  // ── Modifier un devis existant ───────────────────────────────────────────────
  const openEditDevis = async (devis: DevisPro) => {
    if (!devis.client) return;
    setRestoringItems(true);
    try {
      const normalizedItems = devis.items.map((i: any) => ({
        ...i,
        sellPrice: i.sellPrice ?? i.price ?? 0,
      }));
      await fetch(`/api/clients/${devis.client_id}/pro-profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ produits_reassort: normalizedItems }),
      });
      setEditingDevisId(devis.id);
      setEditingDiscountPct(devis.discount_pct ?? 0);
      setEditingStatut(devis.statut === 'client_modifie' ? 'valide' : devis.statut);
      setNewDevisClient(devis.client);
      setShowNewDevis(true);
    } catch {
      toast.error('Erreur lors de l\'ouverture');
    } finally {
      setRestoringItems(false);
    }
  };

  // ── WhatsApp relance ──────────────────────────────────────────────────────────
  const sendWhatsApp = (devis: DevisPro) => {
    const phone = devis.client?.whatsapp ?? devis.client?.phone;
    if (!phone) { toast.error('Pas de numéro WhatsApp'); return; }
    const clean = phone.replace(/\s/g, '');
    const intl = clean.startsWith('0') ? '+596' + clean.slice(1) : clean.startsWith('+') ? clean : '+596' + clean;
    const restant = Math.max(0, devis.client_pays - (devis.paye_total ?? 0));
    const paymentLine = devis.paye_total > 0
      ? restant > 0.005
        ? `💳 Acompte reçu : ${fmtMoney(devis.paye_total)} — Reste : *${fmtMoney(restant)}*`
        : `✅ Paiement complet reçu (${fmtMoney(devis.paye_total)})`
      : `💳 Montant à régler : *${fmtMoney(devis.client_pays)}*`;
    const expeditionLine = devis.type_expedition === 'livraison'
      ? `🚚 Mode : Livraison${devis.adresse_livraison ? ` à ${devis.adresse_livraison}` : ''}`
      : `🏪 Mode : Retrait en boutique`;
    const msg = encodeURIComponent(
      `Bonjour ${clientFirstName(devis.client?.firstName, devis.client?.lastName)} 🌸\n\nJe reviens vers vous au sujet de votre devis *${devis.numero ?? ''}* (${fmtMoney(devis.client_pays)}).\n\n${paymentLine}\n${expeditionLine}\n\nN'hésitez pas à me contacter pour toute question 😊\n— Le Monde de l'Esthétique`
    );
    window.open(`https://wa.me/${intl}?text=${msg}`, '_blank');
  };

  // ── WhatsApp facture ──────────────────────────────────────────────────────────
  const sendWhatsAppFacture = (devis: DevisPro) => {
    const phone = devis.client?.whatsapp ?? devis.client?.phone;
    if (!phone) { toast.error('Pas de numéro WhatsApp'); return; }
    const clean = phone.replace(/\s/g, '');
    const intl = clean.startsWith('0') ? '+596' + clean.slice(1) : clean.startsWith('+') ? clean : '+596' + clean;

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== 'undefined' ? window.location.origin : 'https://lmdecaisse.com');
    const itemLines = devis.items.map((i) => `• ${i.name} x${i.qty}`).join('\n');
    const totalPaye = devis.paye_total > 0 ? devis.paye_total : devis.client_pays;
    const expeditionLine = devis.type_expedition === 'livraison'
      ? `🚚 *Livraison* à : ${devis.adresse_livraison || 'adresse à confirmer'}`
      : `🏪 *Retrait en boutique* disponible`;

    const factureLink = devis.receipt_id
      ? `${siteUrl}/facture/${devis.receipt_id}`
      : (devis.pdf_url || null);

    let msg = `Bonjour ${clientFirstName(devis.client?.firstName, devis.client?.lastName)} 🌸\n\nVoici votre facture pour votre commande *${devis.numero ?? ''}* :\n\n${itemLines}\n\n✅ *Total payé : ${fmtMoney(totalPaye)}*\n\n${expeditionLine}`;
    if (factureLink) msg += `\n\n📄 Consulter votre facture en ligne :\n${factureLink}`;
    msg += '\n\nMerci pour votre confiance ! 🙏\n— Le Monde de l\'Esthétique';
    window.open(`https://wa.me/${intl}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  // ── Generate & copy client link ───────────────────────────────────────────
  const generateClientLink = async (devis: DevisPro) => {
    setGeneratingLink(true);
    try {
      const res = await fetch(`/api/devis-pro/${devis.id}/generate-token`, { method: 'POST' });
      if (!res.ok) { toast.error('Erreur génération lien'); return; }
      const { token } = await res.json();
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
      const link = `${siteUrl}/devis/${token}`;
      setClientLink(link);
      await navigator.clipboard.writeText(link).catch(() => {});
      // Update local state
      setSelected((prev) => prev ? { ...prev, client_token: token } : prev);
      setDevisList((prev) => prev.map((d) => d.id === devis.id ? { ...d, client_token: token } : d));
      toast.success('Lien copié dans le presse-papier !');
    } catch { toast.error('Erreur réseau'); }
    finally { setGeneratingLink(false); }
  };

  const sendEmailLink = async (devis: DevisPro, link: string) => {
    const email = devis.client?.email;
    if (!email) { toast.error('Pas d\'adresse email pour cette cliente'); return; }
    const firstName = clientFirstName(devis.client?.firstName, devis.client?.lastName);
    const itemLines = devis.items
      .filter((i) => !i.isBonus)
      .slice(0, 6)
      .map((i) => `• ${i.name}${i.qty > 1 ? ` x${i.qty}` : ''}`)
      .join('\n');
    setSendingEmail(true);
    try {
      const res = await fetch(`/api/devis-pro/${devis.id}/send-link-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, firstName, link, itemLines, amount: devis.client_pays, numero: devis.numero }),
      });
      if (res.ok) toast.success('Email envoyé ✓');
      else toast.error('Erreur envoi email');
    } catch { toast.error('Erreur réseau'); }
    finally { setSendingEmail(false); }
  };

  const sendWhatsAppWithLink = async (devis: DevisPro, link: string) => {
    const phone = devis.client?.whatsapp ?? devis.client?.phone;
    const firstName = clientFirstName(devis.client?.firstName, devis.client?.lastName);
    const itemLines = devis.items
      .filter((i) => !i.isBonus)
      .slice(0, 6)
      .map((i) => `• ${i.name}${i.qty > 1 ? ` x${i.qty}` : ''}`)
      .join('\n');

    const msg = devis.is_general
      ? [
          `Bonjour ${firstName} 👋`,
          '',
          `✨ *Le Monde de l'Esthétique* — Votre partenaire beauté professionnel`,
          '',
          `Votre espace commande personnel est prêt 🎯`,
          '',
          itemLines ? `Vos essentiels du moment :\n${itemLines}` : '',
          itemLines ? `💰 *${fmtMoney(devis.client_pays)}*` : '',
          '',
          `🔗 *Commandez en 1 clic, à tout moment :*`,
          link,
          '',
          `💎 Tarifs pro exclusifs · Stock premium · Réassort pensé pour vous`,
          `Modifiez, ajoutez, confirmez — on s'occupe du reste 🤝`,
          '',
          `— *Le Monde de l'Esthétique*`,
        ].filter(l => l !== null).join('\n')
      : [
          `Bonjour ${firstName} 🌸`,
          '',
          `✨ *Le Monde de l'Esthétique* vous a préparé un devis sur mesure !`,
          '',
          `Votre sélection :`,
          itemLines,
          `💰 *${fmtMoney(devis.client_pays)}*`,
          '',
          `👉 Consultez et confirmez votre commande en 1 clic :`,
          link,
          '',
          `Des questions ? On est là pour vous 💬`,
          `— *Le Monde de l'Esthétique*, votre partenaire beauté ✨`,
        ].join('\n');

    if (phone) {
      const clean = phone.replace(/\s/g, '');
      const intl = clean.startsWith('0') ? '+596' + clean.slice(1) : clean.startsWith('+') ? clean : '+596' + clean;
      window.open(`https://wa.me/${intl}?text=${encodeURIComponent(msg)}`, '_blank');
    }

    // Also send by email if client has email
    const email = devis.client?.email;
    if (email) {
      try {
        const res = await fetch(`/api/devis-pro/${devis.id}/send-link-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, firstName, link, itemLines, amount: devis.client_pays, numero: devis.numero }),
        });
        if (res.ok) {
          toast.success(phone ? 'Lien envoyé par WhatsApp et par email ✓' : 'Email envoyé ✓');
        } else {
          toast.warning(phone ? 'WhatsApp ouvert — email non envoyé' : 'Échec envoi email');
        }
      } catch {
        if (phone) toast.success('Lien ouvert dans WhatsApp ✓');
        else toast.error('Erreur réseau — email non envoyé');
      }
    } else if (phone) {
      toast.success('Lien ouvert dans WhatsApp ✓');
    }
  };

  // ── Print bordereau de préparation ───────────────────────────────────────
  const printBordereau = (devis: DevisPro) => {
    const client = devis.client;
    const clientName = client ? `${clientFirstName(client.firstName, client.lastName)} ${client.lastName ?? ''}`.trim() : 'Cliente';
    const dateStr = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    const isLivraison = devis.type_expedition === 'livraison';
    const restant = Math.max(0, devis.client_pays - (devis.paye_total ?? 0));

    const itemsHtml = devis.items.map(item => {
      const img = item.imageUrl
        ? `<img src="${item.imageUrl}" style="width:72px;height:72px;object-fit:cover;border-radius:8px;border:1px solid #e5e7eb;" />`
        : `<div style="width:72px;height:72px;border-radius:8px;background:#f3f4f6;border:1px solid #e5e7eb;display:flex;align-items:center;justify-content:center;font-size:24px;">📦</div>`;
      const isBonus = item.isBonus;
      const discountPct = item.discountPct ?? 0;
      const unitPrice = (item.sellPrice ?? item.price ?? 0) * (1 - discountPct / 100);
      const lineTotal = unitPrice * item.qty;
      return `
        <div style="display:flex;align-items:center;gap:14px;padding:10px 0;border-bottom:1px solid #f3f4f6;">
          <div style="flex-shrink:0;">${img}</div>
          <div style="flex:1;min-width:0;">
            <p style="margin:0;font-size:13px;font-weight:700;color:#111;">${item.name}</p>
            <p style="margin:2px 0 0;font-size:11px;color:#6b7280;">${item.ref ?? ''}${isBonus ? ' · <span style="color:#d97706;font-weight:700;">Budget Pro offert</span>' : ''}</p>
            ${discountPct > 0 ? `<p style="margin:2px 0 0;font-size:11px;color:#b45309;">Remise -${discountPct}% · ${unitPrice.toFixed(2)} €/u</p>` : ''}
          </div>
          <div style="flex-shrink:0;text-align:right;">
            <p style="margin:0;font-size:18px;font-weight:800;color:#111;">×${item.qty}</p>
            <p style="margin:2px 0 0;font-size:11px;color:${isBonus ? '#d97706' : '#6b7280'};">${isBonus ? 'Offert' : lineTotal.toFixed(2) + ' €'}</p>
          </div>
        </div>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Bordereau — ${devis.numero ?? devis.id}</title>
  <style>
    @media print { body { margin: 0; } @page { margin: 16mm; } }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111; background: #fff; max-width: 700px; margin: 0 auto; padding: 24px 20px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 14px; margin-bottom: 18px; }
    .store { font-size: 18px; font-weight: 800; letter-spacing: -0.5px; }
    .store-sub { font-size: 11px; color: #6b7280; margin-top: 2px; }
    .doc-title { font-size: 20px; font-weight: 900; letter-spacing: -0.5px; text-align: right; }
    .doc-num { font-size: 12px; color: #6b7280; text-align: right; margin-top: 2px; }
    .info-row { display: flex; gap: 24px; margin-bottom: 14px; }
    .info-block { flex: 1; background: #f9fafb; border-radius: 10px; padding: 10px 14px; }
    .info-block-label { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #9ca3af; margin-bottom: 4px; }
    .info-block-value { font-size: 13px; font-weight: 700; color: #111; }
    .info-block-sub { font-size: 11px; color: #6b7280; margin-top: 2px; }
    .items-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #9ca3af; margin: 18px 0 6px; }
    .totals { margin-top: 16px; border-top: 2px solid #111; padding-top: 12px; display: flex; justify-content: flex-end; gap: 32px; }
    .total-item { text-align: right; }
    .total-label { font-size: 11px; color: #6b7280; font-weight: 600; }
    .total-value { font-size: 16px; font-weight: 800; color: #111; }
    .total-value.red { color: #dc2626; }
    .notes-box { margin-top: 14px; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 10px; padding: 10px 14px; }
    .notes-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #c2410c; margin-bottom: 4px; }
    .notes-text { font-size: 12px; color: #9a3412; white-space: pre-line; }
    .footer { margin-top: 20px; text-align: center; font-size: 10px; color: #d1d5db; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="store">Le Monde de l'Esthétique</div>
      <div class="store-sub">Bordereau de préparation · ${dateStr}</div>
    </div>
    <div>
      <div class="doc-title">📋 PRÉPARATION</div>
      <div class="doc-num">${devis.numero ?? devis.id}</div>
    </div>
  </div>

  <div class="info-row">
    <div class="info-block">
      <div class="info-block-label">Cliente</div>
      <div class="info-block-value">${clientName}</div>
      ${client?.phone || client?.whatsapp ? `<div class="info-block-sub">📞 ${client.whatsapp ?? client.phone}</div>` : ''}
    </div>
    <div class="info-block" style="background:${isLivraison ? '#eff6ff' : '#f0fdf4'};">
      <div class="info-block-label">Expédition</div>
      <div class="info-block-value">${isLivraison ? '🚚 Livraison' : '🏪 Retrait boutique'}</div>
      ${isLivraison && devis.adresse_livraison ? `<div class="info-block-sub" style="white-space:pre-line;">${devis.adresse_livraison}</div>` : ''}
    </div>
    <div class="info-block" style="background:${restant > 0 ? '#fef2f2' : '#f0fdf4'};">
      <div class="info-block-label">Paiement</div>
      <div class="info-block-value" style="color:${restant > 0 ? '#dc2626' : '#16a34a'};">${restant > 0 ? `Reste ${restant.toFixed(2)} €` : '✅ Soldé'}</div>
      <div class="info-block-sub">Payé : ${(devis.paye_total ?? 0).toFixed(2)} € / ${devis.client_pays.toFixed(2)} €</div>
    </div>
  </div>

  ${devis.notes_preparation ? `<div class="notes-box"><div class="notes-label">📝 Notes de préparation</div><div class="notes-text">${devis.notes_preparation}</div></div>` : ''}

  <div class="items-title">${devis.items.length} article${devis.items.length > 1 ? 's' : ''}</div>
  ${itemsHtml}

  <div class="totals">
    <div class="total-item">
      <div class="total-label">Total TTC</div>
      <div class="total-value">${devis.total_ttc.toFixed(2)} €</div>
    </div>
    <div class="total-item">
      <div class="total-label">Client paie</div>
      <div class="total-value">${devis.client_pays.toFixed(2)} €</div>
    </div>
    ${restant > 0 ? `<div class="total-item"><div class="total-label">Reste à encaisser</div><div class="total-value red">${restant.toFixed(2)} €</div></div>` : `<div class="total-item"><div class="total-label">Statut</div><div class="total-value" style="color:#16a34a;">✅ Payé</div></div>`}
  </div>

  <div class="footer">Le Monde de l'Esthétique — Imprimé le ${new Date().toLocaleDateString('fr-FR')}</div>
  <script>window.onload = () => { window.print(); }<\/script>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=800,height=900');
    if (win) { win.document.write(html); win.document.close(); }
  };

  // ── Generate Stripe payment link ───────────────────────────────────────────
  const generateStripeLink = async (devis: DevisPro) => {
    setGeneratingStripe(true);
    setStripeLink(null);
    try {
      const res = await fetch(`/api/devis-pro/${devis.id}/stripe-session`, { method: 'POST' });
      const json = await res.json();
      if (json.error) { toast.error(json.error); return; }
      setStripeLink(json.url);
      await navigator.clipboard.writeText(json.url).catch(() => {});
      toast.success(`Lien Stripe copié — ${fmtMoney(json.amount)} à encaisser`);
    } catch { toast.error('Erreur réseau'); }
    finally { setGeneratingStripe(false); }
  };

  const sendStripeWhatsApp = (devis: DevisPro, url: string) => {
    const phone = devis.client?.whatsapp ?? devis.client?.phone;
    if (!phone) { toast.error('Pas de numéro WhatsApp'); return; }
    const clean = phone.replace(/\s/g, '');
    const intl = clean.startsWith('0') ? '+596' + clean.slice(1) : clean.startsWith('+') ? clean : '+596' + clean;
    const firstName = clientFirstName(devis.client?.firstName, devis.client?.lastName);
    const remaining = Math.max(0, devis.client_pays - (devis.paye_total ?? 0));
    const msg = [
      `Bonjour ${firstName} 🌸`,
      '',
      `Pour finaliser votre commande *${devis.numero ?? ''}*, voici votre lien de paiement sécurisé :`,
      '',
      `💳 *${fmtMoney(remaining)} à régler*`,
      url,
      '',
      `Le paiement est sécurisé par Stripe. Une fois validé, nous préparons votre commande 🙏`,
      `— Le Monde de l'Esthétique ✨`,
    ].join('\n');
    window.open(`https://wa.me/${intl}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  const sendStripeEmail = async (devis: DevisPro, url: string) => {
    const email = devis.client?.email;
    if (!email) { toast.error('Pas d\'adresse email pour cette cliente'); return; }
    const firstName = clientFirstName(devis.client?.firstName, devis.client?.lastName);
    const remaining = Math.max(0, devis.client_pays - (devis.paye_total ?? 0));
    setSendingEmail(true);
    try {
      const res = await fetch(`/api/devis-pro/${devis.id}/send-link-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          firstName,
          link: url,
          itemLines: devis.items.filter((i) => !i.isBonus).slice(0, 6).map((i) => `• ${i.name}${i.qty > 1 ? ` x${i.qty}` : ''}`).join('\n'),
          amount: remaining,
          numero: devis.numero,
          subject: `Lien de paiement — Commande ${devis.numero ?? ''}`,
        }),
      });
      if (res.ok) toast.success('Email envoyé ✓');
      else toast.error('Erreur envoi email');
    } catch { toast.error('Erreur réseau'); }
    finally { setSendingEmail(false); }
  };

  // ─── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-screen bg-background overflow-hidden">
      {/* ── Left panel: list ── */}
      <div className={`flex flex-col flex-1 min-w-0 ${selected ? 'hidden lg:flex' : 'flex'}`}>
        {/* Header */}
        <div className="shrink-0 bg-white border-b border-border px-6 py-4">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <a href="/" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition-colors" title="Retour au menu">
                <Icon name="ArrowLeftIcon" size={18} />
              </a>
              <div>
                <h1 className="text-xl font-800 text-foreground tracking-tight">Devis Pro</h1>
                <p className="text-xs text-muted-foreground mt-0.5">Gestion des devis professionnels</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={runMigration}
                disabled={migrating}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-600 text-muted-foreground border border-border rounded-xl hover:bg-muted transition-colors"
                title="Importer les anciens devis depuis les fiches clients"
              >
                {migrating ? <Icon name="ArrowPathIcon" size={14} className="animate-spin" /> : <Icon name="ArrowDownTrayIcon" size={14} />}
                Importer anciens
              </button>
              <button
                onClick={() => setShowNewDevis(true)}
                className="flex items-center gap-2 px-4 py-2 bg-pink-500 text-white rounded-xl text-sm font-700 hover:bg-pink-600 transition-colors"
              >
                💅 Fiche Pro + Nouveau devis
              </button>
            </div>
          </div>

          {/* Réponses reçues alert */}
          {stats.reponsesRecues > 0 && !bannerDismissed && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 mb-3 flex items-center gap-3">
              <span className="text-2xl">📬</span>
              <div>
                <p className="text-sm font-bold text-amber-800">
                  {stats.reponsesRecues} réponse{stats.reponsesRecues > 1 ? 's' : ''} reçue{stats.reponsesRecues > 1 ? 's' : ''} — action requise
                </p>
                <p className="text-xs text-amber-600">Cliquez sur un devis ✅ ou ✏️ pour confirmer et lancer la préparation.</p>
              </div>
              <button onClick={() => setActiveTab('client_valide')} className="ml-auto text-xs underline text-amber-700 hover:text-amber-900 flex-shrink-0">Voir</button>
              <button onClick={() => setBannerDismissed(true)} className="p-1 rounded-lg text-amber-400 hover:text-amber-700 hover:bg-amber-100 transition-colors flex-shrink-0" title="Fermer">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          )}

          {/* Dashboard stats */}
          <div className="grid grid-cols-4 gap-3 mb-4">
            <div className="bg-gradient-to-br from-indigo-50 to-white border border-indigo-100 rounded-xl p-3">
              <p className="text-[10px] font-700 uppercase tracking-widest text-indigo-400 mb-0.5">Pipeline</p>
              <p className="text-lg font-800 text-indigo-700">{fmtMoney(stats.pipeline)}</p>
            </div>
            <div className="bg-gradient-to-br from-blue-50 to-white border border-blue-100 rounded-xl p-3">
              <p className="text-[10px] font-700 uppercase tracking-widest text-blue-400 mb-0.5">À valider</p>
              <p className="text-lg font-800 text-blue-700">{stats.aValider}</p>
            </div>
            <div className="bg-gradient-to-br from-violet-50 to-white border border-violet-100 rounded-xl p-3">
              <p className="text-[10px] font-700 uppercase tracking-widest text-violet-400 mb-0.5">À préparer</p>
              <p className="text-lg font-800 text-violet-700">{stats.aPrepa}</p>
            </div>
            <div className="bg-gradient-to-br from-emerald-50 to-white border border-emerald-100 rounded-xl p-3 relative">
              <p className="text-[10px] font-700 uppercase tracking-widest text-emerald-400 mb-0.5">Prêts</p>
              <p className="text-lg font-800 text-emerald-700">{stats.prets}</p>
              {stats.reponsesRecues > 0 && (
                <span className="absolute -top-1 -right-1 w-5 h-5 bg-amber-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">{stats.reponsesRecues}</span>
              )}
            </div>
          </div>

          {/* Top products widget */}
          {topProducts.length > 0 && (
            <div className="bg-amber-50 border border-amber-100 rounded-xl px-4 py-3 mb-4">
              <p className="text-[10px] font-700 uppercase tracking-widest text-amber-600 mb-2">Top produits demandés (devis actifs)</p>
              <div className="flex items-center gap-3 flex-wrap">
                {topProducts.map((p) => (
                  <div key={p.key} className="flex items-center gap-1.5">
                    {p.imageUrl ? (
                      <img src={p.imageUrl} alt="" className="w-6 h-6 rounded object-cover border border-amber-200" />
                    ) : (
                      <div className="w-6 h-6 rounded bg-amber-100 border border-amber-200 flex items-center justify-center">
                        <Icon name="CubeIcon" size={10} className="text-amber-400" />
                      </div>
                    )}
                    <span className="text-xs font-600 text-amber-800">{p.name}</span>
                    <span className="text-[10px] text-amber-500 bg-amber-100 px-1.5 rounded-full">{p.count}x</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Search */}
          <div className="relative">
            <Icon name="MagnifyingGlassIcon" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher client, numéro, produit..."
              className="w-full pl-8 pr-4 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
            />
          </div>
        </div>

        {/* Tabs */}
        <div className="shrink-0 bg-white border-b border-border px-4">
          <div className="flex items-center gap-0.5 overflow-x-auto scrollbar-hide py-2">
            {!showRelancesView && !showProductDemand && STATUTS.map((s) => (
              <button
                key={s.key}
                onClick={() => setActiveTab(s.key as Statut | 'tous')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-700 whitespace-nowrap transition-colors ${
                  activeTab === s.key ? `${s.bg} ${s.color}` : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {s.label}
                {(tabCounts[s.key] ?? 0) > 0 && (
                  <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-800 ${activeTab === s.key ? `${s.color} bg-white/60` : 'bg-muted text-muted-foreground'}`}>
                    {tabCounts[s.key]}
                  </span>
                )}
              </button>
            ))}
            <button
              onClick={() => {
                const next = !showProductDemand;
                setShowProductDemand(next);
                setShowRelancesView(false);
                setSelected(null);
                if (next) fetchProductDemand(productDemandScope);
              }}
              className={`ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-700 whitespace-nowrap transition-colors ${
                showProductDemand ? 'bg-amber-100 text-amber-700' : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              📦 Produits
            </button>
            <button
              onClick={() => { setShowRelancesView(!showRelancesView); setShowProductDemand(false); setSelected(null); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-700 whitespace-nowrap transition-colors ${
                showRelancesView ? 'bg-violet-100 text-violet-700' : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              🔔 Relances
              {relancesData.overdue.length > 0 && (
                <span className="text-[9px] px-1.5 py-0.5 rounded-full font-800 bg-red-500 text-white">
                  {relancesData.overdue.length}
                </span>
              )}
            </button>
            <Link href="/relances" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-700 whitespace-nowrap bg-violet-500 text-white hover:bg-violet-600 transition-colors">
              📋 Relances Pro
            </Link>
          </div>
        </div>

        {/* Badge filter row */}
        {!showRelancesView && !showProductDemand && (
          <div className="shrink-0 bg-white border-b border-border px-4 py-2 flex items-center gap-2">
            <span className="text-[10px] font-700 uppercase tracking-widest text-muted-foreground shrink-0">Badge :</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                onClick={() => setBadgeFilter(null)}
                className={`text-[10px] font-700 px-2.5 py-1 rounded-full transition-colors ${!badgeFilter ? 'bg-gray-200 text-gray-700' : 'text-muted-foreground hover:bg-muted'}`}
              >
                Tous
              </button>
              {BADGES.map((b) => (
                <button
                  key={b.key}
                  onClick={() => setBadgeFilter(badgeFilter === b.key ? null : b.key)}
                  className={`text-[10px] font-700 px-2.5 py-1 rounded-full transition-colors ${badgeFilter === b.key ? `${b.bg} ${b.color}` : 'text-muted-foreground hover:bg-muted'}`}
                >
                  {b.emoji} {b.label}
                </button>
              ))}
              <button
                onClick={() => setBadgeFilter(badgeFilter === '__general__' ? null : '__general__')}
                className={`text-[10px] font-700 px-2.5 py-1 rounded-full transition-colors ${badgeFilter === '__general__' ? 'bg-amber-100 text-amber-700' : 'text-muted-foreground hover:bg-muted'}`}
              >
                📌 Général
              </button>
              <button
                onClick={() => setPaidFilter(!paidFilter)}
                className={`text-[10px] font-700 px-2.5 py-1 rounded-full transition-colors ${paidFilter ? 'bg-emerald-100 text-emerald-700' : 'text-muted-foreground hover:bg-muted'}`}
              >
                💰 Payé
              </button>
            </div>
            {(badgeFilter || paidFilter) && (
              <span className="ml-auto text-[10px] text-muted-foreground shrink-0">{filtered.length} devis</span>
            )}
          </div>
        )}

        {/* Employee filter row */}
        {!showRelancesView && !showProductDemand && activeEmployees.length > 0 && (
          <div className="shrink-0 bg-white border-b border-border px-4 py-2 flex items-center gap-2">
            <span className="text-[10px] font-700 uppercase tracking-widest text-muted-foreground shrink-0">Par :</span>
            <div className="flex items-center gap-1.5 flex-wrap flex-1">
              <button
                onClick={() => setEmployeeFilter(null)}
                className={`text-[10px] font-700 px-2.5 py-1 rounded-full transition-colors ${!employeeFilter ? 'bg-violet-200 text-violet-700' : 'text-muted-foreground hover:bg-muted'}`}
              >
                Toutes
              </button>
              {activeEmployees.map((emp) => (
                <button
                  key={emp.id}
                  onClick={() => setEmployeeFilter(employeeFilter === emp.id ? null : emp.id)}
                  className={`flex items-center gap-1.5 text-[10px] font-700 px-2.5 py-1 rounded-full transition-colors ${employeeFilter === emp.id ? 'bg-violet-100 text-violet-700 ring-1 ring-violet-300' : 'text-muted-foreground hover:bg-muted'}`}
                >
                  <span className="w-4 h-4 rounded-full bg-violet-500 text-white text-[8px] font-800 flex items-center justify-center shrink-0 leading-none">
                    {emp.avatarInitials || emp.fullName.slice(0, 2).toUpperCase()}
                  </span>
                  {emp.fullName.split(' ')[0]}
                  <span className="text-[9px] opacity-60">({emp.count})</span>
                </button>
              ))}
            </div>
            {employeeFilter && (
              <span className="ml-auto text-[10px] text-muted-foreground shrink-0">{filtered.length} devis</span>
            )}
          </div>
        )}

        {/* ── Product Demand View ────────────────────────────────────────────── */}
        {showProductDemand && (
          <div className="flex-1 overflow-y-auto">
            {/* Header */}
            <div className="sticky top-0 bg-white border-b border-border px-4 py-3 z-10">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setShowProductDemand(false)}
                    className="flex items-center gap-1 text-sm font-600 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    ← Retour
                  </button>
                  <div>
                    <p className="text-sm font-700 text-foreground">📦 Recensement produits — Devis clients</p>
                    <p className="text-xs text-muted-foreground">{productDemandData.length} produits · {productDemandTotal} devis analysés</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Scope toggle */}
                  <div className="flex items-center bg-muted rounded-lg p-0.5 text-[11px] font-700">
                    {(['active', 'all'] as const).map((s) => (
                      <button
                        key={s}
                        onClick={() => { setProductDemandScope(s); fetchProductDemand(s); }}
                        className={`px-3 py-1 rounded-md transition-colors ${productDemandScope === s ? 'bg-white shadow text-foreground' : 'text-muted-foreground'}`}
                      >
                        {s === 'active' ? 'Envoyés actifs' : 'Envoyés + livrés'}
                      </button>
                    ))}
                  </div>
                  {/* Sort toggle */}
                  <div className="flex items-center bg-muted rounded-lg p-0.5 text-[11px] font-700">
                    {([['devis', 'Nb devis'], ['qty', 'Quantité'], ['stock', 'Stock ↑']] as const).map(([k, l]) => (
                      <button
                        key={k}
                        onClick={() => setProductDemandSort(k as any)}
                        className={`px-3 py-1 rounded-md transition-colors ${productDemandSort === k ? 'bg-white shadow text-foreground' : 'text-muted-foreground'}`}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => fetchProductDemand(productDemandScope)}
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
                    title="Rafraîchir"
                  >
                    <Icon name="ArrowPathIcon" size={14} className={productDemandLoading ? 'animate-spin' : ''} />
                  </button>
                </div>
              </div>
            </div>

            {/* Table */}
            {productDemandLoading ? (
              <div className="flex items-center justify-center py-20">
                <Icon name="ArrowPathIcon" size={24} className="animate-spin text-muted-foreground" />
              </div>
            ) : productDemandData.length === 0 ? (
              <div className="text-center py-20 text-muted-foreground text-sm">Aucun produit trouvé</div>
            ) : (
              <div className="p-4">
                <div className="bg-white rounded-xl border border-border overflow-hidden">
                  {/* Column headers */}
                  <div className="grid grid-cols-[2fr_1fr_80px_80px_80px_80px] gap-2 px-4 py-2 bg-muted/50 border-b border-border text-[10px] font-800 uppercase tracking-widest text-muted-foreground">
                    <span>Produit</span>
                    <span>Réf</span>
                    <span className="text-center">Devis</span>
                    <span className="text-center">Qté totale</span>
                    <span className="text-center">Stock</span>
                    <span className="text-center">Min</span>
                  </div>
                  {[...productDemandData]
                    .sort((a, b) => {
                      if (productDemandSort === 'qty') return b.totalQty - a.totalQty;
                      if (productDemandSort === 'stock') return (a.stock ?? 999) - (b.stock ?? 999);
                      return b.devisCount - a.devisCount;
                    })
                    .map((p, i) => {
                      const isLowStock = p.stock !== null && p.minStock !== null && p.stock < p.minStock;
                      const isZeroStock = p.stock === 0;
                      return (
                        <div
                          key={p.productId}
                          className={`grid grid-cols-[2fr_1fr_80px_80px_80px_80px] gap-2 items-center px-4 py-2.5 border-b border-border last:border-0 hover:bg-muted/30 transition-colors ${isZeroStock ? 'bg-red-50/40' : isLowStock ? 'bg-amber-50/40' : ''}`}
                        >
                          {/* Product name + image */}
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[10px] text-muted-foreground w-5 shrink-0">{i + 1}</span>
                            {p.imageUrl ? (
                              <img src={p.imageUrl} alt="" className="w-8 h-8 rounded-lg object-cover border border-border shrink-0" />
                            ) : (
                              <div className="w-8 h-8 rounded-lg bg-muted border border-border shrink-0 flex items-center justify-center">
                                <Icon name="CubeIcon" size={12} className="text-muted-foreground" />
                              </div>
                            )}
                            <span className="text-xs font-600 text-foreground truncate">{p.name}</span>
                          </div>
                          {/* Ref */}
                          <span className="text-[11px] text-muted-foreground truncate">{p.ref || '—'}</span>
                          {/* Devis count */}
                          <div className="text-center">
                            <span className="inline-flex items-center justify-center min-w-[28px] h-6 px-2 rounded-full text-[11px] font-800 bg-amber-100 text-amber-700">
                              {p.devisCount}
                            </span>
                          </div>
                          {/* Total qty */}
                          <div className="text-center">
                            <span className="text-xs font-700 text-foreground">{p.totalQty}</span>
                          </div>
                          {/* Stock */}
                          <div className="text-center">
                            <span className={`text-xs font-700 ${isZeroStock ? 'text-red-600' : isLowStock ? 'text-amber-600' : 'text-emerald-600'}`}>
                              {p.stock ?? '—'}
                            </span>
                          </div>
                          {/* Min stock */}
                          <div className="text-center">
                            <span className="text-xs text-muted-foreground">{p.minStock ?? '—'}</span>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Relances Dashboard ─────────────────────────────────────────────── */}
        {showRelancesView && (
          <div className="flex-1 overflow-y-auto p-4 space-y-6">
            {/* Back button */}
            <button
              onClick={() => { setShowRelancesView(false); setSelected(null); }}
              className="flex items-center gap-2 text-sm font-600 text-muted-foreground hover:text-foreground transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Retour aux devis
            </button>
            {/* Stats */}
            <div className="grid grid-cols-4 gap-3">
              {[
                { label: 'En retard', value: relancesData.overdue.length, color: 'bg-red-50 border-red-200 text-red-700' },
                { label: 'Cette semaine', value: relancesData.upcoming.length, color: 'bg-orange-50 border-orange-200 text-orange-700' },
                { label: 'Planifiées', value: relancesData.planned.length, color: 'bg-blue-50 border-blue-200 text-blue-700' },
                { label: 'Envoyées', value: relancesData.sent.length, color: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
              ].map((s) => (
                <div key={s.label} className={`${s.color} border rounded-2xl p-3 text-center`}>
                  <p className="text-2xl font-800">{s.value}</p>
                  <p className="text-[11px] font-600 mt-0.5">{s.label}</p>
                </div>
              ))}
            </div>

            {/* Overdue */}
            {relancesData.overdue.length > 0 && (
              <RelanceSection title="🔴 En retard — à envoyer maintenant" devis={relancesData.overdue} rowColor="border-red-200 bg-red-50/30"
                onSelect={setSelected} onSend={sendAutoRelanceNow} sendingId={sendingAutoRelance ? '__any__' : ''} />
            )}

            {/* Upcoming */}
            {relancesData.upcoming.length > 0 && (
              <RelanceSection title="🟠 Cette semaine" devis={relancesData.upcoming} rowColor="border-orange-200 bg-orange-50/30"
                onSelect={setSelected} onSend={sendAutoRelanceNow} sendingId={sendingAutoRelance ? '__any__' : ''} />
            )}

            {/* Sent */}
            {relancesData.sent.length > 0 && (
              <RelanceSection title="✅ Envoyées" devis={relancesData.sent} rowColor="border-emerald-200 bg-emerald-50/30"
                onSelect={setSelected} onSend={sendAutoRelanceNow} sendingId={sendingAutoRelance ? '__any__' : ''} />
            )}

            {/* Planned */}
            {relancesData.planned.length > 0 && (
              <RelanceSection title="📅 Planifiées (au-delà de 7 jours)" devis={relancesData.planned} rowColor="border-blue-200 bg-blue-50/30"
                onSelect={setSelected} onSend={sendAutoRelanceNow} sendingId={sendingAutoRelance ? '__any__' : ''} />
            )}

            {relancesData.total === 0 && (
              <div className="flex flex-col items-center gap-3 py-16 text-center">
                <p className="text-3xl">🔔</p>
                <p className="text-sm font-600 text-foreground">Aucune relance configurée</p>
                <p className="text-xs text-muted-foreground">Ouvrez un devis et définissez une "Date de réassort" pour activer les relances automatiques.</p>
              </div>
            )}
          </div>
        )}

        {/* List */}
        {!showRelancesView && !showProductDemand && <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {loading ? (
            <div className="flex items-center justify-center py-16">
              <Icon name="ArrowPathIcon" size={24} className="animate-spin text-muted-foreground" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Icon name="DocumentTextIcon" size={36} className="text-border" />
              <p className="text-sm text-muted-foreground">
                {search.trim() ? `Aucun devis pour "${search}"` : 'Aucun devis dans cette catégorie'}
              </p>
              {devisList.length === 0 && (
                <button onClick={runMigration} disabled={migrating} className="flex items-center gap-1.5 px-4 py-2 text-sm font-600 border border-border rounded-xl hover:bg-muted transition-colors">
                  {migrating ? <Icon name="ArrowPathIcon" size={14} className="animate-spin" /> : <Icon name="ArrowDownTrayIcon" size={14} />}
                  Importer les anciens devis
                </button>
              )}
            </div>
          ) : (
            (() => {
              // Count non-cancelled devis per client (annulé excluded)
              const clientDevisCount: Record<string, number> = {};
              for (const d of devisList) {
                if (d.client_id && d.statut !== 'annule') clientDevisCount[d.client_id] = (clientDevisCount[d.client_id] ?? 0) + 1;
              }
              return filtered.map((devis) => {
              const badge = statutBadge(devis.statut);
              const days = daysSince(devis.sent_at ?? devis.created_at);
              const isUrgent = devis.statut === 'envoye' && (days ?? 0) >= 3;
              const multiDevisCount = devis.client_id ? (clientDevisCount[devis.client_id] ?? 1) : 1;
              return (
                <button
                  key={devis.id}
                  onClick={() => setSelected(devis)}
                  className={`w-full text-left border rounded-2xl p-4 hover:shadow-sm transition-all ${
                    selected?.id === devis.id ? 'bg-white border-primary ring-2 ring-primary/20' :
                    devis.statut === 'livre' ? 'bg-teal-50/60 border-teal-200' :
                    isUrgent ? 'bg-white border-orange-200' : 'bg-white border-border'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <span className="text-[11px] font-800 text-primary">
                          {devis.client?.firstName?.[0]}{devis.client?.lastName?.[0]}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-sm font-700 text-foreground truncate">
                            {devis.client?.firstName} {devis.client?.lastName}
                          </p>
                          {multiDevisCount > 1 && (
                            <span className="shrink-0 text-[10px] font-800 px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700">
                              {multiDevisCount} devis
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-muted-foreground">
                          {devis.numero ?? '—'}
                          {devis.created_by && (
                            <span className="ml-1.5 text-violet-600">· {devis.created_by.first_name} {devis.created_by.last_name}</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 flex-wrap justify-end">
                      {devis.badge && (() => { const b = BADGES.find((x) => x.key === devis.badge); return b ? (
                        <span className={`shrink-0 text-[10px] font-700 px-2 py-0.5 rounded-full ${b.bg} ${b.color}`}>{b.emoji} {b.label}</span>
                      ) : null; })()}
                      <span className={`shrink-0 text-[10px] font-700 px-2 py-1 rounded-full ${badge.bg} ${badge.color}`}>
                        {badge.label}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-800 text-foreground">{fmtMoney(devis.client_pays)}</span>
                      <span className="text-[10px] text-muted-foreground">{devis.items.length} article{devis.items.length !== 1 ? 's' : ''}</span>
                      {devis.type_expedition === 'livraison' && (
                        <span className="text-[10px] text-blue-500 bg-blue-50 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                          <Icon name="TruckIcon" size={9} /> Livraison
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {devis.paye_total > 0 && (
                        <span className="text-[10px] text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-full">
                          Payé {fmtMoney(devis.paye_total)}
                        </span>
                      )}
                      {devis.paye_total > 0 && devis.paye_total < devis.client_pays && (
                        <span className="text-[10px] text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded-full font-700">
                          Reste {fmtMoney(devis.client_pays - devis.paye_total)}
                        </span>
                      )}
                      {isUrgent && (
                        <span className="text-[10px] text-orange-500 bg-orange-50 px-1.5 py-0.5 rounded-full">
                          {days}j sans réponse
                        </span>
                      )}
                      <span className="text-[10px] text-muted-foreground">{fmtDate(devis.created_at)}</span>
                      {(devis.client?.phone || devis.client?.whatsapp) && (
                        <button
                          onClick={(e) => { e.stopPropagation(); sendWhatsApp(devis); }}
                          className="p-1 rounded-lg text-green-500 hover:bg-green-50 transition-colors"
                          title="Relance WhatsApp"
                        >
                          <Icon name="ChatBubbleLeftEllipsisIcon" size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Item thumbnails */}
                  {devis.items.length > 0 && (
                    <div className="flex items-center gap-1 mt-2">
                      {devis.items.slice(0, 6).map((item, i) =>
                        item.imageUrl ? (
                          <img key={i} src={item.imageUrl} alt="" className="w-6 h-6 rounded object-cover border border-border" />
                        ) : (
                          <div key={i} className="w-6 h-6 rounded bg-muted border border-border flex items-center justify-center">
                            <Icon name="CubeIcon" size={9} className="text-muted-foreground" />
                          </div>
                        )
                      )}
                      {devis.items.length > 6 && (
                        <span className="text-[10px] text-muted-foreground">+{devis.items.length - 6}</span>
                      )}
                    </div>
                  )}
                </button>
              );
            });
            })()
          )}
        </div>}
      </div>

      {/* ── Right panel: detail ── */}
      {selected && (
        <div className="flex flex-col w-full lg:w-[520px] xl:w-[580px] border-l border-border bg-white overflow-hidden shrink-0">
          {/* Panel header */}
          <div className="shrink-0 px-5 py-4 border-b border-border">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-2">
                <button onClick={() => setSelected(null)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-muted hover:bg-muted/80 text-foreground text-xs font-600 transition-colors">
                  <Icon name="ArrowLeftIcon" size={14} />
                  Retour
                </button>
                <div>
                  <h2 className="text-base font-800 text-foreground">
                    {selected.client?.firstName} {selected.client?.lastName}
                  </h2>
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1 flex-wrap">
                    {selected.is_general && <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-800 bg-amber-100 text-amber-700 border border-amber-200">📌 DEVIS GÉNÉRAL</span>}
                    {selected.numero ?? '—'} · {fmtDate(selected.created_at)}
                    {selected.created_by && (
                      <span className="ml-2 px-1.5 py-0.5 bg-violet-50 text-violet-700 rounded-full text-[10px] font-700">
                        👤 {selected.created_by.first_name} {selected.created_by.last_name}
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {['brouillon', 'envoye', 'en_discussion', 'client_modifie'].includes(selected.statut) && (
                  <button
                    onClick={() => openEditDevis(selected)}
                    disabled={restoringItems}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-600 text-[11px] font-700 transition-colors disabled:opacity-50"
                    title="Modifier ce devis"
                  >
                    {restoringItems ? <Icon name="ArrowPathIcon" size={13} className="animate-spin" /> : <Icon name="PencilSquareIcon" size={13} />}
                    Modifier
                  </button>
                )}
                {/* Lien client interactif — masqué pour Généraux (lien déjà dans section amber ci-dessous) */}
                {!['livre', 'annule'].includes(selected.statut) && !selected.is_general && (
                  <button
                    onClick={async () => {
                      if (selected.client_token) {
                        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
                        const link = `${siteUrl}/devis/${selected.client_token}`;
                        setClientLink(link);
                        await navigator.clipboard.writeText(link).catch(() => {});
                        toast.success('Lien copié !');
                      } else {
                        await generateClientLink(selected);
                      }
                    }}
                    disabled={generatingLink}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-700 text-[11px] font-700 transition-colors disabled:opacity-50"
                    title="Générer et copier le lien client"
                  >
                    {generatingLink ? <Icon name="ArrowPathIcon" size={13} className="animate-spin" /> : <Icon name="LinkIcon" size={13} />}
                    Lien client
                  </button>
                )}
                {!['livre', 'annule'].includes(selected.statut) && (selected.client_pays - (selected.paye_total ?? 0)) > 0.50 && (
                  <button
                    onClick={() => generateStripeLink(selected)}
                    disabled={generatingStripe}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 text-violet-700 text-[11px] font-700 transition-colors disabled:opacity-50"
                    title="Générer un lien de paiement Stripe"
                  >
                    {generatingStripe ? <Icon name="ArrowPathIcon" size={13} className="animate-spin" /> : <Icon name="CreditCardIcon" size={13} />}
                    Stripe
                  </button>
                )}
                <button
                  onClick={() => sendWhatsApp(selected)}
                  className="p-2 rounded-xl border border-border hover:bg-green-50 hover:border-green-200 text-green-600 transition-colors"
                  title="Relancer sur WhatsApp"
                >
                  <Icon name="ChatBubbleLeftEllipsisIcon" size={15} />
                </button>
                <a
                  href={`/clients?id=${selected.client_id}`}
                  className="p-2 rounded-xl border border-border hover:bg-muted text-muted-foreground transition-colors"
                  title="Voir fiche client"
                >
                  <Icon name="UserIcon" size={15} />
                </a>
                {selected.pdf_url && (
                  <a href={selected.pdf_url} target="_blank" rel="noreferrer"
                    className="p-2 rounded-xl border border-border hover:bg-muted text-muted-foreground transition-colors" title="PDF devis client">
                    <Icon name="DocumentArrowDownIcon" size={15} />
                  </a>
                )}
                <button
                  onClick={() => printBordereau(selected)}
                  className="p-2 rounded-xl border border-border hover:bg-orange-50 hover:border-orange-200 text-orange-600 transition-colors"
                  title="Imprimer bordereau de préparation"
                >
                  <Icon name="PrinterIcon" size={15} />
                </button>
                <button onClick={() => setSelected(null)} className="hidden lg:block p-2 rounded-xl hover:bg-muted text-muted-foreground transition-colors">
                  <Icon name="XMarkIcon" size={15} />
                </button>
              </div>
            </div>

            {/* Status bar */}
            <div className="flex items-center gap-1.5 mt-3 flex-wrap">
              {STATUTS.filter((s) => s.key !== 'tous').map((s) => {
                const isActive = selected.statut === s.key;
                return (
                  <span key={s.key} className={`text-[10px] font-700 px-2 py-1 rounded-full transition-all ${isActive ? `${s.bg} ${s.color} ring-1 ring-current/30` : 'text-muted-foreground/40'}`}>
                    {s.label}
                  </span>
                );
              })}
            </div>

            {/* Badge selector */}
            {selected.statut !== 'annule' && (
              <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                <span className="text-[10px] font-700 uppercase tracking-widest text-muted-foreground shrink-0">Badge :</span>
                {BADGES.map((b) => (
                  <button
                    key={b.key}
                    onClick={() => saveBadge(selected.badge === b.key ? null : b.key)}
                    className={`text-[10px] font-700 px-2 py-1 rounded-full transition-all ${selected.badge === b.key ? `${b.bg} ${b.color} ring-1 ring-current/30` : 'text-muted-foreground/50 hover:bg-muted'}`}
                  >
                    {b.emoji} {b.label}
                  </button>
                ))}
                {selected.badge && (
                  <button onClick={() => saveBadge(null)} className="text-[10px] text-muted-foreground/60 hover:text-red-500 transition-colors px-1" title="Retirer le badge">✕ Retirer</button>
                )}
              </div>
            )}
          </div>

          {/* Panel body */}
          <div className="flex-1 overflow-y-auto">
            {/* Client response banner */}
            {(selected.statut === 'client_valide' || selected.statut === 'client_modifie') && (() => {
              // Check stock for all non-bonus, non-custom items in devis
              const outOfStock = selected.items.filter((i: any) => {
                if (i.isBonus || i.isCustom || String(i.id || '').startsWith('custom-')) return false;
                const productId = i.productId ?? i.id;
                const currentStock = stockMap[productId];
                return currentStock !== undefined && currentStock < (Number(i.qty) || 1);
              });
              return (
                <div className={`px-5 py-3 border-b ${selected.statut === 'client_valide' ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className={`text-sm font-bold ${selected.statut === 'client_valide' ? 'text-emerald-800' : 'text-amber-800'}`}>
                        {selected.statut === 'client_valide' ? '✅ Devis accepté par la cliente' : '✏️ Devis modifié par la cliente'}
                      </p>
                      {selected.client_responded_at && (
                        <p className={`text-xs mt-0.5 ${selected.statut === 'client_valide' ? 'text-emerald-600' : 'text-amber-600'}`}>
                          Le {new Date(selected.client_responded_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      )}
                    </div>
                    {selected.client_token && (
                      <button
                        onClick={() => {
                          const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
                          window.open(`${siteUrl}/devis/${selected.client_token}`, '_blank');
                        }}
                        className="text-xs underline text-gray-500 hover:text-gray-700 flex-shrink-0"
                      >
                        Voir page cliente
                      </button>
                    )}
                  </div>
                  {selected.statut === 'client_modifie' && (
                    <p className="text-xs text-amber-700 mt-1">Les produits ci-dessous ont été mis à jour par la cliente.</p>
                  )}
                  {/* Stock warning for items added by client */}
                  {outOfStock.length > 0 && (
                    <div className="mt-2 p-2 bg-red-50 border border-red-200 rounded-lg">
                      <p className="text-xs font-bold text-red-700">⚠️ Stock insuffisant pour :</p>
                      <ul className="mt-1 space-y-0.5">
                        {outOfStock.map((i: any, idx: number) => {
                          const productId = i.productId ?? i.id;
                          return (
                            <li key={idx} className="text-xs text-red-600">
                              • {i.name} — demandé : {i.qty}, en stock : {stockMap[productId] ?? 0}
                            </li>
                          );
                        })}
                      </ul>
                      <p className="text-xs text-red-500 mt-1">Ajustez les quantités avant de confirmer.</p>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Lien client panel (hidden for Généraux — their link is shown below in Général controls) */}
            {clientLink && selected.client_token && clientLink.includes(selected.client_token) && !selected.is_general && (
              <div className="mx-5 mt-4 p-3 bg-blue-50 border border-blue-200 rounded-xl">
                <p className="text-xs font-semibold text-blue-700 mb-2">🔗 Lien client généré</p>
                <div className="flex gap-2">
                  <input readOnly value={clientLink} className="flex-1 text-xs bg-white border border-blue-200 rounded-lg px-2 py-1.5 text-gray-700 truncate" />
                  <button
                    onClick={() => sendWhatsAppWithLink(selected, clientLink)}
                    className="px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-bold hover:bg-green-600 transition-colors flex items-center gap-1"
                  >
                    <Icon name="ChatBubbleLeftEllipsisIcon" size={13} />
                    WA
                  </button>
                  {selected.client?.email ? (
                    <button
                      onClick={() => sendEmailLink(selected, clientLink)}
                      disabled={sendingEmail}
                      className="px-3 py-1.5 rounded-lg bg-blue-500 text-white text-xs font-bold hover:bg-blue-600 disabled:opacity-50 transition-colors flex items-center gap-1"
                    >
                      <Icon name="EnvelopeIcon" size={13} />
                      {sendingEmail ? '...' : 'Mail'}
                    </button>
                  ) : (
                    <div title="Aucune adresse email enregistrée pour cette cliente" className="px-3 py-1.5 rounded-lg bg-gray-200 text-gray-400 text-xs font-bold flex items-center gap-1 cursor-not-allowed select-none">
                      <Icon name="EnvelopeIcon" size={13} />
                      Pas d'email
                    </div>
                  )}
                </div>
                <button onClick={() => setClientLink(null)} className="text-xs text-blue-400 hover:text-blue-600 mt-1">Masquer</button>
              </div>
            )}

            {/* Stripe payment link panel */}
            {stripeLink && (
              <div className="mx-5 mt-4 p-3 bg-violet-50 border border-violet-200 rounded-xl">
                <p className="text-xs font-semibold text-violet-700 mb-2">💳 Lien de paiement Stripe</p>
                <div className="flex gap-2">
                  <input readOnly value={stripeLink} className="flex-1 text-xs bg-white border border-violet-200 rounded-lg px-2 py-1.5 text-gray-700 truncate" />
                  <button
                    onClick={() => { navigator.clipboard.writeText(stripeLink); toast.success('Lien copié !'); }}
                    className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 transition-colors"
                    title="Copier"
                  >
                    <Icon name="ClipboardIcon" size={13} />
                  </button>
                  {(selected.client?.whatsapp || selected.client?.phone) && (
                    <button
                      onClick={() => sendStripeWhatsApp(selected, stripeLink)}
                      className="px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-bold hover:bg-green-600 transition-colors flex items-center gap-1"
                    >
                      <Icon name="ChatBubbleLeftEllipsisIcon" size={13} />
                      WA
                    </button>
                  )}
                  {selected.client?.email ? (
                    <button
                      onClick={() => sendStripeEmail(selected, stripeLink)}
                      disabled={sendingEmail}
                      className="px-3 py-1.5 rounded-lg bg-blue-500 text-white text-xs font-bold hover:bg-blue-600 disabled:opacity-50 transition-colors flex items-center gap-1"
                    >
                      <Icon name="EnvelopeIcon" size={13} />
                      {sendingEmail ? '...' : 'Mail'}
                    </button>
                  ) : (
                    <div title="Aucune adresse email" className="px-3 py-1.5 rounded-lg bg-gray-200 text-gray-400 text-xs font-bold flex items-center gap-1 cursor-not-allowed select-none">
                      <Icon name="EnvelopeIcon" size={13} />
                      Pas d'email
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-violet-500 mt-1">Le paiement sera automatiquement enregistré dans les paiements du devis.</p>
                <button onClick={() => setStripeLink(null)} className="text-xs text-violet-400 hover:text-violet-600 mt-0.5">Masquer</button>
              </div>
            )}

            {/* Amounts summary */}
            <div className="px-5 py-4 border-b border-border bg-muted/20">
              <div className="grid grid-cols-3 gap-3">
                <div className="text-center">
                  <p className="text-[10px] font-700 uppercase tracking-widest text-muted-foreground mb-0.5">Total TTC</p>
                  <p className="text-sm font-800 text-foreground">{fmtMoney(selected.total_ttc)}</p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] font-700 uppercase tracking-widest text-muted-foreground mb-0.5">Client paye</p>
                  <p className="text-sm font-800 text-primary">{fmtMoney(selected.client_pays)}</p>
                </div>
                <div className="text-center">
                  <p className="text-[10px] font-700 uppercase tracking-widest text-muted-foreground mb-0.5">Payé</p>
                  <p className={`text-sm font-800 ${selected.paye_total >= selected.client_pays ? 'text-emerald-600' : 'text-orange-600'}`}>
                    {fmtMoney(selected.paye_total)}
                  </p>
                </div>
              </div>
              {selected.discount_pct > 0 && (
                <p className="text-[10px] text-center text-muted-foreground mt-2">Remise {selected.discount_pct}% appliquée · {selected.free_shipping ? 'Livraison offerte' : ''}</p>
              )}
            </div>

            {/* Items list with stock */}
            <div className="px-5 py-4 border-b border-border">
              <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-3">
                Articles ({selected.items.length})
              </p>
              <div className="space-y-2">
                {selected.items.map((item, idx) => {
                  const lookupId = item.productId ?? item.id;
                  const stock = (!item.isCustom && !item.id.startsWith('custom-')) ? (stockMap[lookupId] ?? null) : null;
                  const needsOrder = toCommander.has(item.id);
                  const isShortage = stock !== null && stock < item.qty;
                  return (
                    <div key={item.id + idx} className={`flex items-center gap-3 p-3 rounded-xl border transition-colors ${
                      item.isBonus ? 'bg-amber-50 border-amber-100' : needsOrder ? 'bg-red-50 border-red-100' : 'bg-white border-border'
                    }`}>
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt="" className="w-10 h-10 rounded-lg object-cover border border-border shrink-0" />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-muted border border-border flex items-center justify-center shrink-0">
                          <Icon name="CubeIcon" size={14} className="text-muted-foreground" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-600 text-foreground truncate">{item.name}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          {item.ref && <span className="text-[10px] text-muted-foreground">{item.ref}</span>}
                          {item.isBonus && <span className="text-[10px] text-amber-600 bg-amber-100 px-1 rounded">Budget Pro</span>}
                          {item.isCustom && <span className="text-[10px] text-orange-500 bg-orange-50 px-1 rounded">À sourcer</span>}
                          <StockBadge qty={item.qty} stock={stock} />
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-700">x{item.qty}</p>
                        {(item.discountPct ?? 0) > 0 ? (
                          <>
                            <p className="text-[10px] text-muted-foreground line-through">{fmtMoney((item.sellPrice ?? item.price ?? 0) * item.qty)}</p>
                            <p className="text-[10px] font-700 text-amber-700">{fmtMoney((item.sellPrice ?? item.price ?? 0) * (1 - (item.discountPct! / 100)) * item.qty)}</p>
                            <p className="text-[9px] text-amber-600 font-700">-{item.discountPct}%</p>
                          </>
                        ) : (
                          <p className="text-[10px] text-muted-foreground">{fmtMoney((item.sellPrice ?? item.price ?? 0) * item.qty)}</p>
                        )}
                      </div>
                      {isShortage && !item.isCustom && (
                        <button
                          onClick={() => setToCommander((prev) => {
                            const next = new Set(prev);
                            next.has(item.id) ? next.delete(item.id) : next.add(item.id);
                            return next;
                          })}
                          className={`shrink-0 p-1.5 rounded-lg border text-[10px] font-600 transition-colors ${
                            needsOrder ? 'bg-red-100 border-red-200 text-red-600' : 'border-border text-muted-foreground hover:bg-muted'
                          }`}
                          title="Marquer à commander"
                        >
                          <Icon name="ShoppingCartIcon" size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {toCommander.size > 0 && (
                <div className="mt-3 p-3 bg-red-50 border border-red-100 rounded-xl">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-600 text-red-700">
                      <Icon name="ExclamationTriangleIcon" size={12} className="inline mr-1" />
                      {toCommander.size} article{toCommander.size > 1 ? 's' : ''} à commander
                    </p>
                    <button
                      onClick={() => {
                        const list = selected!.items
                          .filter((i) => toCommander.has(i.id))
                          .map((i) => `• ${i.name} x${i.qty}`)
                          .join('\n');
                        navigator.clipboard.writeText(`Commande fournisseur — ${selected!.client?.firstName} ${selected!.client?.lastName}\n${list}`);
                        toast.success('Liste copiée');
                      }}
                      className="flex items-center gap-0.5 text-[10px] font-600 text-red-600 hover:underline"
                    >
                      <Icon name="ClipboardIcon" size={11} /> Copier
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Expedition + notes */}
            <div className="px-5 py-4 border-b border-border">
              <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-3">Expédition & Préparation</p>
              <div className="flex items-center gap-2 mb-3">
                {(['retrait', 'livraison'] as const).map((mode) => (
                  <button key={mode} onClick={() => setTypeExpedition(mode)}
                    className={`flex-1 py-2 text-xs font-700 rounded-xl border transition-colors ${
                      typeExpedition === mode ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:bg-muted'
                    }`}>
                    {mode === 'retrait' ? '🏪 Retrait boutique' : '🚚 Livraison'}
                  </button>
                ))}
              </div>
              {typeExpedition === 'livraison' && (
                <input
                  value={adresseLivraison}
                  onChange={(e) => setAdresseLivraison(e.target.value)}
                  placeholder="Adresse de livraison..."
                  className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 mb-3"
                />
              )}
              <textarea
                value={notesPrepa}
                onChange={(e) => setNotesPrepa(e.target.value)}
                rows={2}
                placeholder="Notes de préparation..."
                className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
              />
              <button onClick={savePrepaInfo} disabled={savingNotes} className="mt-2 text-xs font-600 text-primary hover:underline disabled:opacity-50">
                {savingNotes ? 'Enregistrement…' : 'Enregistrer'}
              </button>
              {selected.delivery_id && (
                <a
                  href="/livraisons"
                  className="mt-3 flex items-center gap-2 px-3 py-2 bg-sky-50 border border-sky-200 rounded-xl text-xs font-700 text-sky-700 hover:bg-sky-100 transition-colors"
                >
                  <Icon name="TruckIcon" size={13} />
                  Livraison créée — Voir dans le tableau de bord
                  <Icon name="ArrowTopRightOnSquareIcon" size={11} className="ml-auto" />
                </a>
              )}
            </div>

            {/* Employée responsable */}
            <div className="px-5 py-4 border-b border-border">
              <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-2">👤 Devis réalisé par</p>
              <div className="flex items-center gap-2">
                <select
                  value={selectedEmployeeId}
                  onChange={(e) => {
                    setSelectedEmployeeId(e.target.value);
                    saveEmployee(e.target.value);
                  }}
                  disabled={savingEmployee}
                  className="flex-1 px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white disabled:opacity-50"
                >
                  <option value="">— Non attribué —</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>{e.fullName}</option>
                  ))}
                </select>
                {savingEmployee && <span className="text-xs text-muted-foreground">…</span>}
              </div>
            </div>

            {/* Relance automatique réassort */}
            <div className="px-5 py-4 border-b border-border">
              <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-3">🔔 Relance réassort mensuelle</p>
              <p className="text-[11px] text-muted-foreground mb-2">
                Choisis une date — le <strong>jour du mois</strong> sera retenu et les relances s'enverront automatiquement chaque mois à cette date.
                {dateReassort && (
                  <span className="ml-1 font-700 text-primary">
                    → Le {new Date(dateReassort + 'T12:00:00').getDate()} de chaque mois
                  </span>
                )}
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateReassort}
                  onChange={(e) => setDateReassort(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <button onClick={saveReassort} disabled={savingReassort || sendingAutoRelance}
                  className="px-3 py-2 text-xs font-600 bg-primary text-primary-foreground rounded-xl hover:opacity-90 disabled:opacity-50">
                  {savingReassort || sendingAutoRelance ? '…' : 'Sauver & Envoyer'}
                </button>
              </div>
              {selected.relance_auto_sent_at && (
                <div className="mt-2 flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  <p className="text-[11px] font-700 text-emerald-700">
                    ✅ Envoyée le {new Date(selected.relance_auto_sent_at).toLocaleDateString('fr-FR')}
                  </p>
                  <button
                    onClick={() => sendAutoRelanceNow(selected)}
                    disabled={sendingAutoRelance}
                    className="text-[11px] font-600 text-emerald-600 hover:underline disabled:opacity-50 shrink-0"
                  >
                    {sendingAutoRelance ? 'Envoi…' : 'Renvoyer'}
                  </button>
                </div>
              )}
              {dateReassort && !selected.relance_auto_sent_at && (
                <button
                  onClick={() => sendAutoRelanceNow(selected)}
                  disabled={sendingAutoRelance}
                  className="mt-2 text-[11px] font-600 text-primary hover:underline disabled:opacity-50"
                >
                  {sendingAutoRelance ? 'Envoi…' : '📲 Envoyer la relance maintenant'}
                </button>
              )}
            </div>

            {/* Séquences de relance A/B */}
            <div className="px-5 py-4 border-b border-border">
              <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-3">📋 Séquences de relance</p>
              {loadingSeq ? (
                <p className="text-xs text-muted-foreground">Chargement…</p>
              ) : (
                <div className="space-y-2">
                  {(['A', 'B'] as const).map((seq) => {
                    const seqNames: Record<string, string> = {
                      A: 'Invitation fiche — elle ne connaît pas encore le concept',
                      B: 'Fiche non validée — elle a reçu son devis mais n\'a pas répondu',
                    };
                    const active = clientSequences.find((s) => s.sequence === seq && s.statut === 'active');
                    return (
                      <div key={seq} className={`rounded-lg px-3 py-2.5 ${active ? 'bg-indigo-50 border border-indigo-200' : 'bg-muted/30 border border-dashed border-border'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-700">Séq. {seq}</span>
                              {active && (
                                <span className="text-[10px] font-600 text-indigo-600 bg-indigo-100 px-1.5 py-0.5 rounded">
                                  ● {active.etape_actuelle ? `étape ${active.etape_actuelle}` : 'démarrée'}
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-muted-foreground mt-0.5 leading-tight">{seqNames[seq]}</p>
                          </div>
                          <div className="flex gap-1.5 shrink-0">
                            {active && (
                              <button onClick={() => stopSequence(active.id)}
                                className="text-[11px] px-2 py-1 border border-red-200 text-red-500 rounded-lg hover:bg-red-50 font-600">
                                Arrêter
                              </button>
                            )}
                            <button
                              onClick={() => startSequence(seq)}
                              disabled={startingSeq === seq}
                              className={`text-[11px] px-2.5 py-1 rounded-lg font-700 disabled:opacity-40 ${active ? 'border border-indigo-300 text-indigo-600 hover:bg-indigo-100' : 'bg-indigo-500 text-white hover:bg-indigo-600'}`}
                            >
                              {startingSeq === seq ? '…' : active ? '↺ Redémarrer' : '▶ Démarrer'}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Alma price info — always visible */}
            {selected.client_pays > 0 && (() => {
              const base = selected.client_pays;
              const fees = Math.round(base * ALMA_FEE_RATE * 100) / 100;
              const total = Math.round((base + fees) * 100) / 100;
              return (
                <div className="px-5 py-3 border-b border-border bg-orange-50/40">
                  <p className="text-[10px] font-700 uppercase tracking-wider text-orange-600 mb-2">💳 Prix Alma (paiement en plusieurs fois)</p>
                  <div className="grid grid-cols-2 gap-2">
                    {([3, 4] as const).map((n) => (
                      <div key={n} className="bg-white border border-orange-200 rounded-xl px-3 py-2 text-center">
                        <p className="text-[10px] text-orange-500 font-600">{n}x sans frais client</p>
                        <p className="text-sm font-800 text-orange-800">{fmtMoney(Math.round((total / n) * 100) / 100)}</p>
                        <p className="text-[10px] text-orange-400">Total {fmtMoney(total)}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-[9px] text-orange-400 mt-1.5">Frais Alma 6,2% inclus dans le total affiché</p>
                </div>
              );
            })()}

            {/* Payments */}
            <div className="px-5 py-4 border-b border-border">
              <div className="flex items-center justify-between mb-3">
                <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground">Paiements</p>
                <button onClick={() => {
                  const rem = Math.max(0, selected.client_pays - (selected.paye_total ?? 0));
                  setPaymentAmount(rem > 0 ? rem.toFixed(2) : '');
                  setCashGiven('');
                  setPaymentNote('');
                  setShowPaymentForm(!showPaymentForm);
                }}
                  className="text-xs font-600 text-primary hover:underline flex items-center gap-1">
                  <Icon name="PlusIcon" size={12} />
                  Ajouter
                </button>
              </div>

              {selected.paiements.length === 0 && !showPaymentForm && (
                <p className="text-xs text-muted-foreground">Aucun paiement enregistré</p>
              )}

              {selected.paiements.map((p, i) => {
                const isStripePending = String(p.note ?? '').startsWith('stripe-pending:');
                return (
                <div key={i} className="py-1.5">
                  {isStripePending ? (
                    // Stripe pending — show as awaiting, not editable
                    <div className="flex items-center justify-between bg-violet-50 border border-violet-200 rounded-xl px-3 py-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm">⏳</span>
                        <div className="min-w-0">
                          <p className="text-xs font-700 text-violet-700">Lien Stripe envoyé</p>
                          <p className="text-[10px] text-violet-500">En attente de paiement · {fmtMoney(p.amount)}</p>
                        </div>
                      </div>
                      {p.stripe_url && (
                        <a href={p.stripe_url} target="_blank" rel="noreferrer"
                          className="shrink-0 text-[10px] font-700 text-violet-600 hover:underline ml-2">
                          Voir →
                        </a>
                      )}
                    </div>
                  ) : editingPaymentIdx === i ? (
                    <div className="flex flex-col gap-1.5 bg-muted/30 rounded-xl p-2 border border-border">
                      <div className="flex items-center gap-2">
                        <input type="number" value={editPaymentAmount} onChange={(e) => setEditPaymentAmount(e.target.value)}
                          step="0.01" min="0" placeholder="Montant"
                          className="flex-1 px-2 py-1.5 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30" />
                        <button onClick={() => saveEditPayment(i)} className="px-3 py-1.5 text-xs font-700 bg-primary text-primary-foreground rounded-lg hover:opacity-90">✓</button>
                        <button onClick={() => setEditingPaymentIdx(null)} className="px-3 py-1.5 text-xs border border-border rounded-lg hover:bg-muted">✕</button>
                      </div>
                      <input value={editPaymentNote} onChange={(e) => setEditPaymentNote(e.target.value)}
                        placeholder="Note (optionnel)"
                        className="w-full px-2 py-1.5 text-xs border border-border rounded-lg focus:outline-none" />
                    </div>
                  ) : (
                    <div className="flex items-center justify-between group">
                      <div className="flex items-center gap-2">
                        <Icon name={PAYMENT_METHODS.find((m) => m.value === p.method)?.icon ?? 'BanknotesIcon'} size={13} className="text-muted-foreground" />
                        <span className="text-xs text-foreground">{PAYMENT_METHODS.find((m) => m.value === p.method)?.label}</span>
                        {p.note && !isStripePending && <span className="text-[10px] text-muted-foreground">({p.note})</span>}
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-700 text-emerald-600">+{fmtMoney(p.amount)}</span>
                        <button
                          onClick={() => { setEditingPaymentIdx(i); setEditPaymentAmount(String(p.amount)); setEditPaymentNote(p.note || ''); setShowPaymentForm(false); }}
                          className="opacity-0 group-hover:opacity-100 ml-1 p-1 rounded text-muted-foreground hover:text-primary transition-all"
                          title="Modifier"
                        >
                          <Icon name="PencilIcon" size={11} />
                        </button>
                        <button
                          onClick={() => deletePayment(i)}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-muted-foreground hover:text-red-500 transition-all"
                          title="Supprimer"
                        >
                          <Icon name="TrashIcon" size={11} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                );
              })}

              {selected.paiements.length > 0 && (
                <div className="flex items-center justify-between pt-2 border-t border-border mt-1">
                  <span className="text-xs font-700">Total payé</span>
                  <span className={`text-xs font-800 ${selected.paye_total >= selected.client_pays ? 'text-emerald-600' : 'text-orange-600'}`}>
                    {fmtMoney(selected.paiements.filter(p => !String(p.note ?? '').startsWith('stripe-pending:')).reduce((s, p) => s + p.amount, 0))} / {fmtMoney(selected.client_pays)}
                  </span>
                </div>
              )}

              {showPaymentForm && (() => {
                const remaining = Math.max(0, selected.client_pays - (selected.paye_total ?? 0));
                const given = parseFloat(cashGiven) || 0;
                const change = paymentMethod === 'especes' && given > 0 ? given - Math.min(given, remaining > 0 ? remaining : given) : 0;
                const almaBase = parseFloat(paymentAmount) || remaining;
                const almaFees = Math.round(almaBase * ALMA_FEE_RATE * 100) / 100;
                const almaTotal = Math.round((almaBase + almaFees) * 100) / 100;
                const almaEcheance = Math.round((almaTotal / almaInstallments) * 100) / 100;
                return (
                <div className="mt-3 p-3 bg-muted/30 rounded-xl border border-border space-y-2">
                  <select value={paymentMethod} onChange={(e) => { setPaymentMethod(e.target.value); setCashGiven(''); }}
                    className="w-full px-3 py-2 text-sm border border-border rounded-xl bg-white focus:outline-none">
                    {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>

                  {paymentMethod === 'especes' ? (
                    <>
                      <div className="flex items-center gap-2">
                        <div className="flex-1">
                          <p className="text-[10px] font-600 text-muted-foreground mb-1">Montant donné par le client</p>
                          <input type="number" value={cashGiven} onChange={(e) => setCashGiven(e.target.value)}
                            placeholder={`ex: ${(Math.ceil((remaining || 0) / 5) * 5).toFixed(2)}`} step="0.01" min="0"
                            className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30" />
                        </div>
                        {given > 0 && (
                          <div className="shrink-0 text-right mt-4">
                            <p className="text-[10px] text-muted-foreground">À encaisser</p>
                            <p className="text-sm font-800 text-primary">{fmtMoney(Math.min(given, remaining > 0 ? remaining : given))}</p>
                          </div>
                        )}
                      </div>
                      {change > 0.005 && (
                        <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                          <span className="text-xs font-700 text-amber-700">💵 Monnaie à rendre</span>
                          <span className="text-sm font-800 text-amber-700">{fmtMoney(change)}</span>
                        </div>
                      )}
                    </>
                  ) : paymentMethod === 'alma' ? (
                    <>
                      <input type="number" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)}
                        placeholder={`Montant (€) — solde: ${remaining.toFixed(2)}`} step="0.01" min="0"
                        className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-300" />
                      {/* Alma installments selector */}
                      <div className="flex gap-2">
                        {([3, 4] as const).map((n) => (
                          <button key={n} type="button" onClick={() => setAlmaInstallments(n)}
                            className={`flex-1 py-2 rounded-xl text-sm font-700 border-2 transition-all ${almaInstallments === n ? 'border-orange-500 bg-orange-500 text-white' : 'border-orange-300 text-orange-700 hover:bg-orange-50'}`}>
                            {n}x
                          </button>
                        ))}
                      </div>
                      {/* Alma breakdown */}
                      {almaBase > 0 && (
                        <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 space-y-1.5 text-xs">
                          <p className="font-700 text-orange-800 uppercase tracking-wide text-[10px]">Détail Alma</p>
                          <div className="flex justify-between text-orange-700">
                            <span>Montant commande</span>
                            <span className="font-600">{fmtMoney(almaBase)}</span>
                          </div>
                          <div className="flex justify-between text-orange-600">
                            <span>Frais Alma (6,2%)</span>
                            <span>+ {fmtMoney(almaFees)}</span>
                          </div>
                          <div className="flex justify-between font-800 text-orange-900 border-t border-orange-200 pt-1.5">
                            <span>Total client avec frais</span>
                            <span>{fmtMoney(almaTotal)}</span>
                          </div>
                          <div className="flex justify-between text-orange-700 bg-orange-100 rounded-lg px-2 py-1.5">
                            <span>1ère échéance ({almaInstallments}x)</span>
                            <span className="font-800">{fmtMoney(almaEcheance)}</span>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <input type="number" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)}
                      placeholder="Montant (€)" step="0.01" min="0"
                      className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30" />
                  )}

                  <input value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)}
                    placeholder="Note (optionnel)"
                    className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30" />
                  <div className="flex gap-2">
                    <button onClick={() => { setShowPaymentForm(false); setCashGiven(''); }} className="flex-1 py-2 text-xs font-600 border border-border rounded-xl hover:bg-muted">Annuler</button>
                    <button onClick={addPayment} className="flex-1 py-2 text-xs font-700 bg-primary text-primary-foreground rounded-xl hover:opacity-90">Enregistrer</button>
                  </div>
                </div>
                );
              })()}
            </div>

            {/* Client info */}
            {selected.client && (
              <div className="px-5 py-4 border-b border-border">
                <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-2">Client</p>
                <div className="space-y-1 text-xs text-muted-foreground">
                  {selected.client.phone && <p><Icon name="PhoneIcon" size={11} className="inline mr-1" />{selected.client.phone}</p>}
                  {selected.client.address && <p><Icon name="MapPinIcon" size={11} className="inline mr-1" />{selected.client.address}{selected.client.city ? `, ${selected.client.city}` : ''}</p>}
                </div>
                <div className="flex items-center gap-3 mt-2">
                  <a href={`/clients?id=${selected.client_id}`}
                    className="inline-flex items-center gap-1 text-xs font-600 text-primary hover:underline">
                    <Icon name="UserIcon" size={11} /> Voir fiche client
                  </a>
                  <button
                    onClick={() => setShowFicheProPanel(v => !v)}
                    className="inline-flex items-center gap-1 text-xs font-600 text-pink-600 hover:underline"
                  >
                    💅 {showFicheProPanel ? 'Masquer' : 'Fiche Pro'}
                    {selectedFichePro && Object.values(selectedFichePro).some(v => v && (Array.isArray(v) ? v.length > 0 : String(v).trim())) && (
                      <span className="w-1.5 h-1.5 rounded-full bg-green-400 inline-block" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Fiche Pro inline editor */}
            {showFicheProPanel && selectedFichePro !== null && (
              <div className="px-5 py-4 border-b border-border bg-pink-50/40">
                <p className="text-[11px] font-700 uppercase tracking-widest text-pink-600 mb-3">💅 Fiche Pro</p>
                <div className="space-y-3">
                  <div>
                    <label className="text-[10px] font-700 text-muted-foreground uppercase tracking-wider">Nom du salon</label>
                    <input type="text" value={selectedFichePro.salon_name ?? ''} onChange={e => setSelectedFichePro((p: any) => ({ ...p, salon_name: e.target.value }))}
                      placeholder="Nom du salon / institut"
                      className="mt-1 w-full px-3 py-1.5 text-xs border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-pink-200" />
                  </div>
                  <div>
                    <label className="text-[10px] font-700 text-muted-foreground uppercase tracking-wider">Statut commercial</label>
                    <select value={selectedFichePro.statut_commercial ?? 'prospect'} onChange={e => setSelectedFichePro((p: any) => ({ ...p, statut_commercial: e.target.value }))}
                      className="mt-1 w-full px-3 py-1.5 text-xs border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-pink-200 bg-white">
                      {['prospect', 'actif', 'vip', 'inactif'].map(s => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-700 text-muted-foreground uppercase tracking-wider">Besoin principal</label>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {['ongles', 'cils', 'sourcils', 'soins', 'maquillage', 'formation'].map(v => {
                        const sel = (selectedFichePro.besoin_principal ?? []).includes(v);
                        return <button key={v} type="button" onClick={() => setSelectedFichePro((p: any) => ({ ...p, besoin_principal: sel ? (p.besoin_principal ?? []).filter((x: string) => x !== v) : [...(p.besoin_principal ?? []), v] }))}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-700 border transition-colors ${sel ? 'bg-pink-500 text-white border-pink-500' : 'bg-white text-muted-foreground border-border'}`}>{v}</button>;
                      })}
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-700 text-muted-foreground uppercase tracking-wider">Note pro</label>
                    <textarea value={selectedFichePro.note_pro ?? ''} onChange={e => setSelectedFichePro((p: any) => ({ ...p, note_pro: e.target.value }))}
                      rows={2} placeholder="Infos complémentaires..."
                      className="mt-1 w-full px-3 py-1.5 text-xs border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-pink-200 resize-none" />
                  </div>
                  <button onClick={saveFichePro} disabled={savingFichePro}
                    className="w-full py-2 text-xs font-700 bg-pink-500 text-white rounded-xl hover:bg-pink-600 disabled:opacity-50 transition-colors">
                    {savingFichePro ? 'Sauvegarde...' : 'Enregistrer la Fiche Pro'}
                  </button>
                </div>
              </div>
            )}

            {/* Notes devis — editable */}
            <div className="px-5 py-4 border-b border-border">
              <p className="text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-2">Notes devis</p>
              <textarea
                value={notesDevis}
                onChange={(e) => setNotesDevis(e.target.value)}
                rows={2}
                placeholder="Notes internes / commentaires client..."
                className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
              />
              <button onClick={saveNotesDevis} disabled={savingNotesDevis} className="mt-1 text-xs font-600 text-primary hover:underline disabled:opacity-50">
                {savingNotesDevis ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </div>

          {/* Panel footer: status action */}
          <div className="shrink-0 px-5 py-4 border-t border-border bg-white">
            {STATUT_NEXT[selected.statut] && (
              <button
                onClick={() => updateStatut(selected, STATUT_NEXT[selected.statut]!.next)}
                disabled={statusUpdating}
                className="w-full py-3 bg-primary text-primary-foreground rounded-2xl text-sm font-700 hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {statusUpdating ? <Icon name="ArrowPathIcon" size={16} className="animate-spin" /> : <Icon name="ArrowRightCircleIcon" size={16} />}
                {STATUT_NEXT[selected.statut]!.label}
              </button>
            )}
            {/* En discussion — secondary action from envoye */}
            {selected.statut === 'envoye' && (
              <button
                onClick={() => updateStatut(selected, 'en_discussion')}
                disabled={statusUpdating}
                className="w-full mt-2 py-2 text-xs font-600 text-orange-600 border border-orange-200 hover:bg-orange-50 rounded-xl transition-colors disabled:opacity-50"
              >
                💬 Marquer en discussion
              </button>
            )}
            {/* Shortcut: only visible after client has responded / order is in progress */}
            {['client_valide', 'client_modifie', 'valide', 'en_preparation'].includes(selected.statut) && (
              <button
                onClick={() => updateStatut(selected, 'livre')}
                disabled={statusUpdating}
                className="w-full mt-2 py-2 text-xs font-600 text-emerald-600 hover:text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-xl transition-colors disabled:opacity-50"
              >
                ⚡ Livrer directement (court-circuit)
              </button>
            )}
            {selected.statut === 'livre' && (
              <>
                <button
                  onClick={() => sendWhatsAppFacture(selected)}
                  className="w-full mt-2 py-3 bg-[#25D366] text-white rounded-2xl text-sm font-700 hover:opacity-90 transition-opacity flex items-center justify-center gap-2"
                >
                  <Icon name="ChatBubbleLeftRightIcon" size={16} />
                  Envoyer la facture WhatsApp
                </button>
                {selected.receipt_id && (
                  <a
                    href={`/facture/${selected.receipt_id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full mt-2 py-2 text-xs font-600 text-primary hover:underline flex items-center justify-center gap-1"
                  >
                    <Icon name="DocumentTextIcon" size={13} />
                    Voir la facture
                  </a>
                )}
              </>
            )}
            {selected.type_expedition === 'livraison' && !['livre', 'annule'].includes(selected.statut) && !selected.delivery_id && (
              <button
                onClick={handleSendToDelivery}
                disabled={sendingToDelivery || statusUpdating}
                className="w-full mt-2 py-3 bg-sky-600 text-white rounded-2xl text-sm font-700 hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {sendingToDelivery
                  ? <><Icon name="ArrowPathIcon" size={16} className="animate-spin" />Chargement…</>
                  : <><Icon name="TruckIcon" size={16} />🚚 Envoyer en livraison</>
                }
              </button>
            )}
            {/* ── Général controls ── */}
            <div className="mt-3 pt-3 border-t border-border">
              <button
                onClick={async () => {
                  const res = await fetch(`/api/devis-pro/${selected.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ is_general: !selected.is_general }),
                  });
                  const j = await res.json();
                  if (j.error) { toast.error(j.error); return; }
                  const updated = { ...selected, is_general: !selected.is_general };
                  setDevisList(prev => prev.map(d => d.id === selected.id ? updated : d));
                  setSelected(updated);
                  toast.success(selected.is_general ? 'Statut Général retiré' : '📌 Devis marqué comme Général');
                }}
                className={`w-full py-2 text-xs font-700 rounded-xl border transition-colors ${selected.is_general ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100' : 'border-border text-muted-foreground hover:bg-muted'}`}
              >
                {selected.is_general ? '📌 Retirer le statut Général' : '📌 Marquer comme Devis Général'}
              </button>
              {selected.is_general && (
                <button
                  onClick={() => generateCopyFromGeneral(selected)}
                  disabled={generatingCopy}
                  className="w-full mt-2 py-2.5 text-xs font-700 bg-primary text-primary-foreground rounded-xl hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  {generatingCopy
                    ? <><Icon name="ArrowPathIcon" size={13} className="animate-spin" />Génération…</>
                    : <><Icon name="DocumentDuplicateIcon" size={13} />📋 Générer une commande maintenant</>
                  }
                </button>
              )}
              {selected.is_general && selected.client_token && (
                <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-xl">
                  <p className="text-[10px] font-700 text-amber-700 mb-2">🔗 Lien express permanent (cliente)</p>
                  <div className="flex items-center gap-2 mb-2">
                    <code className="text-[10px] text-foreground truncate flex-1 bg-white border border-amber-200 rounded-lg px-2 py-1.5">
                      {typeof window !== 'undefined' ? `${window.location.origin}/devis/${selected.client_token}` : `/devis/${selected.client_token}`}
                    </code>
                    <button
                      onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/devis/${selected.client_token}`); toast.success('Lien copié'); }}
                      className="shrink-0 p-1.5 rounded-lg hover:bg-amber-100 text-amber-600"
                    >
                      <Icon name="ClipboardDocumentIcon" size={13} />
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={async () => {
                        const u = `${process.env.NEXT_PUBLIC_SITE_URL || window.location.origin}/devis/${selected.client_token}`;
                        await sendWhatsAppWithLink(selected, u);
                        if (selected.statut === 'brouillon') updateStatut(selected, 'envoye');
                      }}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-700 hover:bg-green-600 transition-colors flex items-center justify-center gap-1"
                    >
                      <Icon name="ChatBubbleLeftEllipsisIcon" size={13} />WhatsApp
                    </button>
                    {selected.client?.email ? (
                      <button
                        onClick={() => { const u = `${process.env.NEXT_PUBLIC_SITE_URL || window.location.origin}/devis/${selected.client_token}`; sendEmailLink(selected, u); }}
                        disabled={sendingEmail}
                        className="flex-1 px-3 py-1.5 rounded-lg bg-blue-500 text-white text-xs font-700 hover:bg-blue-600 disabled:opacity-50 transition-colors flex items-center justify-center gap-1"
                      >
                        <Icon name="EnvelopeIcon" size={13} />{sendingEmail ? '...' : 'Mail'}
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
            {selected.statut !== 'annule' && selected.statut !== 'livre' && (
              confirmAnnuler ? (
                <div className="mt-2 flex gap-2">
                  <button onClick={() => setConfirmAnnuler(false)} className="flex-1 py-2 text-xs font-600 border border-border rounded-xl hover:bg-muted transition-colors">
                    Garder le devis
                  </button>
                  <button
                    onClick={() => { updateStatut(selected, 'annule'); setConfirmAnnuler(false); }}
                    className="flex-1 py-2 text-xs font-700 bg-red-500 text-white rounded-xl hover:bg-red-600 transition-colors"
                  >
                    Confirmer l'annulation
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmAnnuler(true)}
                  className="w-full mt-2 py-2 text-xs font-600 text-red-400 hover:text-red-600 transition-colors"
                >
                  Annuler ce devis
                </button>
              )
            )}
            {selected.statut === 'annule' && (
              confirmDelete ? (
                <div className="mt-2 p-3 bg-red-50 border border-red-200 rounded-xl">
                  <p className="text-xs font-700 text-red-700 mb-2 text-center">⚠️ Suppression définitive — irréversible</p>
                  <div className="flex gap-2">
                    <button onClick={() => setConfirmDelete(false)} disabled={deletingDevis} className="flex-1 py-2 text-xs font-600 border border-border rounded-xl hover:bg-muted transition-colors disabled:opacity-50">
                      Annuler
                    </button>
                    <button
                      onClick={() => deleteDevis(selected.id)}
                      disabled={deletingDevis}
                      className="flex-1 py-2 text-xs font-700 bg-red-600 text-white rounded-xl hover:bg-red-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-1"
                    >
                      {deletingDevis ? <><Icon name="ArrowPathIcon" size={12} className="animate-spin" />Suppression…</> : '🗑 Supprimer définitivement'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="w-full mt-2 py-2 text-xs font-600 text-red-500 hover:text-red-700 border border-red-200 rounded-xl hover:bg-red-50 transition-colors"
                >
                  🗑 Supprimer ce devis annulé
                </button>
              )
            )}
          </div>
        </div>
      )}

      {/* ── Modal: créer une livraison ── */}
      {showLivraisonModal && selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => !creatingLivraison && setShowLivraisonModal(false)} />
          <div className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div className="flex items-center gap-2">
                <Icon name="TruckIcon" size={18} className="text-sky-600" />
                <div>
                  <h2 className="text-base font-800 text-foreground">Créer une livraison</h2>
                  <p className="text-[11px] text-muted-foreground">{selected.client?.firstName} {selected.client?.lastName} · {selected.numero}</p>
                </div>
              </div>
              <button onClick={() => setShowLivraisonModal(false)} disabled={creatingLivraison} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground disabled:opacity-50">
                <Icon name="XMarkIcon" size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="px-5 py-4 space-y-4">
              {/* Address */}
              <div>
                <label className="block text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-1.5">
                  Adresse de livraison <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={modalAddress}
                  onChange={(e) => setModalAddress(e.target.value)}
                  rows={2}
                  placeholder="Numéro, rue, ville..."
                  className={`w-full px-3 py-2.5 text-sm border rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-400/40 resize-none ${!modalAddress.trim() ? 'border-red-200 bg-red-50' : 'border-border'}`}
                />
              </div>

              {/* Driver selection */}
              <div>
                <label className="block text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-1.5">Livreur</label>
                {sendingToDelivery ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                    <Icon name="ArrowPathIcon" size={13} className="animate-spin" /> Chargement des livreurs…
                  </div>
                ) : (
                  <select
                    value={selectedLivreurId}
                    onChange={(e) => setSelectedLivreurId(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-sky-400/40"
                  >
                    <option value="">Sans livreur (en attente)</option>
                    {livreurs.map((l) => (
                      <option key={l.id} value={l.id}>{l.first_name} {l.last_name}</option>
                    ))}
                  </select>
                )}
                {selectedLivreurId && (
                  <p className="text-[10px] text-sky-600 mt-1 flex items-center gap-1">
                    <Icon name="BellIcon" size={10} />
                    Une notification push sera envoyée au livreur
                  </p>
                )}
              </div>

              {/* Notes */}
              <div>
                <label className="block text-[11px] font-700 uppercase tracking-widest text-muted-foreground mb-1.5">Notes pour le livreur</label>
                <textarea
                  value={modalNotes}
                  onChange={(e) => setModalNotes(e.target.value)}
                  rows={2}
                  placeholder="Instructions, code d'accès, sonnette..."
                  className="w-full px-3 py-2.5 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-400/40 resize-none"
                />
              </div>

              {/* Summary */}
              <div className="bg-sky-50 border border-sky-100 rounded-xl px-3 py-2.5 text-xs text-sky-800 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-600">Montant</span>
                  <span className="font-800">{fmtMoney(selected.client_pays)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-600">Articles</span>
                  <span>{selected.items.length} article{selected.items.length > 1 ? 's' : ''}</span>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 pb-5 flex gap-3">
              <button
                onClick={() => setShowLivraisonModal(false)}
                disabled={creatingLivraison}
                className="flex-1 py-3 text-sm font-600 border border-border rounded-2xl hover:bg-muted transition-colors disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                onClick={confirmLivraison}
                disabled={creatingLivraison || !modalAddress.trim()}
                className="flex-1 py-3 text-sm font-700 bg-sky-600 text-white rounded-2xl hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {creatingLivraison
                  ? <><Icon name="ArrowPathIcon" size={15} className="animate-spin" />Création…</>
                  : <><Icon name="TruckIcon" size={15} />Créer la livraison</>
                }
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Fiche Pro Modal ── */}
      <FicheProModal open={showFicheProModal} onClose={() => setShowFicheProModal(false)} />

      {/* ── Nouveau devis overlay ── */}
      {showNewDevis && (
        <div className="fixed inset-0 z-50 flex items-stretch">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => !newDevisClient && setShowNewDevis(false)} />

          {/* Step 1: Client picker */}
          {!newDevisClient && (
            <div className="relative m-auto w-full max-w-md bg-white rounded-2xl shadow-2xl flex flex-col max-h-[80vh]">
              <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
                <h2 className="text-base font-800 text-foreground">Nouveau devis — Choisir un client</h2>
                <button onClick={() => setShowNewDevis(false)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">
                  <Icon name="XMarkIcon" size={18} />
                </button>
              </div>
              <div className="px-4 py-3 border-b border-border shrink-0">
                <div className="relative">
                  <Icon name="MagnifyingGlassIcon" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input
                    ref={clientSearchRef}
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Rechercher un client..."
                    className="w-full pl-8 pr-4 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-2">
                {clientSearchLoading ? (
                  <div className="flex justify-center py-8"><Icon name="ArrowPathIcon" size={20} className="animate-spin text-muted-foreground" /></div>
                ) : clientResults.length === 0 ? (
                  <p className="text-center text-sm text-muted-foreground py-8">
                    {clientSearch.trim() ? 'Aucun client trouvé' : 'Tapez pour rechercher...'}
                  </p>
                ) : (
                  clientResults.map((c) => (
                    <button key={c.id} onClick={() => setNewDevisClient(c)}
                      className="w-full text-left px-3 py-3 rounded-xl hover:bg-muted transition-colors flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <span className="text-[11px] font-800 text-primary">{c.firstName?.[0]}{c.lastName?.[0]}</span>
                      </div>
                      <div>
                        <p className="text-sm font-700 text-foreground">{c.firstName} {c.lastName}</p>
                        {c.phone && <p className="text-[10px] text-muted-foreground">{c.phone}</p>}
                      </div>
                      {c.clientType && (
                        <span className="ml-auto text-[10px] text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{c.clientType}</span>
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Step 2: Fiche Pro + ProDevisPanel tabs */}
          {newDevisClient && (
            <div className="relative flex flex-col w-full bg-white overflow-hidden">
              {/* Header */}
              <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-border bg-white z-10">
                <div className="flex items-center gap-2">
                  <button onClick={() => { setNewDevisClient(null); setEditingDevisId(null); setFicheProData(null); }} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">
                    <Icon name="ArrowLeftIcon" size={16} />
                  </button>
                  <p className="text-sm font-700 text-foreground">
                    {editingDevisId ? 'Modifier le devis' : 'Nouveau devis'} — {newDevisClient.firstName} {newDevisClient.lastName}
                  </p>
                </div>
                <button onClick={() => { setShowNewDevis(false); setEditingDevisId(null); setNewDevisClient(null); setClientSearch(''); setClientResults([]); setFicheProData(null); setNewDevisTab('devis'); fetchDevis(); }}
                  className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">
                  <Icon name="XMarkIcon" size={18} />
                </button>
              </div>
              {/* Tabs */}
              <div className="shrink-0 flex border-b border-border bg-white px-4 gap-1 pt-1">
                <button
                  onClick={() => setNewDevisTab('devis')}
                  className={`px-4 py-2 text-sm font-700 border-b-2 transition-colors ${newDevisTab === 'devis' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                >
                  📋 Devis
                </button>
                <button
                  onClick={() => setNewDevisTab('fiche_pro')}
                  className={`px-4 py-2 text-sm font-700 border-b-2 transition-colors ${newDevisTab === 'fiche_pro' ? 'border-pink-500 text-pink-600' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                >
                  💅 Fiche Pro
                  {ficheProData && Object.keys(ficheProData).length > 0 && <span className="ml-1.5 w-1.5 h-1.5 rounded-full bg-green-400 inline-block" />}
                </button>
              </div>
              {/* Tab content */}
              <div className="flex-1 overflow-y-auto">
                {newDevisTab === 'devis' ? (
                  <ProDevisPanel
                    client={newDevisClient}
                    initialDiscountPct={editingDevisId ? editingDiscountPct : undefined}
                    initialStatut={editingDevisId ? editingStatut : undefined}
                    onHistoryChanged={async () => {
                      if (editingDevisId) {
                        setSelected((prev) => prev?.id === editingDevisId ? null : prev);
                        await fetch(`/api/devis-pro/${editingDevisId}`, {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ statut: 'annule' }),
                        }).catch(() => {});
                        setEditingDevisId(null);
                      }
                      setShowNewDevis(false);
                      setNewDevisClient(null);
                      setClientSearch('');
                      setClientResults([]);
                      setFicheProData(null);
                      setNewDevisTab('devis');
                      fetchDevis();
                    }}
                  />
                ) : (
                  <FicheProModal
                    open={true}
                    embedded={true}
                    initialClient={newDevisClient}
                    onClose={() => setNewDevisTab('devis')}
                    onSaved={() => setNewDevisTab('devis')}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
