'use client';

import React, { useState, useEffect, useRef } from 'react';
import AppLayout from '@/components/AppLayout';
import Icon from '@/components/ui/AppIcon';
import { clientService, type Client } from '@/lib/services/clientService';
import { sendInvoiceEmail, sendEstimateEmail, type InvoiceEmailData } from '@/lib/services/emailService';

// ─── Types ────────────────────────────────────────────────────────────────────

type DocType = 'estimate' | 'proforma' | 'invoice' | 'credit_note';
type DocStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'paid' | 'overdue' | 'cancelled';

interface LineItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  tvaRate: number;
  discount: number;
  productId?: string;
  imageUrl?: string;
}

function normalizePhoneWA(phone: string): string {
  const d = (phone || '').replace(/\D/g, '');
  // Already has country code
  if (d.startsWith('596') || d.startsWith('590') || d.startsWith('594') || d.startsWith('262') || d.startsWith('33')) return d;
  if (d.length === 10 && d.startsWith('0')) {
    const local = d.slice(1);
    if (d.startsWith('0696') || d.startsWith('0697')) return '596' + local; // Martinique
    if (d.startsWith('0690') || d.startsWith('0691')) return '590' + local; // Guadeloupe
    if (d.startsWith('0694'))                          return '594' + local; // Guyane
    if (d.startsWith('0692') || d.startsWith('0693')) return '262' + local; // La Réunion
    return '33' + local; // France métro
  }
  return d;
}

interface B2BDocument {
  id: string;
  type: DocType;
  number: string;
  status: DocStatus;
  clientId: string;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  clientAddress: string;
  clientSiret: string;
  clientTva: string;
  sellerName: string;
  sellerAddress: string;
  sellerSiret: string;
  sellerTva: string;
  issueDate: string;
  dueDate: string;
  lines: LineItem[];
  notes: string;
  paymentTerms: string;
  paymentMethod?: string;
  globalDiscountPct: number;
  totalHt: number;
  totalTva: number;
  totalTtc: number;
  createdAt: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DOC_TYPE_CONFIG: Record<DocType, { label: string; prefix: string; color: string; icon: string }> = {
  estimate: { label: 'Devis', prefix: 'DEV', color: 'text-blue-700 bg-blue-50 border-blue-200', icon: 'DocumentTextIcon' },
  proforma: { label: 'Facture Proforma', prefix: 'PRO', color: 'text-purple-700 bg-purple-50 border-purple-200', icon: 'DocumentDuplicateIcon' },
  invoice: { label: 'Facture', prefix: 'FAC', color: 'text-emerald-700 bg-emerald-50 border-emerald-200', icon: 'DocumentCheckIcon' },
  credit_note: { label: 'Avoir', prefix: 'AVO', color: 'text-orange-700 bg-orange-50 border-orange-200', icon: 'ArrowUturnLeftIcon' },
};

const STATUS_CONFIG: Record<DocStatus, { label: string; color: string }> = {
  draft: { label: 'Brouillon', color: 'text-slate-600 bg-slate-100 border-slate-200' },
  sent: { label: 'Envoyé', color: 'text-blue-700 bg-blue-50 border-blue-200' },
  accepted: { label: 'Accepté', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  rejected: { label: 'Refusé', color: 'text-red-700 bg-red-50 border-red-200' },
  paid: { label: 'Payé', color: 'text-green-700 bg-green-50 border-green-200' },
  overdue: { label: 'En retard', color: 'text-red-700 bg-red-100 border-red-300' },
  cancelled: { label: 'Annulé', color: 'text-slate-500 bg-slate-50 border-slate-200' },
};

const TVA_RATES = [0, 5.5, 8.5, 10, 20];

const PAYMENT_TERMS = [
  'Paiement immédiat',
  'Paiement à 15 jours',
  'Paiement à 30 jours',
  'Paiement à 45 jours',
  'Paiement à 60 jours',
  'Paiement à réception',
];

// ─── Auto-numbering ────────────────────────────────────────────────────────────

function generateDocNumber(type: DocType, docs: B2BDocument[]): string {
  const { prefix } = DOC_TYPE_CONFIG[type];
  const year = new Date().getFullYear();
  const existing = docs.filter((d) => d.type === type && d.number.includes(`${year}`));
  const seq = (existing.length + 1).toString().padStart(4, '0');
  return `${prefix}-${year}-${seq}`;
}

// ─── Mock seed data ────────────────────────────────────────────────────────────

const SEED_DOCS: B2BDocument[] = [
  {
    id: 'doc-1',
    type: 'invoice',
    number: 'FAC-2026-0001',
    status: 'paid',
    clientId: 'c1',
    clientName: 'Salon Élégance SARL',
    clientPhone: '',
    clientEmail: 'contact@elegance-salon.fr',
    clientAddress: '12 Rue de la Paix, 75001 Paris',
    clientSiret: '123 456 789 00012',
    clientTva: 'FR12345678901',
    sellerName: '', sellerAddress: '', sellerSiret: '', sellerTva: '',
    issueDate: '2026-04-15',
    dueDate: '2026-05-15',
    lines: [
      { id: 'l1', description: 'Produits capillaires premium (lot 24)', quantity: 24, unitPrice: 18.5, tvaRate: 20, discount: 5 },
      { id: 'l2', description: 'Coloration professionnelle (lot 12)', quantity: 12, unitPrice: 32, tvaRate: 20, discount: 0 },
    ],
    notes: 'Merci pour votre confiance.',
    paymentTerms: 'Paiement à 30 jours',
    globalDiscountPct: 0,
    totalHt: 826.8,
    totalTva: 165.36,
    totalTtc: 992.16,
    createdAt: '2026-04-15T10:00:00Z',
  },
  {
    id: 'doc-2',
    type: 'estimate',
    number: 'DEV-2026-0001',
    status: 'sent',
    clientId: 'c2',
    clientName: 'Beauty Pro SAS',
    clientPhone: '',
    clientEmail: 'achats@beautypro.fr',
    clientAddress: '45 Avenue des Fleurs, 69001 Lyon',
    clientSiret: '987 654 321 00034',
    clientTva: 'FR98765432100',
    sellerName: '', sellerAddress: '', sellerSiret: '', sellerTva: '',
    issueDate: '2026-05-01',
    dueDate: '2026-05-31',
    lines: [
      { id: 'l3', description: 'Soins visage gamme luxe (lot 6)', quantity: 6, unitPrice: 55, tvaRate: 20, discount: 10 },
    ],
    notes: 'Devis valable 30 jours.',
    paymentTerms: 'Paiement à 30 jours',
    globalDiscountPct: 0,
    totalHt: 297,
    totalTva: 59.4,
    totalTtc: 356.4,
    createdAt: '2026-05-01T09:00:00Z',
  },
  {
    id: 'doc-3',
    type: 'proforma',
    number: 'PRO-2026-0001',
    status: 'draft',
    clientId: 'c3',
    clientName: 'Institut Beauté & Co',
    clientPhone: '',
    clientEmail: 'commandes@beaute-co.fr',
    clientAddress: '8 Rue du Commerce, 33000 Bordeaux',
    clientSiret: '456 789 123 00056',
    clientTva: 'FR45678912300',
    sellerName: '', sellerAddress: '', sellerSiret: '', sellerTva: '',
    issueDate: '2026-05-10',
    dueDate: '2026-06-10',
    lines: [
      { id: 'l4', description: 'Vernis semi-permanent (lot 48)', quantity: 48, unitPrice: 8.9, tvaRate: 20, discount: 0 },
      { id: 'l5', description: 'Lampes UV professionnelles', quantity: 4, unitPrice: 89, tvaRate: 20, discount: 0 },
    ],
    notes: 'Facture proforma pour commande internationale.',
    paymentTerms: 'Paiement immédiat',
    globalDiscountPct: 0,
    totalHt: 783.2,
    totalTva: 156.64,
    totalTtc: 939.84,
    createdAt: '2026-05-10T14:00:00Z',
  },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function calcLine(line: LineItem) {
  const base = line.quantity * line.unitPrice;
  const afterDiscount = base * (1 - line.discount / 100);
  const tva = afterDiscount * (line.tvaRate / 100);
  return { ht: afterDiscount, tva, ttc: afterDiscount + tva };
}

function calcTotals(lines: LineItem[], globalDiscountPct = 0) {
  let subHt = 0, subTva = 0;
  for (const l of lines) {
    const { ht, tva } = calcLine(l);
    subHt += ht;
    subTva += tva;
  }
  const factor = 1 - Math.min(100, Math.max(0, globalDiscountPct)) / 100;
  const totalHt = Math.round(subHt * factor * 100) / 100;
  const totalTva = Math.round(subTva * factor * 100) / 100;
  const discountAmount = Math.round((subHt - totalHt) * 100) / 100;
  return { subHt, subTva, totalHt, totalTva, totalTtc: totalHt + totalTva, discountAmount };
}

function newLine(): LineItem {
  return { id: `l-${Date.now()}`, description: '', quantity: 1, unitPrice: 0, tvaRate: 20, discount: 0 };
}

function formatCurrency(v: number) {
  const formatted = Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return (v < 0 ? '-' : '') + formatted + '\u00a0€';
}

function formatDate(d: string) {
  if (!d) return '—';
  const parts = d.substring(0, 10).split('-');
  if (parts.length !== 3) return d;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function DocTypeBadge({ type }: { type: DocType }) {
  const cfg = DOC_TYPE_CONFIG[type] ?? { label: type, color: 'text-gray-600 bg-gray-50 border-gray-200', icon: 'DocumentIcon' };
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.color}`}>
      <Icon name={cfg.icon as any} size={11} />
      {cfg.label}
    </span>
  );
}

function StatusBadge({ status }: { status: DocStatus }) {
  const cfg = STATUS_CONFIG[status] ?? { label: status, color: 'text-gray-600 bg-gray-50 border-gray-200' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.color}`}>
      {cfg.label}
    </span>
  );
}

// ─── Document Form Modal ──────────────────────────────────────────────────────

interface DocFormModalProps {
  doc: Partial<B2BDocument> | null;
  allDocs: B2BDocument[];
  clients: Client[];
  onClose: () => void;
  onSave: (doc: B2BDocument) => void;
}

function DocFormModal({ doc, allDocs, clients, onClose, onSave }: DocFormModalProps) {
  const isNew = !doc?.id;
  const [type, setType] = useState<DocType>(doc?.type ?? 'invoice');
  const [status, setStatus] = useState<DocStatus>(doc?.status ?? 'draft');
  const [clientId, setClientId] = useState(doc?.clientId ?? '');
  const [clientName, setClientName] = useState(doc?.clientName ?? '');
  const [clientPhone, setClientPhone] = useState(doc?.clientPhone ?? '');
  const [clientEmail, setClientEmail] = useState(doc?.clientEmail ?? '');
  const [clientAddress, setClientAddress] = useState(doc?.clientAddress ?? '');
  const [clientSiret, setClientSiret] = useState(doc?.clientSiret ?? '');
  const [clientTva, setClientTva] = useState(doc?.clientTva ?? '');
  const [issueDate, setIssueDate] = useState(doc?.issueDate ?? new Date().toISOString().slice(0, 10));
  const [saleDate, setSaleDate] = useState(doc?.issueDate ?? new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(doc?.dueDate ?? '');
  const [lines, setLines] = useState<LineItem[]>(doc?.lines?.length ? doc.lines : [newLine()]);
  const [globalDiscountPct, setGlobalDiscountPct] = useState<number>(doc?.globalDiscountPct ?? 0);
  const [notes, setNotes] = useState(doc?.notes ?? '');
  const [paymentTerms, setPaymentTerms] = useState(doc?.paymentTerms ?? 'Paiement à 30 jours');
  const [paymentMethod, setPaymentMethod] = useState(doc?.paymentMethod ?? 'virement');
  const [clientSearch, setClientSearch] = useState('');
  const [showClientDropdown, setShowClientDropdown] = useState(false);
  // Product search per line
  const [productSearches, setProductSearches] = useState<Record<string, string>>({});
  const [productResults, setProductResults] = useState<Record<string, any[]>>({});
  const [showProductDropdown, setShowProductDropdown] = useState<Record<string, boolean>>({});
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [activeDropdownLine, setActiveDropdownLine] = useState<string | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  // Seller info
  const [sellerName, setSellerName] = useState(doc?.sellerName ?? '');
  const [sellerAddress, setSellerAddress] = useState(doc?.sellerAddress ?? '');
  const [sellerSiret, setSellerSiret] = useState(doc?.sellerSiret ?? '');
  const [sellerTva, setSellerTva] = useState(doc?.sellerTva ?? '');

  // Load seller info from settings on mount (only for new docs)
  useEffect(() => {
    if (doc?.id) return;
    try {
      const raw = localStorage.getItem('beautypos_settings');
      if (!raw) return;
      const s = JSON.parse(raw);
      const addr = [s.address, s.city, s.postal_code].filter(Boolean).join(', ');
      if (s.company_name) setSellerName(s.company_name);
      if (addr) setSellerAddress(addr);
      if (s.siret) setSellerSiret(s.siret);
      if (s.tva_number) setSellerTva(s.tva_number);
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Auto-fetch missing images for lines that have a productId but no imageUrl
  useEffect(() => {
    const missing = lines.filter((l) => l.productId && !l.imageUrl);
    if (missing.length === 0) return;
    const ids = missing.map((l) => l.productId!);
    fetch(`/api/products?ids=${ids.join(',')}`)
      .then((r) => r.json())
      .then((data: any[]) => {
        if (!Array.isArray(data)) return;
        const map: Record<string, string> = {};
        data.forEach((p) => { if (p.id && p.image_url) map[p.id] = p.image_url; });
        setLines((prev) => prev.map((l) =>
          l.productId && map[l.productId] ? { ...l, imageUrl: map[l.productId] } : l
        ));
      })
      .catch(() => {});
  // Only run once on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Legal mentions
  const [latePenaltyRate, setLatePenaltyRate] = useState('3');
  const [recoveryFee, setRecoveryFee] = useState('40');
  const [legalMentions, setLegalMentions] = useState(
    type === 'invoice' ?'En cas de retard de paiement, des pénalités de retard au taux de 3 fois le taux légal seront appliquées. Indemnité forfaitaire de recouvrement : 40 €.' :''
  );

  const searchProducts = async (lineId: string, query: string) => {
    setProductSearches((prev) => ({ ...prev, [lineId]: query }));
    if (query.trim().length < 2) {
      setActiveDropdownLine(null);
      setDropdownPos(null);
      return;
    }

    // Capture position SYNCHRONOUSLY before the async fetch so the ref is guaranteed available
    const inputEl = inputRefs.current[lineId];
    if (inputEl) {
      const rect = inputEl.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setDropdownPos({
        top: spaceBelow >= 180 ? rect.bottom + 4 : Math.max(8, rect.top - 444),
        left: rect.left,
        width: Math.max(rect.width, 420),
      });
    }

    try {
      const res = await fetch(`/api/products/search?q=${encodeURIComponent(query.trim())}&limit=50`);
      const json = await res.json();
      const results: any[] = json.products ?? [];
      setProductResults((prev) => ({ ...prev, [lineId]: results }));
      setActiveDropdownLine(results.length > 0 ? lineId : null);
    } catch {
      setActiveDropdownLine(null);
      setDropdownPos(null);
    }
  };

  const selectProduct = (lineId: string, product: any) => {
    const tvaRate = product.tva ?? 8.5;
    const priceHt = product.sell_price_ht
      ? Number(product.sell_price_ht)
      : product.sell_price_ttc
        ? Math.round((Number(product.sell_price_ttc) / (1 + tvaRate / 100)) * 100) / 100
        : 0;
    setLines((prev) => prev.map((l) => l.id === lineId ? {
      ...l,
      productId: product.id,
      description: product.name + (product.ref ? ` (Réf: ${product.ref})` : ''),
      unitPrice: priceHt,
      tvaRate,
      imageUrl: product.image_url ?? undefined,
    } : l));
    setProductSearches((prev) => { const { [lineId]: _, ...rest } = prev; return rest; });
    setActiveDropdownLine(null);
    setDropdownPos(null);
  };

  const docNumber = isNew ? generateDocNumber(type, allDocs) : (doc?.number ?? '');

  const filteredClients = clients.filter((c) =>
    `${c.fullName} ${c.email ?? ''} ${c.phone ?? ''}`.toLowerCase().includes(clientSearch.toLowerCase())
  );

  function selectClient(c: Client) {
    setClientId(c.id);
    setClientName(c.fullName);
    setClientPhone(c.phone ?? '');
    setClientEmail(c.email ?? '');
    setClientAddress([c.address, c.city, c.postalCode].filter(Boolean).join(', '));
    setClientSiret('');
    setClientTva('');
    setClientSearch(c.fullName);
    setShowClientDropdown(false);
  }

  function updateLine(id: string, field: keyof LineItem, value: any) {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, [field]: value } : l)));
  }

  function removeLine(id: string) {
    setLines((prev) => prev.filter((l) => l.id !== id));
  }

  const { subHt, totalHt, totalTva, totalTtc, discountAmount } = calcTotals(lines, globalDiscountPct);

  // TVA breakdown by rate (after global discount applied proportionally)
  const factor = 1 - Math.min(100, Math.max(0, globalDiscountPct)) / 100;
  const tvaBreakdown = TVA_RATES.map((rate) => {
    const base = lines.filter((l) => l.tvaRate === rate).reduce((s, l) => s + calcLine(l).ht, 0) * factor;
    const tva = base * (rate / 100);
    return { rate, base, tva };
  }).filter((r) => r.base > 0);

  function handleSave() {
    const saved: B2BDocument = {
      id: doc?.id ?? `doc-${Date.now()}`,
      type,
      number: docNumber,
      status,
      clientId,
      clientName,
      clientPhone,
      clientEmail,
      clientAddress,
      clientSiret,
      clientTva,
      sellerName,
      sellerAddress,
      sellerSiret,
      sellerTva,
      issueDate,
      dueDate,
      lines,
      notes,
      paymentTerms,
      paymentMethod: status === 'paid' ? paymentMethod : undefined,
      globalDiscountPct,
      totalHt,
      totalTva,
      totalTtc,
      createdAt: doc?.createdAt ?? new Date().toISOString(),
    };
    onSave(saved);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 overflow-y-auto py-6 px-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
              <Icon name="DocumentTextIcon" size={18} className="text-primary" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">
                {isNew ? 'Nouveau document' : `Modifier — ${doc?.number}`}
              </h2>
              {!isNew && <p className="text-xs text-muted-foreground">{docNumber}</p>}
            </div>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-muted text-muted-foreground">
            <Icon name="XMarkIcon" size={18} />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Type + Status + Number */}
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Type de document</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as DocType)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                {(Object.keys(DOC_TYPE_CONFIG) as DocType[]).map((t) => (
                  <option key={t} value={t}>{DOC_TYPE_CONFIG[t].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Numéro</label>
              <input
                readOnly
                value={docNumber}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-muted text-muted-foreground"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Statut</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as DocStatus)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                {(Object.keys(STATUS_CONFIG) as DocStatus[]).map((s) => (
                  <option key={s} value={s}>{STATUS_CONFIG[s].label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Mode de paiement — visible uniquement si payé */}
          {status === 'paid' && (
            <div className="border border-emerald-200 rounded-xl p-3 bg-emerald-50/50">
              <label className="block text-xs font-semibold text-emerald-700 uppercase tracking-wide mb-2">
                💳 Mode d'encaissement
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full border border-emerald-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-300"
              >
                <option value="virement">Virement bancaire</option>
                <option value="cheque">Chèque</option>
                <option value="card">Carte bancaire</option>
                <option value="cash">Espèces</option>
                <option value="paypal">PayPal / En ligne</option>
                <option value="autre">Autre</option>
              </select>
              <p className="text-xs text-emerald-600 mt-1.5">Ce montant sera comptabilisé dans le CA et le stock sera déduit.</p>
            </div>
          )}

          {/* Seller info */}
          <div className="border border-border rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Icon name="BuildingStorefrontIcon" size={15} className="text-primary" />
              Informations vendeur (mentions obligatoires)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-muted-foreground mb-1">Nom / Raison sociale</label>
                <input value={sellerName} onChange={(e) => setSellerName(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">Adresse</label>
                <input value={sellerAddress} onChange={(e) => setSellerAddress(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="123 Rue de la Beauté, 75001 Paris" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">SIREN / SIRET</label>
                <input value={sellerSiret} onChange={(e) => setSellerSiret(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="000 000 000 00000" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">N° TVA intracommunautaire</label>
                <input value={sellerTva} onChange={(e) => setSellerTva(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="FR00000000000" />
              </div>
            </div>
          </div>

          {/* Dates */}
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Date d'émission</label>
              <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Date de vente / prestation</label>
              <input type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Date d'échéance</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
          </div>

          {/* Client selection */}
          <div className="border border-border rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Icon name="BuildingOfficeIcon" size={15} className="text-primary" />
              Client / Entreprise
            </h3>
            <div className="relative">
              <input
                type="text"
                placeholder="Rechercher un client..."
                value={clientSearch}
                onChange={(e) => { setClientSearch(e.target.value); setShowClientDropdown(true); }}
                onFocus={() => setShowClientDropdown(true)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 pl-9"
              />
              <Icon name="MagnifyingGlassIcon" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              {showClientDropdown && filteredClients.length > 0 && (
                <div className="absolute z-10 top-full mt-1 w-full bg-white border border-border rounded-xl shadow-lg max-h-48 overflow-y-auto">
                  {filteredClients.slice(0, 8).map((c) => (
                    <button
                      key={c.id}
                      onClick={() => selectClient(c)}
                      className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-muted text-left text-sm"
                    >
                      <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <span className="text-[10px] font-semibold text-primary">{c.firstName[0]}{c.lastName[0]}</span>
                      </div>
                      <div>
                        <p className="font-medium text-foreground">{c.fullName}</p>
                        <p className="text-xs text-muted-foreground">{c.email ?? c.phone ?? ''}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-muted-foreground mb-1">Nom / Raison sociale</label>
                <input value={clientName} onChange={(e) => setClientName(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="Salon Élégance SARL" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">Téléphone / WhatsApp</label>
                <input value={clientPhone} onChange={(e) => setClientPhone(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="+596 696 00 00 00" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">Email</label>
                <input value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="contact@entreprise.fr" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">Adresse</label>
                <input value={clientAddress} onChange={(e) => setClientAddress(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="12 Rue de la Paix, 75001 Paris" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">SIRET</label>
                <input value={clientSiret} onChange={(e) => setClientSiret(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="123 456 789 00012" />
              </div>
              <div>
                <label className="block text-xs text-muted-foreground mb-1">N° TVA intracommunautaire</label>
                <input value={clientTva} onChange={(e) => setClientTva(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="FR12345678901" />
              </div>
            </div>
          </div>

          {/* Lines */}
          <div>
            <div className="flex items-center mb-3">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Icon name="ListBulletIcon" size={15} className="text-primary" />
                Lignes de facturation
              </h3>
            </div>
            <div className="border border-border rounded-xl overflow-visible">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground w-[35%] rounded-tl-xl">Description</th>
                    <th className="text-center px-2 py-2.5 text-xs font-medium text-muted-foreground w-[8%]">Qté</th>
                    <th className="text-right px-2 py-2.5 text-xs font-medium text-muted-foreground w-[12%]">P.U. HT</th>
                    <th className="text-center px-2 py-2.5 text-xs font-medium text-muted-foreground w-[10%]">TVA %</th>
                    <th className="text-center px-2 py-2.5 text-xs font-medium text-muted-foreground w-[8%]">Remise %</th>
                    <th className="text-right px-2 py-2.5 text-xs font-medium text-muted-foreground w-[12%]">Total HT</th>
                    <th className="text-right px-2 py-2.5 text-xs font-medium text-muted-foreground w-[12%]">Total TTC</th>
                    <th className="w-[3%] rounded-tr-xl"></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, idx) => {
                    const { ht, ttc } = calcLine(line);
                    return (
                      <tr key={line.id} className={idx % 2 === 0 ? 'bg-white' : 'bg-muted/20'}>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            {line.imageUrl ? (
                              <img src={line.imageUrl} alt="" className="w-8 h-8 rounded-md object-cover shrink-0 border border-border" />
                            ) : line.productId ? (
                              <div className="w-8 h-8 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                                <Icon name="TagIcon" size={12} className="text-primary" />
                              </div>
                            ) : null}
                            <input
                              ref={(el) => { inputRefs.current[line.id] = el; }}
                              value={productSearches[line.id] ?? line.description}
                              onChange={(e) => {
                                updateLine(line.id, 'description', e.target.value);
                                searchProducts(line.id, e.target.value);
                              }}
                              onFocus={() => {
                                const q = productSearches[line.id] ?? line.description;
                                if (q.trim().length >= 2) searchProducts(line.id, q);
                              }}
                              onBlur={() => setTimeout(() => setActiveDropdownLine(null), 300)}
                              className="w-full bg-transparent border-0 focus:outline-none text-sm text-foreground placeholder:text-muted-foreground"
                              placeholder="Rechercher par nom, référence ou code-barre…"
                            />
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            value={line.quantity}
                            onChange={(e) => updateLine(line.id, 'quantity', parseFloat(e.target.value) || 0)}
                            className="w-full bg-transparent border-0 focus:outline-none text-sm text-center"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            step={0.01}
                            value={line.unitPrice}
                            onChange={(e) => updateLine(line.id, 'unitPrice', parseFloat(e.target.value) || 0)}
                            className="w-full bg-transparent border-0 focus:outline-none text-sm text-right"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={line.tvaRate}
                            onChange={(e) => updateLine(line.id, 'tvaRate', parseFloat(e.target.value))}
                            className="w-full bg-transparent border-0 focus:outline-none text-sm text-center"
                          >
                            {TVA_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={line.discount}
                            onChange={(e) => updateLine(line.id, 'discount', parseFloat(e.target.value) || 0)}
                            className="w-full bg-transparent border-0 focus:outline-none text-sm text-center"
                          />
                        </td>
                        <td className="px-2 py-2 text-right text-sm font-medium text-foreground">{formatCurrency(ht)}</td>
                        <td className="px-2 py-2 text-right text-sm font-semibold text-foreground">{formatCurrency(ttc)}</td>
                        <td className="px-2 py-2">
                          <button onClick={() => removeLine(line.id)} className="text-muted-foreground hover:text-red-500 transition-colors">
                            <Icon name="TrashIcon" size={13} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="border-t border-border">
                <button
                  onClick={() => setLines((prev) => [...prev, newLine()])}
                  className="w-full flex items-center justify-center gap-1.5 text-xs font-medium text-primary hover:text-primary/80 py-2.5 hover:bg-primary/5 transition-colors rounded-b-xl"
                >
                  <Icon name="PlusIcon" size={13} />
                  Ajouter une ligne
                </button>
              </div>
            </div>
          </div>

          {/* Totals + TVA breakdown */}
          <div className="flex gap-6 justify-end">
            {/* TVA breakdown */}
            <div className="flex-1 max-w-xs">
              <h4 className="text-xs font-semibold text-muted-foreground mb-2 uppercase tracking-wide">Détail TVA</h4>
              <div className="border border-border rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-muted-foreground">Taux</th>
                      <th className="text-right px-3 py-2 font-medium text-muted-foreground">Base HT</th>
                      <th className="text-right px-3 py-2 font-medium text-muted-foreground">TVA</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tvaBreakdown.length === 0 ? (
                      <tr><td colSpan={3} className="px-3 py-2 text-center text-muted-foreground">—</td></tr>
                    ) : tvaBreakdown.map((r) => (
                      <tr key={r.rate} className="border-t border-border">
                        <td className="px-3 py-2">{r.rate}%</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(r.base)}</td>
                        <td className="px-3 py-2 text-right">{formatCurrency(r.tva)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Totals */}
            <div className="w-72 space-y-1.5">
              {globalDiscountPct > 0 && (
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>Sous-total HT</span>
                  <span className="font-medium">{formatCurrency(subHt)}</span>
                </div>
              )}
              {/* Global discount input */}
              <div className="flex items-center justify-between gap-3 py-1.5 border border-dashed border-primary/40 rounded-xl px-3 bg-primary/5">
                <label className="text-sm font-600 text-primary whitespace-nowrap">Remise globale</label>
                <div className="flex items-center gap-1">
                  <input
                    type="number" min={0} max={100} step={0.5}
                    value={globalDiscountPct === 0 ? '' : globalDiscountPct}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setGlobalDiscountPct(isNaN(v) ? 0 : Math.min(100, Math.max(0, v)));
                    }}
                    placeholder="0"
                    className="w-16 text-right border border-primary/30 rounded-lg px-2 py-1 text-sm font-700 text-primary focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
                  />
                  <span className="text-sm font-700 text-primary">%</span>
                </div>
              </div>
              {globalDiscountPct > 0 && (
                <div className="flex justify-between text-sm text-red-600 font-600">
                  <span>Remise -{globalDiscountPct}%</span>
                  <span>-{formatCurrency(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Total HT net</span>
                <span className="font-medium">{formatCurrency(totalHt)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Total TVA</span>
                <span className="font-medium">{formatCurrency(totalTva)}</span>
              </div>
              <div className="flex justify-between text-base font-semibold border-t border-border pt-2 mt-2">
                <span>Total TTC</span>
                <span className="text-primary">{formatCurrency(totalTtc)}</span>
              </div>
            </div>
          </div>

          {/* Legal mentions + payment conditions */}
          {(type === 'invoice' || type === 'proforma') && (
            <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-amber-800 flex items-center gap-2">
                <Icon name="ScaleIcon" size={15} />
                Mentions légales obligatoires (facture France)
              </h3>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-amber-700 mb-1">Conditions de paiement</label>
                  <select value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)}
                    className="w-full border border-amber-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-300">
                    {PAYMENT_TERMS.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-amber-700 mb-1">Taux pénalités retard (%)</label>
                  <input type="number" value={latePenaltyRate} onChange={(e) => setLatePenaltyRate(e.target.value)}
                    className="w-full border border-amber-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-300" placeholder="3" />
                </div>
                <div>
                  <label className="block text-xs text-amber-700 mb-1">Indemnité forfaitaire (€)</label>
                  <input type="number" value={recoveryFee} onChange={(e) => setRecoveryFee(e.target.value)}
                    className="w-full border border-amber-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-300" placeholder="40" />
                </div>
              </div>
              <div>
                <label className="block text-xs text-amber-700 mb-1">Mentions légales (texte libre)</label>
                <textarea value={legalMentions} onChange={(e) => setLegalMentions(e.target.value)} rows={2}
                  className="w-full border border-amber-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-300 resize-none"
                  placeholder="Pénalités de retard, garantie légale de conformité, etc." />
              </div>
              <div className="text-xs text-amber-600 bg-amber-100 rounded-lg p-2">
                ℹ️ Mentions obligatoires : numéro unique de facture, date d'émission, date de vente, identité vendeur (SIRET), identité acheteur, désignation produits, quantité, prix unitaire HT, taux TVA, montant TVA, total HT, total TTC, conditions de paiement.
              </div>
            </div>
          )}
          {type === 'estimate' && (
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Conditions de paiement</label>
              <select value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                {PAYMENT_TERMS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">Notes / Informations complémentaires</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
              placeholder="Conditions particulières, mentions légales, informations complémentaires..."
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-border bg-muted/30 rounded-b-2xl">
          <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground border border-border rounded-lg hover:bg-white transition-colors">
            Annuler
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { handleSave(); }}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-muted text-foreground border border-border rounded-lg hover:bg-white transition-colors"
            >
              <Icon name="DocumentArrowDownIcon" size={15} />
              Enregistrer brouillon
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-2 px-5 py-2 text-sm font-semibold bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
            >
              <Icon name="CheckIcon" size={15} />
              Enregistrer
            </button>
          </div>
        </div>
      </div>

      {/* Product search dropdown — rendered fixed so overflow-y-auto modal can't clip it */}
      {activeDropdownLine && dropdownPos && (
        <div
          style={{ position: 'fixed', top: dropdownPos.top, left: dropdownPos.left, width: dropdownPos.width, zIndex: 9999, maxHeight: 440, overflowY: 'auto' }}
          className="bg-white border border-border rounded-xl shadow-2xl"
        >
          {(productResults[activeDropdownLine] ?? []).length > 0 ? (
            (productResults[activeDropdownLine] ?? []).map((p: any) => {
              const isRupture = (p.stock ?? 0) <= 0;
              return (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); selectProduct(activeDropdownLine, p); }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-muted text-left text-sm border-b border-border/50 last:border-0"
                >
                  {p.image_url ? (
                    <img src={p.image_url} alt={p.name} className="w-9 h-9 rounded-lg object-cover shrink-0" />
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                      <Icon name="TagIcon" size={13} className="text-primary" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-medium text-foreground truncate">{p.name}</span>
                      {isRupture && <span className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 border border-red-200 leading-none">RUPTURE</span>}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground flex-wrap">
                      {p.ref && <span>Réf: <strong>{p.ref}</strong></span>}
                      {p.sell_price_ttc != null && <span>{Number(p.sell_price_ttc).toFixed(2)} € TTC</span>}
                      <span className={isRupture ? 'text-red-500 font-medium' : ''}>Stock: {p.stock ?? 0}</span>
                      <span>TVA {p.tva ?? 8.5}%</span>
                    </div>
                  </div>
                </button>
              );
            })
          ) : (
            <div className="px-4 py-3 text-sm text-muted-foreground text-center">Aucun produit trouvé</div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Professional PDF print ───────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function printB2BDocument(doc: B2BDocument) {
  const cfg = DOC_TYPE_CONFIG[doc.type] ?? { label: doc.type, prefix: '?' };
  const title = cfg.label.toUpperCase();
  const isFacture = doc.type === 'invoice';
  const isDevis = doc.type === 'estimate';

  const ROSE = '#c2185b';
  const ROSE_LIGHT = '#fce4ec';
  const ROSE_PALE = '#fdf6f9';
  const ROSE_BORDER = '#f48fb1';

  const hasImages = doc.lines.some((l) => l.imageUrl);
  const { subHt, subTva, totalHt, totalTva, totalTtc, discountAmount } = calcTotals(doc.lines, doc.globalDiscountPct ?? 0);
  const hasGlobalDiscount = (doc.globalDiscountPct ?? 0) > 0;

  const itemRows = doc.lines.map((l) => {
    const disc = l.discount > 0 ? l.unitPrice * l.quantity * (l.discount / 100) : 0;
    const htLine = Math.max(0, l.unitPrice * l.quantity - disc);
    const tvaFactor = 1 + l.tvaRate / 100;
    const ttcLine = htLine * tvaFactor;
    const imgCell = hasImages
      ? (l.imageUrl
          ? `<td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};width:48px;text-align:center;vertical-align:middle"><img src="${l.imageUrl}" alt="" style="width:38px;height:38px;object-fit:cover;border-radius:5px;border:1px solid ${ROSE_BORDER};display:block;margin:0 auto"/></td>`
          : `<td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};width:48px;text-align:center;vertical-align:middle"><div style="width:38px;height:38px;background:${ROSE_LIGHT};border-radius:5px;margin:0 auto;display:flex;align-items:center;justify-content:center;font-size:18px;line-height:38px;text-align:center">💄</div></td>`)
      : '';
    return `<tr>
      ${imgCell}
      <td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};font-size:10pt;vertical-align:middle">${esc(l.description)}${l.discount > 0 ? `<br><span style="font-size:8pt;color:${ROSE};font-style:italic">Remise : -${l.discount}%</span>` : ''}</td>
      <td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};font-size:10pt;text-align:center;font-weight:bold;vertical-align:middle">${l.quantity}</td>
      <td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};font-size:10pt;text-align:right;vertical-align:middle">${l.unitPrice.toFixed(2)} €</td>
      <td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};font-size:10pt;text-align:center;vertical-align:middle">${l.tvaRate}%</td>
      <td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};font-size:10pt;text-align:right;vertical-align:middle">${htLine.toFixed(2)} €</td>
      <td style="padding:5px 8px;border-bottom:1px solid ${ROSE_LIGHT};font-size:10pt;font-weight:bold;text-align:right;vertical-align:middle">${ttcLine.toFixed(2)} €</td>
    </tr>`;
  });

  const badgeStyle = isFacture
    ? `background:#dcfce7;color:#15803d;padding:3px 12px;border-radius:20px;font-weight:bold;font-size:9pt;display:inline-block`
    : `background:#fef9c3;color:#a16207;padding:3px 12px;border-radius:20px;font-weight:bold;font-size:9pt;display:inline-block`;
  const badgeLabel = isFacture ? '✅ PAYÉE' : isDevis ? '⏳ DEVIS' : '📄 PROFORMA';

  const logoUrl = `${window.location.origin}/assets/images/app_logo.png`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${title} ${esc(doc.number)}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:Arial,Helvetica,sans-serif;font-size:10pt;color:#1a0a1e;background:#fff;}
.page{width:190mm;margin:0 auto;padding:0 0 15mm;}
@media print{@page{size:A4;margin:10mm;}body{-webkit-print-color-adjust:exact;print-color-adjust:exact;}.page{padding:0;}.no-print{display:none!important;}}
.wa-btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;max-width:320px;margin:18px auto 0;padding:13px 24px;background:#25d366;color:#fff;text-decoration:none;border-radius:12px;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;box-shadow:0 2px 8px rgba(37,211,102,0.3);}
.wa-btn:hover{background:#1da851;}
</style></head><body>
<div class="page">
  <!-- Brand header -->
  <div style="background:${ROSE};padding:6mm 8mm;margin-bottom:7mm;display:flex;justify-content:space-between;align-items:center">
    <div style="color:#fff;display:flex;align-items:center;gap:10px">
      <img src="${logoUrl}" alt="logo" style="height:48px;width:48px;object-fit:contain;border-radius:8px;background:rgba(255,255,255,0.15);padding:2px" onerror="this.style.display='none'"/>
      <div>
        <p style="font-size:15pt;font-weight:bold;color:#fff;letter-spacing:0.5px">${esc(doc.sellerName || 'Le Monde de l\'Esthétique')}</p>
        ${doc.sellerAddress ? `<p style="font-size:8pt;color:rgba(255,255,255,0.85);margin-top:2px">${esc(doc.sellerAddress)}</p>` : ''}
        ${doc.sellerSiret ? `<p style="font-size:8pt;color:rgba(255,255,255,0.85)">SIRET : ${esc(doc.sellerSiret)}</p>` : ''}
      </div>
    </div>
    <div style="text-align:right">
      <p style="font-size:28pt;font-weight:bold;color:#fff;letter-spacing:1px;line-height:1">${title}</p>
      <p style="font-size:11pt;font-weight:bold;color:rgba(255,255,255,0.95);margin-top:4px">${esc(doc.number)}</p>
      <p style="font-size:9pt;color:rgba(255,255,255,0.85);margin-top:3px">Émis le : ${esc(formatDate(doc.issueDate))}</p>
      ${doc.dueDate ? `<p style="font-size:9pt;color:rgba(255,255,255,0.85)">Échéance : ${esc(formatDate(doc.dueDate))}</p>` : ''}
      <div style="margin-top:8px"><span style="${badgeStyle}">${badgeLabel}</span></div>
    </div>
  </div>

  <!-- Emitter + Client -->
  <table style="width:100%;border-collapse:collapse;margin-bottom:7mm">
    <tr>
      <td style="vertical-align:top;width:50%;padding-right:6mm">
        <p style="font-size:7.5pt;font-weight:bold;text-transform:uppercase;color:${ROSE};letter-spacing:0.8px;margin-bottom:3px">ÉMETTEUR</p>
        ${doc.sellerTva ? `<p style="font-size:8.5pt;color:#555">TVA : ${esc(doc.sellerTva)}</p>` : ''}
        ${doc.sellerSiret ? `<p style="font-size:8.5pt;color:#555">SIRET : ${esc(doc.sellerSiret)}</p>` : ''}
      </td>
      <td style="vertical-align:top;width:50%">
        <div style="background:${ROSE_LIGHT};border-left:3px solid ${ROSE};border-radius:0 6px 6px 0;padding:4mm 5mm">
          <p style="font-size:7.5pt;font-weight:bold;text-transform:uppercase;color:${ROSE};letter-spacing:0.8px;margin-bottom:4px">CLIENT / DESTINATAIRE</p>
          <p style="font-weight:bold;font-size:11pt;color:#1a0a1e">${esc(doc.clientName.toUpperCase())}</p>
          ${doc.clientAddress ? `<p style="font-size:8.5pt;color:#555;margin-top:2px">${esc(doc.clientAddress)}</p>` : ''}
          ${doc.clientEmail ? `<p style="font-size:8.5pt;color:#555">${esc(doc.clientEmail)}</p>` : ''}
          ${doc.clientSiret ? `<p style="font-size:8.5pt;color:#555">SIRET : ${esc(doc.clientSiret)}</p>` : ''}
          ${doc.clientTva ? `<p style="font-size:8.5pt;color:#555">TVA : ${esc(doc.clientTva)}</p>` : ''}
        </div>
      </td>
    </tr>
  </table>

  <!-- Items table -->
  <table style="width:100%;border-collapse:collapse;margin-bottom:5mm">
    <thead>
      <tr style="background:${ROSE_LIGHT};border-bottom:2px solid ${ROSE}">
        ${hasImages ? `<th style="padding:6px 8px;font-size:8.5pt;text-align:center;font-weight:bold;color:${ROSE};width:48px"></th>` : ''}
        <th style="padding:6px 8px;font-size:8.5pt;text-align:left;font-weight:bold;color:${ROSE}">Désignation</th>
        <th style="padding:6px 8px;font-size:8.5pt;text-align:center;font-weight:bold;color:${ROSE};width:40px">Qté</th>
        <th style="padding:6px 8px;font-size:8.5pt;text-align:right;font-weight:bold;color:${ROSE};width:65px">P.U.</th>
        <th style="padding:6px 8px;font-size:8.5pt;text-align:center;font-weight:bold;color:${ROSE};width:40px">TVA</th>
        <th style="padding:6px 8px;font-size:8.5pt;text-align:right;font-weight:bold;color:${ROSE};width:65px">Total HT</th>
        <th style="padding:6px 8px;font-size:8.5pt;text-align:right;font-weight:bold;color:${ROSE};width:70px">Total TTC</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows.map((r, i) => r.replace('<tr>', `<tr style="background:${i % 2 === 1 ? ROSE_PALE : '#fff'}">`)).join('')}
    </tbody>
  </table>

  <!-- Totals -->
  <div style="display:flex;justify-content:flex-end;margin-bottom:6mm">
    <table style="width:88mm;border-collapse:collapse">
      ${hasGlobalDiscount ? `
      <tr>
        <td style="padding:4px 6px;font-size:10pt;color:#555">Sous-total HT</td>
        <td style="padding:4px 6px;font-size:10pt;text-align:right;color:#555">${subHt.toFixed(2)} €</td>
      </tr>
      <tr>
        <td style="padding:4px 6px;font-size:10pt;color:${ROSE};font-weight:600">Remise -${doc.globalDiscountPct}%</td>
        <td style="padding:4px 6px;font-size:10pt;text-align:right;color:${ROSE};font-weight:600">-${discountAmount.toFixed(2)} €</td>
      </tr>
      <tr>
        <td style="padding:4px 6px;font-size:10pt;font-weight:bold">Total HT net</td>
        <td style="padding:4px 6px;font-size:10pt;text-align:right;font-weight:bold">${totalHt.toFixed(2)} €</td>
      </tr>
      ` : `
      <tr>
        <td style="padding:4px 6px;font-size:10pt;color:#555">Total HT</td>
        <td style="padding:4px 6px;font-size:10pt;text-align:right">${totalHt.toFixed(2)} €</td>
      </tr>
      `}
      <tr>
        <td style="padding:4px 6px;font-size:10pt;color:#555">Total TVA</td>
        <td style="padding:4px 6px;font-size:10pt;text-align:right">${totalTva.toFixed(2)} €</td>
      </tr>
      <tr>
        <td style="padding:6px 8px;font-size:12pt;font-weight:bold;background:${ROSE};color:#fff;border-radius:4px 0 0 4px">TOTAL TTC</td>
        <td style="padding:6px 8px;font-size:13pt;font-weight:bold;text-align:right;background:${ROSE};color:#fff;border-radius:0 4px 4px 0">${totalTtc.toFixed(2)} €</td>
      </tr>
    </table>
  </div>

  <!-- Payment terms / validity -->
  ${doc.paymentTerms ? `<div style="background:${ROSE_LIGHT};border-radius:6px;padding:3mm 5mm;margin-bottom:4mm;font-size:9pt">
    <strong style="color:${ROSE}">Conditions de paiement :</strong> ${esc(doc.paymentTerms)}
  </div>` : ''}
  ${doc.notes ? `<div style="background:#f9f9f9;border-radius:6px;padding:3mm 5mm;margin-bottom:6mm;font-size:9pt;font-style:italic;color:#555">
    <strong style="color:#333;font-style:normal">Notes :</strong> ${esc(doc.notes)}
  </div>` : ''}
  ${isDevis ? `<div style="background:#fefce8;border:1px solid #fde047;border-radius:6px;padding:3mm 5mm;margin-bottom:6mm;font-size:9pt;font-style:italic">
    Devis valable 30 jours à compter du ${esc(formatDate(doc.issueDate))}. Sans engagement de votre part.
  </div>` : ''}

  <!-- Legal footer -->
  <div style="border-top:2px solid ${ROSE_LIGHT};padding-top:4mm;font-size:7.5pt;color:#888;line-height:1.7">
    ${doc.sellerSiret ? `SIRET : ${esc(doc.sellerSiret)} &nbsp;|&nbsp; ` : ''}
    ${doc.sellerTva ? `N° TVA Intracommunautaire : ${esc(doc.sellerTva)}` : ''}
  </div>
</div>

${(() => {
  const d = (doc.clientPhone || '').replace(/\D/g, '');
  const prePhone = d ? (() => { if (d.startsWith('596')||d.startsWith('590')||d.startsWith('594')||d.startsWith('262')||d.startsWith('33')) return d; if (d.length===10&&d.startsWith('0')){const l=d.slice(1);if(d.startsWith('0696')||d.startsWith('0697'))return '596'+l;if(d.startsWith('0690')||d.startsWith('0691'))return '590'+l;if(d.startsWith('0694'))return '594'+l;if(d.startsWith('0692')||d.startsWith('0693'))return '262'+l;return '33'+l;} return d; })() : '';
  const typeLabel = DOC_TYPE_CONFIG[doc.type]?.label ?? doc.type;
  const dateStr = doc.issueDate ? new Date(doc.issueDate).toLocaleDateString('fr-FR') : '';
  const isSaved = doc.id && !doc.id.startsWith('doc-');
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
  const docLink = isSaved ? `${siteUrl}/facture/${doc.id}` : '';
  const msg = `Bonjour ${doc.clientName} 🌸\n\nVoici votre *${typeLabel}* n° *${doc.number}* de Le Monde de l'Esthétique.\n\n💶 Montant TTC : *${doc.totalTtc.toFixed(2)} €*\n📅 Date d'émission : ${dateStr}${doc.paymentTerms ? '\n📋 ' + doc.paymentTerms : ''}${docLink ? '\n\n🔗 Consulter en ligne : ' + docLink : ''}\n\nMerci de votre confiance ! 💕\n— Le Monde de l'Esthétique`;
  const encodedMsg = encodeURIComponent(msg);
  if (prePhone) {
    return `<div class="no-print" style="text-align:center;padding:16px 24px 24px;border-top:1px solid #fce4ec;margin-top:8px;background:#fdf6f9;">
    <p style="font-family:Arial,sans-serif;font-size:12px;color:#888;margin-bottom:8px;">📱 Partager par WhatsApp</p>
    <a href="https://wa.me/${prePhone}?text=${encodedMsg}" target="_blank" class="wa-btn">
      <svg viewBox="0 0 24 24" fill="white" width="20" height="20"><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0012.04 2zm.01 1.67c2.2 0 4.26.86 5.82 2.42a8.22 8.22 0 012.41 5.83c0 4.54-3.7 8.23-8.24 8.23-1.48 0-2.93-.39-4.19-1.15l-.3-.17-3.12.82.83-3.04-.2-.32a8.19 8.19 0 01-1.11-4.17c.01-4.54 3.7-8.23 8.1-8.23zm-3.38 3.66c-.14 0-.37.05-.57.26-.19.21-.74.73-.74 1.77 0 1.04.76 2.05.87 2.19.11.14 1.5 2.29 3.64 3.12.51.22.9.35 1.21.44.5.16.97.14 1.33.08.41-.07 1.25-.51 1.43-1.01.18-.5.18-.92.12-1.01-.05-.1-.2-.14-.41-.24-.21-.1-1.25-.62-1.44-.68-.19-.07-.33-.1-.47.1-.14.21-.54.68-.66.82-.12.13-.24.15-.45.05-.21-.1-.88-.32-1.68-.99-.62-.54-1.04-1.2-1.16-1.41-.12-.21-.01-.32.09-.42.09-.09.21-.24.31-.36.1-.12.14-.21.21-.35.07-.14.04-.27-.02-.37-.06-.1-.47-1.13-.65-1.55-.17-.42-.34-.37-.47-.37z"/></svg>
      Envoyer par WhatsApp
    </a>
    <p style="font-family:Arial,sans-serif;font-size:10px;color:#aaa;margin-top:8px;">Sauvegardez le PDF avant d'envoyer · Le message est pré-rempli</p>
  </div>`;
  }
  return `<div class="no-print" style="text-align:center;padding:16px 24px 24px;border-top:1px solid #fce4ec;margin-top:8px;background:#fdf6f9;">
    <p style="font-family:Arial,sans-serif;font-size:12px;color:#888;margin-bottom:8px;">📱 Partager par WhatsApp</p>
    <div style="display:flex;align-items:center;gap:8px;justify-content:center;flex-wrap:wrap;">
      <input id="wa-phone-input" type="tel" placeholder="0696 00 00 00" style="padding:8px 12px;border:1px solid #ccc;border-radius:8px;font-size:13px;width:160px;font-family:Arial,sans-serif;" />
      <button onclick="(function(){var v=document.getElementById('wa-phone-input').value.replace(/\\D/g,'');if(!v)return;var p;if(v.startsWith('596')||v.startsWith('590')||v.startsWith('594')||v.startsWith('262')||v.startsWith('33')){p=v;}else if(v.length===10&&v.startsWith('0')){var l=v.slice(1);if(v.startsWith('0696')||v.startsWith('0697'))p='596'+l;else if(v.startsWith('0690')||v.startsWith('0691'))p='590'+l;else if(v.startsWith('0694'))p='594'+l;else if(v.startsWith('0692')||v.startsWith('0693'))p='262'+l;else p='33'+l;}else{p=v;}window.open('https://wa.me/'+p+'?text=${encodedMsg}','_blank');})()" style="padding:8px 16px;background:#25d366;color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:bold;cursor:pointer;font-family:Arial,sans-serif;">Envoyer</button>
    </div>
    <p style="font-family:Arial,sans-serif;font-size:10px;color:#aaa;margin-top:8px;">Sauvegardez le PDF avant d'envoyer · Le message est pré-rempli</p>
  </div>`;
})()}

<script>window.onload=function(){window.print();}</script>
</body></html>`;

  const win = window.open('', '_blank', 'width=850,height=1100');
  if (!win) return;
  win.document.write(html);
  win.document.close();
}

// ─── Document Preview Modal ───────────────────────────────────────────────────

function DocPreviewModal({ doc, clients, onClose, onSendEmail }: { doc: B2BDocument; clients: Client[]; onClose: () => void; onSendEmail: (doc: B2BDocument) => void }) {
  const cfg = DOC_TYPE_CONFIG[doc.type] ?? { label: doc.type, color: 'text-gray-600 bg-gray-50 border-gray-200', icon: 'DocumentIcon', prefix: '?' };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 overflow-y-auto py-6 px-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl">
        {/* Toolbar */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <div className="flex items-center gap-3">
            <DocTypeBadge type={doc.type} />
            <span className="font-semibold text-foreground">{doc.number}</span>
            <StatusBadge status={doc.status} />
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onSendEmail(doc)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-border rounded-lg hover:bg-muted transition-colors"
            >
              <Icon name="EnvelopeIcon" size={13} />
              Envoyer par email
            </button>
            {(() => {
              const typeLabel = DOC_TYPE_CONFIG[doc.type]?.label ?? doc.type;
              const dateStr = doc.issueDate ? new Date(doc.issueDate).toLocaleDateString('fr-FR') : '';
              const isSaved = doc.id && !doc.id.startsWith('doc-');
              const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== 'undefined' ? window.location.origin : 'https://lmdecaisse.com');
              const docLink = isSaved ? `${siteUrl}/facture/${doc.id}` : '';
              const msg = `Bonjour ${doc.clientName} 🌸\n\nVoici votre *${typeLabel}* n° *${doc.number}* de Le Monde de l'Esthétique.\n\n💶 Montant TTC : *${doc.totalTtc.toFixed(2)} €*\n📅 Date d'émission : ${dateStr}${doc.paymentTerms ? '\n📋 ' + doc.paymentTerms : ''}${docLink ? '\n\n🔗 Consulter en ligne : ' + docLink : ''}\n\nMerci de votre confiance ! 💕\n— Le Monde de l'Esthétique`;
              const clientPhone = doc.clientPhone || clients.find(c => c.id === doc.clientId)?.phone || '';
              const handleWA = () => {
                const raw = clientPhone || window.prompt('Numéro WhatsApp du client (ex: 0696 00 00 00) :') || '';
                if (!raw.trim()) return;
                const phone = normalizePhoneWA(raw);
                window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank');
              };
              return (
                <button
                  onClick={handleWA}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors"
                  title={clientPhone ? 'Envoyer par WhatsApp' : 'Entrer le numéro WhatsApp puis envoyer'}
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" width={13} height={13}>
                    <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0012.04 2zm.01 1.67c2.2 0 4.26.86 5.82 2.42a8.22 8.22 0 012.41 5.83c0 4.54-3.7 8.23-8.24 8.23-1.48 0-2.93-.39-4.19-1.15l-.3-.17-3.12.82.83-3.04-.2-.32a8.19 8.19 0 01-1.11-4.17c.01-4.54 3.7-8.23 8.1-8.23zm-3.38 3.66c-.14 0-.37.05-.57.26-.19.21-.74.73-.74 1.77 0 1.04.76 2.05.87 2.19.11.14 1.5 2.29 3.64 3.12.51.22.9.35 1.21.44.5.16.97.14 1.33.08.41-.07 1.25-.51 1.43-1.01.18-.5.18-.92.12-1.01-.05-.1-.2-.14-.41-.24-.21-.1-1.25-.62-1.44-.68-.19-.07-.33-.1-.47.1-.14.21-.54.68-.66.82-.12.13-.24.15-.45.05-.21-.1-.88-.32-1.68-.99-.62-.54-1.04-1.2-1.16-1.41-.12-.21-.01-.32.09-.42.09-.09.21-.24.31-.36.1-.12.14-.21.21-.35.07-.14.04-.27-.02-.37-.06-.1-.47-1.13-.65-1.55-.17-.42-.34-.37-.47-.37z"/>
                  </svg>
                  WhatsApp
                </button>
              );
            })()}
            <button
              onClick={() => printB2BDocument(doc)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
            >
              <Icon name="PrinterIcon" size={13} />
              Imprimer / PDF
            </button>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-muted text-muted-foreground">
              <Icon name="XMarkIcon" size={16} />
            </button>
          </div>
        </div>

        {/* Document body */}
        <div className="p-8 space-y-6 font-mono text-sm" id="doc-preview">
          {/* Header */}
          <div className="flex justify-between items-start">
            <div>
              <div className="text-2xl font-bold text-foreground mb-1">{doc.sellerName || 'Vendeur'}</div>
              <div className="text-xs text-muted-foreground leading-relaxed">
                {doc.sellerAddress && <>{doc.sellerAddress}<br /></>}
                {doc.sellerSiret && <>SIRET : {doc.sellerSiret}<br /></>}
                {doc.sellerTva && <>TVA : {doc.sellerTva}</>}
              </div>
            </div>
            <div className="text-right">
              <div className={`inline-block px-4 py-1.5 rounded-lg text-sm font-bold uppercase tracking-wider mb-2 ${cfg.color}`}>
                {cfg.label}
              </div>
              <div className="text-lg font-bold text-foreground">{doc.number}</div>
              <div className="text-xs text-muted-foreground mt-1">
                Émis le : {formatDate(doc.issueDate)}<br />
                Échéance : {formatDate(doc.dueDate)}
              </div>
            </div>
          </div>

          {/* Client */}
          <div className="bg-muted/40 rounded-xl p-4">
            <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Destinataire</div>
            <div className="font-semibold text-foreground">{doc.clientName}</div>
            <div className="text-xs text-muted-foreground mt-1 leading-relaxed">
              {doc.clientAddress && <div>{doc.clientAddress}</div>}
              {doc.clientEmail && <div>{doc.clientEmail}</div>}
              {doc.clientSiret && <div>SIRET : {doc.clientSiret}</div>}
              {doc.clientTva && <div>TVA : {doc.clientTva}</div>}
            </div>
          </div>

          {/* Lines */}
          {(() => {
            const hasImgs = doc.lines.some((l) => l.imageUrl);
            return (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b-2 border-foreground">
                    {hasImgs && <th className="py-2 w-14"></th>}
                    <th className="text-left py-2 font-semibold">Description</th>
                    <th className="text-center py-2 font-semibold w-12">Qté</th>
                    <th className="text-right py-2 font-semibold w-20">P.U. HT</th>
                    <th className="text-center py-2 font-semibold w-14">TVA</th>
                    <th className="text-center py-2 font-semibold w-14">Remise</th>
                    <th className="text-right py-2 font-semibold w-20">Total HT</th>
                    <th className="text-right py-2 font-semibold w-20">Total TTC</th>
                  </tr>
                </thead>
                <tbody>
                  {doc.lines.map((line, i) => {
                    const { ht, ttc } = calcLine(line);
                    return (
                      <tr key={line.id} className={`border-b border-border ${i % 2 === 0 ? '' : 'bg-muted/20'}`}>
                        {hasImgs && (
                          <td className="py-1.5 pl-1 pr-2">
                            {line.imageUrl
                              ? <img src={line.imageUrl} alt="" className="w-11 h-11 rounded-lg object-cover border border-border" />
                              : <div className="w-11 h-11 rounded-lg bg-muted/40 border border-border" />
                            }
                          </td>
                        )}
                        <td className="py-2">{line.description}</td>
                        <td className="py-2 text-center">{line.quantity}</td>
                        <td className="py-2 text-right">{formatCurrency(line.unitPrice)}</td>
                        <td className="py-2 text-center">{line.tvaRate}%</td>
                        <td className="py-2 text-center">{line.discount > 0 ? `${line.discount}%` : '—'}</td>
                        <td className="py-2 text-right">{formatCurrency(ht)}</td>
                        <td className="py-2 text-right font-medium">{formatCurrency(ttc)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          })()}

          {/* Totals */}
          <div className="flex justify-end">
            <div className="w-56 space-y-1 text-xs">
              <div className="flex justify-between"><span className="text-muted-foreground">Total HT</span><span>{formatCurrency(doc.totalHt)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Total TVA</span><span>{formatCurrency(doc.totalTva)}</span></div>
              <div className="flex justify-between font-bold text-sm border-t border-foreground pt-1.5 mt-1.5">
                <span>Total TTC</span><span className="text-primary">{formatCurrency(doc.totalTtc)}</span>
              </div>
            </div>
          </div>

          {/* Payment terms + notes */}
          <div className="border-t border-border pt-4 space-y-2 text-xs text-muted-foreground">
            <div><span className="font-semibold text-foreground">Conditions de paiement :</span> {doc.paymentTerms}</div>
            {doc.notes && <div><span className="font-semibold text-foreground">Notes :</span> {doc.notes}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Email Modal ──────────────────────────────────────────────────────────────

function EmailModal({ doc, onClose }: { doc: B2BDocument; onClose: () => void }) {
  const [to, setTo] = useState(doc.clientEmail);
  const docTypeLabel = (DOC_TYPE_CONFIG[doc.type] ?? { label: doc.type }).label;
  const [subject, setSubject] = useState(`${docTypeLabel} ${doc.number} — BeautyPOS`);
  const [body, setBody] = useState(
    `Bonjour,\n\nVeuillez trouver ci-joint votre ${docTypeLabel.toLowerCase()} n° ${doc.number} d'un montant de ${formatCurrency(doc.totalTtc)} TTC.\n\n${doc.paymentTerms}.\n\nCordialement,\nL'équipe BeautyPOS`
  );
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  async function handleSend() {
    if (!to.includes('@')) return;
    setSending(true);
    setErrorMsg('');

    const emailData: InvoiceEmailData = {
      type: doc.type as InvoiceEmailData['type'],
      number: doc.number,
      issueDate: doc.issueDate,
      dueDate: doc.dueDate,
      clientName: doc.clientName,
      clientEmail: doc.clientEmail,
      clientAddress: doc.clientAddress || undefined,
      clientSiret: doc.clientSiret || undefined,
      clientTva: doc.clientTva || undefined,
      lines: doc.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        tvaRate: l.tvaRate,
        discount: l.discount,
      })),
      totalHt: doc.totalHt,
      totalTva: doc.totalTva,
      totalTtc: doc.totalTtc,
      paymentTerms: doc.paymentTerms,
      notes: doc.notes || undefined,
    };

    const sendFn = doc.type === 'estimate' ? sendEstimateEmail : sendInvoiceEmail;
    const result = await sendFn(to, emailData);
    setSending(false);

    if (result.success) {
      setSent(true);
      setTimeout(onClose, 1800);
    } else {
      setErrorMsg(result.error ?? 'Erreur lors de l\'envoi');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            <Icon name="EnvelopeIcon" size={16} className="text-primary" />
            Envoyer par email
          </h3>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-muted text-muted-foreground">
            <Icon name="XMarkIcon" size={16} />
          </button>
        </div>
        {sent ? (
          <div className="p-8 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-3">
              <Icon name="CheckIcon" size={24} className="text-emerald-600" />
            </div>
            <p className="font-semibold text-foreground">Email envoyé avec succès !</p>
            <p className="text-sm text-muted-foreground mt-1">Le document a été transmis à {to}</p>
          </div>
        ) : (
          <div className="p-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Destinataire</label>
              <input value={to} onChange={(e) => setTo(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Objet</label>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Message d'accompagnement</label>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
            </div>
            <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2.5 flex items-start gap-2">
              <Icon name="InformationCircleIcon" size={14} className="text-blue-600 mt-0.5 shrink-0" />
              <p className="text-xs text-blue-700">
                Un email HTML professionnel avec le détail complet du document sera envoyé via <strong>Resend</strong>.
              </p>
            </div>
            {errorMsg && (
              <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                <p className="text-xs text-red-700 font-semibold mb-1">⚠️ Erreur d'envoi</p>
                <p className="text-xs text-red-600">{errorMsg}</p>
                {errorMsg.toLowerCase().includes('resend_api_key') || errorMsg.toLowerCase().includes('non configurée') ? (
                  <p className="text-xs text-red-500 mt-1.5 border-t border-red-200 pt-1.5">
                    💡 La clé API Resend n'est pas configurée dans les secrets Supabase. Allez dans <strong>Supabase → Edge Functions → Secrets</strong> et ajoutez <code className="bg-red-100 px-1 rounded">RESEND_API_KEY</code> avec votre clé Resend.
                  </p>
                ) : null}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={onClose} className="px-4 py-2 text-sm border border-border rounded-lg hover:bg-muted transition-colors">Annuler</button>
              <button
                onClick={handleSend}
                disabled={!to.includes('@') || sending}
                className="flex items-center gap-2 px-5 py-2 text-sm font-semibold bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors disabled:opacity-50"
              >
                {sending ? (
                  <Icon name="ArrowPathIcon" size={14} className="animate-spin" />
                ) : (
                  <Icon name="PaperAirplaneIcon" size={14} />
                )}
                {sending ? 'Envoi en cours…' : 'Envoyer'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

type TabFilter = 'all' | DocType;

function apiRowToDoc(row: any): B2BDocument {
  const meta = (row.items && row.items._b2b ? row.items : {}) as Record<string, any>;
  return {
    id: row.id,
    type: row.doc_type as DocType,
    number: row.numero,
    status: (row.status ?? 'draft') as DocStatus,
    clientName: row.client_name ?? '',
    clientEmail: row.client_email ?? '',
    clientId: meta.clientId ?? '',
    clientPhone: meta.clientPhone ?? '',
    clientAddress: meta.clientAddress ?? '',
    clientSiret: meta.clientSiret ?? '',
    clientTva: meta.clientTva ?? '',
    sellerName: meta.sellerName ?? '',
    sellerAddress: meta.sellerAddress ?? '',
    sellerSiret: meta.sellerSiret ?? '',
    sellerTva: meta.sellerTva ?? '',
    issueDate: meta.issueDate ?? (row.created_at?.slice(0, 10) ?? ''),
    dueDate: meta.dueDate ?? '',
    lines: Array.isArray(meta.lines) ? meta.lines : [],
    notes: meta.notes ?? '',
    paymentTerms: meta.paymentTerms ?? 'Paiement à 30 jours',
    globalDiscountPct: Number(meta.globalDiscountPct ?? 0),
    totalHt: Number(row.total_ht ?? 0),
    totalTva: Number(row.total_tva ?? 0),
    totalTtc: Number(row.total_ttc ?? 0),
    createdAt: row.created_at ?? '',
  };
}

export default function B2BInvoicingPage() {
  const [docs, setDocs] = useState<B2BDocument[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [tab, setTab] = useState<TabFilter>('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<DocStatus | 'all'>('all');
  const [showForm, setShowForm] = useState(false);
  const [editingDoc, setEditingDoc] = useState<Partial<B2BDocument> | null>(null);
  const [previewDoc, setPreviewDoc] = useState<B2BDocument | null>(null);
  const [emailDoc, setEmailDoc] = useState<B2BDocument | null>(null);
  const [deliveryDoc, setDeliveryDoc] = useState<B2BDocument | null>(null);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [creatingDelivery, setCreatingDelivery] = useState(false);
  const [deliveryCreated, setDeliveryCreated] = useState<string | null>(null);

  // Devis emitted from POS (stored in factures table with doc_type='devis')
  const [posDevis, setPosDevis] = useState<any[]>([]);
  const [posDevisLoading, setPosDevisLoading] = useState(true);

  useEffect(() => {
    clientService.getAll().then(setClients).catch(() => {});
  }, []);

  // Load B2B documents from DB
  useEffect(() => {
    fetch('/api/factures?type=b2b')
      .then((r) => { if (!r.ok) throw new Error('fetch error'); return r.json(); })
      .then((rows) => { if (Array.isArray(rows)) setDocs(rows.map(apiRowToDoc)); })
      .catch(() => {}); // Keep existing state on error — never clear docs on network failure
  }, []);

  useEffect(() => {
    fetch('/api/factures?type=devis')
      .then((r) => r.ok ? r.json() : Promise.resolve([]))
      .then((data) => setPosDevis(Array.isArray(data) ? data : []))
      .catch(() => setPosDevis([]))
      .finally(() => setPosDevisLoading(false));
  }, []);

  const filtered = docs.filter((d) => {
    if (tab !== 'all' && d.type !== tab) return false;
    if (statusFilter !== 'all' && d.status !== statusFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      if (!`${d.number} ${d.clientName} ${d.clientEmail}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  async function handleSave(doc: B2BDocument) {
    const isNew = !doc.id || doc.id.startsWith('doc-');
    const prevStatus = docs.find((d) => d.id === doc.id)?.status;
    const becomingPaid = doc.type === 'invoice' && doc.status === 'paid' && (isNew || prevStatus !== 'paid');

    const payload = {
      doc_type: doc.type,
      client_name: doc.clientName,
      client_email: doc.clientEmail,
      total_ht: doc.totalHt,
      total_tva: doc.totalTva,
      total_ttc: doc.totalTtc,
      status: doc.status,
      is_counted_in_ca: doc.type === 'invoice' && doc.status === 'paid',
      items: {
        _b2b: true,
        lines: doc.lines,
        clientId: doc.clientId,
        clientPhone: doc.clientPhone,
        clientAddress: doc.clientAddress,
        clientSiret: doc.clientSiret,
        clientTva: doc.clientTva,
        sellerName: doc.sellerName,
        sellerAddress: doc.sellerAddress,
        sellerSiret: doc.sellerSiret,
        sellerTva: doc.sellerTva,
        issueDate: doc.issueDate,
        dueDate: doc.dueDate,
        notes: doc.notes,
        paymentTerms: doc.paymentTerms,
        paymentMethod: doc.paymentMethod,
      },
    };

    try {
      let savedId = doc.id;
      let savedNumber = doc.number;

      if (isNew) {
        const res = await fetch('/api/factures', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: 'Erreur de sauvegarde' }));
          throw new Error(err.error || 'Erreur de sauvegarde');
        }
        const { id, numero } = await res.json();
        savedId = id;
        savedNumber = numero;
        const saved: B2BDocument = { ...doc, id, number: numero };
        setDocs((prev) => [saved, ...prev]);
      } else {
        const res = await fetch(`/api/factures/${doc.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: 'Erreur de mise à jour' }));
          throw new Error(err.error || 'Erreur de mise à jour');
        }
        setDocs((prev) => prev.map((d) => d.id === doc.id ? doc : d));
      }

      if (becomingPaid) {
        // Déduire le stock (awaited — any failure is shown to the user)
        try {
          const stockRes = await fetch('/api/b2b/deduct-stock', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ factureId: savedId, lines: doc.lines, clientName: doc.clientName, numero: savedNumber }),
          });
          if (!stockRes.ok) {
            const stockErr = await stockRes.json().catch(() => ({}));
            console.error('[b2b deduct-stock] erreur:', stockErr);
            alert(`⚠️ Facture enregistrée, mais la déduction de stock a échoué : ${stockErr.error ?? stockRes.status}. Vérifiez le stock manuellement.`);
          }
        } catch (stockE: any) {
          console.error('[b2b deduct-stock] réseau:', stockE.message);
          alert(`⚠️ Facture enregistrée, mais la déduction de stock n'a pas pu être effectuée (erreur réseau). Vérifiez le stock manuellement.`);
        }

        // Créer un receipt pour comptabiliser dans le CA
        const receiptItems = doc.lines.map((l) => {
          const unitTtc = l.unitPrice * (1 + l.tvaRate / 100) * (1 - (l.discount || 0) / 100);
          return {
            name: l.description,
            qty: l.quantity,
            price: parseFloat(unitTtc.toFixed(4)),
            total: parseFloat((unitTtc * l.quantity).toFixed(2)),
            category: 'B2B',
            product_id: l.productId || null,
          };
        });
        fetch('/api/receipts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            total_amount: doc.totalTtc,
            status: 'completed',
            payment_method: doc.paymentMethod || 'virement',
            client_name: doc.clientName,
            client_id: doc.clientId || null,
            cashier_name: 'Facture B2B',
            items_count: doc.lines.length,
            items: receiptItems,
            ticket_number: savedNumber,
            is_demo: false,
          }),
        }).catch(() => {});
      }

      setShowForm(false);
      setEditingDoc(null);
    } catch (e: any) {
      alert(`Erreur: ${e.message}`);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Supprimer ce document ?')) return;
    if (!id.startsWith('doc-')) {
      try {
        await fetch(`/api/factures/${id}`, { method: 'DELETE' });
      } catch { /* ignore, still remove from state */ }
    }
    setDocs((prev) => prev.filter((d) => d.id !== id));
  }

  async function handleCreateDelivery() {
    if (!deliveryDoc) return;
    if (!deliveryAddress.trim()) { alert('Adresse de livraison requise'); return; }
    setCreatingDelivery(true);
    try {
      const products = deliveryDoc.lines.map((l: any) => ({
        name: l.description || l.name || '',
        qty: l.quantity,
        price: l.unitPriceTtc ?? l.unitPrice ?? 0,
      }));
      const res = await fetch('/api/livraisons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: deliveryDoc.clientName,
          client_phone: deliveryDoc.clientPhone || null,
          delivery_address: deliveryAddress.trim(),
          delivery_notes: [
            `Réf. facture : ${deliveryDoc.number}`,
            deliveryNotes.trim(),
          ].filter(Boolean).join('\n'),
          products,
          total_amount: deliveryDoc.totalTtc,
        }),
      });
      const json = await res.json();
      if (!res.ok) { alert(`Erreur : ${json.error}`); return; }
      setDeliveryCreated(deliveryDoc.number);
      setDeliveryDoc(null);
      setDeliveryNotes('');
    } catch (e: any) {
      alert(`Erreur réseau : ${e.message}`);
    } finally {
      setCreatingDelivery(false);
    }
  }

  function handleConvertToInvoice(doc: B2BDocument) {
    const newInvoice: B2BDocument = {
      ...doc,
      id: `doc-${Date.now()}`,
      type: 'invoice',
      status: 'draft',
      number: generateDocNumber('invoice', docs),
      issueDate: new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString(),
    };
    // Mark original as cancelled — will be persisted when handleSave runs next
    setDocs((prev) => prev.map((d) => d.id === doc.id ? { ...d, status: 'cancelled' as DocStatus } : d));
    setEditingDoc(newInvoice);
    setShowForm(true);
  }

  // KPIs — quotes (estimates) do NOT count in revenue
  const totalInvoiced = docs.filter((d) => d.type === 'invoice').reduce((s, d) => s + d.totalTtc, 0);
  const totalPaid = docs.filter((d) => d.type === 'invoice' && d.status === 'paid').reduce((s, d) => s + d.totalTtc, 0);
  const totalPending = docs.filter((d) => d.type === 'invoice' && ['sent', 'accepted'].includes(d.status)).reduce((s, d) => s + d.totalTtc, 0);
  const totalOverdue = docs.filter((d) => d.status === 'overdue').reduce((s, d) => s + d.totalTtc, 0);
  const totalQuotes = docs.filter((d) => d.type === 'estimate' && !['cancelled'].includes(d.status)).reduce((s, d) => s + d.totalTtc, 0);

  const tabs: { id: TabFilter; label: string; count: number }[] = [
    { id: 'all', label: 'Tous', count: docs.length },
    { id: 'invoice', label: 'Factures', count: docs.filter((d) => d.type === 'invoice').length },
    { id: 'estimate', label: 'Devis', count: docs.filter((d) => d.type === 'estimate').length },
    { id: 'proforma', label: 'Proforma', count: docs.filter((d) => d.type === 'proforma').length },
    { id: 'credit_note', label: 'Avoirs', count: docs.filter((d) => d.type === 'credit_note').length },
  ];

  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        {/* Page header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-border bg-white shrink-0">
          <div>
            <h1 className="text-xl font-bold text-foreground">Facturation B2B</h1>
            <p className="text-sm text-muted-foreground mt-0.5">Devis, factures proforma, factures et avoirs professionnels</p>
          </div>
          <button
            onClick={() => { setEditingDoc({}); setShowForm(true); }}
            className="flex items-center gap-2 px-4 py-2.5 bg-primary text-primary-foreground text-sm font-semibold rounded-xl hover:bg-primary/90 transition-colors shadow-sm"
          >
            <Icon name="PlusIcon" size={16} />
            Nouveau document
          </button>
        </div>

        {/* KPI strip */}
        <div className="grid grid-cols-5 gap-4 px-6 py-4 bg-muted/30 border-b border-border shrink-0">
          {[
            { label: 'Total facturé', value: formatCurrency(totalInvoiced), icon: 'DocumentTextIcon', color: 'text-blue-600 bg-blue-50' },
            { label: 'Encaissé', value: formatCurrency(totalPaid), icon: 'CheckCircleIcon', color: 'text-emerald-600 bg-emerald-50' },
            { label: 'En attente', value: formatCurrency(totalPending), icon: 'ClockIcon', color: 'text-amber-600 bg-amber-50' },
            { label: 'En retard', value: formatCurrency(totalOverdue), icon: 'ExclamationTriangleIcon', color: 'text-red-600 bg-red-50' },
            { label: 'Devis (hors CA)', value: formatCurrency(totalQuotes), icon: 'DocumentTextIcon', color: 'text-slate-600 bg-slate-100', note: true },
          ].map((kpi: any) => (
            <div key={kpi.label} className="bg-white rounded-xl border border-border px-4 py-3 flex items-center gap-3">
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${kpi.color}`}>
                <Icon name={kpi.icon as any} size={18} />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{kpi.label}</p>
                <p className="text-base font-bold text-foreground">{kpi.value}</p>
                {kpi.note && <p className="text-[10px] text-amber-600">⚠️ Non comptabilisé</p>}
              </div>
            </div>
          ))}
        </div>

        {/* Tabs + filters */}
        <div className="flex items-center justify-between px-6 py-3 border-b border-border bg-white shrink-0 gap-4">
          <div className="flex items-center gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  tab === t.id ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {t.label}
                <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${tab === t.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                  {t.count}
                </span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <input
                type="text"
                placeholder="Rechercher..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="border border-border rounded-lg pl-8 pr-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 w-48"
              />
              <Icon name="MagnifyingGlassIcon" size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="border border-border rounded-lg px-3 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="all">Tous statuts</option>
              {(Object.keys(STATUS_CONFIG) as DocStatus[]).map((s) => (
                <option key={s} value={s}>{STATUS_CONFIG[s].label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center">
              <div className="w-14 h-14 rounded-2xl bg-muted flex items-center justify-center mb-3">
                <Icon name="DocumentTextIcon" size={24} className="text-muted-foreground" />
              </div>
              <p className="font-semibold text-foreground">Aucun document trouvé</p>
              <p className="text-sm text-muted-foreground mt-1">Créez votre premier document B2B</p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 border-b border-border">
                  <tr>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Numéro</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Type</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Client</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Date</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Échéance</th>
                    <th className="text-right px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Montant TTC</th>
                    <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Statut</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((doc, idx) => (
                    <tr
                      key={doc.id}
                      className={`border-b border-border last:border-0 hover:bg-muted/30 transition-colors cursor-pointer ${idx % 2 === 0 ? '' : 'bg-muted/10'}`}
                      onClick={() => setPreviewDoc(doc)}
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-foreground">{doc.number}</td>
                      <td className="px-4 py-3"><DocTypeBadge type={doc.type} /></td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{doc.clientName}</div>
                        <div className="text-xs text-muted-foreground">{doc.clientEmail}</div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{formatDate(doc.issueDate)}</td>
                      <td className="px-4 py-3 text-muted-foreground">{formatDate(doc.dueDate)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-foreground">{formatCurrency(doc.totalTtc)}</td>
                      <td className="px-4 py-3"><StatusBadge status={doc.status} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setPreviewDoc(doc)}
                            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                            title="Aperçu"
                          >
                            <Icon name="EyeIcon" size={14} />
                          </button>
                          <button
                            onClick={() => { setEditingDoc(doc); setShowForm(true); }}
                            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                            title="Modifier"
                          >
                            <Icon name="PencilIcon" size={14} />
                          </button>
                          {doc.type === 'estimate' && (
                            <button
                              onClick={() => handleConvertToInvoice(doc)}
                              className="p-1.5 rounded-lg hover:bg-emerald-50 text-muted-foreground hover:text-emerald-600 transition-colors"
                              title="Convertir en facture"
                            >
                              <Icon name="ArrowRightCircleIcon" size={14} />
                            </button>
                          )}
                          <button
                            onClick={() => setEmailDoc(doc)}
                            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                            title="Envoyer par email"
                          >
                            <Icon name="EnvelopeIcon" size={14} />
                          </button>
                          {doc.clientPhone && (() => {
                            const phone = normalizePhoneWA(doc.clientPhone);
                            const typeLabel = DOC_TYPE_CONFIG[doc.type]?.label ?? doc.type;
                            const dateStr = doc.issueDate ? new Date(doc.issueDate).toLocaleDateString('fr-FR') : '';
                            const isSaved = doc.id && !doc.id.startsWith('doc-');
                            const siteUrl = typeof window !== 'undefined' ? window.location.origin : process.env.NEXT_PUBLIC_SITE_URL || 'https://lmdecaisse.com';
                            const docLink = isSaved ? `${siteUrl}/facture/${doc.id}` : '';
                            const msg = `Bonjour ${doc.clientName} 🌸\n\nVoici votre *${typeLabel}* n° *${doc.number}* de Le Monde de l'Esthétique.\n\n💶 Montant TTC : *${doc.totalTtc.toFixed(2)} €*\n📅 Date d'émission : ${dateStr}${doc.paymentTerms ? '\n📋 ' + doc.paymentTerms : ''}${docLink ? '\n\n🔗 Consulter en ligne : ' + docLink : ''}\n\nMerci de votre confiance ! 💕\n— Le Monde de l'Esthétique`;
                            return (
                              <a
                                href={`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded-lg hover:bg-green-50 text-muted-foreground hover:text-green-600 transition-colors"
                                title="Envoyer par WhatsApp"
                              >
                                <svg viewBox="0 0 24 24" fill="currentColor" width={14} height={14}>
                                  <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0012.04 2zm.01 1.67c2.2 0 4.26.86 5.82 2.42a8.22 8.22 0 012.41 5.83c0 4.54-3.7 8.23-8.24 8.23-1.48 0-2.93-.39-4.19-1.15l-.3-.17-3.12.82.83-3.04-.2-.32a8.19 8.19 0 01-1.11-4.17c.01-4.54 3.7-8.23 8.1-8.23zm-3.38 3.66c-.14 0-.37.05-.57.26-.19.21-.74.73-.74 1.77 0 1.04.76 2.05.87 2.19.11.14 1.5 2.29 3.64 3.12.51.22.9.35 1.21.44.5.16.97.14 1.33.08.41-.07 1.25-.51 1.43-1.01.18-.5.18-.92.12-1.01-.05-.1-.2-.14-.41-.24-.21-.1-1.25-.62-1.44-.68-.19-.07-.33-.1-.47.1-.14.21-.54.68-.66.82-.12.13-.24.15-.45.05-.21-.1-.88-.32-1.68-.99-.62-.54-1.04-1.2-1.16-1.41-.12-.21-.01-.32.09-.42.09-.09.21-.24.31-.36.1-.12.14-.21.21-.35.07-.14.04-.27-.02-.37-.06-.1-.47-1.13-.65-1.55-.17-.42-.34-.37-.47-.37z"/>
                                </svg>
                              </a>
                            );
                          })()}
                          {(doc.type === 'invoice' || doc.type === 'proforma') && (
                            <button
                              onClick={() => {
                                setDeliveryDoc(doc);
                                setDeliveryAddress(doc.clientAddress || '');
                                setDeliveryNotes('');
                              }}
                              className="p-1.5 rounded-lg hover:bg-blue-50 text-muted-foreground hover:text-blue-600 transition-colors"
                              title="Créer une livraison"
                            >
                              <Icon name="TruckIcon" size={14} />
                            </button>
                          )}
                          <button
                            onClick={() => handleDelete(doc.id)}
                            className="p-1.5 rounded-lg hover:bg-red-50 text-muted-foreground hover:text-red-500 transition-colors"
                            title="Supprimer"
                          >
                            <Icon name="TrashIcon" size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ── Devis émis depuis la caisse ── */}
      <div className="mx-6 mb-6 mt-2 border border-border rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-blue-50 border-b border-blue-100">
          <div className="flex items-center gap-2">
            <span className="text-base">📋</span>
            <p className="text-sm font-semibold text-blue-800">Devis émis depuis la caisse</p>
            {!posDevisLoading && (
              <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                {posDevis.length}
              </span>
            )}
          </div>
          <p className="text-xs text-blue-600">⚠️ Non comptabilisés dans le CA</p>
        </div>

        {posDevisLoading ? (
          <div className="flex justify-center py-6">
            <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : posDevis.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-muted-foreground">
            Aucun devis caisse enregistré
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/30 border-b border-border">
                  <th className="text-left px-4 py-2 text-xs font-semibold text-muted-foreground">Numéro</th>
                  <th className="text-left px-4 py-2 text-xs font-semibold text-muted-foreground">Client</th>
                  <th className="text-right px-4 py-2 text-xs font-semibold text-muted-foreground">Montant TTC</th>
                  <th className="text-left px-4 py-2 text-xs font-semibold text-muted-foreground">Statut</th>
                  <th className="text-left px-4 py-2 text-xs font-semibold text-muted-foreground">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {posDevis.map((d) => (
                  <tr key={d.id} className="hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-2.5 font-mono text-xs text-foreground">{d.numero}</td>
                    <td className="px-4 py-2.5 text-sm text-foreground">{d.client_name ?? '—'}</td>
                    <td className="px-4 py-2.5 text-sm font-semibold text-right">
                      {d.total_ttc != null ? `${Number(d.total_ttc).toFixed(2)} €` : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200">
                        {d.status === 'en_attente' ? 'En attente' : d.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {new Date(d.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modals */}
      {showForm && (
        <DocFormModal
          key={editingDoc?.id ?? 'new'}
          doc={editingDoc}
          allDocs={docs}
          clients={clients}
          onClose={() => { setShowForm(false); setEditingDoc(null); }}
          onSave={handleSave}
        />
      )}
      {previewDoc && (
        <DocPreviewModal
          doc={previewDoc}
          clients={clients}
          onClose={() => setPreviewDoc(null)}
          onSendEmail={(d) => { setPreviewDoc(null); setEmailDoc(d); }}
        />
      )}
      {emailDoc && (
        <EmailModal doc={emailDoc} onClose={() => setEmailDoc(null)} />
      )}

      {/* ── Livraison modal ─────────────────────────────────────────────── */}
      {deliveryDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md">
            <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
              <Icon name="TruckIcon" size={20} className="text-blue-600" />
              <h2 className="text-base font-700 text-foreground flex-1">Créer une livraison</h2>
              <button onClick={() => setDeliveryDoc(null)} className="text-muted-foreground hover:text-foreground">
                <Icon name="XMarkIcon" size={18} />
              </button>
            </div>
            <div className="px-5 py-4 space-y-4">
              <div className="bg-blue-50 rounded-xl p-3 text-sm">
                <p className="font-600 text-blue-900">{deliveryDoc.clientName}</p>
                {deliveryDoc.clientPhone && <p className="text-blue-700 text-xs mt-0.5">{deliveryDoc.clientPhone}</p>}
                <p className="text-blue-600 text-xs mt-0.5">Réf. {deliveryDoc.number} · {deliveryDoc.totalTtc.toFixed(2)} €</p>
              </div>

              <div>
                <label className="block text-xs font-600 text-muted-foreground mb-1">Adresse de livraison *</label>
                <textarea
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  rows={2}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300 resize-none"
                  placeholder="12 Rue des Fleurs, 97200 Fort-de-France"
                />
              </div>

              <div>
                <label className="block text-xs font-600 text-muted-foreground mb-1">Produits ({deliveryDoc.lines.length} ligne{deliveryDoc.lines.length > 1 ? 's' : ''})</label>
                <div className="bg-muted/40 rounded-lg px-3 py-2 text-xs text-muted-foreground max-h-28 overflow-y-auto space-y-0.5">
                  {deliveryDoc.lines.map((l: any, i: number) => (
                    <div key={i} className="flex justify-between">
                      <span className="truncate max-w-[240px]">{l.description || l.name || '—'}</span>
                      <span className="font-600 ml-2 shrink-0">× {l.quantity}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-600 text-muted-foreground mb-1">Notes livreur (optionnel)</label>
                <input
                  value={deliveryNotes}
                  onChange={(e) => setDeliveryNotes(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
                  placeholder="Appeler avant de livrer, code porte 1234..."
                />
              </div>
            </div>
            <div className="flex gap-3 px-5 py-4 border-t border-border">
              <button
                onClick={() => setDeliveryDoc(null)}
                className="flex-1 px-4 py-2 border border-border rounded-lg text-sm font-500 hover:bg-muted transition-colors"
              >
                Annuler
              </button>
              <button
                onClick={handleCreateDelivery}
                disabled={creatingDelivery || !deliveryAddress.trim()}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-600 hover:bg-blue-700 transition-colors disabled:opacity-50"
              >
                {creatingDelivery
                  ? <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> Création...</>
                  : <><Icon name="TruckIcon" size={15} /> Envoyer en livraison</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Toast succès livraison ───────────────────────────────────────── */}
      {deliveryCreated && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-3 bg-blue-600 text-white px-5 py-3 rounded-xl shadow-xl text-sm font-500 animate-in slide-in-from-bottom-4">
          <Icon name="TruckIcon" size={18} />
          <span>Livraison créée pour {deliveryCreated} — visible dans l'espace Livraisons</span>
          <button onClick={() => setDeliveryCreated(null)} className="ml-2 opacity-70 hover:opacity-100">
            <Icon name="XMarkIcon" size={16} />
          </button>
        </div>
      )}
    </AppLayout>
  );
}
