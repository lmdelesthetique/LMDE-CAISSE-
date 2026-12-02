'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import AppLayout from '@/components/AppLayout';
import Icon from '@/components/ui/AppIcon';
import { createClient } from '@/lib/supabase/client';
import { supplierOrderService, FoOrder, FoOrderLine, FoOrderStatus, FoStatusHistory } from '@/lib/services/supplierOrderService';
import { exportPurchaseOrderPDF } from '@/lib/utils/purchaseOrderPDF';
import BarcodeLabelModal from '@/app/product-management/components/BarcodeLabelModal';
import { type ProductRecord } from '@/app/product-management/components/mockProducts';
import ProductFormModal from '@/app/product-management/components/ProductFormModal';
import MessagingPanel from '@/app/suppliers/components/MessagingPanel';

const STATUS_LABELS: Record<FoOrderStatus, string> = {
  draft: 'Brouillon', sent: 'Envoyée', awaiting_validation: 'Attente validation',
  validated: 'Validée', modification_requested: 'Modif. demandée',
  payment_pending: 'Paiement en attente', payment_in_progress: 'Paiement en cours',
  paid: 'Payée', payment_received_by_supplier: 'Paiement reçu fournisseur',
  in_preparation: 'En préparation', in_production: 'En production',
  ready_to_ship: 'Prête à expédier', shipped: 'Expédiée',
  partially_received: 'Reçue partiellement', fully_received: 'Reçue totalement',
  costs_recorded: 'Frais enregistrés', stock_integrated: 'Stock intégré',
  closed: 'Clôturée', suspended: 'Suspendue', cancelled: 'Annulée',
};

const STATUS_FLOW: FoOrderStatus[] = [
  'draft', 'sent', 'awaiting_validation', 'validated', 'payment_pending',
  'payment_in_progress', 'paid', 'payment_received_by_supplier',
  'in_preparation', 'in_production', 'ready_to_ship', 'shipped',
  'partially_received', 'fully_received', 'costs_recorded', 'stock_integrated', 'closed',
];

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-700', sent: 'bg-blue-50 text-blue-700',
  awaiting_validation: 'bg-amber-50 text-amber-700', validated: 'bg-emerald-50 text-emerald-700',
  modification_requested: 'bg-orange-50 text-orange-700', payment_pending: 'bg-amber-50 text-amber-700',
  payment_in_progress: 'bg-blue-50 text-blue-700', paid: 'bg-emerald-50 text-emerald-700',
  payment_received_by_supplier: 'bg-emerald-50 text-emerald-700',
  in_preparation: 'bg-purple-50 text-purple-700', in_production: 'bg-purple-50 text-purple-700',
  ready_to_ship: 'bg-indigo-50 text-indigo-700', shipped: 'bg-cyan-50 text-cyan-700',
  partially_received: 'bg-amber-50 text-amber-700', fully_received: 'bg-emerald-50 text-emerald-700',
  costs_recorded: 'bg-teal-50 text-teal-700', stock_integrated: 'bg-green-50 text-green-700',
  closed: 'bg-gray-100 text-gray-700', suspended: 'bg-red-50 text-red-700', cancelled: 'bg-red-50 text-red-700',
};

interface StructureHistoryEntry {
  date: string;
  oldPct: number;
  newPct: number;
  oldImportCost: number;
  newBusinessCost: number;
  changedBy: string;
}

interface CostHistoryEntry {
  date: string;
  productRef: string;
  productName: string;
  oldCost: number;
  newCost: number;
  oldMargin: number;
  newMargin: number;
  oldSellPrice: number;
  newSellPrice: number;
  orderId: string;
  supplierName: string;
  changedBy: string;
}

// Which cost lines are included in supplier payment
interface SupplierPaymentIncludes {
  transport: boolean;
  customs: boolean;
  vat: boolean;
  freight: boolean;
  bank: boolean;
  exchange: boolean;
  local: boolean;
  other: boolean;
}

type Tab = 'overview' | 'lines' | 'reception' | 'costs' | 'margins' | 'history' | 'payment' | 'messaging';

// ── Purchase analysis badge ────────────────────────────────────────────────────
function getPurchaseAnalysis(s: { s90: number; stock: number; minStock: number } | undefined, qtyOrdered: number): {
  color: string; bg: string; dot: string; label: string; sublabel: string;
} | null {
  if (!s) return null;
  const { s90, stock, minStock } = s;
  const velocity30 = s90 / 3; // avg units per month
  const coverageMonths = velocity30 > 0 ? stock / velocity30 : (stock > 0 ? 99 : 0);
  const coverageAfter = velocity30 > 0 ? (stock + qtyOrdered) / velocity30 : 0;

  // Dormant: no sales in 90d but has stock → risky
  if (s90 === 0 && stock > 0) {
    return { color: 'text-red-700', bg: 'bg-red-50 border-red-200', dot: 'bg-red-500',
      label: 'Dormant', sublabel: `Stock: ${stock} — 0 vendu/90j` };
  }
  // No sales, no stock — unknown
  if (s90 === 0 && stock === 0) {
    return { color: 'text-gray-500', bg: 'bg-gray-50 border-gray-200', dot: 'bg-gray-400',
      label: 'Inconnu', sublabel: `Stock: 0 — 0 vendu/90j` };
  }
  // Well-stocked already (coverage >= 4 months) — be careful
  if (coverageMonths >= 4) {
    return { color: 'text-orange-700', bg: 'bg-orange-50 border-orange-200', dot: 'bg-orange-500',
      label: 'Sur-stocké', sublabel: `Stock: ${stock} (~${coverageMonths.toFixed(1)}m)` };
  }
  // Moderate coverage 2-4 months
  if (coverageMonths >= 2) {
    return { color: 'text-amber-700', bg: 'bg-amber-50 border-amber-200', dot: 'bg-amber-500',
      label: 'Bien stocké', sublabel: `Stock: ${stock} (~${coverageMonths.toFixed(1)}m)` };
  }
  // Good purchase: low stock relative to sales
  return { color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500',
    label: coverageMonths < 0.5 ? 'Urgent' : 'Judicieux',
    sublabel: `Stock: ${stock}${velocity30 > 0 ? ` (~${coverageAfter.toFixed(1)}m après)` : ''}` };
}

function getFileExt(url: string): string {
  try {
    const path = new URL(url).pathname;
    return path.split('.').pop()?.toLowerCase().split('?')[0] ?? '';
  } catch {
    return url.split('.').pop()?.toLowerCase().split('?')[0] ?? '';
  }
}

function InvoiceViewer({ url }: { url: string }) {
  const ext = getFileExt(url);
  const isExcel = ['xlsx', 'xls', 'ods', 'csv'].includes(ext);
  const isPdf = ext === 'pdf';

  if (isPdf) {
    return (
      <iframe
        src={url}
        className="w-full rounded-lg border border-border"
        style={{ height: 420 }}
        title="Facture fournisseur"
      />
    );
  }

  if (isExcel) {
    const viewerUrl = `https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(url)}`;
    return (
      <iframe
        src={viewerUrl}
        className="w-full rounded-lg border border-border"
        style={{ height: 420 }}
        title="Facture fournisseur"
      />
    );
  }

  // Image or other — show download card
  const isImage = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(ext);
  if (isImage) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="Facture fournisseur" className="w-full rounded-lg border border-border object-contain" style={{ maxHeight: 420 }} />
    );
  }

  return (
    <div className="w-full rounded-lg border border-border bg-muted flex flex-col items-center justify-center gap-3 py-10">
      <span className="text-4xl">📄</span>
      <p className="text-sm text-muted-foreground">Aperçu non disponible pour ce format</p>
      <a href={url} target="_blank" rel="noopener noreferrer" className="px-4 py-2 bg-violet-600 text-white rounded-lg text-sm font-600 hover:bg-violet-700 transition-colors">
        Télécharger le fichier
      </a>
    </div>
  );
}

function invoiceButtonLabel(url: string): string {
  const ext = getFileExt(url);
  if (['xlsx', 'xls', 'ods'].includes(ext)) return 'Voir la facture Excel';
  if (ext === 'csv') return 'Voir la facture CSV';
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) return 'Voir la facture (image)';
  return 'Voir la facture PDF';
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [order, setOrder] = useState<FoOrder | null>(null);
  const [history, setHistory] = useState<FoStatusHistory[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>((searchParams.get('tab') as Tab) ?? 'overview');
  const [statusComment, setStatusComment] = useState('');
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [targetStatus, setTargetStatus] = useState<FoOrderStatus | null>(null);
  const [expectedDeliveryInput, setExpectedDeliveryInput] = useState('');
  const [imgErrors, setImgErrors] = useState<Set<string>>(new Set());
  const [costs, setCosts] = useState({ transport: 0, customs: 0, vat: 0, freight: 0, bank: 0, exchange: 0, local: 0, other: 0 });
  // Which cost lines are included in supplier payment amount
  const [supplierIncludes, setSupplierIncludes] = useState<SupplierPaymentIncludes>({
    transport: false, customs: false, vat: false, freight: false,
    bank: false, exchange: false, local: false, other: false,
  });
  const [structurePct, setStructurePct] = useState(0);
  const [costMethod, setCostMethod] = useState<'by_value' | 'by_quantity' | 'by_weight' | 'by_volume' | 'custom'>('by_value');
  const [savingCosts, setSavingCosts] = useState(false);
  const [exportingPDF, setExportingPDF] = useState(false);
  const [structureHistory, setStructureHistory] = useState<StructureHistoryEntry[]>([]);
  const [costHistory, setCostHistory] = useState<CostHistoryEntry[]>([]);
  // Payment form state
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('wire_transfer');
  const [paymentDate, setPaymentDate] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);
  // Quick price edit state
  const [editingPriceLineId, setEditingPriceLineId] = useState<string | null>(null);
  const [newSellPrice, setNewSellPrice] = useState('');
  const [savingPrice, setSavingPrice] = useState(false);
  // Bulk update state
  const [bulkUpdateEnabled, setBulkUpdateEnabled] = useState(false);
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [bulkUpdateDone, setBulkUpdateDone] = useState(false);
  // Validate prices (step 4)
  const [validatingPrices, setValidatingPrices] = useState(false);
  const [validatePricesResult, setValidatePricesResult] = useState<string | null>(null);
  const [markingPaid, setMarkingPaid] = useState(false);

  // Print labels from order
  const [showOrderLabelModal, setShowOrderLabelModal] = useState(false);
  const [orderLabelProducts, setOrderLabelProducts] = useState<ProductRecord[]>([]);
  const [orderLabelInitialQtys, setOrderLabelInitialQtys] = useState<Record<string, number>>({});
  const [orderLabelLoading, setOrderLabelLoading] = useState(false);

  // Unread supplier messages badge for Messagerie tab
  const [unreadMsgCount, setUnreadMsgCount] = useState(0);

  // Image backfill
  const [backfilledImages, setBackfilledImages] = useState(false);

  // Stock update on reception
  const [receivedQtys, setReceivedQtys] = useState<Record<string, number>>({});
  const [missingQtys, setMissingQtys] = useState<Record<string, number>>({});
  const [damagedQtys, setDamagedQtys] = useState<Record<string, number>>({});
  const [stockUpdateBanner, setStockUpdateBanner] = useState<string | null>(null);
  const [updatingStock, setUpdatingStock] = useState(false);
  const [unmatchedLines, setUnmatchedLines] = useState<Array<{ lineId: string; productRef: string; productName: string; qty: number }>>([]);

  // Date de réception effective
  const [editingReceivedAt, setEditingReceivedAt] = useState(false);
  const [receivedAtVal, setReceivedAtVal] = useState('');
  const [savingReceivedAt, setSavingReceivedAt] = useState(false);

  // Stock audit (Vérifier)
  const [auditLoading, setAuditLoading] = useState(false);
  const [fixingDiscrepancies, setFixingDiscrepancies] = useState(false);
  const [fixResult, setFixResult] = useState<{ fixed: number; log: any[] } | null>(null);
  const [auditResult, setAuditResult] = useState<null | {
    referenceDate: string | null;
    lines: Array<{
      lineId: string; productId: string | null; productRef: string; productName: string;
      qtyOrdered: number; qtyReceived: number; currentStock: number;
      soldSinceReception: number; manualAdjustmentsSince: number;
      expectedStock: number; discrepancy: number;
      status: 'ok' | 'over' | 'under' | 'no_product';
    }>;
    hasDiscrepancies: boolean;
  }>(null);

  // Invoice real prices (entered by employee from received PDF)
  const [realPrices, setRealPrices] = useState<Record<string, string>>({});
  const [savingPrices, setSavingPrices] = useState(false);
  const [pricesSaved, setPricesSaved] = useState(false);
  // Currency toggle for price entry: USD input → auto-convert to EUR
  const [realPricesCurrency, setRealPricesCurrency] = useState<'EUR' | 'USD'>('EUR');
  const [usdRateStr, setUsdRateStr] = useState(''); // editable rate "€ par $"
  const [fetchingRate, setFetchingRate] = useState(false);
  const effectiveRate = parseFloat(usdRateStr) || null;

  // Cost modes: 'eur' (fixed amount) | 'pct' (% of product subtotal)
  const [costModes, setCostModes] = useState<Record<string, 'eur' | 'pct'>>({
    transport: 'eur', customs: 'eur', vat: 'eur', freight: 'eur',
    bank: 'eur', exchange: 'eur', local: 'eur', other: 'eur',
  });
  const [costPcts, setCostPcts] = useState<Record<string, number>>({
    transport: 0, customs: 0, vat: 0, freight: 0,
    bank: 0, exchange: 0, local: 0, other: 0,
  });
  // Global currency for cost inputs (USD → converted to EUR on save)
  const [costsCurrency, setCostsCurrency] = useState<'EUR' | 'USD'>('EUR');
  const [costsUsdRateStr, setCostsUsdRateStr] = useState('');
  const [fetchingCostsRate, setFetchingCostsRate] = useState(false);
  const costsEffectiveRate = parseFloat(costsUsdRateStr) || null;

  // Group / transport inline edit
  const [editingMeta, setEditingMeta] = useState(false);
  const [editGroup, setEditGroup] = useState('');
  const [editTransportMeth, setEditTransportMeth] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  // Notes inline edit
  const [editingNotes, setEditingNotes] = useState(false);
  const [editNotesVal, setEditNotesVal] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  // Currency inline edit
  const [editingCurrency, setEditingCurrency] = useState(false);
  const [editCurrencyVal, setEditCurrencyVal] = useState('');
  const [editExchangeRateVal, setEditExchangeRateVal] = useState('');
  const [savingCurrency, setSavingCurrency] = useState(false);

  // Draft edit mode
  const [editMode, setEditMode] = useState(false);
  const [editedLines, setEditedLines] = useState<FoOrderLine[]>([]);
  const [editNotes, setEditNotes] = useState('');
  const [editTransport, setEditTransport] = useState(0);
  const [editCustoms, setEditCustoms] = useState(0);
  const [savingEdit, setSavingEdit] = useState(false);
  const [sendingOrder, setSendingOrder] = useState(false);
  const [saveEditError, setSaveEditError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [relancingWA, setRelancingWA] = useState(false);
  // Notify supplier wa.me link (from notify-supplier route)
  const [notifyWaLink, setNotifyWaLink] = useState<string | null>(null);
  const [notifyPortalLink, setNotifyPortalLink] = useState<string | null>(null);
  const [deletingLineId, setDeletingLineId] = useState<string | null>(null);
  const [addLineSource, setAddLineSource] = useState<'lines' | 'reception'>('lines');
  const [savingDirectLine, setSavingDirectLine] = useState(false);
  const [receptionQtys, setReceptionQtys] = useState<Record<string, string>>({});
  const [savingQtyId, setSavingQtyId] = useState<string | null>(null);
  const [showAddLineModal, setShowAddLineModal] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [productResults, setProductResults] = useState<any[]>([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [showNewProductModal, setShowNewProductModal] = useState(false);
  const [creatingProduct, setCreatingProduct] = useState(false);
  // Add modal currency
  const [addModalCurrency, setAddModalCurrency] = useState<'EUR' | 'USD'>('EUR');
  const [addModalUsdRate, setAddModalUsdRate] = useState<number | null>(null);
  const [addModalFetchingRate, setAddModalFetchingRate] = useState(false);

  // Sales stats (7j/30j/90j) + current stock — keyed by productId
  const [productSales, setProductSales] = useState<Record<string, { s7: number; s30: number; s90: number; stock: number; minStock: number }>>({});

  // Restock drawer
  const [showRestockDrawer, setShowRestockDrawer] = useState(false);
  const [restockLoading, setRestockLoading] = useState(false);
  const [lowStockProducts, setLowStockProducts] = useState<any[]>([]);
  const [restockProdQty, setRestockProdQty] = useState<Record<string, number>>({});
  const [addingToOrderId, setAddingToOrderId] = useState<string | null>(null);

  // Supplier picker
  const [showSupplierPicker, setShowSupplierPicker] = useState(false);
  const [supplierList, setSupplierList] = useState<{ id: string; company_name: string }[]>([]);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [savingSupplier, setSavingSupplier] = useState(false);

  const loadRestockForSupplier = useCallback(async (supplierId: string) => {
    setRestockLoading(true);
    try {
      const res = await fetch(`/api/products/restock?supplierId=${supplierId}`);
      const json = await res.json();
      const items: any[] = json.items ?? [];
      setLowStockProducts(items);
      const pq: Record<string, number> = {};
      items.forEach(p => { pq[p.id] = p.suggestedQty; });
      setRestockProdQty(pq);
    } finally {
      setRestockLoading(false);
    }
  }, []);

  const openSupplierPicker = useCallback(async () => {
    setSupplierSearch('');
    setShowSupplierPicker(true);
    if (supplierList.length === 0) {
      const data = await fetch('/api/suppliers').then(r => r.ok ? r.json() : []).catch(() => []);
      setSupplierList(data ?? []);
    }
  }, [supplierList.length]);

  const handleSaveSupplier = useCallback(async (supplierId: string, companyName: string) => {
    if (!order) return;
    setSavingSupplier(true);
    try {
      await fetch(`/api/fo-orders/${order.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplierId }),
      });
      setShowSupplierPicker(false);
      setOrder(prev => prev ? { ...prev, supplierId, supplierName: companyName } : prev);
    } finally {
      setSavingSupplier(false);
    }
  }, [order]);

  // Load default structure % from localStorage (set in admin-config)
  useEffect(() => {
    const defaultPct = parseFloat(localStorage.getItem('beautypos_default_structure_pct') || '0');
    if (defaultPct > 0) setStructurePct(defaultPct);
  }, []);

  // Load structure history from localStorage per order
  useEffect(() => {
    if (!id) return;
    const stored = localStorage.getItem(`beautypos_structure_history_${id}`);
    if (stored) {
      try { setStructureHistory(JSON.parse(stored)); } catch { /* ignore */ }
    }
    // Load supplier includes per order
    const storedIncludes = localStorage.getItem(`beautypos_supplier_includes_${id}`);
    if (storedIncludes) {
      try { setSupplierIncludes(JSON.parse(storedIncludes)); } catch { /* ignore */ }
    }
    // Load cost history
    const storedCostHistory = localStorage.getItem(`beautypos_cost_history_${id}`);
    if (storedCostHistory) {
      try { setCostHistory(JSON.parse(storedCostHistory)); } catch { /* ignore */ }
    }
    // Load cost modes/pcts (EUR vs %)
    const storedCostModes = localStorage.getItem(`beautypos_cost_modes_${id}`);
    if (storedCostModes) {
      try { setCostModes(JSON.parse(storedCostModes)); } catch { /* ignore */ }
    }
    const storedCostPcts = localStorage.getItem(`beautypos_cost_pcts_${id}`);
    if (storedCostPcts) {
      try { setCostPcts(JSON.parse(storedCostPcts)); } catch { /* ignore */ }
    }
  }, [id]);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [o, h] = await Promise.all([
        supplierOrderService.getById(id),
        supplierOrderService.getStatusHistory(id),
      ]);
      setOrder(o);
      setHistory(h);
      if (o) {
        setCosts({
          transport: o.transportCost, customs: o.customsCost, vat: o.vatImport,
          freight: o.freightForwarderCost, bank: o.bankFees, exchange: o.exchangeFees,
          local: o.localDelivery, other: o.otherCosts,
        });
        setCostMethod(o.costMethod);
        // Nothing to do — portal link is computed from order.supplierPortalToken
        // Load saved structure pct for this order if exists
        const savedPct = localStorage.getItem(`beautypos_structure_pct_${id}`);
        if (savedPct !== null) setStructurePct(parseFloat(savedPct));
        // Init received quantities, real prices, and reception qtys per line
        if (o.lines) {
          const rq: Record<string, number> = {};
          const mq: Record<string, number> = {};
          const dq: Record<string, number> = {};
          const rp: Record<string, string> = {};
          const rqty: Record<string, string> = {};
          o.lines.forEach(l => {
            rq[l.id] = l.qtyReceived || 0;
            mq[l.id] = l.qtyMissing || 0;
            dq[l.id] = l.qtyDamaged || 0;
            rp[l.id] = l.confirmedUnitPrice != null ? String(l.confirmedUnitPrice) : String(l.unitPrice || '');
            rqty[l.id] = String(l.qtyOrdered || 1);
          });
          setReceivedQtys(rq);
          setMissingQtys(mq);
          setDamagedQtys(dq);
          setRealPrices(rp);
          setReceptionQtys(rqty);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  // Load 90d sales stats for products in this order after order loads
  useEffect(() => {
    if (!order?.lines?.length) return;
    const ids = [...new Set(order.lines.map(l => l.productId).filter(Boolean))].join(',');
    if (!ids) return;
    fetch(`/api/products/sales-stats?ids=${ids}`)
      .then(r => r.json())
      .then(data => setProductSales(data))
      .catch(() => {});
  }, [order?.lines]);

  // Load unread supplier message count for badge on Messagerie tab
  useEffect(() => {
    if (!id) return;
    const fetchUnread = () =>
      fetch('/api/supplier-messages/unread-per-order')
        .then(r => r.json())
        .then(d => setUnreadMsgCount((d.counts ?? {})[id] ?? 0))
        .catch(() => {});
    fetchUnread();
    const supabase = createClient();
    const ch = supabase
      .channel(`order-msg-badge-${id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'supplier_messages', filter: `order_id=eq.${id}` }, (payload: any) => {
        if (payload.new?.sender === 'supplier') setUnreadMsgCount(c => c + 1);
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [id]);

  // Reset badge when user opens the messaging tab
  useEffect(() => {
    if (tab === 'messaging' && unreadMsgCount > 0) setUnreadMsgCount(0);
  }, [tab, unreadMsgCount]);

  // Detect lines with no product_id (unmatched) to surface the warning on page load
  useEffect(() => {
    if (!order?.lines) return;
    const unmatched = order.lines
      .filter((l: any) => !l.productId && (l.qtyReceived ?? 0) < l.qtyOrdered)
      .map((l: any) => ({
        lineId: l.id,
        productRef: l.productRef || '',
        productName: l.productName || l.productRef || '',
        qty: l.qtyOrdered,
      }));
    setUnmatchedLines(unmatched);
  }, [order?.lines]);

  // Auto-backfill product images silently on first load (fixes supplier portal too)
  useEffect(() => {
    if (backfilledImages || !id || loading) return;
    setBackfilledImages(true);
    fetch(`/api/fo-orders/${id}/backfill-images`, { method: 'POST' })
      .then((r) => r.json())
      .then((data) => { if (data.updated > 0) load(); })
      .catch(() => {});
  }, [backfilledImages, id, loading, load]);

  const updateStockForReception = useCallback(async (qtysToAdd: Record<string, number>, force = false, isPartial = false) => {
    if (!order) return;
    setUpdatingStock(true);
    try {
      const res = await fetch(`/api/fo-orders/${order.id}/receive-stock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qtysToAdd, qtysMissing: missingQtys, qtysDamaged: damagedQtys, force, isPartial }),
      });
      const json = await res.json();
      if (json.alreadyDone) {
        setStockUpdateBanner('⚠️ Stock déjà mis à jour pour cette commande (cliquer "Forcer re-sync" si besoin)');
      } else if (json.ok) {
        const notMatched = json.notMatched ?? 0;
        if (Array.isArray(json.unmatchedLines) && json.unmatchedLines.length > 0) {
          setUnmatchedLines(json.unmatchedLines);
        } else if (notMatched === 0) {
          setUnmatchedLines([]);
        }
        const partial = isPartial && !json.fullyReceived ? ' · Réception partielle — vous pouvez continuer à réceptionner' : '';
        const okMsg = json.updated > 0 ? `✅ ${json.updated} produit${json.updated !== 1 ? 's' : ''} intégré${json.updated !== 1 ? 's' : ''} au stock${partial}` : '';
        setStockUpdateBanner(okMsg || null);
        load();
        // Non-blocking Shopify sync
        fetch('/api/shopify/sync-stock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: order.id }),
        }).catch(() => {});
      } else {
        setStockUpdateBanner(`❌ Erreur : ${json.error}`);
      }
    } catch (e: any) {
      setStockUpdateBanner(`❌ Erreur : ${e.message}`);
    } finally {
      setUpdatingStock(false);
      setTimeout(() => setStockUpdateBanner(null), 8000);
    }
  }, [order, load, missingQtys, damagedQtys]);

  const handleForceRestock = async () => {
    if (!order) return;
    const qtys: Record<string, number> = {};
    // Send only the REMAINING delta (not yet received) to prevent double-counting
    (order.lines || []).forEach((l: any) => {
      const remaining = Math.max(0, l.qtyOrdered - (l.qtyReceived ?? 0));
      qtys[l.id] = remaining; // 0 for already-received lines → skipped by route
    });
    await updateStockForReception(qtys, true);
  };

  const handleVerifyStock = async () => {
    if (!order) return;
    setAuditLoading(true);
    try {
      const res = await fetch(`/api/fo-orders/${order.id}/verify-stock`);
      const json = await res.json();
      setAuditResult(json);
      setFixResult(null);
    } catch {
      setAuditResult(null);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleFixDiscrepancies = async () => {
    if (!order || !auditResult) return;
    const actionable = auditResult.lines.filter((l: any) => l.discrepancy !== 0 && l.status !== 'no_product');
    if (!actionable.length) return;
    const overCount = actionable.filter((l: any) => l.discrepancy > 0).length;
    const underCount = actionable.filter((l: any) => l.discrepancy < 0).length;
    const msg = [
      overCount > 0 ? `${overCount} produit(s) en DOUBLE (stock trop élevé → sera réduit)` : '',
      underCount > 0 ? `${underCount} produit(s) MANQUANT (stock trop bas → sera ajouté)` : '',
    ].filter(Boolean).join('\n');
    if (!window.confirm(`Corriger automatiquement les écarts de stock ?\n\n${msg}\n\nCette action est enregistrée dans le journal de stock.`)) return;
    setFixingDiscrepancies(true);
    try {
      const res = await fetch(`/api/fo-orders/${order.id}/fix-stock-discrepancies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: actionable.map((l: any) => ({
            productId: l.productId ?? null,
            productRef: l.productRef ?? '',
            productName: l.productName ?? '',
            discrepancy: l.discrepancy,
          })),
          orderNumber: order.orderNumber,
        }),
      });
      const json = await res.json();
      setFixResult(json);
      // Re-run audit to confirm corrections
      await handleVerifyStock();
    } catch (e: any) {
      alert(`Erreur : ${e.message}`);
    } finally {
      setFixingDiscrepancies(false);
    }
  };

  const handlePrintReceptionChecklist = () => {
    if (!order) return;
    const orderLines = order.lines || [];
    const now = new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

    const rows = orderLines.map((l) => {
      const imgSrc = l.productImageUrl || '';
      const priceTTC = l.salePrice > 0 ? `${l.salePrice.toFixed(2)} €` : '—';
      const img = imgSrc
        ? `<img src="${imgSrc}" style="width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid #e5e7eb;" />`
        : `<div style="width:56px;height:56px;border-radius:6px;border:1px solid #e5e7eb;background:#f3f4f6;display:flex;align-items:center;justify-content:center;font-size:20px;">📦</div>`;
      return `
        <tr style="border-bottom:1px solid #e5e7eb;page-break-inside:avoid;">
          <td style="padding:8px 6px;text-align:center;vertical-align:middle;">${img}</td>
          <td style="padding:8px 6px;vertical-align:middle;">
            <div style="font-weight:700;font-size:13px;color:#111827;">${l.productName}</div>
            <div style="font-size:11px;color:#6b7280;font-family:monospace;">${l.productRef || '—'}</div>
          </td>
          <td style="padding:8px 6px;text-align:center;vertical-align:middle;font-weight:700;font-size:13px;">${priceTTC}</td>
          <td style="padding:8px 6px;text-align:center;vertical-align:middle;font-weight:700;font-size:15px;color:#1d4ed8;">${l.qtyOrdered}</td>
          <td style="padding:8px 6px;text-align:center;vertical-align:middle;"><div style="width:22px;height:22px;border:2px solid #6b7280;border-radius:4px;margin:0 auto;"></div></td>
          <td style="padding:8px 6px;text-align:center;vertical-align:middle;"><div style="width:22px;height:22px;border:2px solid #6b7280;border-radius:4px;margin:0 auto;"></div></td>
          <td style="padding:8px 6px;text-align:center;vertical-align:middle;"><div style="width:22px;height:22px;border:2px solid #6b7280;border-radius:4px;margin:0 auto;"></div></td>
        </tr>`;
    }).join('');

    const totalQty = orderLines.reduce((s, l) => s + l.qtyOrdered, 0);
    const totalTTC = orderLines.reduce((s, l) => s + (l.salePrice || 0) * l.qtyOrdered, 0);

    const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Récap réception — ${order.orderNumber || order.id}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111827; background: #fff; padding: 24px; font-size: 13px; }
    h1 { font-size: 20px; font-weight: 800; color: #111827; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; border-bottom: 2px solid #111827; padding-bottom: 14px; }
    .header-left .subtitle { font-size: 12px; color: #6b7280; margin-top: 4px; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 99px; font-size: 11px; font-weight: 700; background: #dbeafe; color: #1d4ed8; }
    table { width: 100%; border-collapse: collapse; }
    thead tr { background: #f9fafb; }
    th { padding: 9px 6px; font-size: 11px; font-weight: 700; color: #374151; text-transform: uppercase; letter-spacing: .04em; border-bottom: 2px solid #e5e7eb; }
    th.check { background: #fefce8; color: #92400e; }
    .total-row td { font-weight: 700; background: #f3f4f6; border-top: 2px solid #111827; padding: 8px 6px; }
    .footer { margin-top: 28px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; }
    .sig-box { border: 1px solid #d1d5db; border-radius: 8px; padding: 10px 14px; min-height: 70px; }
    .sig-box .label { font-size: 11px; font-weight: 700; color: #6b7280; text-transform: uppercase; margin-bottom: 4px; }
    @media print {
      body { padding: 12px; }
      @page { margin: 1cm; size: A4; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-left">
      <h1>Fiche de réception</h1>
      <div class="subtitle">
        Commande <strong>${order.orderNumber || order.id}</strong> &nbsp;·&nbsp;
        Fournisseur : <strong>${order.supplierName || '—'}</strong> &nbsp;·&nbsp;
        Imprimée le ${now}
      </div>
    </div>
    <div><span class="badge">${totalQty} articles</span></div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:70px;text-align:center;">Photo</th>
        <th style="text-align:left;">Produit / Référence</th>
        <th style="width:80px;text-align:center;">Prix TTC</th>
        <th style="width:60px;text-align:center;">Qté</th>
        <th class="check" style="width:80px;text-align:center;">Reçu ✓</th>
        <th class="check" style="width:80px;text-align:center;">Étiquette ✓</th>
        <th class="check" style="width:80px;text-align:center;">En rayon ✓</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="total-row">
        <td colspan="2" style="text-align:right;padding-right:12px;">TOTAL</td>
        <td style="text-align:center;">${totalTTC > 0 ? totalTTC.toFixed(2) + ' €' : '—'}</td>
        <td style="text-align:center;">${totalQty}</td>
        <td colspan="3"></td>
      </tr>
    </tbody>
  </table>

  <div class="footer">
    <div class="sig-box"><div class="label">Réceptionné par</div></div>
    <div class="sig-box"><div class="label">Contrôlé par</div></div>
    <div class="sig-box"><div class="label">Date &amp; heure</div></div>
  </div>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (!win) { alert('Autorisez les pop-ups pour imprimer'); return; }
    win.document.write(html);
    win.document.close();
    setTimeout(() => { win.focus(); win.print(); }, 400);
  };

  const handleSaveReceivedAt = async () => {
    if (!order) return;
    setSavingReceivedAt(true);
    await supplierOrderService.update(order.id, { receivedAt: receivedAtVal || undefined } as any);
    setEditingReceivedAt(false);
    setSavingReceivedAt(false);
    load();
  };

  const handleStatusChange = async () => {
    if (!targetStatus || !order) return;
    await supplierOrderService.changeStatus(order.id, targetStatus, 'Caisse', statusComment || undefined);
    if (targetStatus === 'shipped') {
      const patch: any = { shippedAt: new Date().toISOString() };
      if (expectedDeliveryInput) patch.expectedDeliveryAt = expectedDeliveryInput;
      await supplierOrderService.update(order.id, patch);
    } else if (targetStatus === 'fully_received') {
      const qtys: Record<string, number> = {};
      (order.lines || []).forEach(l => {
        const remaining = Math.max(0, l.qtyOrdered - (l.qtyReceived ?? 0));
        if (remaining > 0) qtys[l.id] = remaining;
      });
      await updateStockForReception(qtys);
    } else if (targetStatus === 'partially_received') {
      const qtys: Record<string, number> = {};
      (order.lines || []).forEach(l => {
        const entered = receivedQtys[l.id] ?? l.qtyReceived ?? 0;
        const alreadyReceived = l.qtyReceived ?? 0;
        const delta = Math.max(0, entered - alreadyReceived);
        if (delta > 0) qtys[l.id] = delta;
      });
      await updateStockForReception(qtys);
    }
    setShowStatusModal(false);
    setStatusComment('');
    setTargetStatus(null);
    setExpectedDeliveryInput('');
    load();
  };

  const handleSaveCosts = async () => {
    if (!order) return;
    if (costsCurrency === 'USD' && !costsEffectiveRate) return;
    setSavingCosts(true);

    const costsRate = costsCurrency === 'USD' ? costsEffectiveRate! : 1;
    const getEC = (key: string): number =>
      costModes[key] === 'pct' ? order.subtotal * (costPcts[key] || 0) / 100 : ((costs as any)[key] || 0) * costsRate;

    // Use confirmed (real invoice) prices when available, not the original estimated subtotal
    const linesForCost = order.lines || [];
    const confirmedSubForCost = linesForCost.reduce((s, l) =>
      s + ((l.confirmedUnitPrice != null ? l.confirmedUnitPrice : l.unitPrice) * l.qtyOrdered), 0);
    const productSubtotal = confirmedSubForCost > 0 ? confirmedSubForCost : order.subtotal;
    const totalFeesForCost = getEC('transport') + getEC('customs') + getEC('vat') + getEC('freight') + getEC('bank') + getEC('exchange') + getEC('local') + getEC('other');
    const importCost = productSubtotal + totalFeesForCost;

    // Record structure history if pct changed
    const prevPct = parseFloat(localStorage.getItem(`beautypos_structure_pct_${order.id}`) || '0');
    if (prevPct !== structurePct) {
      const entry: StructureHistoryEntry = {
        date: new Date().toISOString(),
        oldPct: prevPct,
        newPct: structurePct,
        oldImportCost: importCost,
        newBusinessCost: importCost, // structure is info only, not added to cost
        changedBy: 'Caisse',
      };
      const newHistory = [...structureHistory, entry];
      setStructureHistory(newHistory);
      localStorage.setItem(`beautypos_structure_history_${order.id}`, JSON.stringify(newHistory));
    }
    localStorage.setItem(`beautypos_structure_pct_${order.id}`, String(structurePct));
    // Save supplier includes + cost modes
    localStorage.setItem(`beautypos_supplier_includes_${order.id}`, JSON.stringify(supplierIncludes));
    localStorage.setItem(`beautypos_cost_modes_${order.id}`, JSON.stringify(costModes));
    localStorage.setItem(`beautypos_cost_pcts_${order.id}`, JSON.stringify(costPcts));

    // Record cost history per product line
    const lines = order.lines || [];
    const totalQty = lines.reduce((s, l) => s + l.qtyOrdered, 0);
    const avgCostPerProduct = totalQty > 0 ? importCost / totalQty : 0;
    const newCostEntries: CostHistoryEntry[] = lines.map((line) => {
      const lineWeight = totalQty > 0 ? line.qtyOrdered / totalQty : 0;
      const newUnitCost = avgCostPerProduct;
      const oldUnitCost = line.unitRealCost || line.unitPrice;
      const oldMargin = line.salePrice > 0 ? ((line.salePrice - oldUnitCost) / line.salePrice) * 100 : 0;
      const newMargin = line.salePrice > 0 ? ((line.salePrice - newUnitCost) / line.salePrice) * 100 : 0;
      return {
        date: new Date().toISOString(),
        productRef: line.productRef ?? '',
        productName: line.productName,
        oldCost: oldUnitCost,
        newCost: newUnitCost,
        oldMargin,
        newMargin,
        oldSellPrice: line.salePrice,
        newSellPrice: line.salePrice,
        orderId: order.id,
        supplierName: order.supplierName || '',
        changedBy: 'Caisse',
      };
    });
    const allCostHistory = [...costHistory, ...newCostEntries];
    setCostHistory(allCostHistory);
    localStorage.setItem(`beautypos_cost_history_${order.id}`, JSON.stringify(allCostHistory));

    await supplierOrderService.update(order.id, {
      transportCost: getEC('transport'), customsCost: getEC('customs'), vatImport: getEC('vat'),
      freightForwarderCost: getEC('freight'), bankFees: getEC('bank'), exchangeFees: getEC('exchange'),
      localDelivery: getEC('local'), otherCosts: getEC('other'),
      totalRealCost: importCost, costMethod, costsValidated: true,
      orderStatus: 'costs_recorded',
    });

    setSavingCosts(false);
    load();
  };

  const handleSavePayment = async () => {
    if (!order) return;
    setSavingPayment(true);
    const amt = parseFloat(paymentAmount) || 0;

    // Calculate supplierPaymentAmount inline here using effective costs
    const getECLocal = (key: string): number =>
      costModes[key] === 'pct' ? order.subtotal * (costPcts[key] || 0) / 100 : ((costs as any)[key] || 0) * (costsCurrency === 'USD' ? (costsEffectiveRate ?? 1) : 1);
    const supplierExtraFeesLocal =
      (supplierIncludes.transport ? getECLocal('transport') : 0) +
      (supplierIncludes.customs ? getECLocal('customs') : 0) +
      (supplierIncludes.vat ? getECLocal('vat') : 0) +
      (supplierIncludes.freight ? getECLocal('freight') : 0) +
      (supplierIncludes.bank ? getECLocal('bank') : 0) +
      (supplierIncludes.exchange ? getECLocal('exchange') : 0) +
      (supplierIncludes.local ? getECLocal('local') : 0) +
      (supplierIncludes.other ? getECLocal('other') : 0);
    const confirmedSubtotalLocal = (order.lines || []).reduce((s: number, l: any) => s + (l.confirmedUnitPrice != null ? l.confirmedUnitPrice : l.unitPrice) * l.qtyOrdered, 0);
    const supplierPaymentAmountLocal = (confirmedSubtotalLocal > 0 ? confirmedSubtotalLocal : order.subtotal) + supplierExtraFeesLocal;

    const newBalance = Math.max(0, supplierPaymentAmountLocal - amt);
    const newStatus = Math.round(amt * 100) >= Math.round(supplierPaymentAmountLocal * 100) ? 'paid' : amt > 0 ? 'partial' : 'pending';
    await supplierOrderService.update(order.id, {
      paymentAmount: amt,
      balanceDue: newBalance,
      paymentStatus: newStatus,
      paymentMethod,
      paymentDate: paymentDate || undefined,
      orderStatus: newStatus === 'paid' ? 'paid' : order.orderStatus,
    });
    // Sync payment to fo_orders portal so supplier sees it
    try {
      const foOrdersRes = await fetch(`/api/fo-orders?order_number=${encodeURIComponent(order.orderNumber)}&limit=1`)
        .then(r => r.ok ? r.json() : { orders: [] }).catch(() => ({ orders: [] }));
      const foOrders = foOrdersRes.orders ?? foOrdersRes ?? [];
      if (foOrders.length > 0) {
        await fetch(`/api/fo-orders/${foOrders[0].id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentAmount: amt,
            paymentStatus: newStatus,
            paymentMethod: paymentMethod,
            paymentDate: paymentDate || null,
            orderStatus: newStatus === 'paid' ? 'paid' : undefined,
          }),
        });
      }
    } catch (syncErr) {
      console.warn('Portal payment sync failed (non-blocking):', syncErr);
    }
    setSavingPayment(false);
    load();
  };

  const handleQuickPriceEdit = (lineId: string, currentPrice: number) => {
    setEditingPriceLineId(lineId);
    setNewSellPrice(currentPrice.toFixed(2));
  };

  const handleSaveQuickPrice = async (line: any) => {
    if (!order || !editingPriceLineId) return;
    setSavingPrice(true);
    const newPrice = parseFloat(newSellPrice) || 0;
    const oldPrice = line.salePrice;

    // Compute real unit cost using same proportional-fee formula as "Coût réel unit." display
    const getECQ = (key: string): number =>
      costModes[key] === 'pct' ? order.subtotal * (costPcts[key] || 0) / 100 : ((costs as any)[key] || 0) * (costsCurrency === 'USD' ? (costsEffectiveRate ?? 1) : 1);
    const totalFeesQ = getECQ('transport') + getECQ('customs') + getECQ('vat') + getECQ('freight') + getECQ('bank') + getECQ('exchange') + getECQ('local') + getECQ('other');
    const linesQ = order.lines || [];
    const totalQtyQ = linesQ.reduce((s, l) => s + l.qtyOrdered, 0);
    const confirmedSubtotalQ = linesQ.reduce((s, l) => s + (l.confirmedUnitPrice != null ? l.confirmedUnitPrice : l.unitPrice) * l.qtyOrdered, 0);
    const productsCostQ = confirmedSubtotalQ > 0 ? confirmedSubtotalQ : order.subtotal;
    const confirmedUnitQ = line.confirmedUnitPrice != null ? line.confirmedUnitPrice : line.unitPrice;
    const feesPerUnitQ = productsCostQ > 0
      ? totalFeesQ * confirmedUnitQ / productsCostQ
      : (totalQtyQ > 0 ? totalFeesQ / totalQtyQ : 0);
    const newUnitCost = confirmedUnitQ + feesPerUnitQ;

    const oldMargin = oldPrice > 0 ? ((oldPrice - newUnitCost) / oldPrice) * 100 : 0;
    const newMargin = newPrice > 0 ? ((newPrice - newUnitCost) / newPrice) * 100 : 0;

    // Record in cost history
    const entry: CostHistoryEntry = {
      date: new Date().toISOString(),
      productRef: line.productRef,
      productName: line.productName,
      oldCost: newUnitCost,
      newCost: newUnitCost,
      oldMargin,
      newMargin,
      oldSellPrice: oldPrice,
      newSellPrice: newPrice,
      orderId: order.id,
      supplierName: order.supplierName || '',
      changedBy: 'Caisse',
    };
    const allCostHistory = [...costHistory, entry];
    setCostHistory(allCostHistory);
    localStorage.setItem(`beautypos_cost_history_${order.id}`, JSON.stringify(allCostHistory));

    // ── 1. Update fo_order_lines.sale_price (persists the new tarif on the line) ──
    await fetch(`/api/fo-orders/${order.id}/lines?lineId=${line.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ salePrice: newPrice }),
    });

    // ── 2. Sync new sell price to the products table (catalogue) ──
    try {
      const tvaRate = 8.5;
      const newSellPriceHT = newPrice / (1 + tvaRate / 100);

      let productId: string | null = line.productId ?? null;

      // Fallback: find product by ref if no productId on the line
      if (!productId && line.productRef) {
        const res = await fetch(`/api/products/search?q=${encodeURIComponent(line.productRef)}&limit=1`);
        const json = await res.json();
        productId = json?.products?.[0]?.id ?? null;
      }

      if (productId) {
        await fetch(`/api/products/${productId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sell_price_ht: newSellPriceHT,
            sell_price_ttc: newPrice,
            updated_at: new Date().toISOString(),
          }),
        });
      }
    } catch (syncErr) {
      console.warn('Price sync to products failed (non-blocking):', syncErr);
    }

    setSavingPrice(false);
    setEditingPriceLineId(null);
    setNewSellPrice('');
    load();
  };

  const handleBulkUpdate = async () => {
    if (!order) return;
    setBulkUpdating(true);
    const lines = order.lines || [];

    // Compute total fees (same logic as getEC used for display)
    const getECB = (key: string): number =>
      costModes[key] === 'pct' ? order.subtotal * (costPcts[key] || 0) / 100 : ((costs as any)[key] || 0) * (costsCurrency === 'USD' ? (costsEffectiveRate ?? 1) : 1);
    const totalFeesLocal2 = getECB('transport') + getECB('customs') + getECB('vat') + getECB('freight') + getECB('bank') + getECB('exchange') + getECB('local') + getECB('other');
    const totalQtyLocal2 = lines.reduce((s, l) => s + l.qtyOrdered, 0);

    // productsCost = confirmed subtotal (mirrors display formula)
    const confirmedSubtotalB = lines.reduce((s, l) => s + (l.confirmedUnitPrice != null ? l.confirmedUnitPrice : l.unitPrice) * l.qtyOrdered, 0);
    const productsCostB = confirmedSubtotalB > 0 ? confirmedSubtotalB : order.subtotal;

    // Update each product with the REAL allocated unit cost (invoice price + proportional fees)
    for (const line of lines) {
      const cu = line.confirmedUnitPrice != null ? line.confirmedUnitPrice : line.unitPrice;
      // Proportional fee allocation by value (same formula as "Coût réel unit." in Analyse par produit)
      const feesPerUnit = productsCostB > 0
        ? totalFeesLocal2 * cu / productsCostB
        : (totalQtyLocal2 > 0 ? totalFeesLocal2 / totalQtyLocal2 : 0);
      const unitCost = cu + feesPerUnit;
      if (unitCost <= 0) continue;

      try {
        if (line.productId) {
          await fetch(`/api/products/${line.productId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ buy_price: unitCost, purchase_price_supplier: unitCost }),
          });
        } else if (line.productRef) {
          // Find product by ref then update
          const searchRes = await fetch(`/api/products/search?ref=${encodeURIComponent(line.productRef)}`);
          if (searchRes.ok) {
            const found = await searchRes.json();
            const pid = found?.id ?? found?.[0]?.id;
            if (pid) {
              await fetch(`/api/products/${pid}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ buy_price: unitCost, purchase_price_supplier: unitCost }),
              });
            }
          }
        }
      } catch (err) {
        console.warn('[handleBulkUpdate] failed for line', line.id, err);
      }
    }

    setBulkUpdating(false);
    setBulkUpdateDone(true);
    setTimeout(() => setBulkUpdateDone(false), 4000);
  };

  const enterEditMode = () => {
    if (!order) return;
    setEditedLines(order.lines ? [...order.lines] : []);
    setEditNotes(order.notes || '');
    setEditTransport(order.transportCost);
    setEditCustoms(order.customsCost);
    setEditMode(true);
    setTab('lines');
  };

  const handleEditLineChange = (lineId: string, field: 'qtyOrdered' | 'unitPrice', value: number) => {
    setEditedLines((prev) =>
      prev.map((l) =>
        l.id === lineId
          ? { ...l, [field]: value, lineTotal: field === 'qtyOrdered' ? value * l.unitPrice : l.qtyOrdered * value }
          : l
      )
    );
  };

  const handleRemoveEditLine = (lineId: string) => {
    setEditedLines((prev) => prev.filter((l) => l.id !== lineId));
  };

  const handleDeleteLine = async (lineId: string) => {
    if (!order || !window.confirm('Supprimer ce produit de la commande ?')) return;
    setDeletingLineId(lineId);
    try {
      const res = await fetch(`/api/fo-orders/${order.id}/lines?lineId=${lineId}`, { method: 'DELETE' });
      if (res.ok) await load();
    } finally {
      setDeletingLineId(null);
    }
  };

  // Immediately persist a new line to DB via safe INSERT (no diff/delete logic)
  const insertLineDirectly = async (newLine: FoOrderLine) => {
    if (!order) return;
    setSavingDirectLine(true);
    try {
      await fetch(`/api/fo-orders/${order.id}/lines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line: newLine }),
      });
      await load();
    } finally {
      setSavingDirectLine(false);
    }
  };

  const handleAddRestockProductToOrder = async (product: any) => {
    if (!order) return;
    setAddingToOrderId(product.id);
    try {
      const qty = restockProdQty[product.id] ?? 1;
      const buyPrice = product.buyPrice ?? 0;
      const newLine: FoOrderLine = {
        id: `new-${Date.now()}`,
        orderId: order.id,
        productId: product.id,
        productName: product.productName,
        productRef: product.productRef ?? '',
        productImageUrl: product.productImageUrl ?? undefined,
        qtyOrdered: qty,
        qtyReceived: 0,
        unitPrice: buyPrice,
        lineTotal: qty * buyPrice,
        unitTransport: 0, unitCustoms: 0, unitVatImport: 0, unitFreight: 0, unitOther: 0,
        unitRealCost: 0, salePrice: 0,
        grossMargin: 0, marginRate: 0, previousCost: 0,
        qtyMissing: 0, qtyDamaged: 0, weightKg: 0, volumeM3: 0, customCostShare: 0,
      };
      await insertLineDirectly(newLine);
    } finally {
      setAddingToOrderId(null);
    }
  };

  const handleSaveLineQty = async (lineId: string) => {
    if (!order) return;
    const newQty = parseInt(receptionQtys[lineId] || '1', 10);
    const originalLine = lines.find((l) => l.id === lineId);
    if (!originalLine || isNaN(newQty) || newQty < 1 || newQty === originalLine.qtyOrdered) return;
    setSavingQtyId(lineId);
    try {
      await fetch(`/api/fo-orders/${order.id}/lines?lineId=${lineId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qtyOrdered: newQty }),
      });
      // Update only the affected line locally — calling load() would reset all realPrices inputs
      setOrder(prev => prev ? {
        ...prev,
        lines: (prev.lines || []).map(l => l.id === lineId ? { ...l, qtyOrdered: newQty } : l),
      } : prev);
    } finally {
      setSavingQtyId(null);
    }
  };

  const searchProducts = async (q: string) => {
    if (!q.trim()) { setProductResults([]); return; }
    setSearchingProducts(true);
    const res = await fetch(`/api/products/search?q=${encodeURIComponent(q.trim())}&limit=50`)
      .then(r => r.ok ? r.json() : { products: [] }).catch(() => ({ products: [] }));
    setProductResults(res.products || []);
    setSearchingProducts(false);
  };

  const fetchAddModalRate = async () => {
    setAddModalFetchingRate(true);
    try {
      const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR');
      const json = await res.json();
      if (json?.rates?.EUR) setAddModalUsdRate(json.rates.EUR);
    } catch { /* réseau indisponible */ } finally { setAddModalFetchingRate(false); }
  };

  const handleAddProductToOrder = (product: any) => {
    const rate = addModalCurrency === 'USD' && addModalUsdRate ? addModalUsdRate : 1;
    const rawSupplierPrice = product.purchase_price_supplier || product.buy_price;
    const buyPriceEur = Math.round((rawSupplierPrice ?? 0) * rate * 100) / 100;
    const sellPriceEur = Math.round((product.sell_price_ttc ?? 0) * rate * 100) / 100;
    const newLine: FoOrderLine = {
      id: `new-${Date.now()}`,
      orderId: order?.id ?? '',
      productId: product.id,
      productName: product.name,
      productRef: product.ref ?? '',
      productImageUrl: product.image_url ?? undefined,
      qtyOrdered: 1,
      qtyReceived: 0,
      unitPrice: buyPriceEur,
      lineTotal: buyPriceEur,
      unitTransport: 0, unitCustoms: 0, unitVatImport: 0, unitFreight: 0, unitOther: 0,
      unitRealCost: 0, salePrice: sellPriceEur,
      grossMargin: 0, marginRate: 0, previousCost: 0,
      qtyMissing: 0, qtyDamaged: 0, weightKg: 0, volumeM3: 0, customCostShare: 0,
    };
    setShowAddLineModal(false);
    setProductSearch('');
    setProductResults([]);
    if (addLineSource === 'reception') {
      insertLineDirectly(newLine);
    } else {
      setEditedLines((prev) => [...prev, newLine]);
    }
  };

  const handleCreateNewProduct = async (data: any, imageUrl?: string, colorVariants?: any[]) => {
    setCreatingProduct(true);
    const transportPctAmount = Number(data.buyPrice) * (Number(data.transportPct || 0) / 100);
    const baseCost = Number(data.buyPrice) + Number(data.transport || 0) + transportPctAmount + Number(data.customs || 0) + Number(data.otherFees || 0);
    const costPrice = baseCost + baseCost * (Number(data.structurePct || 0) / 100);
    const tvaRate = Number(data.tva || 8.5);
    const sellPriceHT = Number(data.sellPriceHT) || 0;
    const sellPriceTTC = Math.round(sellPriceHT * (1 + tvaRate / 100) * 100) / 100;
    const newQuantity = Number(data.quantityAvailable) || 0;

    let computedStatus = data.status || 'active';
    if (computedStatus !== 'inactive' && computedStatus !== 'coming_soon' && computedStatus !== 'archived') {
      computedStatus = newQuantity === 0 ? 'rupture' : 'active';
    }

    const payload: any = {
      name: data.name,
      ref: data.ref || null,
      barcode: data.barcode || null,
      category: data.category,
      supplier: data.supplier || null,
      supplier_id: data.supplierId || null,
      buy_price: Number(data.buyPrice) || 0,
      transport: Number(data.transport) || 0,
      customs: Number(data.customs) || 0,
      other_fees: Number(data.otherFees) || 0,
      structure_pct: Number(data.structurePct) || 0,
      sell_price_ht: sellPriceHT,
      sell_price_ttc: sellPriceTTC,
      min_stock: Number(data.minStock) || 5,
      stock: newQuantity,
      status: computedStatus,
      product_status: computedStatus,
      shopify: Boolean(data.shopify),
      image_url: (imageUrl && !imageUrl.startsWith('data:')) ? imageUrl : null,
      description: data.description || null,
      updated_at: new Date().toISOString(),
    };

    const stockMovement = newQuantity > 0 ? {
      product_name: data.name,
      movement_type: 'entry',
      quantity_before: 0,
      quantity_after: newQuantity,
      quantity_change: newQuantity,
      reason: 'Stock initial — création depuis commande fournisseur',
      source: 'product_creation',
      performed_by: 'Admin',
    } : undefined;

    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, colorVariants, stockMovement }),
    });
    const json = await res.json().catch(() => ({}));
    setCreatingProduct(false);

    if (!res.ok) {
      alert(`Erreur création produit : ${json.error ?? res.status}`);
      return;
    }

    // Add newly created product as order line
    const newLine: FoOrderLine = {
      id: `new-${Date.now()}`,
      orderId: order?.id ?? '',
      productId: json.id,
      productName: data.name,
      productRef: data.ref ?? '',
      productImageUrl: (imageUrl && !imageUrl.startsWith('data:')) ? imageUrl : undefined,
      qtyOrdered: 1,
      qtyReceived: 0,
      unitPrice: Number(data.buyPrice) || 0,
      lineTotal: Number(data.buyPrice) || 0,
      unitTransport: 0, unitCustoms: 0, unitVatImport: 0, unitFreight: 0, unitOther: 0,
      unitRealCost: 0, salePrice: sellPriceTTC,
      grossMargin: 0, marginRate: 0, previousCost: 0,
      qtyMissing: 0, qtyDamaged: 0, weightKg: 0, volumeM3: 0, customCostShare: 0,
    };
    setShowNewProductModal(false);
    if (addLineSource === 'reception') {
      insertLineDirectly(newLine);
    } else {
      setEditedLines((prev) => [...prev, newLine]);
    }
  };

  const handleSaveEdit = async () => {
    if (!order) return;
    setSavingEdit(true);
    setSaveEditError(null);
    try {
      const newSubtotal = editedLines.reduce((s, l) => s + l.qtyOrdered * l.unitPrice, 0);
      const newTotalRealCost = newSubtotal
        + (editTransport || 0)
        + (editCustoms || 0)
        + (order.vatImport || 0)
        + (order.freightForwarderCost || 0)
        + (order.bankFees || 0)
        + (order.exchangeFees || 0)
        + (order.localDelivery || 0)
        + (order.otherCosts || 0);

      const res = await fetch(`/api/fo-orders/${order.id}/lines`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: editedLines,
          originalLineIds: order.lines?.map((l) => l.id) ?? [],
          subtotal: newSubtotal,
          totalRealCost: newTotalRealCost,
          notes: editNotes,
          transportCost: editTransport,
          customsCost: editCustoms,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setSaveEditError(err.error || 'Erreur lors de l\'enregistrement');
        return;
      }

      setEditMode(false);
      load();
    } catch {
      setSaveEditError('Erreur réseau lors de l\'enregistrement');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSendOrder = async () => {
    if (!order) return;
    setSendingOrder(true);
    try {
      // Post message in supplier chat + update status + get wa.me link
      const res = await fetch(`/api/fo-orders/${order.id}/notify-supplier`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (json.waLink) setNotifyWaLink(json.waLink);
      if (json.portalLink) setNotifyPortalLink(json.portalLink);
    } catch { /* non-blocking */ }
    // Also ensure status is 'sent' (route handles it but keep as fallback)
    if (order.orderStatus === 'draft') {
      await supplierOrderService.changeStatus(order.id, 'sent', 'Admin', 'Commande envoyée au fournisseur');
    }
    setSendingOrder(false);
    load();
  };


  const handleCopyPortalLink = () => {
    if (!order?.supplierPortalToken) return;
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://lmdecaisse.com';
    const link = `${siteUrl}/supplier-portal/${order.supplierPortalToken}`;
    navigator.clipboard.writeText(link).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    });
  };

  const handleRelanceWA = async () => {
    if (!order) return;
    setRelancingWA(true);
    try {
      const res = await fetch(`/api/fo-orders/${order.id}/notify-supplier`, { method: 'POST' });
      const json = await res.json();
      if (json.waLink) {
        setNotifyWaLink(json.waLink);
        if (json.portalLink) setNotifyPortalLink(json.portalLink);
        window.open(json.waLink, '_blank');
      }
    } catch { /* non-blocking */ } finally {
      setRelancingWA(false);
    }
  };

  const fetchLiveUsdRate = async () => {
    setFetchingRate(true);
    try {
      const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR');
      const json = await res.json();
      if (json?.rates?.EUR) setUsdRateStr(String(json.rates.EUR));
    } catch { /* silent — user can type rate manually */ } finally {
      setFetchingRate(false);
    }
  };

  const fetchCostsUsdRate = async () => {
    setFetchingCostsRate(true);
    try {
      const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR');
      const json = await res.json();
      if (json?.rates?.EUR) setCostsUsdRateStr(String(json.rates.EUR));
    } catch { /* user can enter manually */ } finally { setFetchingCostsRate(false); }
  };

  const handleSaveInvoicePrices = async () => {
    if (!order) return;
    if (realPricesCurrency === 'USD' && !effectiveRate) return;
    setSavingPrices(true);
    try {
      const rate = realPricesCurrency === 'USD' ? effectiveRate! : 1;

      // Pre-compute confirmed subtotal so we can do proportional fee allocation per line
      const linesForSIP = order.lines || [];
      const confirmedSubtotalSIP = linesForSIP.reduce((s, l) => {
        const cu = (parseFloat(realPrices[l.id] || '0') || 0) * rate || (l.confirmedUnitPrice ?? l.unitPrice) * rate;
        return s + cu * l.qtyOrdered;
      }, 0);
      const productsCostSIP = confirmedSubtotalSIP > 0 ? confirmedSubtotalSIP : order.subtotal;
      const totalQtySIP = linesForSIP.reduce((s, l) => s + l.qtyOrdered, 0);
      // Compute fees locally to avoid relying on render-scope totalFees ordering
      const getECSIP = (key: string): number =>
        costModes[key] === 'pct'
          ? order.subtotal * (costPcts[key] || 0) / 100
          : ((costs as any)[key] || 0) * (costsCurrency === 'USD' ? (costsEffectiveRate ?? 1) : 1);
      const totalFeesSIP = ['transport', 'customs', 'vat', 'freight', 'bank', 'exchange', 'local', 'other']
        .reduce((s, k) => s + getECSIP(k), 0);

      const prices = linesForSIP.map(l => {
        const confirmedUnitPrice = (parseFloat(realPrices[l.id] || '0') || 0) * rate;
        if (confirmedUnitPrice <= 0) return null;
        // Real unit cost = invoice price + proportional share of all fees (same as display formula)
        const feesPerUnit = productsCostSIP > 0
          ? totalFeesSIP * confirmedUnitPrice / productsCostSIP
          : (totalQtySIP > 0 ? totalFeesSIP / totalQtySIP : 0);
        const realUnitCost = confirmedUnitPrice + feesPerUnit;
        return { lineId: l.id, confirmedUnitPrice, realUnitCost };
      }).filter(Boolean);
      const res = await fetch(`/api/fo-orders/${order.id}/save-invoice-prices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prices }),
      });
      if (res.ok) {
        setPricesSaved(true);
        setTimeout(() => setPricesSaved(false), 3000);
        load(); // refresh order so confirmedUnitPrice values are up to date in all tabs
      }
    } finally {
      setSavingPrices(false);
    }
  };

  const handleFullReception = async () => {
    if (!order) return;
    if (!window.confirm('Confirmer la réception TOTALE de cette commande ? Le stock sera mis à jour immédiatement.')) return;
    await supplierOrderService.changeStatus(order.id, 'fully_received', 'Caisse', 'Réception totale');
    // Delta: only add what hasn't been received yet to avoid double-counting
    const qtys: Record<string, number> = {};
    (order.lines || []).forEach(l => {
      const remaining = Math.max(0, l.qtyOrdered - (l.qtyReceived ?? 0));
      if (remaining > 0) qtys[l.id] = remaining;
    });
    await updateStockForReception(qtys, false, false);
    load();
  };

  const handlePartialReception = async () => {
    if (!order) return;
    if (!window.confirm('Confirmer la réception PARTIELLE ? Seules les quantités saisies dans le tableau seront intégrées au stock.')) return;
    await supplierOrderService.changeStatus(order.id, 'partially_received', 'Caisse', 'Réception partielle');
    // Delta: qty to add = what user entered - what was already received (prevents double-counting)
    const qtys: Record<string, number> = {};
    (order.lines || []).forEach(l => {
      const entered = receivedQtys[l.id] ?? l.qtyReceived ?? 0;
      const alreadyReceived = l.qtyReceived ?? 0;
      const delta = Math.max(0, entered - alreadyReceived);
      if (delta > 0) qtys[l.id] = delta;
    });
    await updateStockForReception(qtys, false, true);
    load();
  };

  const handleOpenOrderLabels = async () => {
    if (!order?.lines?.length) return;
    setOrderLabelLoading(true);
    try {
      const uniqueRefs = [...new Set(order.lines.map(l => l.productRef).filter(Boolean))];
      const prodRows = await fetch(`/api/products/search?refs=${encodeURIComponent(uniqueRefs.join(','))}`)
        .then(r => r.ok ? r.json() : []).catch(() => []);
      const barcodeByRef: Record<string, string> = {};
      (prodRows || []).forEach((r: any) => {
        if (r.barcode) barcodeByRef[r.ref] = r.barcode;
      });

      const labelProds: ProductRecord[] = order.lines.map((line) => ({
        id: line.id,
        name: line.productName,
        variantName: line.color || line.variant || line.size || '',
        ref: line.productRef,
        barcode: (line.productRef ? barcodeByRef[line.productRef] : undefined) || line.productRef || line.id,
        category: '',
        sellPriceTTC: line.salePrice || 0,
        stock: line.qtyOrdered,
        minStock: 0,
        imageUrl: line.productImageUrl || '',
        variants: false,
        shopify: false,
        supplier: order.supplierName || '',
        buyPrice: line.unitPrice || 0,
        costPrice: line.unitPrice || 0,
        sellPriceHT: line.salePrice || 0,
        marginAmount: 0,
        marginPct: 0,
        status: 'active' as const,
      } as ProductRecord));

      const qtys: Record<string, number> = {};
      order.lines.forEach((line) => { qtys[line.id] = line.qtyOrdered; });

      setOrderLabelProducts(labelProds);
      setOrderLabelInitialQtys(qtys);
      setShowOrderLabelModal(true);
    } finally {
      setOrderLabelLoading(false);
    }
  };

  const handleValidatePrices = async () => {
    if (!order) return;
    setValidatingPrices(true);
    setValidatePricesResult(null);
    try {
      const res = await fetch(`/api/fo-orders/${order.id}/validate-prices`, { method: 'POST' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setValidatePricesResult(`Erreur : ${err.error || 'inconnue'}`);
      } else {
        const data = await res.json();
        setValidatePricesResult(`✅ ${data.updatedCount} prix achat mis à jour`);
        load();
      }
    } catch {
      setValidatePricesResult('Erreur réseau');
    } finally {
      setValidatingPrices(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!order) return;
    setMarkingPaid(true);
    try {
      await supplierOrderService.changeStatus(order.id, 'paid', 'Admin', 'Commande marquée comme payée');
      load();
    } finally {
      setMarkingPaid(false);
    }
  };

  const handleExportPDF = async () => {
    if (!order) return;
    setExportingPDF(true);
    try {
      await exportPurchaseOrderPDF(order, order.lines || []);
    } finally {
      setExportingPDF(false);
    }
  };

  if (loading) return (
    <AppLayout>
      <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    </AppLayout>
  );

  if (!order) return (
    <AppLayout>
      <div className="p-6 text-center">
        <p className="text-muted-foreground">Commande introuvable</p>
        <button onClick={() => router.back()} className="mt-3 text-primary text-sm underline">Retour</button>
      </div>
    </AppLayout>
  );

  // ─── CALCULATIONS ───────────────────────────────────────────────────────────

  // Effective cost helper: convert USD→EUR when in USD mode (same formula as save handlers)
  const getEC = (key: string): number =>
    costModes[key] === 'pct'
      ? order.subtotal * (costPcts[key] || 0) / 100
      : ((costs as any)[key] || 0) * (costsCurrency === 'USD' ? (costsEffectiveRate ?? 1) : 1);

  // Currency conversion: when order is in USD (or non-EUR), show EUR equivalents
  // exchangeRate = EUR per 1 unit of currency (e.g. 1 USD × 0.92 = 0.92 EUR)
  const showEUR = order.currency !== 'EUR' && order.exchangeRate > 0;
  const toEUR = (amount: number) => showEUR ? amount * order.exchangeRate : amount;

  // Supplier payment amount = products + only the cost lines checked as "include in supplier payment"
  const supplierExtraFees =
    (supplierIncludes.transport ? getEC('transport') : 0) +
    (supplierIncludes.customs ? getEC('customs') : 0) +
    (supplierIncludes.vat ? getEC('vat') : 0) +
    (supplierIncludes.freight ? getEC('freight') : 0) +
    (supplierIncludes.bank ? getEC('bank') : 0) +
    (supplierIncludes.exchange ? getEC('exchange') : 0) +
    (supplierIncludes.local ? getEC('local') : 0) +
    (supplierIncludes.other ? getEC('other') : 0);
  const lines = order.lines || [];
  // Use confirmed (real invoice) prices when available, otherwise fall back to estimated
  const confirmedSubtotal = lines.reduce((s, l) => s + (l.confirmedUnitPrice != null ? l.confirmedUnitPrice : l.unitPrice) * l.qtyOrdered, 0);
  const productsCost = confirmedSubtotal > 0 ? confirmedSubtotal : order.subtotal;

  // Supplier payment uses real confirmed prices (from received invoice), not the original estimate
  const supplierPaymentAmount = productsCost + supplierExtraFees;

  // Real import cost = products + all external fees (transport, customs, etc.)
  // Structure is overhead info only — never added to totals
  const totalFees = getEC('transport') + getEC('customs') + getEC('vat') + getEC('freight') + getEC('bank') + getEC('exchange') + getEC('local') + getEC('other');
  const importCost = productsCost + totalFees;
  const structureAmount = importCost * (structurePct / 100); // info only

  const totalQty = lines.reduce((s, l) => s + l.qtyOrdered, 0);
  const avgCostPerProduct = totalQty > 0 ? importCost / totalQty : 0;
  const totalSalePrice = lines.reduce((s, l) => s + l.salePrice * l.qtyOrdered, 0);
  const grossMarginAmt = totalSalePrice > 0 ? totalSalePrice - importCost : 0;
  const grossMarginPct = totalSalePrice > 0 ? (grossMarginAmt / totalSalePrice) * 100 : 0;
  const netMarginPct = grossMarginPct - structurePct; // estimated after overhead, display only

  // Payment tracking uses supplierPaymentAmount (NOT businessCost)
  const amountPaid = order.paymentAmount || 0;
  const balanceDue = Math.max(0, supplierPaymentAmount - amountPaid);
  // Round to cents before comparing to avoid floating-point false negatives (e.g. 277.11 < 277.110000001)
  const isFullyPaid = supplierPaymentAmount > 0 && Math.round(amountPaid * 100) >= Math.round(supplierPaymentAmount * 100);
  const paymentStatusLabel =
    isFullyPaid ? 'Payé' :
    amountPaid > 0 ? 'Paiement partiel': 'En attente';
  const paymentStatusColor =
    isFullyPaid ? 'bg-emerald-50 text-emerald-700' :
    amountPaid > 0 ? 'bg-amber-50 text-amber-700': 'bg-gray-100 text-gray-700';

  const COST_LINES: { key: keyof typeof costs; label: string }[] = [
    { key: 'transport', label: 'Transport' },
    { key: 'customs', label: 'Douane' },
    { key: 'vat', label: 'TVA import' },
    { key: 'freight', label: 'Transitaire' },
    { key: 'bank', label: 'Frais bancaires' },
    { key: 'exchange', label: 'Frais de change' },
    { key: 'local', label: 'Livraison locale' },
    { key: 'other', label: 'Autres frais' },
  ];

  const TABS: { id: Tab; label: string; icon: string }[] = [
    { id: 'overview', label: 'Aperçu', icon: 'EyeIcon' },
    { id: 'lines', label: 'Produits', icon: 'ShoppingBagIcon' },
    { id: 'messaging', label: 'Messagerie', icon: 'ChatBubbleLeftRightIcon' },
    { id: 'reception', label: 'Réception', icon: 'ArchiveBoxIcon' },
    { id: 'costs', label: 'Frais réels', icon: 'BanknotesIcon' },
    { id: 'margins', label: 'Marges', icon: 'ChartBarIcon' },
    { id: 'payment', label: 'Paiement', icon: 'CreditCardIcon' },
    { id: 'history', label: 'Historique', icon: 'ClockIcon' },
  ];

  // Helper: get margin alert for a line
  const getMarginAlert = (unitCost: number, salePrice: number) => {
    if (salePrice <= 0) return null;
    const margin = ((salePrice - unitCost) / salePrice) * 100;
    if (margin < 0) return { level: 'negative', label: '🔴 Marge négative', color: 'bg-red-50 border-red-200 text-red-700' };
    if (margin < 15) return { level: 'loss', label: '⚠️ Vendu à perte estimée', color: 'bg-red-50 border-red-200 text-red-700' };
    if (margin < 30) return { level: 'low', label: '🟡 Marge faible', color: 'bg-amber-50 border-amber-200 text-amber-700' };
    return null;
  };

  return (
    <AppLayout>
      <div className="p-6 max-w-screen-xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <button onClick={() => router.back()} className="p-2 rounded-lg hover:bg-muted text-muted-foreground transition-colors">
            <Icon name="ArrowLeftIcon" size={18} />
          </button>
          <div className="flex-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl font-700 text-foreground">{order.orderNumber}</h1>
              <span className={`px-2.5 py-1 rounded-full text-xs font-600 ${STATUS_COLORS[order.orderStatus] || 'bg-gray-100 text-gray-700'}`}>
                {STATUS_LABELS[order.orderStatus]}
              </span>
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">{order.supplierName} · Créée le {new Date(order.createdAt).toLocaleDateString('fr-FR')}</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {!['paid', 'cancelled', 'closed'].includes(order.orderStatus) && !editMode && (
              <button
                onClick={enterEditMode}
                className="flex items-center gap-2 px-3 py-2 border border-primary text-primary rounded-lg text-sm font-500 hover:bg-primary/5 transition-colors"
              >
                <Icon name="PencilIcon" size={15} />
                Modifier
              </button>
            )}
            {order.orderStatus === 'draft' && (
              <button
                onClick={handleSendOrder}
                disabled={sendingOrder}
                className="flex items-center gap-2 px-3 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-500 hover:bg-primary/90 transition-colors disabled:opacity-50"
              >
                {sendingOrder ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Icon name="PaperAirplaneIcon" size={15} />
                )}
                Envoyer au fournisseur
              </button>
            )}
            <button
              onClick={handleExportPDF}
              disabled={exportingPDF}
              className="flex items-center gap-2 px-3 py-2 border border-border rounded-lg text-sm font-500 hover:bg-muted transition-colors disabled:opacity-50"
            >
              {exportingPDF ? (
                <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              ) : (
                <Icon name="ArrowDownTrayIcon" size={15} />
              )}
              PDF
            </button>
            {/* Lien portail fournisseur + Relance WA */}
            {order.supplierPortalToken && (
              <button
                onClick={handleCopyPortalLink}
                className="flex items-center gap-2 px-3 py-2 border border-violet-300 text-violet-700 bg-violet-50 rounded-lg text-sm font-500 hover:bg-violet-100 transition-colors"
                title="Copier le lien portail fournisseur"
              >
                <Icon name={copiedLink ? 'CheckIcon' : 'LinkIcon'} size={15} />
                {copiedLink ? 'Lien copié !' : 'Lien portail'}
              </button>
            )}
            {order.supplierId && (
              <button
                onClick={handleRelanceWA}
                disabled={relancingWA}
                title="Relancer le fournisseur par WhatsApp (ouvre wa.me)"
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-500 border border-green-300 bg-green-50 text-green-700 hover:bg-green-100 transition-colors disabled:opacity-50"
              >
                {relancingWA ? (
                  <div className="w-4 h-4 border-2 border-green-600 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <span className="text-base leading-none">📲</span>
                )}
                Relance WA
              </button>
            )}
            {order.supplierId && (
              <button
                onClick={() => { setShowRestockDrawer(true); loadRestockForSupplier(order.supplierId!); }}
                className="flex items-center gap-2 px-3 py-2 border border-amber-300 bg-amber-50 text-amber-700 rounded-lg text-sm font-500 hover:bg-amber-100 transition-colors"
                title="Voir les produits à réapprovisionner chez ce fournisseur"
              >
                <Icon name="ArrowPathIcon" size={15} />
                Réassort conseillé
              </button>
            )}
            <button
              onClick={() => setShowStatusModal(true)}
              className="flex items-center gap-2 px-3 py-2 border border-border rounded-lg text-sm font-500 hover:bg-muted transition-colors"
            >
              <Icon name="ArrowPathIcon" size={15} />
              Changer statut
            </button>
          </div>
        </div>

        {/* wa.me link after "Envoyer au fournisseur" — permanent portal link */}
        {notifyWaLink && (
          <div className="mb-4 flex items-center gap-3 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl">
            <span className="text-lg">✅</span>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-600 text-emerald-800">Message posté dans le fil du fournisseur</p>
              <p className="text-xs text-emerald-700 mt-0.5">Envoyez la notification WhatsApp depuis votre téléphone perso.</p>
            </div>
            <a
              href={notifyWaLink}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-green-600 text-white rounded-lg text-xs font-600 hover:bg-green-700 transition-colors"
            >
              📲 Notifier WhatsApp
            </a>
            <button onClick={() => setNotifyWaLink(null)} className="shrink-0 text-emerald-500 hover:text-emerald-700">
              <Icon name="XMarkIcon" size={14} />
            </button>
          </div>
        )}


        {/* Bannière facture reçue */}
        {order.invoiceReceivedAt && (
          <div className="mb-4 flex items-center gap-3 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl">
            <span className="text-xl">📥</span>
            <div className="flex-1">
              <p className="text-sm font-700 text-emerald-800">Facture fournisseur reçue</p>
              <p className="text-xs text-emerald-600">
                {new Date(order.invoiceReceivedAt).toLocaleString('fr-FR')}
              </p>
            </div>
            {order.supplierInvoiceUrl && (
              <a
                href={order.supplierInvoiceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-600 hover:bg-emerald-700 transition-colors"
              >
                <Icon name="DocumentArrowDownIcon" size={13} />
                Voir la facture
              </a>
            )}
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 mb-6 border-b border-border overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`relative flex items-center gap-1.5 px-4 py-2.5 text-sm font-500 border-b-2 whitespace-nowrap transition-colors ${tab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              <Icon name={t.icon as any} size={14} />
              {t.label}
              {t.id === 'messaging' && unreadMsgCount > 0 && (
                <span className="ml-1 bg-red-500 text-white text-[10px] font-700 rounded-full min-w-[18px] h-[18px] flex items-center justify-center px-1 leading-none">
                  {unreadMsgCount}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Price validation panel — shown when supplier has confirmed prices */}
        {tab === 'overview' && order.orderStatus === 'awaiting_validation' && (
          <div className="mb-5 bg-blue-50 border border-blue-200 rounded-xl overflow-hidden shadow-card">
            <div className="px-5 py-4 border-b border-blue-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                  <Icon name="CheckBadgeIcon" size={16} className="text-blue-700" />
                </div>
                <div>
                  <h3 className="font-700 text-blue-900 text-sm">Validation des tarifs fournisseur</h3>
                  <p className="text-xs text-blue-600 mt-0.5">Le fournisseur a confirmé ses prix. Vérifiez et validez pour mettre à jour les prix d'achat.</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {validatePricesResult && (
                  <span className={`text-xs px-3 py-1.5 rounded-lg font-600 ${validatePricesResult.startsWith('✅') ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                    {validatePricesResult}
                  </span>
                )}
                <button
                  onClick={handleValidatePrices}
                  disabled={validatingPrices}
                  className="flex items-center gap-2 px-4 py-2 bg-blue-700 text-white text-sm font-600 rounded-lg hover:bg-blue-800 transition-colors disabled:opacity-50"
                >
                  {validatingPrices ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Icon name="CheckIcon" size={14} />
                  )}
                  Valider les tarifs
                </button>
                <button
                  onClick={handleMarkPaid}
                  disabled={markingPaid}
                  className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm font-600 rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50"
                >
                  {markingPaid ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Icon name="BanknotesIcon" size={14} />
                  )}
                  Marquer payée
                </button>
              </div>
            </div>
            {/* Comparison table */}
            {lines.some((l) => l.confirmedUnitPrice != null) ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-blue-100/60">
                      <th className="px-4 py-2.5 text-left text-xs font-600 text-blue-800">Produit</th>
                      <th className="px-4 py-2.5 text-right text-xs font-600 text-blue-800">Qté</th>
                      <th className="px-4 py-2.5 text-right text-xs font-600 text-blue-800">Ancien prix</th>
                      <th className="px-4 py-2.5 text-right text-xs font-600 text-blue-800">Prix confirmé</th>
                      <th className="px-4 py-2.5 text-right text-xs font-600 text-blue-800">Écart</th>
                      <th className="px-4 py-2.5 text-right text-xs font-600 text-blue-800">Total ligne</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-blue-100">
                    {lines.map((line) => {
                      const confirmed = line.confirmedUnitPrice ?? line.unitPrice;
                      const diff = confirmed - line.unitPrice;
                      const diffPct = line.unitPrice > 0 ? (diff / line.unitPrice) * 100 : 0;
                      return (
                        <tr key={line.id} className="bg-white/70 hover:bg-blue-50/30 transition-colors">
                          <td className="px-4 py-3">
                            <p className="font-500 text-foreground text-xs">{line.productName}</p>
                            {line.productRef && <p className="text-[11px] text-muted-foreground font-mono">{line.productRef}</p>}
                          </td>
                          <td className="px-4 py-3 text-right text-xs font-500">{line.qtyOrdered}</td>
                          <td className="px-4 py-3 text-right text-xs text-muted-foreground">{line.unitPrice.toFixed(2)} €</td>
                          <td className="px-4 py-3 text-right text-xs font-700 text-blue-800">
                            {line.confirmedUnitPrice != null ? `${line.confirmedUnitPrice.toFixed(2)} €` : <span className="text-muted-foreground italic">non confirmé</span>}
                          </td>
                          <td className="px-4 py-3 text-right text-xs font-600">
                            {line.confirmedUnitPrice != null ? (
                              <span className={diff > 0 ? 'text-red-600' : diff < 0 ? 'text-emerald-600' : 'text-gray-400'}>
                                {diff > 0 ? '+' : ''}{diff.toFixed(2)} € ({diffPct > 0 ? '+' : ''}{diffPct.toFixed(1)}%)
                              </span>
                            ) : '—'}
                          </td>
                          <td className="px-4 py-3 text-right text-xs font-700">
                            {(confirmed * line.qtyOrdered).toFixed(2)} €
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-blue-100/60 font-700">
                      <td className="px-4 py-2.5 text-xs text-blue-800" colSpan={5}>Total confirmé</td>
                      <td className="px-4 py-2.5 text-right text-sm text-blue-900">
                        {lines.reduce((s, l) => s + (l.confirmedUnitPrice ?? l.unitPrice) * l.qtyOrdered, 0).toFixed(2)} €
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <div className="px-5 py-6 text-center text-sm text-blue-600">
                Aucun prix confirmé pour le moment.
              </div>
            )}
          </div>
        )}

        {/* Mark as paid quick action for validated orders */}
        {tab === 'overview' && order.orderStatus === 'validated' && (
          <div className="mb-5 flex items-center justify-between gap-4 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center">
                <Icon name="CheckBadgeIcon" size={16} className="text-emerald-700" />
              </div>
              <div>
                <p className="font-600 text-emerald-900 text-sm">Commande validée — tarifs mis à jour</p>
                <p className="text-xs text-emerald-600 mt-0.5">Procédez au paiement fournisseur pour finaliser.</p>
              </div>
            </div>
            <button
              onClick={handleMarkPaid}
              disabled={markingPaid}
              className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm font-600 rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50"
            >
              {markingPaid ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <Icon name="BanknotesIcon" size={14} />
              )}
              Marquer comme payée
            </button>
          </div>
        )}

        {/* Overview */}
        {tab === 'overview' && (
          <div className="space-y-5">

            {/* Notes & Réservation client — section principale */}
            <div className={`rounded-xl border shadow-card overflow-hidden ${(order.notes || order.internalNotes) ? 'bg-amber-50 border-amber-200' : 'bg-white border-border'}`}>
              <div className="px-5 py-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${(order.notes || order.internalNotes) ? 'bg-amber-100' : 'bg-muted'}`}>
                    <Icon name="DocumentTextIcon" size={16} className={(order.notes || order.internalNotes) ? 'text-amber-700' : 'text-muted-foreground'} />
                  </div>
                  <div>
                    <h3 className={`font-700 text-sm ${(order.notes || order.internalNotes) ? 'text-amber-900' : 'text-foreground'}`}>Note client / Réservation</h3>
                    {!(order.notes || order.internalNotes) && <p className="text-xs text-muted-foreground mt-0.5">Aucune note pour cette commande</p>}
                  </div>
                </div>
                {!editingNotes && (
                  <button
                    onClick={() => { setEditNotesVal(order.notes || ''); setEditingNotes(true); }}
                    className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-500 transition-colors ${(order.notes || order.internalNotes) ? 'hover:bg-amber-100 text-amber-700' : 'hover:bg-muted text-muted-foreground'}`}
                  >
                    <Icon name="PencilIcon" size={13} />
                    {(order.notes || order.internalNotes) ? 'Modifier' : 'Ajouter une note'}
                  </button>
                )}
              </div>
              {(order.notes || order.internalNotes) && !editingNotes && (
                <div className="px-5 pb-5 space-y-3 border-t border-amber-200">
                  {order.notes && (
                    <div className="pt-3">
                      <p className="text-xs font-700 text-amber-700 uppercase tracking-wide mb-1.5">Note commande</p>
                      <p className="text-sm text-amber-900 whitespace-pre-wrap leading-relaxed">{order.notes}</p>
                    </div>
                  )}
                  {order.internalNotes && (
                    <div className={order.notes ? 'pt-2 border-t border-amber-200' : 'pt-3'}>
                      <p className="text-xs font-700 text-amber-700 uppercase tracking-wide mb-1.5">Note interne</p>
                      <p className="text-sm text-amber-900 whitespace-pre-wrap leading-relaxed">{order.internalNotes}</p>
                    </div>
                  )}
                </div>
              )}
              {editingNotes && (
                <div className="px-5 pb-5 pt-3 space-y-3 border-t border-amber-200">
                  <div>
                    <label className="block text-xs font-600 text-amber-800 mb-1">Note commande (visible fournisseur)</label>
                    <textarea
                      rows={3}
                      value={editNotesVal}
                      onChange={(e) => setEditNotesVal(e.target.value)}
                      autoFocus
                      className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400/30 resize-none bg-white"
                      placeholder="Ex : Commande urgente — client en attente de la réf XX, livraison avant le …"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={async () => {
                        setSavingNotes(true);
                        await supplierOrderService.update(order.id, { notes: editNotesVal });
                        setEditingNotes(false);
                        setSavingNotes(false);
                        load();
                      }}
                      disabled={savingNotes}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-600 hover:bg-amber-700 disabled:opacity-50 transition-colors"
                    >
                      {savingNotes ? <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="CheckIcon" size={12} />}
                      Sauvegarder
                    </button>
                    <button onClick={() => setEditingNotes(false)} className="px-3 py-1.5 border border-amber-300 rounded-lg text-xs text-amber-700 hover:bg-amber-100 transition-colors">Annuler</button>
                  </div>
                </div>
              )}
            </div>

            {/* Currency conversion banner */}
            {showEUR && (
              <div className="flex items-center gap-3 px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl text-sm">
                <Icon name="ArrowsRightLeftIcon" size={16} className="text-blue-600 shrink-0" />
                <div className="flex-1">
                  <span className="font-700 text-blue-900">Conversion {order.currency} → EUR active</span>
                  <span className="text-blue-600 ml-2">1 {order.currency} = {order.exchangeRate} €</span>
                  <span className="text-blue-500 ml-2 text-xs">· Sous-total : {order.subtotal.toFixed(2)} {order.currency} = <strong>{toEUR(order.subtotal).toFixed(2)} €</strong></span>
                </div>
                <button
                  onClick={() => { setEditCurrencyVal(order.currency); setEditExchangeRateVal(String(order.exchangeRate)); setEditingCurrency(true); }}
                  className="shrink-0 text-xs text-blue-600 hover:text-blue-800 underline"
                >
                  Modifier
                </button>
              </div>
            )}

            {/* Currency editor */}
            {editingCurrency && (
              <div className="bg-white border border-blue-200 rounded-xl p-5 shadow-card space-y-4">
                <div className="flex items-center gap-2 mb-1">
                  <Icon name="ArrowsRightLeftIcon" size={16} className="text-blue-600" />
                  <p className="text-sm font-700 text-foreground">Devise & taux de change</p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-muted-foreground mb-1">Devise de la commande</label>
                    <select
                      value={editCurrencyVal}
                      onChange={(e) => setEditCurrencyVal(e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/20"
                    >
                      <option value="EUR">EUR — Euro</option>
                      <option value="USD">USD — Dollar américain</option>
                      <option value="GBP">GBP — Livre sterling</option>
                      <option value="CNY">CNY — Yuan chinois</option>
                      <option value="AED">AED — Dirham EAU</option>
                      <option value="JPY">JPY — Yen japonais</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-muted-foreground mb-1">
                      Taux de change (1 {editCurrencyVal} = X €)
                    </label>
                    <input
                      type="number" min="0" step="0.0001"
                      value={editExchangeRateVal}
                      onChange={(e) => setEditExchangeRateVal(e.target.value)}
                      placeholder="ex : 0.92"
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {editCurrencyVal !== 'EUR' && parseFloat(editExchangeRateVal) > 0 && (
                      <p className="text-xs text-muted-foreground mt-1">
                        Sous-total : {order.subtotal.toFixed(2)} {editCurrencyVal} = <strong>{(order.subtotal * parseFloat(editExchangeRateVal)).toFixed(2)} €</strong>
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={async () => {
                      setSavingCurrency(true);
                      await supplierOrderService.update(order.id, {
                        currency: editCurrencyVal,
                        exchangeRate: parseFloat(editExchangeRateVal) || 1,
                      });
                      setEditingCurrency(false);
                      setSavingCurrency(false);
                      load();
                    }}
                    disabled={savingCurrency}
                    className="flex items-center gap-1.5 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-500 hover:bg-primary/90 disabled:opacity-50 transition-colors"
                  >
                    {savingCurrency ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="CheckIcon" size={14} />}
                    Enregistrer
                  </button>
                  <button onClick={() => setEditingCurrency(false)} className="px-4 py-2 border border-border rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors">Annuler</button>
                </div>
              </div>
            )}

            {/* Supplier picker modal */}
            {showSupplierPicker && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setShowSupplierPicker(false)}>
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 p-5" onClick={e => e.stopPropagation()}>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="font-700 text-foreground text-base">Rattacher un fournisseur</h3>
                    <button onClick={() => setShowSupplierPicker(false)} className="p-1.5 rounded-lg hover:bg-muted transition-colors">
                      <Icon name="XMarkIcon" size={18} />
                    </button>
                  </div>
                  <input
                    type="text"
                    placeholder="Rechercher un fournisseur…"
                    value={supplierSearch}
                    onChange={e => setSupplierSearch(e.target.value)}
                    className="w-full px-3 py-2.5 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 mb-3"
                    autoFocus
                  />
                  <div className="max-h-64 overflow-y-auto space-y-1">
                    {supplierList
                      .filter(s => s.company_name.toLowerCase().includes(supplierSearch.toLowerCase()))
                      .map(s => (
                        <button
                          key={s.id}
                          onClick={() => handleSaveSupplier(s.id, s.company_name)}
                          disabled={savingSupplier}
                          className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-primary/5 text-sm font-500 text-foreground transition-colors disabled:opacity-50"
                        >
                          {s.company_name}
                        </button>
                      ))
                    }
                    {supplierList.filter(s => s.company_name.toLowerCase().includes(supplierSearch.toLowerCase())).length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-4">Aucun fournisseur trouvé</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Alert banner: no supplier */}
            {!order.supplierId && (
              <div className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Icon name="ExclamationTriangleIcon" size={18} className="text-amber-500 shrink-0" />
                  <p className="text-sm font-500 text-amber-800">Aucun fournisseur associé à cette commande</p>
                </div>
                <button
                  onClick={openSupplierPicker}
                  className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 text-white rounded-lg text-xs font-600 hover:bg-amber-600 transition-colors"
                >
                  <Icon name="LinkIcon" size={13} />
                  Rattacher un fournisseur
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 space-y-5">
              <div className="bg-white border border-border rounded-xl p-5 shadow-card">
                <h3 className="font-600 text-foreground mb-4">Informations commande</h3>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">Fournisseur</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <p className="font-500 text-foreground">{order.supplierName || '—'}</p>
                      <button
                        onClick={openSupplierPicker}
                        className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                        title="Changer de fournisseur"
                      >
                        <Icon name="PencilIcon" size={12} />
                      </button>
                    </div>
                  </div>
                  {[
                    { label: 'Livraison prévue', value: order.expectedDeliveryAt ? new Date(order.expectedDeliveryAt).toLocaleDateString('fr-FR') : '—' },
                    { label: 'Tracking', value: order.trackingNumber || '—' },
                    { label: 'Méthode coût', value: costMethod === 'by_value' ? 'Par valeur' : costMethod === 'by_quantity' ? 'Par quantité' : 'Autre' },
                    { label: 'Frais validés', value: order.costsValidated ? 'Oui' : 'Non' },
                  ].map((item) => (
                    <div key={item.label}>
                      <p className="text-xs text-muted-foreground">{item.label}</p>
                      <p className="font-500 text-foreground mt-0.5">{item.value}</p>
                    </div>
                  ))}
                  <div>
                    <p className="text-xs text-muted-foreground">Devise</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className={`font-600 ${showEUR ? 'text-blue-700' : 'text-foreground'}`}>{order.currency}</span>
                      {showEUR && <span className="text-xs text-blue-500">1 {order.currency} = {order.exchangeRate} €</span>}
                      <button
                        onClick={() => { setEditCurrencyVal(order.currency); setEditExchangeRateVal(String(order.exchangeRate)); setEditingCurrency(true); }}
                        className="ml-auto p-1 rounded hover:bg-muted text-muted-foreground transition-colors"
                        title="Modifier devise"
                      >
                        <Icon name="PencilIcon" size={11} />
                      </button>
                    </div>
                  </div>
                </div>
                {/* Group & transport */}
                <div className="mt-4 pt-4 border-t border-border">
                  {editingMeta ? (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs text-muted-foreground mb-1">Groupe de commande</label>
                        <input
                          type="text"
                          value={editGroup}
                          onChange={(e) => setEditGroup(e.target.value)}
                          placeholder="ex : COMMANDE CONTENAIRE 1"
                          className="w-full px-3 py-1.5 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-muted-foreground mb-1">Mode de transport</label>
                        <select
                          value={editTransportMeth}
                          onChange={(e) => setEditTransportMeth(e.target.value)}
                          className="w-full px-3 py-1.5 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/20"
                        >
                          <option value="">Sélectionner...</option>
                          <option value="avion">✈️ Avion</option>
                          <option value="bateau">🚢 Bateau</option>
                          <option value="camion">🚛 Camion</option>
                          <option value="courrier">📦 Courrier express</option>
                          <option value="autre">Autre</option>
                        </select>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={async () => {
                            setSavingMeta(true);
                            await supplierOrderService.update(order.id, { orderGroup: editGroup || undefined, transportMethod: editTransportMeth || undefined });
                            setEditingMeta(false);
                            setSavingMeta(false);
                            load();
                          }}
                          disabled={savingMeta}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground rounded-lg text-xs font-500 hover:bg-primary/90 transition-colors disabled:opacity-50"
                        >
                          {savingMeta ? <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="CheckIcon" size={12} />}
                          Sauvegarder
                        </button>
                        <button onClick={() => setEditingMeta(false)} className="px-3 py-1.5 border border-border rounded-lg text-xs text-muted-foreground hover:bg-muted transition-colors">Annuler</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-3">
                      <div className="grid grid-cols-2 gap-3 flex-1 text-sm">
                        <div>
                          <p className="text-xs text-muted-foreground">Groupe commande</p>
                          {order.orderGroup ? (
                            <span className="inline-flex items-center gap-1 mt-0.5 px-2 py-0.5 rounded-full text-xs font-600 bg-violet-50 text-violet-700 border border-violet-200">{order.orderGroup}</span>
                          ) : <p className="font-500 text-foreground mt-0.5">—</p>}
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">Mode de transport</p>
                          <p className="font-500 text-foreground mt-0.5">
                            {order.transportMethod ? ({ avion: '✈️ Avion', bateau: '🚢 Bateau', camion: '🚛 Camion', courrier: '📦 Courrier', autre: 'Autre' } as Record<string,string>)[order.transportMethod] ?? order.transportMethod : '—'}
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={() => { setEditGroup(order.orderGroup || ''); setEditTransportMeth(order.transportMethod || ''); setEditingMeta(true); }}
                        className="shrink-0 p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition-colors"
                        title="Modifier groupe / transport"
                      >
                        <Icon name="PencilIcon" size={13} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="space-y-4">
              {/* Bloc 1 — Paiement fournisseur */}
              <div className="bg-white border border-border rounded-xl p-5 shadow-card">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center">
                    <Icon name="CreditCardIcon" size={14} className="text-blue-600" />
                  </div>
                  <h3 className="font-600 text-foreground">Paiement fournisseur</h3>
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between"><span className="text-muted-foreground">Montant produits</span>
                    <span className="font-500 text-right">
                      {productsCost.toFixed(2)} {order.currency}
                      {showEUR && <span className="block text-xs text-blue-500 font-400">≈ {toEUR(productsCost).toFixed(2)} €</span>}
                    </span>
                  </div>
                  {supplierExtraFees > 0 && (
                    <div className="flex justify-between"><span className="text-muted-foreground">Frais inclus fournisseur</span><span>{supplierExtraFees.toFixed(2)} {order.currency}</span></div>
                  )}
                  <div className="border-t border-border pt-2 flex justify-between font-700 text-blue-700">
                    <span>À payer fournisseur</span>
                    <span className="text-right">
                      {supplierPaymentAmount.toFixed(2)} {order.currency}
                      {showEUR && <span className="block text-xs text-blue-400 font-400">≈ {toEUR(supplierPaymentAmount).toFixed(2)} €</span>}
                    </span>
                  </div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Montant payé</span><span className="font-500">{amountPaid.toFixed(2)} {order.currency}</span></div>
                  {balanceDue > 0 && (
                    <div className="flex justify-between text-red-600 font-600"><span>Solde dû</span><span>{balanceDue.toFixed(2)} {order.currency}</span></div>
                  )}
                  <div className="pt-1">
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-600 ${paymentStatusColor}`}>{paymentStatusLabel}</span>
                  </div>
                </div>
              </div>
              {/* Bloc 2 — Rentabilité interne */}
              <div className="bg-white border border-border rounded-xl p-5 shadow-card">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-7 h-7 rounded-lg bg-purple-50 flex items-center justify-center">
                    <Icon name="ChartBarIcon" size={14} className="text-purple-600" />
                  </div>
                  <h3 className="font-600 text-foreground">Rentabilité interne</h3>
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between font-600 text-blue-700">
                    <span>Coût import réel</span>
                    <span className="text-right">
                      {importCost.toFixed(2)} {order.currency}
                      {showEUR && <span className="block text-xs text-blue-400 font-400">≈ {toEUR(importCost).toFixed(2)} €</span>}
                    </span>
                  </div>
                  {totalSalePrice > 0 && (
                    <>
                      <div className="flex justify-between text-emerald-600"><span>Marge brute</span><span className="font-600">{grossMarginPct.toFixed(1)}%</span></div>
                      {structurePct > 0 && (
                        <div className={`flex justify-between font-600 ${netMarginPct >= 20 ? 'text-emerald-600' : netMarginPct >= 10 ? 'text-amber-600' : 'text-red-600'}`}>
                          <span>Marge nette est.</span><span>{netMarginPct.toFixed(1)}%</span>
                        </div>
                      )}
                    </>
                  )}
                  {structurePct > 0 && (
                    <div className="mt-2 px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-500">
                      ℹ️ Frais structure ({structurePct}%) : {structureAmount.toFixed(2)} {order.currency} — intégrés dans vos prix de vente
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          </div>
        )}

        {/* Lines */}
        {tab === 'lines' && (
          <div className="space-y-4">
            {/* Edit mode toolbar */}
            {editMode && (
              <>
                {/* Notes + costs in edit mode */}
                <div className="bg-white border border-primary/30 rounded-xl p-4 shadow-card space-y-3">
                  <p className="text-sm font-600 text-foreground">Modifier la commande</p>
                  <div>
                    <label className="block text-xs text-muted-foreground mb-1">Notes</label>
                    <textarea
                      rows={2}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 resize-none"
                      placeholder="Notes de la commande…"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1">Transport ({order.currency})</label>
                      <input
                        type="number" min="0" step="0.01"
                        value={editTransport}
                        onChange={(e) => setEditTransport(parseFloat(e.target.value) || 0)}
                        className="w-full px-3 py-1.5 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1">Douane ({order.currency})</label>
                      <input
                        type="number" min="0" step="0.01"
                        value={editCustoms}
                        onChange={(e) => setEditCustoms(parseFloat(e.target.value) || 0)}
                        className="w-full px-3 py-1.5 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                  </div>
                  {saveEditError && (
                    <div className="flex items-center gap-2 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                      <Icon name="ExclamationCircleIcon" size={15} className="shrink-0" />
                      {saveEditError}
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={handleSaveEdit}
                      disabled={savingEdit}
                      className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-500 hover:bg-primary/90 transition-colors disabled:opacity-50"
                    >
                      {savingEdit ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="CheckIcon" size={15} />}
                      {savingEdit ? 'Enregistrement…' : 'Sauvegarder'}
                    </button>
                    <button
                      onClick={() => { setAddLineSource('lines'); setShowAddLineModal(true); }}
                      className="flex items-center gap-2 px-4 py-2 border border-border rounded-lg text-sm font-500 hover:bg-muted transition-colors"
                    >
                      <Icon name="PlusIcon" size={15} />
                      Ajouter produit
                    </button>
                    <button
                      onClick={() => { setAddLineSource('lines'); setShowNewProductModal(true); }}
                      className="flex items-center gap-2 px-4 py-2 border border-emerald-300 bg-emerald-50 text-emerald-700 rounded-lg text-sm font-500 hover:bg-emerald-100 transition-colors"
                    >
                      <Icon name="SparklesIcon" size={15} />
                      Nouveau produit
                    </button>
                    <button
                      onClick={() => setEditMode(false)}
                      className="px-4 py-2 border border-border rounded-lg text-sm font-500 text-muted-foreground hover:bg-muted transition-colors"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Image sync banner */}
            {lines.some((l) => !l.productImageUrl) && (
              <div className="flex items-center gap-3 px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm">
                <Icon name="PhotoIcon" size={15} className="text-blue-500 shrink-0" />
                <span className="flex-1 text-blue-700 text-xs">Certains produits n'ont pas d'image dans la commande.</span>
                <button
                  onClick={() => {
                    setBackfilledImages(false);
                  }}
                  className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-xs font-600 rounded-lg hover:bg-blue-700 transition-colors"
                >
                  <Icon name="ArrowPathIcon" size={13} />
                  Sync images
                </button>
              </div>
            )}

            {/* Purchase analysis summary banner */}
            {!editMode && Object.keys(productSales).length > 0 && (() => {
              const dormant = lines.filter(l => l.productId && productSales[l.productId] && productSales[l.productId].s90 === 0 && productSales[l.productId].stock > 0);
              const overstock = lines.filter(l => {
                if (!l.productId || !productSales[l.productId]) return false;
                const s = productSales[l.productId];
                if (s.s90 === 0) return false;
                const v30 = s.s90 / 3;
                return v30 > 0 && s.stock / v30 >= 4;
              });
              if (dormant.length === 0 && overstock.length === 0) return null;
              return (
                <div className="flex items-start gap-3 px-4 py-3 bg-orange-50 border border-orange-200 rounded-xl text-sm">
                  <Icon name="ExclamationTriangleIcon" size={16} className="text-orange-500 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="text-orange-800 font-600 text-xs">Attention — optimiser cette commande</p>
                    <div className="flex flex-wrap gap-3 mt-1">
                      {dormant.length > 0 && (
                        <span className="text-xs text-red-700">
                          <strong>{dormant.length} produit{dormant.length > 1 ? 's' : ''} dormant{dormant.length > 1 ? 's' : ''}</strong> (0 vente/90j mais stock existant)
                        </span>
                      )}
                      {overstock.length > 0 && (
                        <span className="text-xs text-orange-700">
                          <strong>{overstock.length} produit{overstock.length > 1 ? 's' : ''} sur-stocké{overstock.length > 1 ? 's' : ''}</strong> (couverture ≥ 4 mois)
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Lines table */}
            <div className="bg-white border border-border rounded-xl shadow-card overflow-hidden">
              {(!editMode ? lines : editedLines).length === 0 ? (
                <div className="p-12 text-center">
                  <Icon name="ShoppingBagIcon" size={36} className="text-muted-foreground mx-auto mb-3" />
                  <p className="text-muted-foreground">Aucun produit dans cette commande</p>
                  {editMode && (
                    <div className="mt-3 flex items-center gap-2 justify-center">
                      <button
                        onClick={() => setShowAddLineModal(true)}
                        className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-500 hover:bg-primary/90"
                      >
                        <Icon name="PlusIcon" size={15} />
                        Ajouter un produit
                      </button>
                      <button
                        onClick={() => setShowNewProductModal(true)}
                        className="flex items-center gap-2 px-4 py-2 border border-emerald-300 bg-emerald-50 text-emerald-700 rounded-lg text-sm font-500 hover:bg-emerald-100 transition-colors"
                      >
                        <Icon name="SparklesIcon" size={15} />
                        Nouveau produit
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="w-12 px-3 py-3" />
                        <th className="text-left px-4 py-3 font-600 text-muted-foreground text-xs uppercase">Produit</th>
                        <th className="text-center px-4 py-3 font-600 text-muted-foreground text-xs uppercase">Qté</th>
                        <th className="text-right px-4 py-3 font-600 text-muted-foreground text-xs uppercase">Prix achat</th>
                        <th className="text-right px-4 py-3 font-600 text-muted-foreground text-xs uppercase">Total ligne</th>
                        {!editMode && <th className="text-left px-4 py-3 font-600 text-muted-foreground text-xs uppercase">Analyse stock</th>}
                        {!editMode && <th className="text-right px-4 py-3 font-600 text-muted-foreground text-xs uppercase">Coût réel unit.</th>}
                        {!editMode && <th className="text-right px-4 py-3 font-600 text-muted-foreground text-xs uppercase">Marge %</th>}
                        {editMode && <th className="w-10 px-4 py-3" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {(editMode ? editedLines : lines).map((line) => (
                        <tr key={line.id} className={`hover:bg-muted/20 ${editMode ? 'bg-amber-50/20' : ''}`}>
                          <td className="pl-3 pr-0 py-3">
                            <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center overflow-hidden shrink-0">
                              {line.productImageUrl && !imgErrors.has(line.id) ? (
                                <Image
                                  src={line.productImageUrl}
                                  alt={line.productName}
                                  width={40}
                                  height={40}
                                  className="object-cover w-full h-full"
                                  onError={() => setImgErrors(prev => new Set([...prev, line.id]))}
                                />
                              ) : (
                                <Icon name="PhotoIcon" size={16} className="text-muted-foreground" />
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-500 text-foreground">{line.productName}</p>
                            <p className="text-xs text-muted-foreground">{line.productRef}{line.color ? ` · ${line.color}` : ''}{line.size ? ` · ${line.size}` : ''}</p>
                            {line.productId && productSales[line.productId] && (
                              <div className="flex gap-2 mt-1">
                                <span className="text-[10px] text-muted-foreground">7j: <strong className="text-foreground">{productSales[line.productId].s7}</strong></span>
                                <span className="text-[10px] text-muted-foreground">30j: <strong className="text-foreground">{productSales[line.productId].s30}</strong></span>
                                <span className="text-[10px] text-amber-700">90j: <strong className={productSales[line.productId].s90 >= 10 ? 'text-emerald-600' : productSales[line.productId].s90 >= 3 ? 'text-amber-600' : 'text-foreground'}>{productSales[line.productId].s90}</strong> vendus</span>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center">
                            {editMode ? (
                              <input
                                type="number" min="1"
                                value={line.qtyOrdered}
                                onChange={(e) => handleEditLineChange(line.id, 'qtyOrdered', parseInt(e.target.value) || 1)}
                                className="w-16 text-center px-2 py-1 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                              />
                            ) : (
                              <span className="font-600">{line.qtyOrdered}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {editMode ? (
                              <input
                                type="number" min="0" step="0.01"
                                value={line.unitPrice}
                                onChange={(e) => handleEditLineChange(line.id, 'unitPrice', parseFloat(e.target.value) || 0)}
                                className="w-24 text-right px-2 py-1 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                              />
                            ) : (
                              <span>{line.unitPrice.toFixed(2)} {order.currency}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-600">
                            {(line.qtyOrdered * line.unitPrice).toFixed(2)} {order.currency}
                          </td>
                          {!editMode && (() => {
                            const sa = line.productId ? getPurchaseAnalysis(productSales[line.productId], line.qtyOrdered) : null;
                            return (
                              <td className="px-4 py-3">
                                {sa ? (
                                  <div className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-xs font-600 ${sa.bg} ${sa.color}`}>
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${sa.dot}`} />
                                    <div>
                                      <div>{sa.label}</div>
                                      <div className="text-[10px] font-400 opacity-80">{sa.sublabel}</div>
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-xs text-muted-foreground">—</span>
                                )}
                              </td>
                            );
                          })()}
                          {!editMode && (
                            <td className="px-4 py-3 text-right">{line.unitRealCost > 0 ? `${line.unitRealCost.toFixed(2)} ${order.currency}` : '—'}</td>
                          )}
                          {!editMode && (
                            <td className="px-4 py-3 text-right">
                              {line.marginRate > 0 ? (
                                <span className={`font-600 ${line.marginRate >= 40 ? 'text-emerald-600' : line.marginRate >= 20 ? 'text-amber-600' : 'text-red-600'}`}>
                                  {line.marginRate.toFixed(1)}%
                                </span>
                              ) : '—'}
                            </td>
                          )}
                          {editMode && (
                            <td className="px-4 py-3 text-center">
                              <button
                                onClick={() => handleRemoveEditLine(line.id)}
                                className="w-6 h-6 rounded-full bg-red-100 text-red-600 flex items-center justify-center hover:bg-red-200 transition-colors"
                                title="Supprimer"
                              >
                                <Icon name="XMarkIcon" size={12} />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    {editMode && (
                      <tfoot>
                        <tr className="border-t border-border bg-muted/10">
                          <td colSpan={4} className="px-4 py-2 text-sm text-muted-foreground">Sous-total</td>
                          <td className="px-4 py-2 text-right font-700 text-foreground">
                            {editedLines.reduce((s, l) => s + l.qtyOrdered * l.unitPrice, 0).toFixed(2)} {order.currency}
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Add line modal */}
        {showAddLineModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
              {/* Header */}
              <div className="flex items-center justify-between">
                <h2 className="text-base font-700 text-foreground">Ajouter un produit</h2>
                <button onClick={() => { setShowAddLineModal(false); setProductSearch(''); setProductResults([]); }} className="p-1 rounded-lg hover:bg-muted text-muted-foreground">
                  <Icon name="XMarkIcon" size={18} />
                </button>
              </div>

              {/* Currency toggle */}
              <div className="flex items-center gap-3">
                <div className="flex border border-border rounded-lg overflow-hidden text-sm font-600">
                  <button
                    type="button"
                    onClick={() => setAddModalCurrency('EUR')}
                    className={`px-3 py-1.5 transition-colors ${addModalCurrency === 'EUR' ? 'bg-blue-600 text-white' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                  >€ EUR</button>
                  <button
                    type="button"
                    onClick={() => { setAddModalCurrency('USD'); if (!addModalUsdRate) fetchAddModalRate(); }}
                    className={`px-3 py-1.5 transition-colors ${addModalCurrency === 'USD' ? 'bg-amber-500 text-white' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                  >$ USD</button>
                </div>
                {addModalCurrency === 'USD' && (
                  <div className="flex items-center gap-2 flex-1">
                    {addModalUsdRate ? (
                      <span className="text-xs font-600 text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded-lg">
                        1 $ = {addModalUsdRate.toFixed(4)} €
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">Taux non chargé</span>
                    )}
                    <button
                      type="button"
                      onClick={fetchAddModalRate}
                      disabled={addModalFetchingRate}
                      className="text-xs px-2 py-1 border border-border rounded-lg hover:bg-muted transition-colors disabled:opacity-50"
                    >
                      {addModalFetchingRate ? '…' : '🔄 Actualiser'}
                    </button>
                  </div>
                )}
              </div>

              {/* Search */}
              <div className="relative">
                <Icon name="MagnifyingGlassIcon" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => { setProductSearch(e.target.value); searchProducts(e.target.value); }}
                  placeholder="Nom du produit…"
                  autoFocus
                  className="w-full pl-9 pr-4 py-2.5 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                />
              </div>

              {searchingProducts && (
                <div className="flex justify-center py-4">
                  <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              )}

              {/* Results */}
              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {productResults.map((p) => {
                  const rate = addModalCurrency === 'USD' && addModalUsdRate ? addModalUsdRate : 1;
                  const buyEur = (p.buy_price ?? 0) * rate;
                  const sellEur = (p.sell_price_ttc ?? 0) * rate;
                  return (
                    <button
                      key={p.id}
                      onClick={() => handleAddProductToOrder(p)}
                      className="w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-muted transition-colors border border-transparent hover:border-border"
                    >
                      {/* Image */}
                      <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center overflow-hidden shrink-0 border border-border">
                        {p.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.image_url} alt={p.name} className="w-full h-full object-cover" />
                        ) : (
                          <Icon name="PhotoIcon" size={18} className="text-muted-foreground" />
                        )}
                      </div>
                      {/* Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <p className="text-sm font-600 text-foreground truncate flex-1">{p.name}</p>
                          {(p.stock ?? 0) === 0
                            ? <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-700 bg-red-100 text-red-700">Rupture</span>
                            : (p.min_stock && p.stock < p.min_stock)
                              ? <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-700 bg-amber-100 text-amber-700">Stock: {p.stock}</span>
                              : <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-700 bg-emerald-100 text-emerald-700">Stock: {p.stock}</span>
                          }
                        </div>
                        <p className="text-xs text-muted-foreground font-mono">{p.ref ?? '—'}</p>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          <span className="text-xs font-600 text-blue-700">
                            Achat : {addModalCurrency === 'USD' ? `${(p.buy_price ?? 0).toFixed(2)} $` : `${(p.buy_price ?? 0).toFixed(2)} €`}
                            {addModalCurrency === 'USD' && addModalUsdRate && (
                              <span className="text-amber-600 ml-1">= {buyEur.toFixed(2)} €</span>
                            )}
                          </span>
                          <span className="text-[10px] text-muted-foreground">·</span>
                          <span className="text-xs text-emerald-700">
                            Vente : {addModalCurrency === 'USD' ? `${(p.sell_price_ttc ?? 0).toFixed(2)} $` : `${(p.sell_price_ttc ?? 0).toFixed(2)} €`}
                            {addModalCurrency === 'USD' && addModalUsdRate && (
                              <span className="text-amber-600 ml-1">= {sellEur.toFixed(2)} €</span>
                            )}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
                {!searchingProducts && productSearch && productResults.length === 0 && (
                  <div className="py-4 text-center space-y-2">
                    <p className="text-sm text-muted-foreground">Aucun produit trouvé pour "{productSearch}"</p>
                    <button
                      onClick={() => { setShowAddLineModal(false); setShowNewProductModal(true); }}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm font-600 hover:bg-emerald-700 transition-colors"
                    >
                      <Icon name="SparklesIcon" size={14} />
                      Créer ce nouveau produit
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Création nouveau produit */}
        {showNewProductModal && (
          <div className="relative z-[60]">
            <ProductFormModal
              product={null}
              onClose={() => setShowNewProductModal(false)}
              onSave={handleCreateNewProduct}
            />
            {creatingProduct && (
              <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40">
                <div className="bg-white rounded-2xl px-8 py-6 flex items-center gap-4 shadow-xl">
                  <div className="w-6 h-6 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                  <p className="text-sm font-600 text-foreground">Création du produit en cours…</p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Messagerie */}
        {tab === 'messaging' && (
          <div>
            {order.supplierId ? (
              <MessagingPanel
                supplierId={order.supplierId}
                supplierName={order.supplierName}
                orders={[{ id: order.id, order_number: order.orderNumber }]}
                currentOrderId={order.id}
                onRefresh={load}
                onInvoiceSelected={() => setTab('reception')}
              />
            ) : (
              <div className="flex items-center justify-center h-48 text-muted-foreground text-sm">
                Aucun fournisseur associé à cette commande.
              </div>
            )}
          </div>
        )}

        {/* Reception */}
        {tab === 'reception' && (
          <div className="space-y-5">

            {/* ── Facture fournisseur ── */}
            {order.invoiceReceivedAt ? (
              <div className="bg-white border border-border rounded-xl p-5 shadow-card">
                <h3 className="font-600 text-foreground mb-4 flex items-center gap-2">
                  <span className="text-lg">📥</span>
                  Facture fournisseur reçue
                </h3>
                <div className="flex flex-wrap items-center gap-3 mb-4">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-muted-foreground">
                      Reçue le {new Date(order.invoiceReceivedAt).toLocaleString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                  {order.supplierInvoiceUrl && (
                    <a
                      href={order.supplierInvoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-violet-600 text-white rounded-lg text-sm font-500 hover:bg-violet-700 transition-colors"
                    >
                      <Icon name="DocumentIcon" size={14} />
                      {invoiceButtonLabel(order.supplierInvoiceUrl)}
                    </a>
                  )}
                </div>
                {order.supplierInvoiceUrl && (
                  <InvoiceViewer url={order.supplierInvoiceUrl} />
                )}

                {/* Real price entry per line */}
                {lines.length > 0 && (
                  <div className="mt-5">
                    {/* Header + currency toggle */}
                    <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-600 text-foreground mr-auto">
                          Saisir les prix réels (d'après la facture) :
                        </p>
                        <button
                          onClick={() => { setAddLineSource('reception'); setShowAddLineModal(true); }}
                          disabled={savingDirectLine}
                          className="flex items-center gap-1.5 px-3 py-1.5 border border-border rounded-lg text-xs font-600 hover:bg-muted transition-colors disabled:opacity-50"
                        >
                          {savingDirectLine ? <span className="w-3 h-3 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" /> : <Icon name="PlusIcon" size={13} />}
                          Ajouter produit
                        </button>
                        <button
                          onClick={() => { setAddLineSource('reception'); setShowNewProductModal(true); }}
                          disabled={savingDirectLine}
                          className="flex items-center gap-1.5 px-3 py-1.5 border border-emerald-300 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-600 hover:bg-emerald-100 transition-colors disabled:opacity-50"
                        >
                          <Icon name="SparklesIcon" size={13} />
                          Nouveau produit
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        {/* Toggle USD / EUR */}
                        <div className="flex rounded-lg border border-border overflow-hidden text-xs font-600">
                          <button
                            onClick={() => { setRealPricesCurrency('USD'); if (!usdRateStr) fetchLiveUsdRate(); }}
                            className={`px-3 py-1.5 transition-colors ${realPricesCurrency === 'USD' ? 'bg-amber-500 text-white' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                          >
                            $ USD
                          </button>
                          <button
                            onClick={() => setRealPricesCurrency('EUR')}
                            className={`px-3 py-1.5 transition-colors ${realPricesCurrency === 'EUR' ? 'bg-blue-600 text-white' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                          >
                            € EUR
                          </button>
                        </div>
                        {/* Taux USD→EUR éditable */}
                        {realPricesCurrency === 'USD' && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs text-muted-foreground shrink-0">1 $ =</span>
                            <div className="relative">
                              <input
                                type="number"
                                min="0.0001"
                                step="0.0001"
                                value={usdRateStr}
                                onChange={e => setUsdRateStr(e.target.value)}
                                placeholder="0.0000"
                                className={`w-24 px-2 py-1 pr-5 border rounded-lg text-xs text-right focus:outline-none focus:ring-2 ${effectiveRate ? 'border-emerald-300 bg-emerald-50 focus:ring-emerald-300 text-emerald-800 font-600' : 'border-amber-300 bg-amber-50 focus:ring-amber-300'}`}
                              />
                              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">€</span>
                            </div>
                            <button
                              onClick={fetchLiveUsdRate}
                              disabled={fetchingRate}
                              title="Récupérer le taux actuel automatiquement"
                              className="text-xs px-2 py-1 bg-amber-50 border border-amber-200 text-amber-700 rounded-lg hover:bg-amber-100 transition-colors disabled:opacity-50 shrink-0 flex items-center gap-1"
                            >
                              {fetchingRate
                                ? <><span className="w-3 h-3 border-2 border-amber-400 border-t-transparent rounded-full animate-spin inline-block" /> Chargement…</>
                                : '🔄 Taux auto'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {lines.some((l) => !l.productImageUrl) && (
                      <div className="flex items-center gap-3 px-3 py-2 mb-2 bg-blue-50 border border-blue-200 rounded-lg text-xs">
                        <Icon name="PhotoIcon" size={13} className="text-blue-500 shrink-0" />
                        <span className="flex-1 text-blue-700">Certains produits n'ont pas d'image.</span>
                        <button
                          onClick={() => setBackfilledImages(false)}
                          className="shrink-0 flex items-center gap-1 px-2.5 py-1 bg-blue-600 text-white font-600 rounded-lg hover:bg-blue-700 transition-colors"
                        >
                          <Icon name="ArrowPathIcon" size={12} />
                          Sync photos
                        </button>
                      </div>
                    )}

                    <div className="space-y-2">
                      {lines.map((line) => {
                        const rawVal = parseFloat(realPrices[line.id] || '0') || 0;
                        const eurVal = realPricesCurrency === 'USD' && effectiveRate && rawVal > 0
                          ? rawVal * effectiveRate : null;
                        return (
                          <div key={line.id} className="flex items-center gap-3 py-2 border-b border-border last:border-0">
                            {/* Photo thumbnail */}
                            <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center overflow-hidden shrink-0">
                              {line.productImageUrl && !imgErrors.has(line.id) ? (
                                <Image
                                  src={line.productImageUrl}
                                  alt={line.productName}
                                  width={40}
                                  height={40}
                                  className="object-cover w-full h-full"
                                  onError={() => setImgErrors(prev => new Set([...prev, line.id]))}
                                />
                              ) : (
                                <Icon name="PhotoIcon" size={16} className="text-muted-foreground" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-500 text-foreground truncate">{line.productName}</p>
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                {line.productRef && <span className="text-xs text-muted-foreground font-mono">{line.productRef}</span>}
                                {line.productRef && <span className="text-xs text-muted-foreground">·</span>}
                                {line.productId && productSales[line.productId] && (
                                  <span className="text-[10px] text-amber-700 font-600">90j: <span className={productSales[line.productId].s90 >= 10 ? 'text-emerald-600' : productSales[line.productId].s90 >= 3 ? 'text-amber-600' : 'text-muted-foreground'}>{productSales[line.productId].s90} vendus</span></span>
                                )}
                                {line.productId && productSales[line.productId] && <span className="text-xs text-muted-foreground">·</span>}
                                <span className="text-xs text-muted-foreground">Qté:</span>
                                <div className="relative flex items-center">
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={receptionQtys[line.id] ?? String(line.qtyOrdered)}
                                    onChange={(e) => setReceptionQtys(prev => ({ ...prev, [line.id]: e.target.value }))}
                                    onBlur={() => handleSaveLineQty(line.id)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                    className="w-14 px-1.5 py-0.5 border border-border rounded text-xs text-center focus:outline-none focus:ring-1 focus:ring-violet-400 focus:border-violet-400 bg-white"
                                  />
                                  {savingQtyId === line.id && (
                                    <span className="absolute -right-4 top-1/2 -translate-y-1/2 w-3 h-3 border-2 border-violet-400 border-t-transparent rounded-full animate-spin" />
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs text-muted-foreground hidden sm:inline">
                                Estimé: {line.unitPrice?.toFixed(2)} {order.currency}
                              </span>
                              <div className="flex flex-col items-end gap-0.5">
                                <div className="relative">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={realPrices[line.id] ?? ''}
                                    onChange={(e) => setRealPrices(prev => ({ ...prev, [line.id]: e.target.value }))}
                                    placeholder="0.00"
                                    className={`w-28 px-2.5 py-1.5 pr-8 border rounded-lg text-sm text-right focus:outline-none focus:ring-2 ${realPricesCurrency === 'USD' ? 'border-amber-300 bg-amber-50 focus:ring-amber-300' : 'border-violet-300 bg-violet-50 focus:ring-violet-300'}`}
                                  />
                                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">
                                    {realPricesCurrency === 'USD' ? '$' : '€'}
                                  </span>
                                </div>
                                {eurVal !== null && (
                                  <span className="text-[11px] text-blue-600 font-600">= {eurVal.toFixed(2)} €</span>
                                )}
                              </div>
                              <button
                                onClick={() => handleDeleteLine(line.id)}
                                disabled={deletingLineId === line.id}
                                title="Supprimer ce produit de la commande"
                                className="p-1.5 rounded-lg text-muted-foreground hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-40"
                              >
                                {deletingLineId === line.id
                                  ? <span className="w-3.5 h-3.5 border-2 border-red-400 border-t-transparent rounded-full animate-spin inline-block" />
                                  : <Icon name="TrashIcon" size={15} />}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {realPricesCurrency === 'USD' && !effectiveRate && (
                      <p className="text-xs text-amber-600 mt-2">⚠️ Entrez le taux de change (ex : 0.92) ou cliquez "🔄 Taux auto" pour le charger automatiquement.</p>
                    )}

                    <div className="mt-4 flex items-center gap-3">
                      <button
                        onClick={handleSaveInvoicePrices}
                        disabled={savingPrices || (realPricesCurrency === 'USD' && !effectiveRate)}
                        className="flex items-center gap-2 px-4 py-2 bg-violet-600 text-white rounded-lg text-sm font-500 hover:bg-violet-700 transition-colors disabled:opacity-50"
                      >
                        {savingPrices
                          ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          : <Icon name="CheckIcon" size={15} />}
                        Enregistrer{realPricesCurrency === 'USD' && effectiveRate ? ` (1$ = ${effectiveRate.toFixed(4)}€)` : ' les prix réels'}
                      </button>
                      {pricesSaved && (
                        <span className="text-sm text-emerald-600 font-500">✅ Prix sauvegardés</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : order.supplierPortalToken ? (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center gap-3">
                <span className="text-lg">⏳</span>
                <div className="flex-1">
                  <p className="text-sm font-600 text-amber-800">En attente de la facture</p>
                  <p className="text-xs text-amber-600">Le fournisseur peut déposer sa facture via son portail.</p>
                </div>
                <button
                  onClick={handleCopyPortalLink}
                  className="flex items-center gap-1.5 px-3 py-1.5 border border-amber-300 text-amber-700 bg-white rounded-lg text-xs font-500 hover:bg-amber-50 transition-colors"
                >
                  <Icon name={copiedLink ? 'CheckIcon' : 'LinkIcon'} size={13} />
                  {copiedLink ? 'Copié !' : 'Lien portail'}
                </button>
              </div>
            ) : null}

            {/* Date de réception effective */}
            <div className="bg-white border border-border rounded-xl p-4 shadow-card">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
                    <Icon name="CalendarDaysIcon" size={16} className="text-blue-600" />
                  </div>
                  <div>
                    <p className="text-xs font-700 text-muted-foreground uppercase tracking-wide">Date de réception effective</p>
                    {editingReceivedAt ? (
                      <div className="flex items-center gap-2 mt-1">
                        <input
                          type="date"
                          value={receivedAtVal}
                          onChange={(e) => setReceivedAtVal(e.target.value)}
                          className="px-2 py-1 border border-blue-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 bg-blue-50"
                        />
                        <button
                          onClick={handleSaveReceivedAt}
                          disabled={savingReceivedAt}
                          className="flex items-center gap-1 px-2.5 py-1 bg-blue-600 text-white rounded-lg text-xs font-600 hover:bg-blue-700 disabled:opacity-50 transition-colors"
                        >
                          {savingReceivedAt ? <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="CheckIcon" size={11} />}
                          OK
                        </button>
                        <button onClick={() => setEditingReceivedAt(false)} className="text-xs text-muted-foreground hover:text-foreground px-1.5 py-1">✕</button>
                      </div>
                    ) : (
                      <p className="text-sm font-600 text-foreground mt-0.5">
                        {order.receivedAt
                          ? new Date(order.receivedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })
                          : <span className="text-muted-foreground italic text-xs">Non renseignée — utilisée pour l&apos;audit stock</span>}
                      </p>
                    )}
                  </div>
                </div>
                {!editingReceivedAt && (
                  <button
                    onClick={() => {
                      const d = order.receivedAt ? order.receivedAt.split('T')[0] : '';
                      setReceivedAtVal(d);
                      setEditingReceivedAt(true);
                    }}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-500 hover:bg-muted text-muted-foreground transition-colors"
                  >
                    <Icon name="PencilIcon" size={13} />
                    {order.receivedAt ? 'Modifier' : 'Renseigner'}
                  </button>
                )}
              </div>
            </div>

            <div className="bg-white border border-border rounded-xl p-5 shadow-card">
              <h3 className="font-600 text-foreground mb-4 flex items-center gap-2">
                <Icon name="ArchiveBoxIcon" size={16} className="text-primary" />
                Réceptionner la commande
              </h3>
              {lines.length === 0 ? (
                <p className="text-muted-foreground text-sm">Aucun produit à réceptionner</p>
              ) : (
                <div className="space-y-4">
                  {lines.map((line) => (
                    <div key={line.id} className="border border-border rounded-lg p-4">
                      <div className="flex items-center justify-between mb-3">
                        <div>
                          <p className="font-500 text-foreground">{line.productName}</p>
                          <p className="text-xs text-muted-foreground">{line.productRef} · Commandé: {line.qtyOrdered}</p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-500 ${line.qtyReceived >= line.qtyOrdered ? 'bg-emerald-50 text-emerald-700' : line.qtyReceived > 0 ? 'bg-amber-50 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
                          Reçu: {line.qtyReceived}/{line.qtyOrdered}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs text-muted-foreground mb-1">Qté reçue <span className="text-primary font-600">(total cumulé)</span></label>
                          <input
                            type="number" min="0" max={line.qtyOrdered}
                            value={receivedQtys[line.id] ?? line.qtyReceived ?? 0}
                            onChange={(e) => setReceivedQtys(prev => ({ ...prev, [line.id]: parseInt(e.target.value) || 0 }))}
                            className="w-full px-2.5 py-1.5 border border-primary/40 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 bg-primary/5" />
                        </div>
                        <div>
                          <label className="block text-xs text-muted-foreground mb-1">Manquants</label>
                          <input
                            type="number" min="0"
                            value={missingQtys[line.id] ?? line.qtyMissing ?? 0}
                            onChange={(e) => setMissingQtys(prev => ({ ...prev, [line.id]: parseInt(e.target.value) || 0 }))}
                            className="w-full px-2.5 py-1.5 border border-amber-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-200 bg-amber-50" />
                        </div>
                        <div>
                          <label className="block text-xs text-muted-foreground mb-1">Abîmés</label>
                          <input
                            type="number" min="0"
                            value={damagedQtys[line.id] ?? line.qtyDamaged ?? 0}
                            onChange={(e) => setDamagedQtys(prev => ({ ...prev, [line.id]: parseInt(e.target.value) || 0 }))}
                            className="w-full px-2.5 py-1.5 border border-red-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-200 bg-red-50" />
                        </div>
                      </div>
                    </div>
                  ))}
                  {/* Persistent unmatched lines warning — always visible until fixed */}
                  {unmatchedLines.length > 0 && (
                    <div className="bg-red-50 border border-red-300 rounded-xl p-4 space-y-2">
                      <div className="flex items-center gap-2 text-red-700">
                        <Icon name="ExclamationTriangleIcon" size={16} className="shrink-0" />
                        <p className="text-sm font-700">{unmatchedLines.length} produit{unmatchedLines.length > 1 ? 's' : ''} non intégré{unmatchedLines.length > 1 ? 's' : ''} au stock — product_id manquant</p>
                      </div>
                      <p className="text-xs text-red-600">Ces produits n'ont pas été trouvés dans la base. Ouvrez la fiche produit pour corriger la référence, puis cliquez "Forcer re-sync".</p>
                      <div className="space-y-1.5 mt-2">
                        {unmatchedLines.map((ul) => (
                          <div key={ul.lineId} className="flex items-center justify-between gap-3 bg-white rounded-lg px-3 py-2 border border-red-200">
                            <div className="min-w-0">
                              <p className="text-xs font-600 text-foreground truncate">{ul.productName || '(sans nom)'}</p>
                              <p className="text-[11px] text-red-500 font-mono">{ul.productRef || '—'} · {ul.qty} unité{ul.qty > 1 ? 's' : ''} non intégré{ul.qty > 1 ? 'es' : 'e'}</p>
                            </div>
                            <a
                              href={`/product-management?search=${encodeURIComponent(ul.productRef || ul.productName)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1.5 px-2.5 py-1.5 bg-red-600 text-white rounded-lg text-[11px] font-600 hover:bg-red-700 transition-colors shrink-0"
                            >
                              <Icon name="PencilIcon" size={11} />
                              Modifier produit
                            </a>
                          </div>
                        ))}
                      </div>
                      <button
                        onClick={handleForceRestock}
                        disabled={updatingStock}
                        className="mt-1 flex items-center gap-2 px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-600 hover:bg-red-700 transition-colors disabled:opacity-40"
                      >
                        {updatingStock ? <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="ArrowPathIcon" size={13} />}
                        Réessayer l'intégration (après correction)
                      </button>
                    </div>
                  )}

                  {/* Persistent stock-updated badge */}
                  {order.stockUpdated ? (
                    <div className="flex items-center gap-3 px-4 py-3 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-800">
                      <Icon name="CheckCircleIcon" size={18} className="text-emerald-600 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-600">✅ Stock mis à jour</p>
                        {(order.stockUpdatedAt || order.updatedAt) && (
                          <p className="text-xs text-emerald-600 mt-0.5">
                            le {new Date(order.stockUpdatedAt || order.updatedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-700 uppercase tracking-wide bg-emerald-100 text-emerald-700 px-2 py-1 rounded-full">Verrouillé</span>
                        <button
                          onClick={handleForceRestock}
                          disabled={updatingStock}
                          title="Forcer la re-intégration (uniquement pour les lignes non encore reçues)"
                          className="text-[11px] font-500 text-orange-600 hover:text-orange-800 underline underline-offset-2 disabled:opacity-40"
                        >
                          {updatingStock ? '...' : 'Forcer re-sync'}
                        </button>
                      </div>
                    </div>
                  ) : stockUpdateBanner && (
                    <div className="flex items-center gap-3 px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 font-500 text-sm">
                      <span className="flex-1">{stockUpdateBanner}</span>
                      <button onClick={() => setStockUpdateBanner(null)} className="text-emerald-500 hover:text-emerald-700 shrink-0">
                        <Icon name="XMarkIcon" size={14} />
                      </button>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-3">
                    <button
                      onClick={handleFullReception}
                      disabled={updatingStock || (order.stockUpdated && unmatchedLines.length === 0)}
                      title={order.stockUpdated && unmatchedLines.length === 0 ? 'Stock déjà mis à jour pour cette commande' : undefined}
                      className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg text-sm font-500 hover:bg-emerald-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {updatingStock ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="CheckCircleIcon" size={15} />}
                      Réception totale
                    </button>
                    <button
                      onClick={handlePartialReception}
                      disabled={updatingStock || (order.stockUpdated && unmatchedLines.length === 0)}
                      title={order.stockUpdated && unmatchedLines.length === 0 ? 'Stock déjà mis à jour pour cette commande' : undefined}
                      className="flex items-center gap-2 px-4 py-2 bg-amber-500 text-white rounded-lg text-sm font-500 hover:bg-amber-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {updatingStock ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="ExclamationCircleIcon" size={15} />}
                      Réception partielle (qtés saisies)
                    </button>
                    <button
                      onClick={handleOpenOrderLabels}
                      disabled={orderLabelLoading}
                      className="flex items-center gap-2 px-4 py-2 bg-violet-600 text-white rounded-lg text-sm font-500 hover:bg-violet-700 transition-colors disabled:opacity-60"
                    >
                      {orderLabelLoading
                        ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        : <Icon name="PrinterIcon" size={15} />}
                      🏷️ Imprimer les étiquettes
                      {!orderLabelLoading && lines.length > 0 && (
                        <span className="ml-1 bg-white/20 rounded px-1.5 py-0.5 text-[11px] font-700">
                          {lines.reduce((s, l) => s + l.qtyOrdered, 0)} étiq.
                        </span>
                      )}
                    </button>
                    {order.stockUpdated && (
                      <button
                        onClick={handleVerifyStock}
                        disabled={auditLoading}
                        className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-500 hover:bg-blue-700 transition-colors disabled:opacity-60"
                      >
                        {auditLoading
                          ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          : <Icon name="MagnifyingGlassIcon" size={15} />}
                        Vérifier le stock
                      </button>
                    )}
                    <button
                      onClick={handlePrintReceptionChecklist}
                      className="flex items-center gap-2 px-4 py-2 bg-gray-700 text-white rounded-lg text-sm font-500 hover:bg-gray-900 transition-colors"
                    >
                      <Icon name="PrinterIcon" size={15} />
                      Imprimer le récap
                    </button>
                  </div>

                  {/* Stock audit results */}
                  {auditResult && (
                    <div className="border border-blue-200 rounded-xl overflow-hidden">
                      <div className="bg-blue-50 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2">
                          <Icon name="MagnifyingGlassIcon" size={16} className="text-blue-600" />
                          <p className="text-sm font-700 text-blue-900">
                            Audit stock
                            {auditResult.hasDiscrepancies
                              ? <span className="ml-2 text-red-600">⚠️ Écarts détectés</span>
                              : <span className="ml-2 text-emerald-600">✅ Tout est correct</span>}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 flex-wrap">
                          {auditResult.referenceDate && (
                            <span className="text-xs text-blue-600">Depuis le {new Date(auditResult.referenceDate).toLocaleDateString('fr-FR')}</span>
                          )}
                          {auditResult.hasDiscrepancies && auditResult.lines.some((l: any) => l.discrepancy !== 0 && l.status !== 'no_product') && (
                            <button
                              onClick={handleFixDiscrepancies}
                              disabled={fixingDiscrepancies}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-500 text-white text-xs font-600 rounded-lg hover:bg-orange-600 transition-colors disabled:opacity-50"
                            >
                              {fixingDiscrepancies
                                ? <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                : <Icon name="WrenchScrewdriverIcon" size={13} />}
                              {fixingDiscrepancies ? 'Correction...' : 'Corriger les écarts'}
                            </button>
                          )}
                          <button onClick={() => { setAuditResult(null); setFixResult(null); }} className="text-blue-400 hover:text-blue-600">
                            <Icon name="XMarkIcon" size={16} />
                          </button>
                        </div>
                      </div>
                      {fixResult && (
                        <div className="px-4 py-2.5 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800 font-500">
                          ✅ {fixResult.fixed} produit(s) corrigé(s) — stock mis à jour et enregistré dans le journal.
                          {fixResult.log?.length > 0 && (
                            <span className="ml-2 text-emerald-600">
                              ({fixResult.log.map((l: any) => `${l.name} : ${l.adjustment > 0 ? '+' : ''}${l.adjustment}`).join(', ')})
                            </span>
                          )}
                        </div>
                      )}
                      {!auditResult.referenceDate && (
                        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-700 font-500">
                          ⚠️ Aucune date de réception renseignée — renseignez-la ci-dessus pour un audit précis
                        </div>
                      )}
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-blue-100 bg-white">
                            <th className="text-left px-4 py-2 text-muted-foreground font-600">Produit</th>
                            <th className="text-center px-3 py-2 text-muted-foreground font-600" title="Stock existant AVANT cette commande">Avant</th>
                            <th className="text-center px-3 py-2 text-muted-foreground font-600">Reçu</th>
                            <th className="text-center px-3 py-2 text-muted-foreground font-600">Vendu</th>
                            <th className="text-center px-3 py-2 text-muted-foreground font-600">Ajust.</th>
                            <th className="text-center px-3 py-2 text-muted-foreground font-600 text-blue-700">Attendu</th>
                            <th className="text-center px-3 py-2 text-muted-foreground font-600">Réel</th>
                            <th className="text-center px-3 py-2 text-muted-foreground font-600">Écart</th>
                          </tr>
                        </thead>
                        <tbody>
                          {auditResult.lines.map((line: any) => {
                            const bg = line.status === 'ok' ? '' : line.status === 'over' ? 'bg-red-50' : line.status === 'under' ? 'bg-amber-50' : 'bg-gray-50';
                            return (
                              <tr key={line.lineId} className={`border-b border-border last:border-0 ${bg}`}>
                                <td className="px-4 py-2">
                                  <p className="font-500 text-foreground truncate max-w-[160px]">{line.productName}</p>
                                  <p className="text-[10px] text-muted-foreground font-mono">{line.productRef}</p>
                                </td>
                                <td className="px-3 py-2 text-center text-gray-500">{line.stockBeforeReception ?? '—'}</td>
                                <td className="px-3 py-2 text-center font-600">+{line.qtyReceived}</td>
                                <td className="px-3 py-2 text-center text-red-600">−{line.soldSinceReception}</td>
                                <td className="px-3 py-2 text-center text-blue-600">{line.manualAdjustmentsSince >= 0 ? `+${line.manualAdjustmentsSince}` : line.manualAdjustmentsSince}</td>
                                <td className="px-3 py-2 text-center font-600 text-blue-700">{line.expectedStock}</td>
                                <td className="px-3 py-2 text-center font-700">{line.currentStock}</td>
                                <td className="px-3 py-2 text-center">
                                  {line.status === 'no_product' ? (
                                    <span className="text-gray-400 text-[10px]">Non lié</span>
                                  ) : line.discrepancy === 0 ? (
                                    <span className="text-emerald-600 font-700">✓</span>
                                  ) : (
                                    <span className={`font-700 ${line.discrepancy > 0 ? 'text-red-600' : 'text-amber-600'}`}>
                                      {line.discrepancy > 0 ? `+${line.discrepancy}` : line.discrepancy}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <div className="px-4 py-2 border-t border-blue-100 bg-blue-50/50 text-[10px] text-blue-700">
                        Formule : <strong>Attendu = Avant + Reçu − Vendu + Ajust.</strong>
                        {auditResult.hasDiscrepancies && <span className="ml-3">· Écart <span className="text-red-600 font-700">positif</span> = stock trop élevé · Écart <span className="text-amber-600 font-700">négatif</span> = stock trop bas (vente non comptabilisée)</span>}
                      </div>
                    </div>
                  )}

                </div>
              )}
            </div>
          </div>
        )}

        {/* Costs */}
        {tab === 'costs' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Left: Input form */}
              <div className="bg-white border border-border rounded-xl p-5 shadow-card">
                <h3 className="font-600 text-foreground mb-1 flex items-center gap-2">
                  <Icon name="BanknotesIcon" size={16} className="text-primary" />
                  Saisie des frais réels
                </h3>
                <p className="text-xs text-muted-foreground mb-3">Cochez ✓ pour inclure un frais dans le montant à payer au fournisseur</p>

                {/* Currency toggle for costs */}
                <div className="flex items-center gap-2 mb-3 flex-wrap">
                  <div className="flex rounded-lg border border-border overflow-hidden text-xs font-600">
                    <button
                      onClick={() => { setCostsCurrency('USD'); if (!costsUsdRateStr) fetchCostsUsdRate(); }}
                      className={`px-3 py-1.5 transition-colors ${costsCurrency === 'USD' ? 'bg-amber-500 text-white' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                    >$ USD</button>
                    <button
                      onClick={() => setCostsCurrency('EUR')}
                      className={`px-3 py-1.5 transition-colors ${costsCurrency === 'EUR' ? 'bg-blue-600 text-white' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                    >€ EUR</button>
                  </div>
                  {costsCurrency === 'USD' && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-muted-foreground shrink-0">1 $ =</span>
                      <div className="relative">
                        <input
                          type="number" min="0.0001" step="0.0001"
                          value={costsUsdRateStr}
                          onChange={e => setCostsUsdRateStr(e.target.value)}
                          placeholder="0.0000"
                          className={`w-24 px-2 py-1 pr-5 border rounded-lg text-xs text-right focus:outline-none focus:ring-2 ${costsEffectiveRate ? 'border-emerald-300 bg-emerald-50 text-emerald-800 font-600' : 'border-amber-300 bg-amber-50'}`}
                        />
                        <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">€</span>
                      </div>
                      <button
                        onClick={fetchCostsUsdRate}
                        disabled={fetchingCostsRate}
                        className="text-xs px-2 py-1 bg-amber-50 border border-amber-200 text-amber-700 rounded-lg hover:bg-amber-100 disabled:opacity-50 flex items-center gap-1"
                      >
                        {fetchingCostsRate
                          ? <><span className="w-3 h-3 border-2 border-amber-400 border-t-transparent rounded-full animate-spin inline-block" /> …</>
                          : '🔄 Taux auto'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Column headers */}
                <div className="flex items-center gap-2 mb-2 px-0.5">
                  <div className="w-28 shrink-0" />
                  <div className="w-14 shrink-0" />
                  <div className="flex-1 text-xs text-muted-foreground font-500">Montant {costsCurrency === 'USD' ? '($)' : '(€)'}</div>
                  <div className="w-32 text-xs text-blue-600 font-600 text-center">Inclure fournisseur</div>
                </div>

                <div className="space-y-2">
                  {COST_LINES.map(({ key, label }) => {
                    const mode = costModes[key] || 'eur';
                    const pct = costPcts[key] || 0;
                    const computedEur = order.subtotal * pct / 100;
                    return (
                      <div key={key} className="flex items-center gap-2">
                        <label className="w-28 text-sm text-muted-foreground shrink-0">{label}</label>
                        {/* EUR / % toggle */}
                        <div className="flex border border-border rounded-md overflow-hidden shrink-0 w-14">
                          <button
                            type="button"
                            onClick={() => setCostModes(prev => ({ ...prev, [key]: 'eur' }))}
                            className={`flex-1 py-1 text-[11px] font-700 transition-colors ${mode === 'eur' ? 'bg-primary text-primary-foreground' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                          >EUR</button>
                          <button
                            type="button"
                            onClick={() => setCostModes(prev => ({ ...prev, [key]: 'pct' }))}
                            className={`flex-1 py-1 text-[11px] font-700 transition-colors ${mode === 'pct' ? 'bg-primary text-primary-foreground' : 'bg-white text-muted-foreground hover:bg-muted'}`}
                          >%</button>
                        </div>
                        {mode === 'eur' ? (
                          <div className="flex-1 flex flex-col gap-0.5">
                            <div className="relative">
                              <input
                                type="number" min="0" step="0.01"
                                value={(costs as any)[key]}
                                onChange={(e) => setCosts((prev) => ({ ...prev, [key]: parseFloat(e.target.value) || 0 }))}
                                className={`w-full px-3 py-1.5 pr-8 border rounded-lg text-sm focus:outline-none focus:ring-2 ${costsCurrency === 'USD' ? 'border-amber-300 bg-amber-50 focus:ring-amber-200' : 'border-border focus:ring-primary/20'}`}
                              />
                              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">
                                {costsCurrency === 'USD' ? '$' : '€'}
                              </span>
                            </div>
                            {costsCurrency === 'USD' && costsEffectiveRate && (costs as any)[key] > 0 && (
                              <span className="text-[11px] text-blue-600 font-600 pl-1">
                                = {(((costs as any)[key] || 0) * costsEffectiveRate).toFixed(2)} €
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex-1 flex items-center gap-2">
                            <input
                              type="number" min="0" max="100" step="0.1"
                              value={pct}
                              onChange={(e) => setCostPcts(prev => ({ ...prev, [key]: parseFloat(e.target.value) || 0 }))}
                              className="w-20 px-3 py-1.5 border border-primary/40 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 bg-primary/5"
                            />
                            <span className="text-xs text-muted-foreground whitespace-nowrap">= <strong>{computedEur.toFixed(2)}</strong> {order.currency}</span>
                          </div>
                        )}
                        <div className="w-32 flex items-center justify-center gap-1.5 shrink-0">
                          <input
                            type="checkbox"
                            id={`include_${key}`}
                            checked={(supplierIncludes as any)[key]}
                            onChange={(e) => setSupplierIncludes((prev) => ({ ...prev, [key]: e.target.checked }))}
                            className="w-4 h-4 rounded border-border text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                          <label htmlFor={`include_${key}`} className="text-xs text-blue-600 cursor-pointer select-none">
                            {(supplierIncludes as any)[key] ? 'Inclus' : 'Exclure'}
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Structure fees field */}
                <div className="border-t border-border pt-3 mt-3">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-5 h-5 rounded bg-purple-100 flex items-center justify-center">
                      <Icon name="BuildingOfficeIcon" size={11} className="text-purple-600" />
                    </div>
                    <span className="text-sm font-600 text-foreground">Frais structure (%)</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-600 font-500">Loyer · Salaires · Charges</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="w-36 text-sm text-muted-foreground shrink-0">Structure</label>
                    <input
                      type="number" min="0" max="100" step="0.5"
                      value={structurePct}
                      onChange={(e) => setStructurePct(parseFloat(e.target.value) || 0)}
                      className="flex-1 px-3 py-1.5 border border-purple-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-purple-200 bg-purple-50/30"
                    />
                    <span className="text-xs text-muted-foreground w-10">%</span>
                    <div className="w-32 flex items-center justify-center">
                      <span className="text-[10px] text-purple-500 italic">Jamais fournisseur</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1.5 ml-[156px]">
                    = {structureAmount.toFixed(2)} {order.currency} sur coût import
                  </p>
                </div>

                <div className="mt-4">
                  <label className="block text-sm text-muted-foreground mb-2">Méthode de répartition</label>
                  <select value={costMethod} onChange={(e) => setCostMethod(e.target.value as any)} className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/20">
                    <option value="by_value">Par valeur (défaut)</option>
                    <option value="by_quantity">Par quantité</option>
                    <option value="by_weight">Par poids</option>
                    <option value="by_volume">Par volume</option>
                    <option value="custom">Personnalisée</option>
                  </select>
                </div>
              </div>

              {/* Right: Two separate calculation blocks */}
              <div className="space-y-4">
                {/* Bloc 1 — Paiement fournisseur */}
                <div className="bg-white border-2 border-blue-200 rounded-xl p-5 shadow-card">
                  <div className="flex items-center gap-2 mb-4">
                    <div className="w-7 h-7 rounded-lg bg-blue-100 flex items-center justify-center">
                      <Icon name="CreditCardIcon" size={14} className="text-blue-600" />
                    </div>
                    <div>
                      <h3 className="font-700 text-blue-800 text-sm">Bloc 1 — Paiement fournisseur</h3>
                      <p className="text-[10px] text-blue-500">Ce que je dois payer au fournisseur</p>
                    </div>
                  </div>
                  <div className="space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Montant produits</span>
                      <span className="font-600">{productsCost.toFixed(2)} {order.currency}</span>
                    </div>
                    {COST_LINES.map(({ key, label }) => (supplierIncludes as any)[key] && getEC(key) > 0 ? (
                      <div key={key} className="flex justify-between text-blue-700">
                        <span>+ {label} <span className="text-[10px] bg-blue-50 px-1 rounded">inclus</span></span>
                        <span>{getEC(key).toFixed(2)}</span>
                      </div>
                    ) : null)}
                    <div className="border-t-2 border-blue-200 pt-2 flex justify-between font-700 text-blue-800 text-base">
                      <span>= Montant à payer fournisseur</span>
                      <span>{supplierPaymentAmount.toFixed(2)} {order.currency}</span>
                    </div>
                  </div>
                  <div className="mt-3 pt-3 border-t border-blue-100 space-y-1 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Montant payé</span>
                      <span className="font-500">{amountPaid.toFixed(2)} {order.currency}</span>
                    </div>
                    <div className={`flex justify-between font-700 ${balanceDue > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                      <span>Solde dû fournisseur</span>
                      <span>{balanceDue.toFixed(2)} {order.currency}</span>
                    </div>
                    <div className="pt-1">
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-600 ${paymentStatusColor}`}>{paymentStatusLabel}</span>
                    </div>
                  </div>
                </div>

                {/* Bloc 2 — Rentabilité interne */}
                <div className="bg-white border-2 border-purple-200 rounded-xl p-5 shadow-card">
                  <div className="flex items-center gap-2 mb-4">
                    <div className="w-7 h-7 rounded-lg bg-purple-100 flex items-center justify-center">
                      <Icon name="ChartBarIcon" size={14} className="text-purple-600" />
                    </div>
                    <div>
                      <h3 className="font-700 text-purple-800 text-sm">Bloc 2 — Rentabilité interne</h3>
                      <p className="text-[10px] text-purple-500">Calcul de marge uniquement — pas une dette fournisseur</p>
                    </div>
                  </div>
                  <div className="space-y-1.5 text-sm">
                    <p className="text-[10px] font-600 text-muted-foreground uppercase tracking-wide">Coût import réel</p>
                    <div className="flex justify-between"><span className="text-muted-foreground">Montant produits</span><span>{productsCost.toFixed(2)}</span></div>
                    {COST_LINES.map(({ key, label }) => getEC(key) > 0 ? (
                      <div key={key} className="flex justify-between text-muted-foreground">
                        <span>+ {label}{costModes[key] === 'pct' ? ` (${costPcts[key]}%)` : ''}</span>
                        <span>{getEC(key).toFixed(2)}</span>
                      </div>
                    ) : null)}
                    <div className="border-t border-purple-100 pt-1.5 flex justify-between font-600 text-blue-700">
                      <span>= Coût import réel</span>
                      <span>{importCost.toFixed(2)} {order.currency}</span>
                    </div>
                  </div>
                  {totalQty > 0 && (
                    <div className="mt-2 flex justify-between text-xs text-blue-600">
                      <span>Coût moyen / produit ({totalQty} unités)</span>
                      <span className="font-600">{avgCostPerProduct.toFixed(2)} {order.currency}</span>
                    </div>
                  )}
                  {totalSalePrice > 0 && (
                    <div className="mt-2 space-y-1.5 text-sm">
                      <div className="flex justify-between text-emerald-700 font-600">
                        <span>Marge brute</span><span>{grossMarginPct.toFixed(1)}%</span>
                      </div>
                      {structurePct > 0 && (
                        <div className={`flex justify-between text-xs font-700 ${netMarginPct >= 20 ? 'text-emerald-700' : netMarginPct >= 10 ? 'text-amber-700' : 'text-red-700'}`}>
                          <span>Marge nette est.</span><span>{netMarginPct.toFixed(1)}%</span>
                        </div>
                      )}
                    </div>
                  )}
                  {structurePct > 0 && (
                    <div className="mt-3 px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-500">
                      ℹ️ Frais structure ({structurePct}%) : {structureAmount.toFixed(2)} {order.currency}<br />
                      <span className="text-gray-400">Ces frais sont intégrés dans vos prix de vente — pas un coût fournisseur</span>
                    </div>
                  )}
                </div>

                <button
                  onClick={handleSaveCosts}
                  disabled={savingCosts || updatingStock || (costsCurrency === 'USD' && !costsEffectiveRate)}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-500 hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  {savingCosts || updatingStock ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="CheckIcon" size={15} />}
                  {savingCosts ? 'Enregistrement...' : updatingStock ? 'Mise à jour stock...' : 'Valider les frais'}
                </button>
                {order.stockUpdated ? (
                  <div className="flex items-center gap-3 px-4 py-3 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-800 mt-2">
                    <Icon name="CheckCircleIcon" size={16} className="text-emerald-600 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-600">✅ Stock mis à jour</p>
                      {(order.stockUpdatedAt || order.updatedAt) && (
                        <p className="text-xs text-emerald-600 mt-0.5">
                          le {new Date(order.stockUpdatedAt || order.updatedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-[10px] font-700 uppercase tracking-wide bg-emerald-100 text-emerald-700 px-2 py-1 rounded-full">Verrouillé</span>
                  </div>
                ) : stockUpdateBanner && (
                  <div className="flex items-center gap-3 px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 font-500 text-sm mt-2">
                    <span className="flex-1">{stockUpdateBanner}</span>
                    <button onClick={() => setStockUpdateBanner(null)} className="text-emerald-500 hover:text-emerald-700 shrink-0">
                      <Icon name="XMarkIcon" size={14} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Structure history */}
            {structureHistory.length > 0 && (
              <div className="bg-white border border-border rounded-xl p-5 shadow-card">
                <h3 className="font-600 text-foreground mb-4 flex items-center gap-2">
                  <Icon name="ClockIcon" size={15} className="text-purple-600" />
                  Historique des frais structure
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-3 py-2 text-xs font-600 text-muted-foreground uppercase">Date</th>
                        <th className="text-center px-3 py-2 text-xs font-600 text-muted-foreground uppercase">Ancien %</th>
                        <th className="text-center px-3 py-2 text-xs font-600 text-muted-foreground uppercase">Nouveau %</th>
                        <th className="text-right px-3 py-2 text-xs font-600 text-muted-foreground uppercase">Coût import</th>
                        <th className="text-right px-3 py-2 text-xs font-600 text-muted-foreground uppercase">Coût business</th>
                        <th className="text-left px-3 py-2 text-xs font-600 text-muted-foreground uppercase">Modifié par</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {structureHistory.map((entry, i) => (
                        <tr key={i} className="hover:bg-muted/20">
                          <td className="px-3 py-2 text-xs text-muted-foreground">{new Date(entry.date).toLocaleDateString('fr-FR')} {new Date(entry.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</td>
                          <td className="px-3 py-2 text-center"><span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 text-xs">{entry.oldPct}%</span></td>
                          <td className="px-3 py-2 text-center"><span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 text-xs font-600">{entry.newPct}%</span></td>
                          <td className="px-3 py-2 text-right text-xs">{entry.oldImportCost.toFixed(2)} {order.currency}</td>
                          <td className="px-3 py-2 text-right text-xs font-600 text-primary">{entry.newBusinessCost.toFixed(2)} {order.currency}</td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">{entry.changedBy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Margins */}
        {tab === 'margins' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {[
                { label: 'Coût import réel', value: `${importCost.toFixed(2)} ${order.currency}`, icon: 'ShoppingBagIcon', color: 'text-blue-600 bg-blue-50' },
                { label: 'Marge brute', value: totalSalePrice > 0 ? `${grossMarginPct.toFixed(1)}%` : '—', icon: 'ChartBarIcon', color: 'text-emerald-600 bg-emerald-50' },
                { label: 'Marge nette est.', value: totalSalePrice > 0 ? `${netMarginPct.toFixed(1)}%` : '—', icon: 'CalculatorIcon', color: netMarginPct >= 20 ? 'text-emerald-600 bg-emerald-50' : netMarginPct >= 10 ? 'text-amber-600 bg-amber-50' : 'text-red-600 bg-red-50' },
              ].map((k) => (
                <div key={k.label} className="bg-white border border-border rounded-xl p-4 shadow-card">
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${k.color}`}>
                      <Icon name={k.icon as any} size={18} />
                    </div>
                    <div>
                      <p className="text-lg font-700 text-foreground">{k.value}</p>
                      <p className="text-xs text-muted-foreground">{k.label}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {structurePct > 0 && (
              <div className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-500 flex items-center gap-2">
                <span className="text-base">ℹ️</span>
                <span>Frais structure ({structurePct}%) : <strong>{structureAmount.toFixed(2)} {order.currency}</strong> — intégrés dans vos prix de vente, non comptés dans le coût import</span>
              </div>
            )}

            {/* Bulk update option */}
            <div className="bg-white border border-border rounded-xl p-5 shadow-card">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-indigo-50 flex items-center justify-center shrink-0">
                    <Icon name="ArrowPathIcon" size={18} className="text-indigo-600" />
                  </div>
                  <div>
                    <h3 className="font-600 text-foreground">Mettre à jour tous les produits concernés</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">Recalcule les coûts de revient et marges pour tous les produits de cette commande déjà en stock</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <div
                      onClick={() => setBulkUpdateEnabled(!bulkUpdateEnabled)}
                      className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer ${bulkUpdateEnabled ? 'bg-indigo-600' : 'bg-muted'}`}
                    >
                      <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${bulkUpdateEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
                    </div>
                    <span className="text-sm text-muted-foreground">{bulkUpdateEnabled ? 'Activé' : 'Désactivé'}</span>
                  </label>
                  <button
                    onClick={handleBulkUpdate}
                    disabled={!bulkUpdateEnabled || bulkUpdating || lines.length === 0}
                    className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-600 hover:bg-indigo-700 transition-colors disabled:opacity-40"
                  >
                    {bulkUpdating ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Icon name="ArrowPathIcon" size={14} />
                    )}
                    {bulkUpdating ? 'Mise à jour...' : 'Lancer la mise à jour'}
                  </button>
                </div>
              </div>
              {bulkUpdateDone && (
                <div className="mt-3 flex items-center gap-2 px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-700 font-500">
                  <Icon name="CheckCircleIcon" size={16} />
                  {lines.length} produit{lines.length > 1 ? 's' : ''} mis à jour avec le nouveau coût de revient ({avgCostPerProduct.toFixed(2)} {order.currency}/unité)
                </div>
              )}
            </div>

            {/* Business cost breakdown summary */}
            <div className="bg-white border border-border rounded-xl p-5 shadow-card">
              <h3 className="font-600 text-foreground mb-4 flex items-center gap-2">
                <Icon name="CalculatorIcon" size={15} className="text-primary" />
                Synthèse rentabilité réelle
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                <div className="bg-blue-50 rounded-xl p-4">
                  <p className="text-xs text-blue-600 font-600 uppercase mb-2">Coût achat</p>
                  <p className="text-xl font-700 text-blue-700">{productsCost.toFixed(2)} {order.currency}</p>
                  <p className="text-xs text-blue-500 mt-1">{confirmedSubtotal > 0 ? 'Prix réels facture' : 'Montant estimé'}</p>
                </div>
                <div className="bg-amber-50 rounded-xl p-4">
                  <p className="text-xs text-amber-600 font-600 uppercase mb-2">Coût import réel</p>
                  <p className="text-xl font-700 text-amber-700">{importCost.toFixed(2)} {order.currency}</p>
                  <p className="text-xs text-amber-500 mt-1">Produits + tous frais import</p>
                </div>
                <div className="bg-slate-50 rounded-xl p-4">
                  <p className="text-xs text-slate-600 font-600 uppercase mb-2">Coût moyen / produit</p>
                  <p className="text-xl font-700 text-slate-700">{totalQty > 0 ? avgCostPerProduct.toFixed(2) : '—'} {totalQty > 0 ? order.currency : ''}</p>
                  <p className="text-xs text-slate-500 mt-1">{totalQty} unités commandées</p>
                </div>
                {totalSalePrice > 0 && (
                  <>
                    <div className="bg-emerald-50 rounded-xl p-4">
                      <p className="text-xs text-emerald-600 font-600 uppercase mb-2">Marge brute</p>
                      <p className="text-xl font-700 text-emerald-700">{grossMarginPct.toFixed(1)}%</p>
                      <p className="text-xs text-emerald-500 mt-1">{grossMarginAmt.toFixed(2)} {order.currency}</p>
                    </div>
                    {structurePct > 0 && (
                      <div className={`rounded-xl p-4 ${netMarginPct >= 20 ? 'bg-emerald-50' : netMarginPct >= 10 ? 'bg-amber-50' : 'bg-red-50'}`}>
                        <p className={`text-xs font-600 uppercase mb-2 ${netMarginPct >= 20 ? 'text-emerald-600' : netMarginPct >= 10 ? 'text-amber-600' : 'text-red-600'}`}>Marge nette estimée</p>
                        <p className={`text-xl font-700 ${netMarginPct >= 20 ? 'text-emerald-700' : netMarginPct >= 10 ? 'text-amber-700' : 'text-red-700'}`}>{netMarginPct.toFixed(1)}%</p>
                        <p className={`text-xs mt-1 ${netMarginPct >= 20 ? 'text-emerald-500' : netMarginPct >= 10 ? 'text-amber-500' : 'text-red-500'}`}>Marge brute − overhead</p>
                      </div>
                    )}
                  </>
                )}
              </div>
              {structurePct > 0 && (
                <div className="mt-3 px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-500 flex items-center gap-2">
                  <span className="text-base">ℹ️</span>
                  <span>Frais structure ({structurePct}%) : <strong>{structureAmount.toFixed(2)} {order.currency}</strong> — ces frais sont intégrés dans vos prix de vente et ne sont pas un coût fournisseur</span>
                </div>
              )}
            </div>

            {/* Real net profit on the whole invoice */}
            {totalSalePrice > 0 && (() => {
              const netProfit = totalSalePrice - importCost - structureAmount;
              const netProfitPct = (netProfit / totalSalePrice) * 100;
              const isPositive = netProfit > 0;
              return (
                <div className={`border-2 rounded-xl p-5 shadow-card ${isPositive ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
                  <div className="flex items-start justify-between flex-wrap gap-2 mb-4">
                    <h3 className={`font-600 flex items-center gap-2 ${isPositive ? 'text-emerald-800' : 'text-red-800'}`}>
                      <Icon name="BanknotesIcon" size={15} />
                      Bénéfice net réel — si toute la facture est vendue
                    </h3>
                    {structurePct > 0 && (
                      <span className="text-xs bg-white/70 border border-current/20 px-2.5 py-1 rounded-full text-muted-foreground font-500">
                        CA − coût import − frais structure ({structurePct}%) = bénéfice net
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm mb-4">
                    <div className="bg-white/70 rounded-lg p-3">
                      <p className="text-xs text-muted-foreground mb-1">CA potentiel</p>
                      <p className="font-700 text-foreground">{totalSalePrice.toFixed(2)} {order.currency}</p>
                    </div>
                    <div className="bg-white/70 rounded-lg p-3">
                      <p className="text-xs text-muted-foreground mb-1">− Coût import</p>
                      <p className="font-700 text-foreground">{importCost.toFixed(2)} {order.currency}</p>
                    </div>
                    {structurePct > 0 && (
                      <div className="bg-white/70 rounded-lg p-3">
                        <p className="text-xs text-muted-foreground mb-1">− Structure ({structurePct}%)</p>
                        <p className="font-700 text-foreground">{structureAmount.toFixed(2)} {order.currency}</p>
                      </div>
                    )}
                    <div className={`rounded-lg p-3 ${isPositive ? 'bg-emerald-100' : 'bg-red-100'}`}>
                      <p className={`text-xs font-600 mb-1 ${isPositive ? 'text-emerald-700' : 'text-red-700'}`}>= Bénéfice net</p>
                      <p className={`text-xl font-800 ${isPositive ? 'text-emerald-700' : 'text-red-700'}`}>{netProfit >= 0 ? '+' : ''}{netProfit.toFixed(2)} {order.currency}</p>
                      <p className={`text-xs font-600 mt-0.5 ${isPositive ? 'text-emerald-600' : 'text-red-600'}`}>{netProfitPct.toFixed(1)}% du CA</p>
                    </div>
                  </div>
                  {!isPositive && (
                    <div className="flex items-start gap-2 px-3 py-2.5 bg-red-100 border border-red-200 rounded-lg text-xs text-red-700">
                      <Icon name="ExclamationTriangleIcon" size={14} className="shrink-0 mt-0.5" />
                      <span>Cette commande est <strong>déficitaire</strong> avec les prix de vente actuels. Augmenter les tarifs ou réduire les frais d'import est nécessaire pour être rentable.</span>
                    </div>
                  )}
                  {isPositive && netProfitPct < 15 && (
                    <div className="flex items-start gap-2 px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-700">
                      <Icon name="ExclamationTriangleIcon" size={14} className="shrink-0 mt-0.5" />
                      <span>Marge nette inférieure à 15% — envisagez d'augmenter certains prix de vente pour améliorer la rentabilité.</span>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Per-product analysis with margin alerts and quick price edit */}
            <div className="bg-white border border-border rounded-xl shadow-card overflow-hidden">
              <div className="px-5 py-4 border-b border-border flex items-center justify-between">
                <h3 className="font-600 text-foreground">Analyse par produit</h3>
                {lines.some((l) => {
                  const cu = l.confirmedUnitPrice != null ? l.confirmedUnitPrice : l.unitPrice;
                  const fpu = productsCost > 0 ? totalFees * (cu || 0) / productsCost : (totalQty > 0 ? totalFees / totalQty : 0);
                  const unitCost = (cu || 0) + fpu;
                  return l.salePrice > 0 && ((l.salePrice - unitCost) / l.salePrice) * 100 < 30;
                }) && (
                  <span className="text-xs px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 font-600 border border-amber-200">
                    ⚠️ Produits à surveiller détectés
                  </span>
                )}
              </div>
              {lines.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground text-sm">Aucun produit</div>
              ) : (
                <div className="divide-y divide-border">
                  {lines.sort((a, b) => b.marginRate - a.marginRate).map((line) => {
                    // Real unit cost = confirmed price + proportional share of import fees (by value)
                    const confirmedUnit = line.confirmedUnitPrice != null ? line.confirmedUnitPrice : line.unitPrice;
                    const feesPerUnit = productsCost > 0
                      ? totalFees * (confirmedUnit || 0) / productsCost
                      : (totalQty > 0 ? totalFees / totalQty : 0);
                    const unitCost = (confirmedUnit || 0) + feesPerUnit;
                    const computedMargin = line.salePrice > 0 ? ((line.salePrice - unitCost) / line.salePrice) * 100 : 0;
                    const alert = getMarginAlert(unitCost, line.salePrice);
                    const isEditingThis = editingPriceLineId === line.id;

                    return (
                      <div key={line.id} className={`px-5 py-4 ${alert ? 'bg-red-50/30' : ''}`}>
                        <div className="flex items-start justify-between gap-4 flex-wrap">
                          <div className="flex-1 min-w-0 flex items-center gap-3">
                            <div className="w-10 h-10 rounded-lg overflow-hidden bg-muted flex-shrink-0 border border-border">
                              {line.productImageUrl
                                ? <img src={line.productImageUrl} alt={line.productName} className="w-full h-full object-cover" />
                                : <div className="w-full h-full flex items-center justify-center text-muted-foreground text-lg">📦</div>
                              }
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-500 text-foreground">{line.productName}</p>
                                {alert && (
                                  <span className={`text-xs px-2 py-0.5 rounded-full border font-600 ${alert.color}`}>
                                    {alert.label}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">{line.productRef}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-6 text-sm shrink-0">
                            <div className="text-right">
                              <p className="text-xs text-muted-foreground">Coût réel unit.</p>
                              <p className="font-600 text-foreground">{unitCost.toFixed(2)} {order.currency}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-xs text-muted-foreground">Prix vente</p>
                              {isEditingThis ? (
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={newSellPrice}
                                    onChange={(e) => setNewSellPrice(e.target.value)}
                                    className="w-20 px-2 py-1 border border-primary rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/20"
                                    autoFocus
                                  />
                                  <button
                                    onClick={() => handleSaveQuickPrice(line)}
                                    disabled={savingPrice}
                                    className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors disabled:opacity-50"
                                  >
                                    <Icon name="CheckIcon" size={12} />
                                  </button>
                                  <button
                                    onClick={() => { setEditingPriceLineId(null); setNewSellPrice(''); }}
                                    className="p-1.5 rounded-lg bg-muted text-muted-foreground hover:bg-muted/80 transition-colors"
                                  >
                                    <Icon name="XMarkIcon" size={12} />
                                  </button>
                                </div>
                              ) : (
                                <p className="font-600 text-foreground">{line.salePrice > 0 ? `${line.salePrice.toFixed(2)} ${order.currency}` : '—'}</p>
                              )}
                            </div>
                            <div className="text-right">
                              <p className="text-xs text-muted-foreground">Marge</p>
                              <p className={`font-700 ${computedMargin >= 40 ? 'text-emerald-600' : computedMargin >= 20 ? 'text-amber-600' : 'text-red-600'}`}>
                                {line.salePrice > 0 ? `${computedMargin.toFixed(1)}%` : '—'}
                              </p>
                            </div>
                            {!isEditingThis && (
                              <button
                                onClick={() => handleQuickPriceEdit(line.id, line.salePrice)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-600 hover:opacity-90 transition-opacity whitespace-nowrap ${alert ? 'bg-primary text-primary-foreground' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                              >
                                <Icon name="PencilSquareIcon" size={12} />
                                Modifier tarif
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Margin advisor */}
            {totalSalePrice > 0 && structurePct > 0 && (() => {
              const TARGET = 25; // target net margin %
              const adviceLines = lines
                .map((line) => {
                  if (!line.salePrice || line.salePrice <= 0) return null;
                  const confirmedUnit = line.confirmedUnitPrice != null ? line.confirmedUnitPrice : line.unitPrice;
                  const feesPerUnit = productsCost > 0 ? totalFees * (confirmedUnit || 0) / productsCost : (totalQty > 0 ? totalFees / totalQty : 0);
                  const unitCost = (confirmedUnit || 0) + feesPerUnit;
                  const unitCostWithStructure = unitCost * (1 + structurePct / 100);
                  const currentNetMargin = ((line.salePrice - unitCostWithStructure) / line.salePrice) * 100;
                  const suggestedPrice = Math.ceil(unitCostWithStructure / (1 - TARGET / 100) / 0.5) * 0.5; // round up to nearest 0.50
                  return { line, unitCost, unitCostWithStructure, currentNetMargin, suggestedPrice };
                })
                .filter((x): x is NonNullable<typeof x> => x !== null && x.currentNetMargin < TARGET)
                .sort((a, b) => a.currentNetMargin - b.currentNetMargin);

              if (adviceLines.length === 0) return (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-4 flex items-center gap-3 text-sm text-emerald-700">
                  <Icon name="CheckCircleIcon" size={16} className="shrink-0" />
                  <span>Tous les produits atteignent l'objectif de <strong>{TARGET}% de marge nette</strong> (frais structure inclus). Bonne rentabilité !</span>
                </div>
              );

              return (
                <div className="bg-white border border-amber-200 rounded-xl shadow-card overflow-hidden">
                  <div className="px-5 py-4 border-b border-amber-100 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Icon name="LightBulbIcon" size={15} className="text-amber-600" />
                      <h3 className="font-600 text-foreground">Conseils de marge</h3>
                      <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full font-600">{adviceLines.length} produit{adviceLines.length > 1 ? 's' : ''} sous {TARGET}% net</span>
                    </div>
                    <span className="text-xs text-muted-foreground">Objectif : {TARGET}% marge nette (structure {structurePct}% incluse)</span>
                  </div>
                  <div className="divide-y divide-border">
                    {adviceLines.map(({ line, unitCostWithStructure, currentNetMargin, suggestedPrice }) => {
                      const gap = suggestedPrice - line.salePrice;
                      const isLoss = currentNetMargin < 0;
                      const netProfitActuelUnit = line.salePrice - unitCostWithStructure;
                      const netProfitActuelTotal = netProfitActuelUnit * line.qtyOrdered;
                      const netProfitConseilleUnit = suggestedPrice - unitCostWithStructure;
                      const netProfitConseilleTotal = netProfitConseilleUnit * line.qtyOrdered;
                      return (
                        <div key={line.id} className="px-5 py-4 flex flex-col gap-2">
                          <div className="flex items-start justify-between gap-4 flex-wrap">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-500 text-foreground">{line.productName}</p>
                              <p className="text-xs text-muted-foreground">{line.productRef} · Coût réel + structure : <strong>{unitCostWithStructure.toFixed(2)} {order.currency}</strong></p>
                            </div>
                            <div className="flex items-center gap-4 shrink-0 text-sm">
                              <div className="text-right">
                                <p className="text-xs text-muted-foreground">Marge nette actuelle</p>
                                <p className={`font-700 ${isLoss ? 'text-red-600' : 'text-amber-600'}`}>{currentNetMargin.toFixed(1)}%</p>
                              </div>
                              <div className="text-right">
                                <p className="text-xs text-muted-foreground">Prix actuel</p>
                                <p className="font-600 text-foreground">{line.salePrice.toFixed(2)} {order.currency}</p>
                              </div>
                              <div className="text-right">
                                <p className="text-xs text-muted-foreground">Prix conseillé ({TARGET}%)</p>
                                <p className="font-700 text-emerald-700">{suggestedPrice.toFixed(2)} {order.currency}</p>
                                <p className="text-[10px] text-emerald-600">+{gap.toFixed(2)} {order.currency}</p>
                              </div>
                            </div>
                          </div>
                          {/* Net profit comparison row */}
                          <div className="flex items-center gap-3 flex-wrap pt-1">
                            <span className="text-[10px] text-muted-foreground uppercase font-600 tracking-wide shrink-0">Bénéfice net (après structure) :</span>
                            <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-600 ${isLoss ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                              <span>Actuel :</span>
                              <span>{netProfitActuelUnit >= 0 ? '+' : ''}{netProfitActuelUnit.toFixed(2)} {order.currency}/unité</span>
                              <span className="opacity-60">·</span>
                              <span>{netProfitActuelTotal >= 0 ? '+' : ''}{netProfitActuelTotal.toFixed(2)} {order.currency} × {line.qtyOrdered}</span>
                            </div>
                            <span className="text-muted-foreground text-xs">→</span>
                            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-600 bg-emerald-50 text-emerald-700">
                              <span>Conseillé :</span>
                              <span>+{netProfitConseilleUnit.toFixed(2)} {order.currency}/unité</span>
                              <span className="opacity-60">·</span>
                              <span>+{netProfitConseilleTotal.toFixed(2)} {order.currency} × {line.qtyOrdered}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="px-5 py-3 bg-amber-50/50 border-t border-amber-100 text-xs text-amber-700">
                    💡 Frais de structure ({structurePct}%) inclus dans tous les calculs. Les prix conseillés garantissent {TARGET}% de bénéfice net sur le prix de vente.
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* Payment */}
        {tab === 'payment' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Bloc 1 — Paiement fournisseur */}
            <div className="bg-white border-2 border-blue-200 rounded-xl p-5 shadow-card">
              <div className="flex items-center gap-2 mb-4">
                <div className="w-7 h-7 rounded-lg bg-blue-100 flex items-center justify-center">
                  <Icon name="CreditCardIcon" size={14} className="text-blue-600" />
                </div>
                <div>
                  <h3 className="font-700 text-blue-800">Bloc 1 — Paiement fournisseur</h3>
                  <p className="text-[11px] text-blue-500">Ce que je dois réellement payer au fournisseur</p>
                </div>
              </div>
              <div className="space-y-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Montant produits fournisseur</span>
                  <span className="font-600">{productsCost.toFixed(2)} {order.currency}</span>
                </div>
                {supplierExtraFees > 0 && (
                  <div className="flex justify-between text-blue-700">
                    <span>Frais inclus fournisseur</span>
                    <span className="font-500">{supplierExtraFees.toFixed(2)} {order.currency}</span>
                  </div>
                )}
                <div className="border-t-2 border-blue-200 pt-2 flex justify-between font-700 text-blue-800 text-base">
                  <span>Montant à payer fournisseur</span>
                  <span>{supplierPaymentAmount.toFixed(2)} {order.currency}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Montant payé</span>
                  <span className="font-600 text-emerald-700">{amountPaid.toFixed(2)} {order.currency}</span>
                </div>
                <div className={`flex justify-between font-700 text-base ${balanceDue > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                  <span>Solde dû fournisseur</span>
                  <span>{balanceDue.toFixed(2)} {order.currency}</span>
                </div>
                <div className="flex items-center gap-3 pt-1">
                  <span className="text-muted-foreground text-sm">Mode paiement</span>
                  <span className="font-500">{order.paymentMethod || '—'}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-muted-foreground text-sm">Date paiement</span>
                  <span className="font-500">{order.paymentDate ? new Date(order.paymentDate).toLocaleDateString('fr-FR') : '—'}</span>
                </div>
                <div className="pt-1">
                  <span className={`px-3 py-1 rounded-full text-sm font-600 ${paymentStatusColor}`}>{paymentStatusLabel}</span>
                </div>
              </div>
            </div>

            {/* Right column: register payment + Bloc 2 rentabilité */}
            <div className="space-y-4">
              {/* Register payment form */}
              <div className="bg-white border border-border rounded-xl p-5 shadow-card">
                <h3 className="font-600 text-foreground mb-4">Enregistrer un paiement</h3>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs text-muted-foreground mb-1.5">Montant payé</label>
                    <input
                      type="number" min="0" step="0.01"
                      placeholder={`Sur ${supplierPaymentAmount.toFixed(2)} ${order.currency}`}
                      value={paymentAmount}
                      onChange={(e) => setPaymentAmount(e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    <p className="text-[11px] text-blue-600 mt-1">Montant fournisseur à payer : {supplierPaymentAmount.toFixed(2)} {order.currency}</p>
                  </div>
                  <div>
                    <label className="block text-xs text-muted-foreground mb-1.5">Mode de paiement</label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/20"
                    >
                      <option value="wire_transfer">Virement bancaire</option>
                      <option value="wise">Wise</option>
                      <option value="paypal">PayPal</option>
                      <option value="alibaba">Alibaba Trade Assurance</option>
                      <option value="other">Autre</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-muted-foreground mb-1.5">Date de paiement</label>
                    <input
                      type="date"
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                  <button
                    onClick={handleSavePayment}
                    disabled={savingPayment || !paymentAmount}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-500 hover:bg-primary/90 transition-colors disabled:opacity-50"
                  >
                    <Icon name="CheckIcon" size={15} />
                    {savingPayment ? 'Enregistrement...' : 'Enregistrer le paiement'}
                  </button>
                </div>
              </div>

              {/* Bloc 2 — Rentabilité interne */}
              <div className="bg-white border-2 border-purple-200 rounded-xl p-5 shadow-card">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-7 h-7 rounded-lg bg-purple-100 flex items-center justify-center">
                    <Icon name="ChartBarIcon" size={14} className="text-purple-600" />
                  </div>
                  <div>
                    <h3 className="font-700 text-purple-800">Bloc 2 — Rentabilité interne</h3>
                    <p className="text-[11px] text-purple-500">Calcul de marge uniquement — pas une dette fournisseur</p>
                  </div>
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between font-700 text-blue-800">
                    <span>Coût import réel</span>
                    <span>{importCost.toFixed(2)} {order.currency}</span>
                  </div>
                  {totalSalePrice > 0 && (
                    <>
                      <div className="flex justify-between text-emerald-700 font-600">
                        <span>Marge brute</span><span>{grossMarginPct.toFixed(1)}%</span>
                      </div>
                      {structurePct > 0 && (
                        <div className={`flex justify-between font-700 ${netMarginPct >= 20 ? 'text-emerald-700' : netMarginPct >= 10 ? 'text-amber-700' : 'text-red-700'}`}>
                          <span>Marge nette estimée</span><span>{netMarginPct.toFixed(1)}%</span>
                        </div>
                      )}
                    </>
                  )}
                  {structurePct > 0 && (
                    <div className="mt-2 px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-500">
                      ℹ️ Frais structure ({structurePct}%) : {structureAmount.toFixed(2)} {order.currency} — intégrés dans vos prix de vente
                    </div>
                  )}
                </div>
                <div className="mt-3 pt-3 border-t border-purple-100">
                  <p className="text-[10px] text-purple-400 italic">Le coût import réel sert au calcul de rentabilité. Le solde dû fournisseur se calcule séparément ci-contre.</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* History */}
        {tab === 'history' && (
          <div className="space-y-5">
            <div className="bg-white border border-border rounded-xl shadow-card overflow-hidden">
              <div className="px-5 py-4 border-b border-border">
                <h3 className="font-600 text-foreground">Historique des statuts</h3>
              </div>
              {history.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground text-sm">Aucun historique</div>
              ) : (
                <div className="divide-y divide-border">
                  {history.map((h) => (
                    <div key={h.id} className="px-5 py-4 flex items-start gap-4">
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                        <Icon name="ArrowPathIcon" size={14} className="text-primary" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          {h.oldStatus && (
                            <>
                              <span className={`px-2 py-0.5 rounded-full text-xs font-500 ${STATUS_COLORS[h.oldStatus] || 'bg-gray-100 text-gray-700'}`}>{STATUS_LABELS[h.oldStatus]}</span>
                              <Icon name="ArrowRightIcon" size={12} className="text-muted-foreground" />
                            </>
                          )}
                          <span className={`px-2 py-0.5 rounded-full text-xs font-500 ${STATUS_COLORS[h.newStatus] || 'bg-gray-100 text-gray-700'}`}>{STATUS_LABELS[h.newStatus]}</span>
                        </div>
                        {h.comment && <p className="text-sm text-muted-foreground mt-1">{h.comment}</p>}
                        <p className="text-xs text-muted-foreground mt-1">
                          {h.changedBy} · {new Date(h.changedAt).toLocaleDateString('fr-FR')} à {new Date(h.changedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Cost history per product */}
            {costHistory.length > 0 && (
              <div className="bg-white border border-border rounded-xl shadow-card overflow-hidden">
                <div className="px-5 py-4 border-b border-border flex items-center gap-2">
                  <div className="w-6 h-6 rounded-md bg-emerald-50 flex items-center justify-center">
                    <Icon name="CurrencyEuroIcon" size={13} className="text-emerald-600" />
                  </div>
                  <h3 className="font-600 text-foreground">Historique des coûts produits</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Produit</th>
                        <th className="text-right px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Ancien coût</th>
                        <th className="text-right px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Nouveau coût</th>
                        <th className="text-right px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Ancienne marge</th>
                        <th className="text-right px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Nouvelle marge</th>
                        <th className="text-right px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Ancien PV</th>
                        <th className="text-right px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Nouveau PV</th>
                        <th className="text-left px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Date</th>
                        <th className="text-left px-4 py-3 text-xs font-600 text-muted-foreground uppercase">Modifié par</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {costHistory.map((entry, i) => (
                        <tr key={i} className="hover:bg-muted/20">
                          <td className="px-4 py-3">
                            <p className="font-500 text-foreground text-xs">{entry.productName}</p>
                            <p className="text-[10px] text-muted-foreground font-mono">{entry.productRef}</p>
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-muted-foreground">{entry.oldCost.toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-xs font-600 text-foreground">{entry.newCost.toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-xs">
                            <span className={entry.oldMargin >= 30 ? 'text-emerald-600' : entry.oldMargin >= 15 ? 'text-amber-600' : 'text-red-600'}>
                              {entry.oldMargin.toFixed(1)}%
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right text-xs font-600">
                            <span className={entry.newMargin >= 30 ? 'text-emerald-600' : entry.newMargin >= 15 ? 'text-amber-600' : 'text-red-600'}>
                              {entry.newMargin.toFixed(1)}%
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right text-xs text-muted-foreground">{entry.oldSellPrice.toFixed(2)}</td>
                          <td className="px-4 py-3 text-right text-xs font-600">{entry.newSellPrice.toFixed(2)}</td>
                          <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                            {new Date(entry.date).toLocaleDateString('fr-FR')}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">{entry.changedBy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Structure fees history in history tab */}
            {structureHistory.length > 0 && (
              <div className="bg-white border border-border rounded-xl shadow-card overflow-hidden">
                <div className="px-5 py-4 border-b border-border flex items-center gap-2">
                  <div className="w-6 h-6 rounded-md bg-purple-50 flex items-center justify-center">
                    <Icon name="BuildingOfficeIcon" size={13} className="text-purple-600" />
                  </div>
                  <h3 className="font-600 text-foreground">Historique frais structure</h3>
                </div>
                <div className="divide-y divide-border">
                  {structureHistory.map((entry, i) => (
                    <div key={i} className="px-5 py-4 flex items-start gap-4">
                      <div className="w-8 h-8 rounded-full bg-purple-50 flex items-center justify-center shrink-0 mt-0.5">
                        <Icon name="PercentBadgeIcon" size={14} className="text-purple-600" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-full text-xs font-500 bg-gray-100 text-gray-600">{entry.oldPct}%</span>
                          <Icon name="ArrowRightIcon" size={12} className="text-muted-foreground" />
                          <span className="px-2 py-0.5 rounded-full text-xs font-600 bg-purple-50 text-purple-700">{entry.newPct}%</span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          Coût import : {entry.oldImportCost.toFixed(2)} {order.currency} → Coût business : <span className="font-600 text-foreground">{entry.newBusinessCost.toFixed(2)} {order.currency}</span>
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {entry.changedBy} · {new Date(entry.date).toLocaleDateString('fr-FR')} à {new Date(entry.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Print labels from order — quantities and barcodes pre-loaded */}
      {showOrderLabelModal && orderLabelProducts.length > 0 && (
        <BarcodeLabelModal
          products={orderLabelProducts}
          initialQtys={orderLabelInitialQtys}
          orderRef={order.orderNumber}
          onClose={() => setShowOrderLabelModal(false)}
        />
      )}

      {/* Status change modal */}
      {showStatusModal && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <h3 className="font-700 text-foreground text-lg mb-4">Changer le statut</h3>
            <div className="mb-4">
              <label className="block text-sm text-muted-foreground mb-2">Nouveau statut</label>
              <select
                value={targetStatus || ''}
                onChange={(e) => setTargetStatus(e.target.value as FoOrderStatus)}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="">Sélectionner...</option>
                {STATUS_FLOW.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                <option value="suspended">Suspendue</option>
                <option value="cancelled">Annulée</option>
              </select>
            </div>
            {targetStatus === 'shipped' && (
              <div className="mb-4 bg-cyan-50 border border-cyan-200 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-lg">🚢</span>
                  <p className="text-sm font-600 text-cyan-900">Expédition</p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-cyan-700 font-500 mb-1">Date d'expédition</label>
                    <input
                      type="date"
                      value={new Date().toISOString().slice(0, 10)}
                      disabled
                      className="w-full px-3 py-2 border border-cyan-300 rounded-lg text-sm bg-white/60 text-cyan-800 cursor-not-allowed"
                    />
                    <p className="text-[11px] text-cyan-600 mt-1">Automatique — aujourd'hui</p>
                  </div>
                  <div>
                    <label className="block text-xs text-cyan-700 font-500 mb-1">Livraison prévue</label>
                    <input
                      type="date"
                      value={expectedDeliveryInput}
                      onChange={(e) => setExpectedDeliveryInput(e.target.value)}
                      className="w-full px-3 py-2 border border-cyan-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-cyan-300"
                    />
                    <p className="text-[11px] text-cyan-600 mt-1">Optionnel</p>
                  </div>
                </div>
              </div>
            )}
            <div className="mb-5">
              <label className="block text-sm text-muted-foreground mb-2">Commentaire (optionnel)</label>
              <textarea
                value={statusComment}
                onChange={(e) => setStatusComment(e.target.value)}
                rows={3}
                placeholder="Raison du changement..."
                className="w-full px-3 py-2 border border-border rounded-lg text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div className="flex gap-3">
              <button onClick={() => setShowStatusModal(false)} className="flex-1 px-4 py-2 border border-border rounded-lg text-sm font-500 hover:bg-muted transition-colors">Annuler</button>
              <button onClick={handleStatusChange} disabled={!targetStatus} className="flex-1 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-500 hover:bg-primary/90 transition-colors disabled:opacity-50">Confirmer</button>
            </div>
          </div>
        </div>
      )}
      {/* Restock drawer */}
      {showRestockDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/30" onClick={() => setShowRestockDrawer(false)} />
          <div className="relative w-full max-w-xl bg-white shadow-2xl flex flex-col h-full overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
              <div>
                <h2 className="font-700 text-foreground flex items-center gap-2">
                  <Icon name="ArrowPathIcon" size={18} className="text-amber-600" />
                  Réassort conseillé
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {order?.supplierName} — produits triés par urgence et ventes
                </p>
              </div>
              <button onClick={() => setShowRestockDrawer(false)} className="p-2 rounded-lg hover:bg-muted transition-colors">
                <Icon name="XMarkIcon" size={18} />
              </button>
            </div>

            {/* KPIs temps réel */}
            {!restockLoading && lowStockProducts.length > 0 && (
              <div className="grid grid-cols-3 gap-3 px-5 py-3 border-b border-border shrink-0 bg-muted/30">
                {[
                  { label: 'Rupture', value: lowStockProducts.filter(p => p.currentStock === 0).length, color: 'text-red-600' },
                  { label: 'Stock faible', value: lowStockProducts.filter(p => p.currentStock > 0 && p.currentStock < p.minStock).length, color: 'text-amber-600' },
                  { label: 'Best-sellers', value: lowStockProducts.filter(p => (p.sales90d ?? 0) >= 10).length, color: 'text-emerald-600' },
                ].map(k => (
                  <div key={k.label} className="text-center">
                    <p className={`text-xl font-700 ${k.color}`}>{k.value}</p>
                    <p className="text-[10px] text-muted-foreground">{k.label}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-5">
              {restockLoading ? (
                <div className="flex items-center justify-center py-20">
                  <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              ) : lowStockProducts.length === 0 ? (
                <div className="text-center py-16">
                  <Icon name="CheckCircleIcon" size={40} className="text-emerald-500 mx-auto mb-3" />
                  <p className="font-500 text-foreground">Aucun produit à réapprovisionner</p>
                  <p className="text-sm text-muted-foreground mt-1">Tous les stocks de ce fournisseur sont à niveau.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {lowStockProducts.map((p) => {
                    const isOut = p.currentStock === 0;
                    const isLow = p.currentStock > 0 && p.currentStock < p.minStock;
                    const isAdding = addingToOrderId === p.id;
                    return (
                      <div key={p.id} className={`border rounded-xl p-4 ${isOut ? 'border-red-200 bg-red-50/40' : isLow ? 'border-amber-200 bg-amber-50/30' : 'border-border bg-white'}`}>
                        <div className="flex items-start gap-3 mb-3">
                          <div className="w-10 h-10 rounded-lg bg-muted flex items-center justify-center shrink-0 overflow-hidden border border-border/50">
                            {p.productImageUrl
                              ? <img src={p.productImageUrl} alt={p.productName} className="w-full h-full object-cover" />
                              : <Icon name="PhotoIcon" size={16} className="text-muted-foreground" />
                            }
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-600 text-sm text-foreground leading-snug">{p.productName}</p>
                            {p.productRef && <p className="text-[10px] text-muted-foreground font-mono mt-0.5">{p.productRef}</p>}
                            <div className="flex flex-wrap gap-2 mt-1.5">
                              {isOut && <span className="px-2 py-0.5 rounded-full text-[10px] font-600 bg-red-100 text-red-700">🔴 Rupture</span>}
                              {isLow && <span className="px-2 py-0.5 rounded-full text-[10px] font-600 bg-amber-100 text-amber-700">🟡 Stock faible</span>}
                              <span className="text-[10px] text-muted-foreground">Stock : <strong className={isOut ? 'text-red-600' : isLow ? 'text-amber-600' : 'text-foreground'}>{p.currentStock}</strong>{p.minStock > 0 ? ` / min ${p.minStock}` : ''}</span>
                              <span className="text-[10px] text-muted-foreground">7j: <strong>{p.sales7d ?? 0}</strong></span>
                              <span className="text-[10px] text-muted-foreground">30j: <strong>{p.sales30d ?? 0}</strong></span>
                              <span className="text-[10px] text-amber-700">90j: <strong className={(p.sales90d ?? 0) >= 10 ? 'text-emerald-600' : (p.sales90d ?? 0) >= 3 ? 'text-amber-600' : 'text-muted-foreground'}>{p.sales90d ?? 0}</strong> vendus</span>
                              {p.buyPrice > 0 && <span className="text-[10px] text-muted-foreground">Prix achat : <strong>{p.buyPrice.toFixed(2)} €</strong></span>}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="text-[10px] text-muted-foreground shrink-0">Qté conseillée :</label>
                          <input
                            type="number" min="1"
                            value={restockProdQty[p.id] ?? p.suggestedQty}
                            onChange={(e) => setRestockProdQty(prev => ({ ...prev, [p.id]: parseInt(e.target.value) || 1 }))}
                            className="w-16 px-2 py-1 border border-border rounded-lg text-xs text-center font-700 focus:outline-none focus:ring-2 focus:ring-primary/20"
                          />
                          <button
                            onClick={() => handleAddRestockProductToOrder(p)}
                            disabled={isAdding}
                            className="flex-1 flex items-center justify-center gap-1 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-600 hover:bg-emerald-700 transition-colors disabled:opacity-60"
                          >
                            {isAdding ? <div className="w-3 h-3 border border-white border-t-transparent rounded-full animate-spin" /> : <Icon name="PlusIcon" size={12} />}
                            Ajouter à la commande
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
