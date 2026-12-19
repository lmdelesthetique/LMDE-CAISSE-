'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useClientAuth } from '@/contexts/ClientAuthContext';

// ─── Types ────────────────────────────────────────────────────────────────────

type OrderStatus = 'open' | 'confirmed' | 'preparing' | 'shipped' | 'auto' | 'en_livraison' | 'cancelled';

interface OrderItem {
  id: string;
  product_id: string | null;
  color_variant: string | null;
  quantity: number;
  unit_buy_price: number;
  unit_sell_price: number;
  total_sell_price: number;
  is_surplus?: boolean;
  product?: { id: string; name: string; image_url: string | null; sell_price_ttc: number; description: string | null } | null;
}

interface SubscriptionOrder {
  id: string;
  order_month: string;
  status: OrderStatus;
  total_products_cost: number | null;
  total_sell_price: number | null;
  benefit_amount: number | null;
  shipping_cost: number | null;
  deadline_date: string | null;
  statut_livraison: string | null;
  shipping_mode: 'delivery' | 'pickup';
  delivery_destination: string | null;
  delivery_address: string | null;
  delivery_payment_sent: boolean;
  created_at?: string | null;
}

interface PortalProduct {
  id: string;
  name: string;
  image_url: string | null;
  sell_price_ttc: number;
  buy_price: number | null;
  description: string | null;
  category: string | null;
  stock: number;
  product_status: string;
  has_color_variants?: boolean;
}

interface ColorVariant {
  id: string;
  color_name: string;
  color_hex: string;
  quantity: number;
}

interface VisibleCategory {
  id: string;
  name: string;
  color: string;
  icon: string;
}

interface SubscriptionPlan {
  id: string;
  name: string;
  price: number;
  quota_amount: number;
  shipping_cost: number;
  shipping_free: boolean;
  description: string | null;
}

type Tab = 'commande' | 'catalogue' | 'abonnement' | 'historique' | 'messages' | 'faq';

interface ClientNotification {
  id: string;
  created_at: string;
  title: string;
  message: string;
  type: string;
  is_read: boolean;
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}

const STATUS_LABEL: Record<string, string> = {
  open: 'En cours', confirmed: 'Confirmée', preparing: 'Préparation', shipped: 'Expédiée', auto: 'Générée auto', en_livraison: '🚚 En livraison', cancelled: '❌ Annulée',
  remis_client: '✓ Récupérée', retrait_magasin: '🏪 Dispo magasin',
};
const STATUS_COLOR: Record<string, string> = {
  open: 'bg-amber-50 text-amber-700 border-amber-200',
  confirmed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  preparing: 'bg-blue-50 text-blue-700 border-blue-200',
  shipped: 'bg-purple-50 text-purple-700 border-purple-200',
  en_livraison: 'bg-pink-50 text-pink-700 border-pink-200',
  cancelled: 'bg-red-50 text-red-600 border-red-200',
  auto: 'bg-gray-50 text-gray-600 border-gray-200',
  remis_client: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  retrait_magasin: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};
function orderDisplayKey(status: OrderStatus, statut_livraison: string | null): string {
  if (statut_livraison === 'remis_client') return 'remis_client';
  if (statut_livraison === 'en_livraison') return 'en_livraison';
  if (statut_livraison === 'retrait_magasin') return 'retrait_magasin';
  return status;
}

const WA_LINK = 'https://wa.me/message/QBWQFIG2EHXCI1';
const STRIPE_DELIVERY_LINK = 'https://buy.stripe.com/00wfZi5R16Xt4IGeK37IY09';
const PENDING_STRIPE_LINKS: Record<string, string> = {
  starter: 'https://buy.stripe.com/14A4gAdjtgy3cb89pJ7IY06',
  pro: 'https://buy.stripe.com/aFa28sdjt95B2Ay45p7IY08',
  elite: 'https://buy.stripe.com/6oUdRaa7h3Lh8YWeK37IY07',
};

// ─── Invoice PDF generator ────────────────────────────────────────────────────

function generateInvoiceHTML(
  order: SubscriptionOrder,
  items: OrderItem[],
  clientName: string,
  planName: string,
  planPrice: number,
  subscriptionId: string,
): string {
  const yearMonth = order.order_month.replace('-', '');
  const invoiceNum = `BOX-${yearMonth}-${subscriptionId.slice(0, 6).toUpperCase()}`;
  const monthLabel = new Date(order.order_month + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const today = new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
  const totalProducts = order.total_sell_price ?? items.reduce((s, i) => s + i.total_sell_price, 0);
  const shippingCost = order.shipping_cost ?? 0;
  const benefit = order.benefit_amount ?? 0;
  const fmt = (n: number) => n.toFixed(2).replace('.', ',') + ' €';

  const rows = items.map(item => `
    <tr>
      <td>${(item.product?.name ?? 'Produit') + (item.color_variant ? ` <span class="variant">(${item.color_variant})</span>` : '')}</td>
      <td class="center">${item.quantity}</td>
      <td class="right">${fmt(item.unit_sell_price)}</td>
      <td class="right bold">${fmt(item.total_sell_price)}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<title>Facture Box Beauté — ${invoiceNum}</title>
<style>
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; color: #111; background: #fff; padding: 40px; max-width: 700px; margin: 0 auto; }
.header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 32px; padding-bottom: 20px; border-bottom: 3px solid #f43f5e; }
.brand { font-size: 22px; font-weight: 900; color: #f43f5e; line-height: 1.2; }
.brand small { display: block; font-size: 11px; font-weight: 400; color: #9ca3af; margin-top: 2px; }
.invoice-meta { text-align: right; }
.invoice-meta .num { font-size: 15px; font-weight: 800; color: #111; }
.invoice-meta p { font-size: 11px; color: #6b7280; margin-top: 2px; }
.client-box { background: #fdf2f8; border: 1px solid #fce7f3; border-radius: 10px; padding: 16px 20px; margin-bottom: 28px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.client-box .label { font-size: 10px; font-weight: 600; text-transform: uppercase; color: #9ca3af; letter-spacing: 0.05em; }
.client-box .value { font-size: 14px; font-weight: 700; color: #111; }
.client-box .value.accent { color: #f43f5e; }
table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
thead tr { background: #f43f5e; color: white; }
thead th { padding: 10px 12px; text-align: left; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
tbody tr { border-bottom: 1px solid #f3f4f6; }
tbody tr:hover { background: #fafafa; }
td { padding: 10px 12px; font-size: 12.5px; }
td.center { text-align: center; }
td.right { text-align: right; }
td.bold { font-weight: 700; }
.variant { font-size: 10px; color: #6b7280; font-weight: 400; }
.summary { margin-left: auto; width: 300px; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden; margin-bottom: 28px; }
.summary-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 16px; font-size: 13px; border-bottom: 1px solid #f3f4f6; }
.summary-row:last-child { border-bottom: none; }
.summary-row.total { background: #f43f5e; color: white; font-weight: 800; font-size: 14px; }
.summary-row.saving { background: #fef3c7; color: #92400e; font-weight: 700; }
.summary-row.saving .s-label::before { content: '💰 '; }
.footer { text-align: center; color: #9ca3af; font-size: 11px; padding-top: 20px; border-top: 1px solid #f3f4f6; line-height: 1.8; }
.footer strong { color: #f43f5e; }
@media print { body { padding: 20px; } @page { margin: 15mm; size: A4; } }
</style>
</head>
<body>

<div class="header">
  <div class="brand">
    ✨ Le Monde de l'Esthétique
    <small>Box Beauté Mensuelle</small>
  </div>
  <div class="invoice-meta">
    <div class="num">FACTURE ${invoiceNum}</div>
    <p>Générée le ${today}</p>
    <p>Mois de livraison : ${monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)}</p>
  </div>
</div>

<div class="client-box">
  <div>
    <div class="label">Abonnée</div>
    <div class="value">${clientName}</div>
  </div>
  <div>
    <div class="label">Formule</div>
    <div class="value accent">${planName}</div>
  </div>
  <div>
    <div class="label">Forfait mensuel</div>
    <div class="value">${fmt(planPrice)}</div>
  </div>
  <div>
    <div class="label">Réf. abonnement</div>
    <div class="value" style="font-size:11px;font-weight:500;color:#6b7280">${subscriptionId.slice(0, 8).toUpperCase()}</div>
  </div>
</div>

<table>
  <thead>
    <tr>
      <th>Produit</th>
      <th class="center">Qté</th>
      <th class="right">Prix unit.</th>
      <th class="right">Total</th>
    </tr>
  </thead>
  <tbody>
    ${rows || '<tr><td colspan="4" style="text-align:center;color:#9ca3af;padding:20px">Aucun produit enregistré</td></tr>'}
  </tbody>
</table>

<div class="summary">
  <div class="summary-row">
    <span>Valeur catalogue produits</span>
    <span>${fmt(totalProducts)}</span>
  </div>
  <div class="summary-row">
    <span>Frais de livraison</span>
    <span>${shippingCost > 0 ? fmt(shippingCost) : '<span style="color:#16a34a;font-weight:700">Offerts ✓</span>'}</span>
  </div>
  <div class="summary-row total">
    <span>Forfait mensuel payé</span>
    <span>${fmt(planPrice)}</span>
  </div>
  ${benefit > 0 ? `<div class="summary-row saving"><span class="s-label">Économie réalisée</span><span>${fmt(benefit)}</span></div>` : ''}
</div>

<div class="footer">
  <p>Merci de votre fidélité ! 💖</p>
  <p><strong>Le Monde de l'Esthétique</strong> · lmdecaisse.com</p>
  <p style="margin-top:6px">Ce document est votre justificatif d'abonnement mensuel Box Beauté.</p>
</div>

<script>window.addEventListener('load', function() { setTimeout(function() { window.print(); }, 300); });</script>
</body>
</html>`;
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ClientDashboardPage() {
  const router = useRouter();
  const { clientUser, loading: authLoading, signOut } = useClientAuth();

  const [tab, setTab] = useState<Tab>('commande');
  const [selectedCategory, setSelectedCategory] = useState<VisibleCategory | null>(null);

  // Order state
  const [currentOrder, setCurrentOrder] = useState<SubscriptionOrder | null>(null);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [loadingOrder, setLoadingOrder] = useState(true);
  const [confirming, setConfirming] = useState(false);

  // Catalog state
  const [products, setProducts] = useState<PortalProduct[]>([]);
  const [visibleCategories, setVisibleCategories] = useState<VisibleCategory[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Plan / shipping from DB (never cached value)
  const [planData, setPlanData] = useState<SubscriptionPlan | null>(null);
  const [allPlans, setAllPlans] = useState<SubscriptionPlan[]>([]);

  // Past orders
  const [pastOrders, setPastOrders] = useState<SubscriptionOrder[]>([]);
  const [pastOrderItems, setPastOrderItems] = useState<Record<string, OrderItem[]>>({});
  const [expandedPastOrder, setExpandedPastOrder] = useState<string | null>(null);
  const [reordering, setReordering] = useState<string | null>(null);

  // Next billing date (refreshed from DB)
  const [nextBillingDate, setNextBillingDate] = useState<string | null>(null);

  // Subscription status — default 'active' (optimistic) so buttons aren't permanently disabled if API is slow or fails
  const [subscriptionStatus, setSubscriptionStatus] = useState<string>('active');
  const [clientEmail, setClientEmail] = useState<string>('');

  // App review
  const [review, setReview] = useState<{ rating: number; comment: string | null } | null>(null);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewHover, setReviewHover] = useState(0);
  const [submittingReview, setSubmittingReview] = useState(false);

  // Toast
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // Notifications
  const [notifications, setNotifications] = useState<ClientNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadingNotifs, setLoadingNotifs] = useState(false);

  // Push notifications
  const [pushStatus, setPushStatus] = useState<'default' | 'granted' | 'denied' | 'unsupported'>('default');
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Upgrade modal
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [upgradeTarget, setUpgradeTarget] = useState('');

  // Product detail modal
  const [detailProduct, setDetailProduct] = useState<PortalProduct | null>(null);

  // Surplus payment
  const [pendingSurplus, setPendingSurplus] = useState<{ product: PortalProduct; colorVariant: string | null } | null>(null);
  const [surplusLoading, setSurplusLoading] = useState(false);
  const [surplusSuccess, setSurplusSuccess] = useState(false);

  // Variant picker
  const [variantPickerProduct, setVariantPickerProduct] = useState<PortalProduct | null>(null);
  const [variantPickerVariants, setVariantPickerVariants] = useState<ColorVariant[]>([]);
  const [variantPickerLoading, setVariantPickerLoading] = useState(false);

  // Session headers sent with every API call — verified server-side against stored session_token
  const sessionHeaders = useCallback((): Record<string, string> => ({
    'Content-Type': 'application/json',
    'x-subscription-id': clientUser?.subscriptionId ?? '',
    'x-session-token': clientUser?.sessionToken ?? '',
  }), [clientUser?.subscriptionId, clientUser?.sessionToken]);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, type });
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  // ─── Notifications ────────────────────────────────────────────────────────────

  const loadNotifications = useCallback(async (markRead = false) => {
    if (!clientUser) return;
    setLoadingNotifs(true);
    try {
      const res = await fetch(`/api/client-portal/notifications?clientId=${clientUser.clientId}${markRead ? '' : '&countOnly=true'}`, { headers: sessionHeaders() });
      if (!res.ok) return;
      const json = await res.json();
      if (markRead) {
        setNotifications(json.notifications ?? []);
        setUnreadCount(0);
      } else {
        setUnreadCount(json.unreadCount ?? 0);
      }
    } catch { /* réseau indisponible */ } finally { setLoadingNotifs(false); }
  }, [clientUser]);

  useEffect(() => { if (clientUser) loadNotifications(false); }, [clientUser, loadNotifications]);

  useEffect(() => {
    if (tab === 'messages') loadNotifications(true);
  }, [tab, loadNotifications]);

  // ── Charger l'avis existant ────────────────────────────────────────────────
  useEffect(() => {
    if (!clientUser) return;
    fetch(`/api/client-portal/review?subscriptionId=${encodeURIComponent(clientUser.subscriptionId)}`, { headers: sessionHeaders() })
      .then((r) => r.json())
      .then((j) => {
        if (j.review) {
          setReview(j.review);
          setReviewRating(j.review.rating);
          setReviewComment(j.review.comment ?? '');
        }
      })
      .catch(() => {});
  }, [clientUser]);

  // ─── Push notifications ────────────────────────────────────────────────────────

  useEffect(() => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setPushStatus('unsupported'); return;
    }
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    setPushStatus(Notification.permission as 'default' | 'granted' | 'denied');
  }, []);

  useEffect(() => {
    if (!clientUser || pushStatus !== 'granted') return;
    (async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await fetch('/api/client-portal/push-subscribe', {
            method: 'POST',
            headers: sessionHeaders(),
            body: JSON.stringify({ ...sub.toJSON(), clientId: clientUser.clientId, subscriptionId: clientUser.subscriptionId }),
          });
        }
      } catch {}
    })();
  }, [clientUser, pushStatus]);

  const subscribeToPush = async () => {
    if (!clientUser) return;
    try {
      const permission = await Notification.requestPermission();
      setPushStatus(permission as 'default' | 'granted' | 'denied');
      if (permission !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
      });
      await fetch('/api/client-portal/push-subscribe', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({ ...sub.toJSON(), clientId: clientUser.clientId, subscriptionId: clientUser.subscriptionId }),
      });
    } catch {}
  };

  const currentMonth = new Date().toISOString().slice(0, 7);
  const today = new Date();
  const deadlineDay = 28;
  // Use the active order's month for deadline display — may be next month if current is already delivered
  const activeOrderMonth = currentOrder?.order_month ?? currentMonth;
  const [_adY, _adM] = activeOrderMonth.split('-').map(Number);
  const activeDeadline = new Date(_adY, _adM - 1, deadlineDay);
  const deadlineDate = activeDeadline;
  const isPastDeadline = today > activeDeadline;
  const daysLeft = isPastDeadline ? 0 : Math.max(0, Math.ceil((activeDeadline.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)));

  const quotaAmount = planData?.quota_amount ?? clientUser?.quotaAmount ?? 0;
  const rawQuotaUsed = orderItems.reduce((s, i) => s + i.unit_sell_price * i.quantity, 0);
  // Cap at quotaAmount so surplus items don't make quotaRemaining negative
  const quotaUsed = quotaAmount > 0 ? Math.min(rawQuotaUsed, quotaAmount) : rawQuotaUsed;
  const quotaRemaining = quotaAmount - quotaUsed;
  const shippingFree = planData?.shipping_free ?? clientUser?.shippingFree ?? false;
  const shippingCost = planData?.shipping_cost ?? clientUser?.shippingCost ?? 0;
  const launchOffer = clientUser?.launchOffer ?? false;
  const shippingMode = (currentOrder?.shipping_mode ?? 'delivery') as 'delivery' | 'pickup';
  // Effective shipping: free if plan includes it, if launch offer, or if client picks up in store
  const effectiveShippingCost = (shippingFree || launchOffer || shippingMode === 'pickup') ? 0 : shippingCost;

  const pendingStripeLink = useMemo(() => {
    const name = (clientUser?.planName ?? '').toLowerCase();
    const key = Object.keys(PENDING_STRIPE_LINKS).find(k => name.includes(k)) ?? 'pro';
    const base = PENDING_STRIPE_LINKS[key];
    return clientEmail ? `${base}?prefilled_email=${encodeURIComponent(clientEmail)}` : base;
  }, [clientUser?.planName, clientEmail]);

  // ── Auth redirect ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!authLoading && !clientUser) router.replace('/client-portal/login');
  }, [authLoading, clientUser, router]);

  // ── Surplus success / cancel feedback ─────────────────────────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const surplus = params.get('surplus');
    if (surplus === 'success') {
      showToast('✅ Paiement reçu ! Votre produit a été ajouté à votre box.', 'success');
      window.history.replaceState({}, '', window.location.pathname);
      setSurplusSuccess(true);
    } else if (surplus === 'cancelled') {
      showToast('Paiement annulé.', 'error');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [showToast]);

  // ── Load plan data + refresh subscription from DB (anti-stale-session) ──────
  useEffect(() => {
    if (!clientUser) return;

    // Refresh subscription row to get fresh plan_name/quota/billing_date
    fetch(`/api/client-portal/subscription-data?subscriptionId=${encodeURIComponent(clientUser.subscriptionId)}`, {
      headers: { 'x-session-token': clientUser.sessionToken ?? '' },
    })
      .then((r) => {
        if (r.status === 401) {
          // Session expirée — forcer reconnexion
          localStorage.removeItem('client_portal_session');
          router.replace('/client-portal/login');
          return null;
        }
        return r.ok ? r.json() : null;
      })
      .then((data) => {
        if (!data) return;
        const plan = Array.isArray(data.plan) ? data.plan[0] : data.plan;
        if (plan) setPlanData(plan as SubscriptionPlan);
        if (data.next_billing_date) setNextBillingDate(data.next_billing_date);
        if (data.status) setSubscriptionStatus(data.status);
        if (data.payment_email) setClientEmail(data.payment_email);
      });

    // Also load all plans for upgrade modal
    fetch('/api/subscription-plans')
      .then((r) => r.ok ? r.json() : [])
      .then((data: any[]) => { if (Array.isArray(data)) setAllPlans(data as SubscriptionPlan[]); });
  }, [clientUser]);

  // ── Load current month order + items ──────────────────────────────────────
  const loadCurrentOrder = useCallback(async () => {
    if (!clientUser) return;
    setLoadingOrder(true);

    let order: SubscriptionOrder | null = null;
    const calPastDeadline = new Date().getDate() > deadlineDay;

    // Check current calendar month first — if box already delivered, advance to next month
    let targetMonth = currentMonth;
    const checkRes = await fetch(
      `/api/client-portal/subscription-order?subscriptionId=${encodeURIComponent(clientUser.subscriptionId)}&month=${encodeURIComponent(currentMonth)}`,
      { headers: sessionHeaders() }
    );
    if (checkRes.ok) {
      const { order: existing } = await checkRes.json();
      if (existing && (['shipped', 'en_livraison'].includes(existing.status) || existing.statut_livraison === 'remis_client')) {
        const [y, m] = currentMonth.split('-').map(Number);
        targetMonth = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
      } else {
        order = existing;
      }
    }

    if (!order) {
      if (!calPastDeadline) {
        const [ty, tm] = targetMonth.split('-').map(Number);
        const targetDeadline = new Date(ty, tm - 1, deadlineDay).toISOString().slice(0, 10);
        const planShippingCost = planData?.shipping_cost ?? clientUser.shippingCost ?? 0;
        const res = await fetch('/api/client-portal/subscription-order', {
          method: 'POST',
          headers: sessionHeaders(),
          body: JSON.stringify({
            subscriptionId: clientUser.subscriptionId,
            month: targetMonth,
            shippingCost: planShippingCost,
            deadlineDate: targetDeadline,
          }),
        });
        if (res.ok) { const json = await res.json(); order = json.order ?? null; }
      } else {
        const res = await fetch(
          `/api/client-portal/subscription-order?subscriptionId=${encodeURIComponent(clientUser.subscriptionId)}&month=${encodeURIComponent(targetMonth)}`,
          { headers: sessionHeaders() }
        );
        if (res.ok) { const json = await res.json(); order = json.order ?? null; }
      }
    }

    setCurrentOrder(order);

    if (order) {
      const itemsRes = await fetch(`/api/client-portal/items?orderId=${encodeURIComponent(order.id)}`, { headers: sessionHeaders() });
      setOrderItems(itemsRes.ok ? await itemsRes.json() : []);
    }
    setLoadingOrder(false);
  // planData intentionally excluded from deps — it's used only for shippingCost and would cause a double-call on load
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientUser, currentMonth]);

  useEffect(() => {
    if (clientUser) loadCurrentOrder();
  }, [clientUser, loadCurrentOrder]);

  // Reload order after surplus success — poll multiple times because Stripe webhook can take up to 10s
  useEffect(() => {
    if (!surplusSuccess || !clientUser) return;
    const timers = [
      setTimeout(() => loadCurrentOrder(), 1500),
      setTimeout(() => loadCurrentOrder(), 4000),
      setTimeout(() => loadCurrentOrder(), 8000),
      setTimeout(() => { loadCurrentOrder(); setSurplusSuccess(false); }, 13000),
    ];
    return () => timers.forEach(clearTimeout);
  }, [surplusSuccess, clientUser, loadCurrentOrder]);

  // ── Load past orders + items ───────────────────────────────────────────────
  useEffect(() => {
    if (!clientUser) return;
    fetch(`/api/client-portal/past-orders?subscriptionId=${encodeURIComponent(clientUser.subscriptionId)}`, {
      headers: { 'Content-Type': 'application/json', 'x-subscription-id': clientUser.subscriptionId, 'x-session-token': clientUser.sessionToken ?? '' },
    })
      .then((r) => r.ok ? r.json() : { orders: [], items: {} })
      .then(({ orders, items }) => {
        setPastOrders(orders ?? []);
        setPastOrderItems(items ?? {});
      });
  }, [clientUser]);

  // ── Load products + categories ─────────────────────────────────────────────
  const loadProducts = useCallback(async () => {
    if (!clientUser) return;
    setLoadingProducts(true);
    try {
      const res = await fetch('/api/client-portal/catalog');
      if (res.ok) {
        const json = await res.json();
        setVisibleCategories(json.categories ?? []);
        setProducts(json.products ?? []);
      }
    } catch { /* réseau indisponible */ } finally {
      setLoadingProducts(false);
    }
  }, [clientUser]);

  useEffect(() => {
    if (tab === 'catalogue' && products.length === 0) loadProducts();
  }, [tab, products.length, loadProducts]);

  // ── Real-time sync — all product + category changes ──────────────────────
  // Use refs so handlers always have the latest values without recreating the subscription.
  const loadProductsRef = useRef(loadProducts);
  useEffect(() => { loadProductsRef.current = loadProducts; }, [loadProducts]);
  const visibleCatNamesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    visibleCatNamesRef.current = new Set(visibleCategories.map((c) => c.name));
  }, [visibleCategories]);

  useEffect(() => {
    if (!clientUser || tab !== 'catalogue') return;
    const supabase = createClient();
    const channel = supabase
      .channel('portal-full-sync')
      // Product updates
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'products' }, (payload: any) => {
        const n = payload.new;
        const o = payload.old ?? {};
        // Structural changes (visibility-affecting) → full reload
        if (n.product_status !== o.product_status || n.category !== o.category) {
          loadProductsRef.current();
          return;
        }
        // Fine-grained field update (stock, price, name, image, description)
        setProducts((prev) =>
          prev.map((p) =>
            p.id === n.id
              ? { ...p, stock: n.stock, sell_price_ttc: n.sell_price_ttc, product_status: n.product_status, name: n.name, image_url: n.image_url, description: n.description }
              : p
          )
        );
      })
      // New product added → reload if in a visible category
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'products' }, (payload: any) => {
        if (visibleCatNamesRef.current.has(payload.new.category ?? '')) {
          loadProductsRef.current();
        }
      })
      // Product deleted → remove from list
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'products' }, (payload: any) => {
        setProducts((prev) => prev.filter((p) => p.id !== (payload.old?.id ?? '')));
      })
      // Category visibility toggled → reload categories + products
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'categories' }, () => {
        loadProductsRef.current();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [clientUser, tab]);

  // ── Handle add click — open variant picker if needed ──────────────────────
  const handleAddProductClick = useCallback(async (product: PortalProduct) => {
    if (!product.has_color_variants) {
      return; // will call addProduct directly via onAdd prop
    }
    setVariantPickerLoading(true);
    setVariantPickerProduct(product);
    const res = await fetch(`/api/client-portal/product-variants?productId=${product.id}`);
    setVariantPickerVariants(res.ok ? await res.json() : []);
    setVariantPickerLoading(false);
  }, []);

  // ── Add product ────────────────────────────────────────────────────────────
  const addProduct = useCallback(async (product: PortalProduct, colorVariant?: string) => {
    if (!clientUser) return;

    if (isPastDeadline) { showToast('Date limite dépassée (après le 28).', 'error'); return; }

    // Block out-of-stock products
    if (product.stock <= 0) { showToast('Ce produit est en rupture de stock.', 'error'); return; }

    if (currentOrder !== null && !['open', 'confirmed', 'preparing'].includes(currentOrder.status)) {
      if (currentOrder.status === 'cancelled') {
        showToast('Votre commande a été annulée. Allez dans l\'onglet Ma Box pour la rouvrir.', 'error');
      } else {
        showToast('Votre box est déjà expédiée, impossible d\'ajouter des produits.', 'error');
      }
      return;
    }

    if (product.sell_price_ttc > quotaRemaining) {
      setPendingSurplus({ product, colorVariant: colorVariant ?? null });
      return;
    }

    let orderId = currentOrder?.id;

    // Create order if not yet created this month
    if (!orderId) {
      const res = await fetch('/api/client-portal/subscription-order', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          subscriptionId: clientUser.subscriptionId,
          month: currentMonth,
          shippingCost: shippingCost,
          deadlineDate: new Date(new Date().getFullYear(), new Date().getMonth(), 28).toISOString().slice(0, 10),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.order) {
        showToast(`Erreur création commande: ${json.error ?? 'inconnue'}.`, 'error');
        return;
      }
      setCurrentOrder(json.order);
      orderId = json.order.id;
    }

    // Add or increment via API route (validated server-side)
    const existing = orderItems.find((i) => i.product_id === product.id && (i.color_variant ?? null) === (colorVariant ?? null));
    const res = await fetch('/api/client-portal/items', {
      method: 'POST',
      headers: sessionHeaders(),
      body: JSON.stringify({
        orderId,
        productId: product.id,
        quantity: 1,
        unitBuyPrice: product.buy_price ?? 0,
        unitSellPrice: product.sell_price_ttc,
        colorVariant: colorVariant ?? null,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.item) {
      showToast(`Erreur ajout: ${json.error ?? 'inconnue'}.`, 'error');
      return;
    }
    if (existing) {
      setOrderItems((prev) => prev.map((i) => i.id === existing.id ? json.item : i));
    } else {
      setOrderItems((prev) => [...prev, json.item]);
    }
    showToast('✓ Produit ajouté');
  }, [clientUser, currentOrder, orderItems, quotaRemaining, quotaAmount, isPastDeadline, currentMonth, shippingFree, shippingCost, sessionHeaders]);

  // ── Surplus payment ────────────────────────────────────────────────────────
  const handleConfirmSurplus = useCallback(async () => {
    if (!pendingSurplus || !clientUser) return;
    setSurplusLoading(true);
    try {
      // Create order if needed
      let orderId = currentOrder?.id;
      if (!orderId) {
        const res = await fetch('/api/client-portal/subscription-order', {
          method: 'POST',
          headers: sessionHeaders(),
          body: JSON.stringify({
            subscriptionId: clientUser.subscriptionId,
            month: currentMonth,
            shippingCost,
            deadlineDate: new Date(new Date().getFullYear(), new Date().getMonth(), 28).toISOString().slice(0, 10),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.order) throw new Error(json.error ?? 'Erreur création commande');
        setCurrentOrder(json.order);
        orderId = json.order.id;
      }

      const { product, colorVariant } = pendingSurplus;
      const surplusAmount = Math.max(0.5, product.sell_price_ttc - Math.max(0, quotaRemaining));

      const res = await fetch('/api/stripe/create-surplus-session', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          orderId,
          productId: product.id,
          productName: product.name,
          colorVariant: colorVariant ?? null,
          quantity: 1,
          unitSellPrice: product.sell_price_ttc,
          unitBuyPrice: product.buy_price ?? 0,
          surplusAmount,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.url) throw new Error(json.error ?? 'Erreur Stripe');
      window.location.href = json.url;
    } catch (err: any) {
      showToast(`Erreur paiement surplus : ${err.message}`, 'error');
      setSurplusLoading(false);
    }
  }, [pendingSurplus, clientUser, currentOrder, currentMonth, shippingCost, quotaRemaining, sessionHeaders, showToast]);

  // ── Remove product ─────────────────────────────────────────────────────────
  const removeProduct = useCallback(async (itemId: string) => {
    const item = orderItems.find((i) => i.id === itemId);
    if (!item || !currentOrder) return;

    // If order was confirmed or already sent to preparing, reset to open so client must re-confirm
    if (['confirmed', 'preparing'].includes(currentOrder.status)) {
      await fetch('/api/client-portal/subscription-order/status', {
        method: 'PATCH',
        headers: { ...sessionHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: currentOrder.id, subscriptionId: clientUser?.subscriptionId, status: 'open' }),
      });
      setCurrentOrder((prev) => prev ? { ...prev, status: 'open' } : prev);
    }

    if (item.quantity > 1) {
      const newQty = item.quantity - 1;
      const newTotal = item.unit_sell_price * newQty;
      const res = await fetch('/api/client-portal/items', {
        method: 'PATCH',
        headers: sessionHeaders(),
        body: JSON.stringify({ itemId, quantity: newQty, unitSellPrice: item.unit_sell_price }),
      });
      if (!res.ok) { const j = await res.json().catch(() => ({})); showToast(j.error ?? 'Erreur suppression', 'error'); return; }
      setOrderItems((prev) => prev.map((i) => i.id === itemId ? { ...i, quantity: newQty, total_sell_price: newTotal } : i));
    } else {
      const res = await fetch(`/api/client-portal/items?itemId=${itemId}`, {
        method: 'DELETE',
        headers: sessionHeaders(),
      });
      if (!res.ok) { const j = await res.json().catch(() => ({})); showToast(j.error ?? 'Erreur suppression', 'error'); return; }
      setOrderItems((prev) => prev.filter((i) => i.id !== itemId));
    }
  }, [orderItems, currentOrder, clientUser, showToast, sessionHeaders]);

  // ── Confirm order ──────────────────────────────────────────────────────────
  const confirmOrder = async () => {
    if (!currentOrder || !['open', 'preparing'].includes(currentOrder.status)) return;
    setConfirming(true);
    const totalBuy = orderItems.reduce((s, i) => s + i.unit_buy_price * i.quantity, 0);
    const benefit = Math.max(0, (clientUser?.planPrice ?? 0) - totalBuy - effectiveShippingCost);
    const res = await fetch('/api/client-portal/subscription-order/status', {
      method: 'PATCH',
      headers: { ...sessionHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: currentOrder.id,
        subscriptionId: clientUser?.subscriptionId,
        status: 'confirmed',
        total_products_cost: totalBuy,
        total_sell_price: rawQuotaUsed,
        benefit_amount: benefit,
        shipping_cost: effectiveShippingCost,
      }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      showToast(j.error ?? 'Erreur lors de la confirmation', 'error');
      setConfirming(false);
      return;
    }
    setCurrentOrder((prev) => prev ? { ...prev, status: 'confirmed' } : prev);
    showToast('Box confirmée ! 🎉');
    setConfirming(false);
  };

  // ── Annuler / Recommencer la box du mois ──────────────────────────────────
  const [cancelling, setCancelling] = useState(false);
  const [restarting, setRestarting] = useState(false);

  // ── Désabonnement ─────────────────────────────────────────────────────────
  type UnsubStep = 'idle' | 'recovery' | 'reason' | 'confirming' | 'done';
  const [unsubStep, setUnsubStep] = useState<UnsubStep>('idle');
  const [unsubReason, setUnsubReason] = useState('');
  const [unsubOther, setUnsubOther] = useState('');
  const [unsubLoading, setUnsubLoading] = useState(false);

  const UNSUB_REASONS = [
    'Le prix est trop élevé',
    'Je n\'utilise pas assez la box',
    'Je n\'étais pas satisfaite des produits',
    'Je déménage ou change de situation',
    'J\'ai trouvé une autre solution',
    'Autre raison',
  ];

  const handleUnsubscribe = async () => {
    if (!clientUser) return;
    setUnsubLoading(true);
    const finalReason = unsubReason === 'Autre raison' ? (unsubOther || 'Autre') : unsubReason;
    try {
      const res = await fetch(`/api/subscriptions/${clientUser.subscriptionId}/cancel`, {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({ reason: finalReason, cancelledBy: 'client' }),
      });
      if (res.ok) {
        setUnsubStep('done');
        setSubscriptionStatus('cancelled');
      } else {
        const j = await res.json().catch(() => ({}));
        showToast(j.error ?? 'Erreur lors du désabonnement', 'error');
      }
    } catch {
      showToast('Erreur réseau', 'error');
    } finally {
      setUnsubLoading(false);
    }
  };

  // ── Soumettre un avis ──────────────────────────────────────────────────────
  const submitReview = async () => {
    if (!clientUser || reviewRating === 0) return;
    setSubmittingReview(true);
    const res = await fetch('/api/client-portal/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscriptionId: clientUser.subscriptionId, rating: reviewRating, comment: reviewComment || null }),
    });
    if (res.ok) {
      setReview({ rating: reviewRating, comment: reviewComment || null });
      showToast('Merci pour votre avis ! 🙏');
    } else {
      showToast('Erreur lors de l\'envoi', 'error');
    }
    setSubmittingReview(false);
  };

  const cancelOrder = async () => {
    if (!currentOrder || currentOrder.status !== 'confirmed') return;
    setCancelling(true);
    const res = await fetch('/api/client-portal/subscription-order/status', {
      method: 'PATCH',
      headers: { ...sessionHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: currentOrder.id, subscriptionId: clientUser?.subscriptionId, status: 'cancelled' }),
    });
    if (!res.ok) { const j = await res.json().catch(() => ({})); showToast(`Erreur: ${j.error ?? 'inconnue'}`, 'error'); setCancelling(false); return; }
    setCurrentOrder((prev) => prev ? { ...prev, status: 'cancelled', total_products_cost: null, total_sell_price: null, benefit_amount: null } : prev);
    showToast('Box annulée. Vous pouvez refaire votre sélection.');
    setCancelling(false);
  };

  const restartOrder = async () => {
    if (!currentOrder || currentOrder.status !== 'cancelled') return;
    setRestarting(true);
    const res = await fetch('/api/client-portal/subscription-order/status', {
      method: 'PATCH',
      headers: { ...sessionHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: currentOrder.id, subscriptionId: clientUser?.subscriptionId, status: 'open' }),
    });
    if (!res.ok) { const j = await res.json().catch(() => ({})); showToast(`Erreur: ${j.error ?? 'inconnue'}`, 'error'); setRestarting(false); return; }
    setCurrentOrder((prev) => prev ? { ...prev, status: 'open' } : prev);
    showToast('Vous pouvez modifier votre box 🎀');
    setRestarting(false);
  };

  // ── Mode de livraison ─────────────────────────────────────────────────────
  const [updatingShipping, setUpdatingShipping] = useState(false);

  // ── Delivery destination + address (post-confirmation) ───────────────────
  const [deliveryStep, setDeliveryStep] = useState<'choice' | 'form' | 'pickup_slot' | null>(null);
  const [deliveryDestination, setDeliveryDestination] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [selectedPickupSlot, setSelectedPickupSlot] = useState('');
  const [savingDelivery, setSavingDelivery] = useState(false);

  const PICKUP_SLOTS: string[] = (() => {
    const slots: string[] = [];
    let start = 8 * 60 + 30;
    const maxEnd = 16 * 60 + 45;
    while (start + 30 <= maxEnd) {
      const end = start + 30;
      const fmt = (m: number) => `${Math.floor(m / 60)}h${(m % 60).toString().padStart(2, '0')}`;
      slots.push(`${fmt(start)} - ${fmt(end)}`);
      start += 30;
    }
    return slots;
  })();

  const handleSaveDelivery = async (destination: string, address?: string) => {
    if (!currentOrder) return;
    setSavingDelivery(true);
    try {
      const res = await fetch(`/api/subscriptions/orders/${currentOrder.id}`, {
        method: 'PATCH',
        headers: sessionHeaders(),
        body: JSON.stringify({ delivery_destination: destination, delivery_address: address ?? null }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        showToast(j.error ?? 'Erreur enregistrement livraison', 'error');
        return;
      }

      // Auto-send Stripe delivery payment link if not free
      if (destination !== 'retrait' && !shippingFree && !launchOffer) {
        await fetch(`/api/subscriptions/orders/${currentOrder.id}/send-delivery-payment`, {
          method: 'POST',
          headers: sessionHeaders(),
        }).catch(() => {});
      }

      setCurrentOrder((prev) => prev ? { ...prev, delivery_destination: destination, delivery_address: address ?? null } : prev);
      setDeliveryStep(null);
      showToast(destination === 'retrait' ? '🏪 Retrait enregistré !' : '📦 Adresse de livraison enregistrée !');
    } catch {
      showToast('Erreur lors de l\'enregistrement', 'error');
    } finally {
      setSavingDelivery(false);
    }
  };

  const updateShippingMode = async (mode: 'delivery' | 'pickup') => {
    if (!currentOrder) return;
    setUpdatingShipping(true);
    const body: any = { orderId: currentOrder.id, subscriptionId: clientUser?.subscriptionId, shipping_mode: mode };
    if (mode === 'pickup') body.delivery_destination = null;
    const res = await fetch('/api/client-portal/subscription-order/status', {
      method: 'PATCH',
      headers: { ...sessionHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) { showToast('Erreur mise à jour livraison', 'error'); setUpdatingShipping(false); return; }
    setCurrentOrder((prev) => prev ? { ...prev, shipping_mode: mode, ...(mode === 'pickup' ? { delivery_destination: null } : {}) } : prev);
    setUpdatingShipping(false);
  };

  // ── Reprendre une commande passée ─────────────────────────────────────────
  const reorderFromPast = async (pastOrderId: string) => {
    if (!clientUser || !canEdit) return;
    const items = pastOrderItems[pastOrderId];
    if (!items || items.length === 0) { showToast('Aucun produit dans cette commande.', 'error'); return; }
    setReordering(pastOrderId);
    try {
      // Get or create current order
      let orderId = currentOrder?.id;
      if (!orderId) {
        const res = await fetch('/api/client-portal/subscription-order', {
          method: 'POST',
          headers: sessionHeaders(),
          body: JSON.stringify({ subscriptionId: clientUser.subscriptionId, month: currentMonth, shippingCost: shippingCost, deadlineDate: deadlineDate.toISOString().slice(0, 10) }),
        });
        if (!res.ok) { showToast('Erreur création commande.', 'error'); return; }
        const json = await res.json();
        orderId = json.order?.id;
        if (!orderId) { showToast('Erreur création commande.', 'error'); return; }
      }

      // Build items to reorder — filter out-of-stock
      const stockMap = new Map(products.map((p) => [p.id, p.stock]));
      const itemsToSend = items
        .filter((item: any) => item.product_id && (stockMap.get(item.product_id) ?? 0) > 0);

      if (itemsToSend.length === 0) { showToast('Quota insuffisant ou produits déjà dans la box.', 'error'); return; }

      const reorderRes = await fetch('/api/client-portal/reorder', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({ orderId, items: itemsToSend }),
      });
      if (!reorderRes.ok) {
        const errData = await reorderRes.json().catch(() => ({}));
        showToast(errData.error ?? 'Erreur lors du réajout.', 'error');
        return;
      }

      const { inserted: reordered } = await reorderRes.json().catch(() => ({ inserted: [] }));
      const addedCount = Array.isArray(reordered) ? reordered.length : itemsToSend.length;
      await loadCurrentOrder();
      showToast(`✅ ${addedCount} produit${addedCount > 1 ? 's' : ''} ajouté${addedCount > 1 ? 's' : ''} à votre box !`);
      setTab('commande');
    } catch (e: any) {
      showToast(`Erreur: ${e.message}`, 'error');
    } finally {
      setReordering(null);
    }
  };

  const downloadInvoice = useCallback((order: SubscriptionOrder, items: OrderItem[]) => {
    if (!clientUser) return;
    const html = generateInvoiceHTML(order, items, clientUser.clientName, clientUser.planName, clientUser.planPrice, clientUser.subscriptionId);
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  }, [clientUser]);

  // ── Catalog groups ─────────────────────────────────────────────────────────
  const groupedCatalog = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return visibleCategories.map((cat) => ({
      cat,
      products: products.filter((p) => {
        if (p.category !== cat.name) return false;
        if (!q) return true;
        return p.name.toLowerCase().includes(q) || (p.description ?? '').toLowerCase().includes(q);
      }),
      allProducts: products.filter((p) => p.category === cat.name),
    })).filter((g) => g.products.length > 0);
  }, [visibleCategories, products, searchQuery]);

  // Allow adds while order is open, confirmed, or even preparing — lock only once shipped/en_livraison
  const canEdit = (subscriptionStatus === 'active' || subscriptionStatus === 'suspended') && (!currentOrder || ['open', 'confirmed', 'preparing', 'cancelled'].includes(currentOrder.status)) && !isPastDeadline && currentOrder?.statut_livraison !== 'en_livraison';
  const totalCartQty = orderItems.reduce((s, i) => s + i.quantity, 0);

  // ── Upgrade section ────────────────────────────────────────────────────────
  const currentPlanPrice = planData?.price ?? clientUser?.planPrice ?? 0;
  const upgradePlans = allPlans.filter((p) => p.price > currentPlanPrice);
  const isElite = upgradePlans.length === 0 && allPlans.length > 0;
  const hasSurpriseGift = clientUser?.planName === 'Pro' || clientUser?.planName === 'Elite';

  if (authLoading || !clientUser) return <FullscreenSpinner />;

  return (
    <div className="min-h-screen bg-gradient-to-br from-rose-50 via-pink-50/30 to-stone-50">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium text-white flex items-center gap-2 transition-all ${toast.type === 'error' ? 'bg-red-500' : 'bg-emerald-500'}`}>
          {toast.type === 'error'
            ? <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
            : <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
          }
          {toast.msg}
        </div>
      )}

      {/* Upgrade modal */}
      {/* ── Unsubscribe: Step 1 — Recovery ───────────────────────────────── */}
      {unsubStep === 'recovery' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
            <div className="text-center">
              <p className="text-3xl mb-2">💝</p>
              <h2 className="text-base font-bold text-gray-900">Vous souhaitez partir ?</h2>
              <p className="text-sm text-gray-500 mt-1">Avant de résilier, sachez qu&apos;on peut trouver une solution ensemble !</p>
            </div>
            <div className="space-y-2">
              <div className="bg-rose-50 border border-rose-100 rounded-xl p-3 text-xs text-gray-700 space-y-1">
                <p className="font-semibold text-rose-700">Ce que vous allez perdre :</p>
                <p>• Vos {quotaAmount} € de produits beauté par mois</p>
                <p>• Votre remise abonnée sur toutes vos commandes</p>
                {hasSurpriseGift && <p>• Votre cadeau surprise mensuel 🎁</p>}
              </div>
              <a
                href={`https://wa.me/596${process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? '0696000000'}?text=${encodeURIComponent('Bonjour, je souhaitais résilier mon abonnement mais je voudrais en parler avant 💅')}`}
                target="_blank" rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 w-full py-3 bg-[#25D366] text-white font-bold rounded-xl text-sm"
              >
                💬 Parler à ma conseillère
              </a>
              <button
                onClick={() => setUnsubStep('reason')}
                className="w-full py-2.5 text-sm text-gray-400 hover:text-red-500 font-medium transition-colors"
              >
                Non merci, je veux quand même résilier →
              </button>
              <button onClick={() => setUnsubStep('idle')} className="w-full py-2 text-xs text-gray-400 hover:text-gray-600 transition-colors">
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Unsubscribe: Step 2 — Reason ─────────────────────────────────── */}
      {unsubStep === 'reason' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-sm max-h-[90vh] flex flex-col">
            <div className="px-6 pt-5 pb-4 border-b border-gray-100">
              <h2 className="text-base font-bold text-gray-900">Pourquoi souhaitez-vous partir ?</h2>
              <p className="text-xs text-gray-500 mt-0.5">Votre avis nous aide à améliorer le service</p>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2">
              {UNSUB_REASONS.map((r) => (
                <button
                  key={r}
                  onClick={() => setUnsubReason(r)}
                  className={`w-full text-left px-4 py-3 rounded-xl border-2 text-sm transition-all ${
                    unsubReason === r ? 'border-red-400 bg-red-50 text-red-700 font-semibold' : 'border-gray-200 text-gray-700 hover:border-gray-300'
                  }`}
                >
                  {r}
                </button>
              ))}
              {unsubReason === 'Autre raison' && (
                <textarea
                  value={unsubOther}
                  onChange={(e) => setUnsubOther(e.target.value)}
                  placeholder="Dites-nous en plus…"
                  rows={3}
                  className="w-full mt-1 px-3 py-2.5 border-2 border-gray-200 rounded-xl text-sm focus:border-red-400 focus:outline-none resize-none"
                />
              )}
            </div>
            <div className="px-6 pb-6 pt-3 border-t border-gray-100 space-y-2">
              <button
                onClick={() => setUnsubStep('confirming')}
                disabled={!unsubReason}
                className="w-full py-3 bg-red-500 text-white font-bold rounded-xl text-sm hover:bg-red-600 disabled:opacity-40 transition-colors"
              >
                Continuer
              </button>
              <button onClick={() => setUnsubStep('idle')} className="w-full py-2 text-xs text-gray-400 hover:text-gray-600 transition-colors">
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Unsubscribe: Step 3 — Final confirm ──────────────────────────── */}
      {unsubStep === 'confirming' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
            <div className="text-center">
              <p className="text-3xl mb-2">⚠️</p>
              <h2 className="text-base font-bold text-gray-900">Confirmer la résiliation</h2>
              <p className="text-sm text-gray-500 mt-1">Cette action est <strong>définitive</strong>. Votre abonnement sera immédiatement annulé.</p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3 text-xs text-gray-600">
              <p className="font-semibold mb-1">Raison indiquée :</p>
              <p className="italic">&ldquo;{unsubReason === 'Autre raison' ? (unsubOther || 'Autre') : unsubReason}&rdquo;</p>
            </div>
            <div className="space-y-2">
              <button
                onClick={handleUnsubscribe}
                disabled={unsubLoading}
                className="w-full py-3 bg-red-600 text-white font-bold rounded-xl text-sm hover:bg-red-700 disabled:opacity-50 transition-colors"
              >
                {unsubLoading ? 'Résiliation en cours…' : '🚫 Confirmer la résiliation définitive'}
              </button>
              <button onClick={() => setUnsubStep('idle')} className="w-full py-2.5 border-2 border-gray-200 text-gray-600 font-bold rounded-xl text-sm hover:bg-gray-50 transition-colors">
                Annuler — Je reste abonnée
              </button>
            </div>
          </div>
        </div>
      )}

      {showUpgradeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6">
            <div className="text-center mb-4">
              <div className="w-12 h-12 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-3">
                <svg className="w-6 h-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 20.25c4.97 0 9-3.694 9-8.25s-4.03-8.25-9-8.25S3 7.444 3 12c0 2.104.859 4.023 2.273 5.48.432.447.74 1.04.586 1.641a4.483 4.483 0 01-.923 1.785A5.969 5.969 0 006 21c1.282 0 2.47-.402 3.445-1.087.81.22 1.668.337 2.555.337z" />
                </svg>
              </div>
              <h2 className="text-base font-bold text-gray-900">Passer à la formule {upgradeTarget}</h2>
              <p className="text-sm text-gray-500 mt-2">
                Pour changer de formule, contactez votre conseillère sur WhatsApp. Elle s'occupe de tout !
              </p>
              {(() => {
                const targetPlan = allPlans.find((p) => p.name === upgradeTarget);
                return targetPlan ? (
                  <div className="mt-2 bg-rose-50 rounded-xl p-3 text-left space-y-1">
                    <p className="text-xs font-bold text-rose-700">Formule {targetPlan.name}</p>
                    <p className="text-xs text-gray-600">{targetPlan.quota_amount} € de produits/mois</p>
                    <p className="text-xs text-gray-600">{targetPlan.shipping_free ? 'Livraison offerte' : `Livraison ${targetPlan.shipping_cost} €`}</p>
                    <p className="text-sm font-bold text-rose-600">{targetPlan.price} €/mois</p>
                  </div>
                ) : null;
              })()}
            </div>
            <div className="space-y-2">
              <a
                href={`${WA_LINK}?text=${encodeURIComponent(`Bonjour 💅\n\nJe suis actuellement abonnée formule ${clientUser.planName} et je souhaite passer à la formule ${upgradeTarget}.\n\nPouvez-vous me contacter pour organiser le changement ? Merci !`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 w-full py-3 bg-green-500 text-white rounded-xl text-sm font-semibold hover:bg-green-600 transition-colors"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
                  <path d="M12 0C5.373 0 0 5.373 0 12c0 2.125.549 4.122 1.509 5.858L.057 23.215a.75.75 0 00.933.933l5.357-1.452A11.946 11.946 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22.5c-1.923 0-3.727-.504-5.287-1.382l-.379-.214-3.933 1.067 1.067-3.933-.214-.379A10.44 10.44 0 011.5 12C1.5 6.201 6.201 1.5 12 1.5S22.5 6.201 22.5 12 17.799 22.5 12 22.5z"/>
                </svg>
                Contacter sur WhatsApp
              </a>
              <button
                onClick={() => setShowUpgradeModal(false)}
                className="w-full py-2.5 border border-gray-200 rounded-xl text-sm text-gray-500 hover:bg-gray-50 transition-colors"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Product detail modal */}
      {detailProduct && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/50 p-4" onClick={() => setDetailProduct(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden" onClick={(e) => e.stopPropagation()}>
            {detailProduct.image_url && (
              <img src={detailProduct.image_url} alt={detailProduct.name} className="w-full h-52 object-cover" />
            )}
            <div className="p-5">
              <h2 className="text-base font-bold text-gray-900 mb-1">{detailProduct.name}</h2>
              {detailProduct.description && (
                <p className="text-sm text-gray-500 mb-3 leading-relaxed">{detailProduct.description}</p>
              )}
              <div className="flex items-center justify-between mb-4">
                <span className="text-lg font-bold text-rose-600">{detailProduct.sell_price_ttc.toFixed(2)} €</span>
                {detailProduct.stock <= 5 && (
                  <span className="text-xs font-semibold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full">
                    {detailProduct.stock} restant{detailProduct.stock > 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <button onClick={() => setDetailProduct(null)} className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-500 hover:bg-gray-50">
                  Fermer
                </button>
                {canEdit && (
                  <button
                    onClick={() => {
                      if (detailProduct.has_color_variants) {
                        setDetailProduct(null);
                        handleAddProductClick(detailProduct);
                      } else {
                        addProduct(detailProduct);
                        setDetailProduct(null);
                      }
                    }}
                    className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition-colors ${detailProduct.sell_price_ttc > quotaRemaining ? 'bg-violet-600 hover:bg-violet-700 text-white' : 'bg-rose-500 hover:bg-rose-600 text-white'}`}
                  >
                    {detailProduct.sell_price_ttc > quotaRemaining
                      ? `Payer le surplus (${(detailProduct.sell_price_ttc - Math.max(0, quotaRemaining)).toFixed(2)} €)`
                      : detailProduct.has_color_variants ? 'Choisir une couleur' : 'Ajouter à la box'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Surplus payment confirmation modal ────────────────────────────────── */}
      {pendingSurplus && (() => {
        const { product, colorVariant } = pendingSurplus;
        const surplus = Math.max(0.5, product.sell_price_ttc - Math.max(0, quotaRemaining));
        return (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="bg-gradient-to-r from-violet-600 to-purple-600 px-5 pt-5 pb-4">
                <p className="text-white/80 text-xs font-semibold uppercase tracking-wider mb-0.5">Quota dépassé</p>
                <h2 className="text-white text-lg font-bold">{product.name}{colorVariant ? ` — ${colorVariant}` : ''}</h2>
              </div>
              <div className="p-5">
                <div className="flex justify-between items-center bg-violet-50 border border-violet-200 rounded-xl px-4 py-3 mb-4">
                  <div>
                    <p className="text-xs text-violet-600 font-semibold">Crédit restant</p>
                    <p className="text-base font-bold text-violet-800">{Math.max(0, quotaRemaining).toFixed(2)} €</p>
                  </div>
                  <div className="text-violet-400 text-lg font-bold">→</div>
                  <div className="text-right">
                    <p className="text-xs text-violet-600 font-semibold">Surplus à payer</p>
                    <p className="text-base font-bold text-violet-800">{surplus.toFixed(2)} €</p>
                  </div>
                </div>
                <p className="text-sm text-gray-500 mb-5 text-center leading-relaxed">
                  Ce produit coûte <strong>{product.sell_price_ttc.toFixed(2)} €</strong> et dépasse votre quota mensuel. Réglez le surplus de <strong>{surplus.toFixed(2)} €</strong> via Stripe pour l'ajouter à votre box.
                </p>
                <button
                  onClick={handleConfirmSurplus}
                  disabled={surplusLoading}
                  className="w-full py-3 bg-violet-600 hover:bg-violet-700 text-white rounded-xl text-sm font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2 mb-2"
                >
                  {surplusLoading ? '⏳ Redirection Stripe…' : `💳 Payer ${surplus.toFixed(2)} € et ajouter à ma box`}
                </button>
                <button
                  onClick={() => setPendingSurplus(null)}
                  disabled={surplusLoading}
                  className="w-full py-2.5 border border-gray-200 rounded-xl text-sm text-gray-500 hover:bg-gray-50 transition-colors"
                >
                  Annuler
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Variant picker modal */}
      {variantPickerProduct && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4" onClick={() => setVariantPickerProduct(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 pt-5 pb-4 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-gray-900">Choisir une couleur</h2>
                <p className="text-xs text-gray-400 mt-0.5 truncate max-w-[220px]">{variantPickerProduct.name}</p>
              </div>
              <button onClick={() => setVariantPickerProduct(null)} className="w-8 h-8 flex items-center justify-center rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200 transition-colors text-lg">×</button>
            </div>
            <div className="px-5 py-4">
              {variantPickerLoading ? (
                <div className="flex justify-center py-6">
                  <div className="w-6 h-6 border-2 border-rose-400 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : variantPickerVariants.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-4">Aucune couleur disponible</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {variantPickerVariants.map((v) => (
                    <button
                      key={v.id}
                      onClick={() => {
                        addProduct(variantPickerProduct, v.color_name);
                        setVariantPickerProduct(null);
                      }}
                      className="flex items-center gap-3 px-3 py-3 rounded-xl border-2 border-gray-100 hover:border-rose-300 hover:bg-rose-50 transition-all text-left"
                    >
                      <span
                        className="w-8 h-8 rounded-full shrink-0 border-2 border-white shadow"
                        style={{ backgroundColor: v.color_hex || '#ccc' }}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-800 truncate">{v.color_name}</p>
                        <p className="text-[10px] text-gray-400">{v.quantity} dispo</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Header ── */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-rose-100 px-4 py-3">
        <div className="max-w-lg mx-auto flex items-center justify-between">
          <div>
            <p className="text-[10px] text-gray-400 uppercase tracking-wide">Bonjour</p>
            <h1 className="text-sm font-bold text-gray-900 leading-tight">{clientUser.clientName}</h1>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-rose-100 text-rose-700">{clientUser.planName}</span>
            <a
              href={`${WA_LINK}?text=${encodeURIComponent('Bonjour 💅\n\nJe suis abonnée à la box beauté LMDE et j\'ai besoin d\'aide. Merci !')}`}
              target="_blank"
              rel="noopener noreferrer"
              title="Service client WhatsApp"
              className="p-1.5 rounded-lg hover:bg-green-50 text-[#25D366]"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
            </a>
            <button onClick={() => { signOut(); router.replace('/client-portal/login'); }} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {/* ── Quota bar (always visible) ── */}
      <div className="sticky top-[53px] z-20 bg-white border-b border-gray-100 px-4 py-2">
        <div className="max-w-lg mx-auto">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11px] font-semibold text-gray-600">Quota {activeOrderMonth}</span>
            <span className="text-[11px] font-bold text-rose-600 tabular-nums">{quotaUsed.toFixed(2)} € / {quotaAmount} €</span>
          </div>
          <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${quotaAmount > 0 ? Math.min(100, (quotaUsed / quotaAmount) * 100) : 0}%`,
                background: quotaAmount > 0 && quotaUsed / quotaAmount > 0.9 ? '#f43f5e' : 'linear-gradient(to right, #fb7185, #ec4899)',
              }}
            />
          </div>
          <p className="text-[10px] text-gray-400 mt-0.5">{Math.max(0, quotaRemaining).toFixed(2)} € restant</p>
        </div>
      </div>

      {/* Pending payment banner */}
      {subscriptionStatus === 'pending' && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-3 w-full">
          <div className="max-w-lg mx-auto flex items-center gap-3">
            <span className="text-xl shrink-0">⏳</span>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-amber-900">Abonnement en attente de paiement</p>
              <p className="text-[11px] text-amber-700 mt-0.5">Active ton abonnement pour commencer à composer ta box.</p>
            </div>
            <a
              href={pendingStripeLink}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold px-3 py-2 rounded-full transition-colors"
            >
              Payer
            </a>
          </div>
        </div>
      )}

      {/* Push notification banner */}
      {pushStatus === 'default' && subscriptionStatus !== 'pending' && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-2.5 flex items-center gap-3 max-w-lg mx-auto w-full">
          <span className="text-lg">🔔</span>
          <p className="flex-1 text-xs text-rose-800 font-medium">Recevez vos notifications même app fermée</p>
          <button onClick={subscribeToPush} className="bg-rose-500 text-white text-xs font-bold px-3 py-1.5 rounded-full shrink-0">Activer</button>
        </div>
      )}

      {/* ── Tab bar ── */}
      <div className="sticky top-[97px] z-10 bg-white border-b border-gray-100 px-2">
        <div className="max-w-lg mx-auto flex">
          {([
            { id: 'commande', label: 'Ma box' },
            { id: 'catalogue', label: 'Catalogue' },
            { id: 'messages', label: '🔔' },
            { id: 'historique', label: 'Historique' },
            { id: 'abonnement', label: 'Formule' },
            { id: 'faq', label: 'FAQ' },
          ] as { id: Tab; label: string }[]).map((t) => (
            <button
              key={t.id}
              onClick={() => { setTab(t.id); if (t.id !== 'catalogue') setSelectedCategory(null); }}
              className={`flex-1 py-3 text-xs font-medium transition-all border-b-2 relative ${tab === t.id ? 'border-rose-500 text-rose-600' : 'border-transparent text-gray-400 hover:text-gray-600'}`}
            >
              {t.label}
              {t.id === 'commande' && totalCartQty > 0 && (
                <span className="absolute top-2 right-1 w-4 h-4 bg-rose-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                  {totalCartQty > 9 ? '9+' : totalCartQty}
                </span>
              )}
              {t.id === 'messages' && unreadCount > 0 && (
                <span className="absolute top-2 right-1 w-4 h-4 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 py-4 space-y-4">

        {/* ══ MA BOX (commande) ══════════════════════════════════════════════ */}
        {tab === 'commande' && (
          <>
            {/* Offers banner */}
            {upgradePlans.length > 0 && (
              <OffersCarousel
                upgradePlans={upgradePlans}
                onSelect={(plan) => { setUpgradeTarget(plan.name); setShowUpgradeModal(true); }}
              />
            )}

            {/* Livraison banner */}
            {currentOrder?.statut_livraison === 'en_livraison' && (
              <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-pink-50 border border-pink-200">
                <span className="text-2xl">🚚</span>
                <div>
                  <p className="text-sm font-bold text-pink-700">Votre box est en route !</p>
                  <p className="text-xs text-pink-500">Votre box beauté a été expédiée et arrivera bientôt.</p>
                </div>
              </div>
            )}

            {/* Deadline */}
            <div className="flex items-center justify-between px-1">
              <span className="text-xs text-gray-400">
                {isPastDeadline ? 'Date limite dépassée' : `${daysLeft} jour${daysLeft > 1 ? 's' : ''} avant clôture`}
              </span>
              {currentOrder && (
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${STATUS_COLOR[orderDisplayKey(currentOrder.status, currentOrder.statut_livraison)]}`}>
                  {STATUS_LABEL[orderDisplayKey(currentOrder.status, currentOrder.statut_livraison)]}
                </span>
              )}
            </div>

            {loadingOrder ? (
              <div className="space-y-2">
                {[...Array(3)].map((_, i) => <SkeletonCard key={i} />)}
              </div>
            ) : orderItems.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center">
                <div className="w-14 h-14 rounded-full bg-rose-50 flex items-center justify-center mx-auto mb-3">
                  <svg className="w-7 h-7 text-rose-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5V6a3.75 3.75 0 10-7.5 0v4.5m11.356-1.993l1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 01-1.12-1.243l1.264-12A1.125 1.125 0 015.513 7.5h12.974c.576 0 1.059.435 1.119 1.007z" />
                  </svg>
                </div>
                <p className="text-sm font-semibold text-gray-700 mb-1">Votre box est vide</p>
                <p className="text-xs text-gray-400 mb-4">Parcourez le catalogue pour choisir vos produits</p>
                <style>{`
                  @keyframes lmde-attract {
                    0%, 60%, 100% { transform: scale(1); box-shadow: 0 4px 16px rgba(236,72,153,0.35); }
                    30% { transform: scale(1.07); box-shadow: 0 8px 24px rgba(236,72,153,0.55); }
                    45% { transform: scale(1.04); box-shadow: 0 6px 20px rgba(236,72,153,0.45); }
                  }
                `}</style>
                <button
                  onClick={() => setTab('catalogue')}
                  style={{ animation: 'lmde-attract 2.8s ease-in-out infinite' }}
                  className="px-6 py-3 bg-gradient-to-r from-pink-500 to-rose-500 text-white rounded-2xl text-base font-bold shadow-md hover:from-pink-600 hover:to-rose-600 transition-all flex items-center gap-2"
                >
                  <span>✨</span>
                  Parcourir le catalogue
                  <span className="text-lg">→</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {orderItems.map((item) => (
                  <div key={item.id} className="bg-white rounded-xl p-3 shadow-sm border border-gray-100 flex items-center gap-3">
                    {item.product?.image_url ? (
                      <img src={item.product.image_url} alt={item.product.name} className="w-12 h-12 rounded-lg object-cover shrink-0" loading="lazy" />
                    ) : (
                      <div className="w-12 h-12 rounded-lg bg-rose-50 flex items-center justify-center shrink-0">
                        <svg className="w-5 h-5 text-rose-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909" />
                        </svg>
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-gray-800 truncate">{item.product?.name ?? 'Produit'}</p>
                      {item.color_variant && (
                        <p className="text-[11px] text-gray-500 truncate">{item.color_variant}</p>
                      )}
                      <p className="text-xs text-rose-600 font-semibold tabular-nums">{item.unit_sell_price.toFixed(2)} € TTC</p>
                    </div>
                    {canEdit ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <button onClick={() => removeProduct(item.id)} className="w-7 h-7 rounded-full border border-gray-200 flex items-center justify-center text-gray-500 hover:bg-gray-50">
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 12h-15" /></svg>
                        </button>
                        <span className="text-sm font-bold text-gray-700 w-5 text-center">{item.quantity}</span>
                        <button
                          onClick={() => {
                            if (item.product) {
                              const catalogProduct = products.find((p) => p.id === item.product!.id);
                              addProduct({
                                id: item.product.id,
                                name: item.product.name,
                                image_url: item.product.image_url,
                                sell_price_ttc: item.unit_sell_price,
                                buy_price: item.unit_buy_price,
                                description: item.product.description,
                                category: catalogProduct?.category ?? null,
                                stock: catalogProduct?.stock ?? 0,
                                product_status: catalogProduct?.product_status ?? 'active',
                              });
                            }
                          }}
                          className="w-7 h-7 rounded-full bg-rose-500 flex items-center justify-center text-white hover:bg-rose-600"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
                        </button>
                      </div>
                    ) : (
                      <span className="text-sm font-bold text-gray-500 shrink-0">×{item.quantity}</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Summary */}
            {/* Shipping mode toggle — always visible when order is editable */}
            {!loadingOrder && currentOrder && canEdit && (
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
                <p className="text-xs font-bold text-gray-700 uppercase tracking-wide">Mode de réception</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => updateShippingMode('delivery')}
                    disabled={updatingShipping}
                    className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 text-xs font-semibold transition-all ${shippingMode === 'delivery' ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-gray-200 text-gray-500 hover:border-gray-300'}`}
                  >
                    <span className="text-xl">🚚</span>
                    <span>Livraison</span>
                    {launchOffer ? (
                      <span className="text-[10px] text-emerald-600 font-bold">Offerte 🎁</span>
                    ) : (
                      <span className="text-[10px] text-gray-400">{shippingCost.toFixed(0)} € (unique)</span>
                    )}
                  </button>
                  <button
                    onClick={() => updateShippingMode('pickup')}
                    disabled={updatingShipping}
                    className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl border-2 text-xs font-semibold transition-all ${shippingMode === 'pickup' ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-gray-200 text-gray-500 hover:border-gray-300'}`}
                  >
                    <span className="text-xl">🏪</span>
                    <span>Retrait magasin</span>
                    <span className="text-[10px] text-emerald-600 font-bold">Gratuit</span>
                  </button>
                </div>
              </div>
            )}

            {orderItems.length > 0 && (
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">Produits ({totalCartQty})</span>
                  <span className="font-semibold tabular-nums">{rawQuotaUsed.toFixed(2)} €</span>
                </div>

                <div className="flex justify-between text-sm">
                  <span className="text-gray-500">
                    {shippingMode === 'pickup' ? 'Retrait magasin' : 'Livraison'}
                  </span>
                  <span className={effectiveShippingCost === 0 ? 'text-emerald-600 font-semibold' : 'font-semibold tabular-nums'}>
                    {effectiveShippingCost === 0
                      ? (launchOffer && shippingMode === 'delivery' ? 'Offerte 🎁' : 'Gratuit ✓')
                      : `${effectiveShippingCost.toFixed(2)} €`}
                  </span>
                </div>

                {/* Stripe payment button — only when delivery is chosen and not free */}
                {shippingMode === 'delivery' && effectiveShippingCost > 0 && (
                  <a
                    href={STRIPE_DELIVERY_LINK}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 w-full py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" />
                    </svg>
                    Payer les frais de livraison — {effectiveShippingCost.toFixed(0)} €
                  </a>
                )}

                <div className="pt-2 border-t border-gray-100 flex justify-between text-sm font-bold">
                  <span>Forfait abonnement</span>
                  <span className="tabular-nums">{(clientUser.planPrice).toFixed(2)} €</span>
                </div>
              </div>
            )}

            {/* Action buttons — always visible regardless of item count */}
            {!loadingOrder && (
              <div>
                {currentOrder?.status === 'cancelled' ? (
                  /* ── Annulée : toujours prioritaire ── */
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 p-3 bg-red-50 rounded-xl border border-red-100">
                      <span className="text-base shrink-0">❌</span>
                      <p className="text-xs text-red-700 font-semibold flex-1">Box annulée. Modifiez votre sélection puis confirmez à nouveau.</p>
                    </div>
                    {!isPastDeadline && (
                      <button
                        onClick={restartOrder}
                        disabled={restarting}
                        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-500 text-white text-sm font-bold hover:bg-rose-600 transition-colors disabled:opacity-50"
                      >
                        {restarting ? '…' : '✏️ Modifier ma sélection'}
                      </button>
                    )}
                  </div>
                ) : currentOrder?.status === 'confirmed' && !isPastDeadline && currentOrder?.statut_livraison !== 'en_livraison' ? (
                  /* ── Confirmée + annulable ── */
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 p-3 bg-emerald-50 rounded-xl border border-emerald-100">
                      <svg className="w-4 h-4 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                      <p className="text-xs text-emerald-700 font-semibold flex-1">Box confirmée ! Votre conseillère prépare votre commande.</p>
                    </div>
                    <button
                      onClick={cancelOrder}
                      disabled={cancelling}
                      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-600 text-xs font-semibold hover:bg-red-100 transition-colors disabled:opacity-50"
                    >
                      {cancelling ? '…' : '🚫 J\'ai fait une erreur — annuler ma box'}
                    </button>
                  </div>
                ) : currentOrder?.status === 'confirmed' ? (
                  /* ── Confirmée + verrouillée ── */
                  <div className="flex items-center gap-2 p-3 bg-emerald-50 rounded-xl border border-emerald-100">
                    <svg className="w-4 h-4 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                    <p className="text-xs text-emerald-700 font-semibold">Box confirmée ! Votre conseillère prépare votre commande.</p>
                  </div>
                ) : currentOrder?.status === 'preparing' && !currentOrder.total_products_cost && canEdit && !isPastDeadline ? (
                  /* ── Préparation sans confirmation client — montrer le bouton confirmer ── */
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 p-3 bg-amber-50 rounded-xl border border-amber-100">
                      <span className="text-base shrink-0">⚠️</span>
                      <p className="text-xs text-amber-700 font-semibold flex-1">Votre box n&apos;a pas encore été confirmée. Vérifiez vos produits et confirmez.</p>
                    </div>
                    <button
                      onClick={confirmOrder}
                      disabled={confirming || orderItems.length === 0}
                      className="w-full py-3 bg-rose-500 text-white rounded-xl text-sm font-bold hover:bg-rose-600 transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                    >
                      {confirming
                        ? <><SmallSpinner />Confirmation…</>
                        : <><svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>Confirmer ma box</>
                      }
                    </button>
                  </div>
                ) : currentOrder?.status === 'preparing' || currentOrder?.status === 'shipped' ? (
                  /* ── Préparation / Expédiée / Retrait dispo ── */
                  <div className={`flex items-center gap-2 p-3 rounded-xl border ${currentOrder.statut_livraison === 'retrait_magasin' ? 'bg-emerald-50 border-emerald-100' : 'bg-blue-50 border-blue-100'}`}>
                    <span className="text-base shrink-0">
                      {currentOrder.statut_livraison === 'retrait_magasin' ? '🏪' : currentOrder.status === 'shipped' ? '🚀' : '🔧'}
                    </span>
                    <div>
                      <p className={`text-xs font-semibold ${currentOrder.statut_livraison === 'retrait_magasin' ? 'text-emerald-700' : 'text-blue-700'}`}>
                        {currentOrder.statut_livraison === 'retrait_magasin'
                          ? 'Votre box est prête à être récupérée en magasin !'
                          : currentOrder.status === 'shipped' ? 'Votre box a été expédiée !'
                          : 'Votre box est en cours de préparation.'}
                      </p>
                      {currentOrder.statut_livraison === 'retrait_magasin' && currentOrder.delivery_address && (
                        <p className="text-xs text-emerald-600 mt-0.5">🕐 Créneau préféré : {currentOrder.delivery_address}</p>
                      )}
                    </div>
                  </div>
                ) : subscriptionStatus === 'pending' ? (
                  /* ── Pending payment: block order confirmation ── */
                  <a
                    href={pendingStripeLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" /></svg>
                    Active ton abonnement pour confirmer
                  </a>
                ) : canEdit ? (
                  /* ── En cours (open) : bouton confirmer ── */
                  <button
                    onClick={confirmOrder}
                    disabled={confirming || orderItems.length === 0}
                    className="w-full py-3 bg-rose-500 text-white rounded-xl text-sm font-bold hover:bg-rose-600 transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                  >
                    {confirming
                      ? <><SmallSpinner />Confirmation…</>
                      : <><svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>Confirmer ma box</>
                    }
                  </button>
                ) : null}
              </div>
            )}

            {/* Bénéfice du mois */}
            {!loadingOrder && currentOrder && (currentOrder.status === 'confirmed' || currentOrder.status === 'preparing' || currentOrder.status === 'shipped' || currentOrder.status === 'en_livraison') && (currentOrder.benefit_amount ?? 0) > 0 && (
              <div className="bg-gradient-to-r from-amber-400 to-yellow-300 rounded-2xl p-4 shadow-sm flex items-center gap-3">
                <span className="text-3xl shrink-0">💰</span>
                <div className="flex-1">
                  <p className="text-sm font-bold text-amber-900">Vous économisez {(currentOrder.benefit_amount!).toFixed(0)} € ce mois-ci !</p>
                  <p className="text-xs text-amber-800 mt-0.5">Grâce à votre abonnement {clientUser.planName}</p>
                </div>
              </div>
            )}

            {/* ── Bouton télécharger la facture ── */}
            {!loadingOrder && currentOrder && ['confirmed', 'preparing', 'shipped', 'en_livraison', 'auto'].includes(currentOrder.status) && orderItems.length > 0 && (
              <button
                onClick={() => downloadInvoice(currentOrder, orderItems)}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl border border-rose-200 bg-white text-rose-600 text-sm font-bold hover:bg-rose-50 transition-colors shadow-sm"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m.75 12l3 3m0 0l3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                </svg>
                Télécharger ma facture (PDF)
              </button>
            )}

            {/* ── Delivery destination card (post-confirmation) ── */}
            {!loadingOrder && currentOrder && (currentOrder.status === 'confirmed' || currentOrder.status === 'preparing') && currentOrder.statut_livraison !== 'en_livraison' && (() => {
              const dest = currentOrder.delivery_destination;
              // If shipping mode is pickup and no destination yet, treat as retrait directly
              const effectiveDest = !dest && currentOrder.shipping_mode === 'pickup' ? 'retrait' : dest;

              // Already saved (or pickup mode → auto retrait) — show summary + edit option
              if (effectiveDest) {
                const DEST_LABELS: Record<string, string> = {
                  retrait: '🏪 Retrait en magasin', martinique: '📦 Expédition — Martinique', guadeloupe: '📦 Expédition — Guadeloupe', guyane: '📦 Expédition — Guyane', france: '📦 Expédition — France métropolitaine',
                };
                const isRetrait = effectiveDest === 'retrait';
                return (
                  <div className={`bg-white rounded-2xl p-4 shadow-sm border space-y-2 ${isRetrait ? 'border-emerald-200' : 'border-gray-100'}`}>
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-gray-700 uppercase tracking-wide">Mode de réception</p>
                      {currentOrder.status === 'confirmed' && (
                        <button onClick={() => { setDeliveryStep('choice'); setDeliveryDestination(effectiveDest ?? ''); setDeliveryAddress(currentOrder.delivery_address ?? ''); }} className="text-xs text-rose-500 font-semibold hover:underline">Modifier</button>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-gray-800">{DEST_LABELS[effectiveDest] ?? effectiveDest}</p>
                    {isRetrait && currentOrder.delivery_address && (
                      <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-1.5">🕐 Créneau préféré : <strong>{currentOrder.delivery_address}</strong></p>
                    )}
                    {isRetrait && !currentOrder.delivery_address && (
                      <p className="text-xs text-gray-400 italic">Aucun créneau préféré sélectionné</p>
                    )}
                    {!isRetrait && currentOrder.delivery_address && (
                      <p className="text-xs text-gray-500">📍 {currentOrder.delivery_address}</p>
                    )}
                    {currentOrder.delivery_payment_sent && (
                      <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">💳 Lien de paiement des frais de livraison envoyé</p>
                    )}
                  </div>
                );
              }

              // Retrait — slot picker
              if (deliveryStep === 'pickup_slot') {
                return (
                  <div className="bg-white rounded-2xl p-4 shadow-sm border border-emerald-200 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-bold text-gray-800">🏪 Retrait en magasin</p>
                        <p className="text-xs text-gray-500 mt-0.5">Choisissez votre créneau de visite préféré</p>
                      </div>
                      <button onClick={() => setDeliveryStep('choice')} className="text-xs text-gray-400 hover:text-gray-600">← Retour</button>
                    </div>
                    <p className="text-[11px] text-gray-500 bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2">
                      📍 <strong>Le Monde de l'Esthétique</strong> · Ouvert 8h30 – 16h45<br/>
                      Nous vous confirmerons la disponibilité de votre box par WhatsApp.
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {PICKUP_SLOTS.map((slot) => (
                        <button
                          key={slot}
                          onClick={() => setSelectedPickupSlot(slot === selectedPickupSlot ? '' : slot)}
                          className={`py-2 px-1 text-xs font-semibold rounded-xl border-2 transition-all ${selectedPickupSlot === slot ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-gray-200 text-gray-600 hover:border-emerald-300'}`}
                        >
                          {slot}
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => handleSaveDelivery('retrait', selectedPickupSlot || undefined)}
                      disabled={savingDelivery}
                      className="w-full py-3 bg-emerald-500 text-white rounded-xl text-sm font-bold hover:bg-emerald-600 transition-colors disabled:opacity-40"
                    >
                      {savingDelivery ? 'Enregistrement…' : selectedPickupSlot ? `✓ Confirmer — ${selectedPickupSlot}` : '✓ Confirmer sans préférence de créneau'}
                    </button>
                  </div>
                );
              }

              // Not yet chosen — show form
              if (deliveryStep === 'form') {
                return (
                  <div className="bg-white rounded-2xl p-4 shadow-sm border border-rose-200 space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-bold text-gray-800">📦 Informations de livraison</p>
                      <button onClick={() => setDeliveryStep('choice')} className="text-xs text-gray-400 hover:text-gray-600">← Retour</button>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-gray-700 mb-2">Destination</p>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { value: 'martinique', label: '🏝️ Martinique' },
                          { value: 'guadeloupe', label: '✈️ Guadeloupe' },
                          { value: 'guyane', label: '✈️ Guyane' },
                          { value: 'france', label: '✈️ France métro' },
                        ].map((d) => (
                          <button
                            key={d.value}
                            onClick={() => setDeliveryDestination(d.value)}
                            className={`py-2 text-xs font-semibold rounded-xl border-2 transition-all ${deliveryDestination === d.value ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">Adresse de livraison *</label>
                      <textarea
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="Numéro, rue, ville, code postal…"
                        rows={3}
                        className="w-full text-sm border-2 border-gray-200 rounded-xl px-3 py-2 focus:outline-none focus:border-rose-400 resize-none"
                      />
                    </div>
                    {!shippingFree && !launchOffer && deliveryDestination && (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-xs text-amber-800">
                        ℹ️ Des frais de livraison de <strong>8 €</strong> s'appliquent. Un lien de paiement sécurisé vous sera envoyé automatiquement.
                      </div>
                    )}
                    <button
                      onClick={() => handleSaveDelivery(deliveryDestination, deliveryAddress)}
                      disabled={savingDelivery || !deliveryDestination || !deliveryAddress.trim()}
                      className="w-full py-3 bg-rose-500 text-white rounded-xl text-sm font-bold hover:bg-rose-600 transition-colors disabled:opacity-40"
                    >
                      {savingDelivery ? 'Enregistrement…' : '✓ Confirmer l\'adresse'}
                    </button>
                  </div>
                );
              }

              // Default: choice card
              return (
                <div className="bg-white rounded-2xl p-4 shadow-sm border border-rose-200 space-y-3">
                  <div>
                    <p className="text-sm font-bold text-gray-800">Choisir votre mode de réception</p>
                    <p className="text-xs text-gray-500 mt-0.5">Une étape nécessaire pour que nous puissions vous remettre votre box</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => { setDeliveryStep('pickup_slot'); setSelectedPickupSlot(''); }}
                      className="flex flex-col items-center gap-1.5 py-4 rounded-xl border-2 border-gray-200 hover:border-emerald-400 hover:bg-emerald-50 text-gray-600 hover:text-emerald-700 font-semibold transition-all text-xs active:scale-95"
                    >
                      <span className="text-2xl">🏪</span>
                      Retrait magasin
                      <span className="text-[10px] text-emerald-600 font-bold">Gratuit</span>
                    </button>
                    <button
                      onClick={() => { setDeliveryStep('form'); setDeliveryDestination(''); setDeliveryAddress(''); }}
                      className="flex flex-col items-center gap-1.5 py-4 rounded-xl border-2 border-gray-200 hover:border-rose-400 hover:bg-rose-50 text-gray-600 hover:text-rose-700 font-semibold transition-all text-xs active:scale-95"
                    >
                      <span className="text-2xl">📦</span>
                      Livraison / Expédition
                      {shippingFree || launchOffer
                        ? <span className="text-[10px] text-emerald-600 font-bold">Offerte 🎁</span>
                        : <span className="text-[10px] text-gray-400">8 €</span>
                      }
                    </button>
                  </div>
                </div>
              );
            })()}
          </>
        )}

        {/* ══ CATALOGUE ══════════════════════════════════════════════════════ */}
        {tab === 'catalogue' && (
          <>
            {/* Banners d'état dans le catalogue */}
            {!canEdit && isPastDeadline && (
              <div className="flex items-center gap-2 p-3 bg-gray-50 rounded-xl border border-gray-200">
                <svg className="w-4 h-4 text-gray-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                <p className="text-xs text-gray-700 font-semibold">La date limite de sélection est dépassée (après le 28). Rendez-vous le mois prochain.</p>
              </div>
            )}
            {!canEdit && currentOrder && currentOrder?.statut_livraison === 'en_livraison' && (
              <div className="flex items-center gap-2 p-3 bg-blue-50 rounded-xl border border-blue-200">
                <svg className="w-4 h-4 text-blue-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0" /></svg>
                <p className="text-xs text-blue-800 font-semibold">Votre box est en cours de livraison — plus de modifications possibles.</p>
              </div>
            )}
            {canEdit && quotaAmount > 0 && quotaRemaining <= 0 && (
              <div className="flex items-center gap-2 p-3 bg-violet-50 rounded-xl border border-violet-200">
                <svg className="w-4 h-4 text-violet-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" /></svg>
                <p className="text-xs text-violet-800 font-semibold">Quota épuisé. Vous pouvez encore ajouter des produits en payant le surplus via carte bancaire.</p>
              </div>
            )}
            {/* Search */}
            <div className="relative">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); if (e.target.value) setSelectedCategory(null); }}
                placeholder="Rechercher un produit…"
                className="w-full pl-9 pr-9 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-rose-200 shadow-sm"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-300 hover:text-gray-500">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              )}
            </div>

            {loadingProducts ? (
              // Skeleton
              <div className="grid grid-cols-2 gap-3">
                {[...Array(6)].map((_, i) => <SkeletonProductCard key={i} />)}
              </div>
            ) : searchQuery ? (
              // Search results — flat list grouped
              groupedCatalog.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center shadow-sm border border-gray-100">
                  <p className="text-sm text-gray-400">Aucun produit pour "{searchQuery}"</p>
                </div>
              ) : (
                <div className="space-y-5">
                  {groupedCatalog.map(({ cat, products: catProds }) => (
                    <div key={cat.id}>
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">{cat.name}</p>
                      <div className="grid grid-cols-3 gap-2">
                        {catProds.map((p) => (
                          <ProductCard
                            key={p.id}
                            product={p}
                            inCart={orderItems.find((i) => i.product_id === p.id)}
                            canAdd={canEdit && p.stock > 0}
                            canEdit={canEdit}
                            onAdd={() => p.has_color_variants ? handleAddProductClick(p) : addProduct(p)}
                            onRemove={(id) => removeProduct(id)}
                            onDetail={() => setDetailProduct(p)}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : selectedCategory ? (
              // Category drill-down
              <>
                <button
                  onClick={() => setSelectedCategory(null)}
                  className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
                  </svg>
                  Toutes les catégories
                </button>

                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ backgroundColor: selectedCategory.color + '25' }}>
                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: selectedCategory.color }} />
                  </div>
                  <h2 className="text-base font-bold text-gray-900">{selectedCategory.name}</h2>
                  <span className="text-xs text-gray-400">
                    ({products.filter((p) => p.category === selectedCategory.name).length} produits)
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {products
                    .filter((p) => p.category === selectedCategory.name)
                    .map((p) => (
                      <ProductCard
                        key={p.id}
                        product={p}
                        inCart={orderItems.find((i) => i.product_id === p.id)}
                        canAdd={canEdit && p.stock > 0}
                        canEdit={canEdit}
                        onAdd={() => p.has_color_variants ? handleAddProductClick(p) : addProduct(p)}
                        onRemove={(id) => removeProduct(id)}
                        onDetail={() => setDetailProduct(p)}
                      />
                    ))
                  }
                </div>
              </>
            ) : (
              // Category grid
              groupedCatalog.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center shadow-sm border border-gray-100">
                  <p className="text-sm text-gray-400">Aucune catégorie disponible pour le moment.</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {groupedCatalog.map(({ cat, allProducts: catProds }) => {
                    const previews = catProds.filter((p) => p.image_url).slice(0, 3);
                    return (
                      <button
                        key={cat.id}
                        onClick={() => setSelectedCategory(cat)}
                        className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden hover:shadow-md transition-shadow text-left active:scale-[0.98]"
                      >
                        {/* Color strip */}
                        <div className="h-1.5 w-full" style={{ backgroundColor: cat.color }} />

                        {/* Preview thumbnails */}
                        <div className="flex gap-0.5 h-20 bg-gray-50">
                          {previews.length > 0 ? (
                            previews.map((p) => (
                              <div key={p.id} className="flex-1 overflow-hidden relative" style={{ flexBasis: previews.length === 1 ? '100%' : '33.3%' }}>
                                <img
                                  src={p.image_url!}
                                  alt={p.name}
                                  className="w-full h-full object-cover"
                                  loading="lazy"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                                    const fb = e.currentTarget.nextElementSibling as HTMLElement | null;
                                    if (fb) fb.style.display = 'flex';
                                  }}
                                />
                                <div className="absolute inset-0 items-center justify-center hidden" style={{ backgroundColor: cat.color + '20' }}>
                                  <div className="w-6 h-6 rounded-full opacity-50" style={{ backgroundColor: cat.color }} />
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="flex-1 flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${cat.color}20, ${cat.color}05)` }}>
                              <div className="w-10 h-10 rounded-full opacity-30" style={{ backgroundColor: cat.color }} />
                            </div>
                          )}
                        </div>

                        {/* Info */}
                        <div className="p-3">
                          <p className="text-sm font-bold text-gray-800 leading-tight">{cat.name}</p>
                          <p className="text-[11px] text-gray-400 mt-0.5">{catProds.length} produit{catProds.length > 1 ? 's' : ''}</p>
                          <div className="flex items-center gap-1 mt-1.5">
                            <span className="text-[11px] text-rose-500 font-semibold">Voir les produits</span>
                            <svg className="w-3 h-3 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                            </svg>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            )}
          </>
        )}

        {/* ══ FORMULE (abonnement) ═══════════════════════════════════════════ */}
        {tab === 'abonnement' && (
          <div className="space-y-4">
            {/* Current plan */}
            <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center">
                  <svg className="w-5 h-5 text-rose-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
                  </svg>
                </div>
                <div>
                  <h2 className="text-base font-bold text-gray-900">{clientUser.planName}</h2>
                  <p className="text-xs text-gray-400">Votre formule actuelle</p>
                </div>
                {isElite && (
                  <span className="ml-auto text-xs font-bold px-2 py-0.5 rounded-full bg-gradient-to-r from-rose-500 to-pink-500 text-white">
                    ✦ Elite
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-rose-50 rounded-xl p-3">
                  <p className="text-xs text-rose-400 mb-0.5">Forfait mensuel</p>
                  <p className="text-lg font-bold text-rose-700 tabular-nums">{planData?.price ?? clientUser.planPrice} €</p>
                </div>
                <div className="bg-pink-50 rounded-xl p-3">
                  <p className="text-xs text-pink-400 mb-0.5">Quota produits</p>
                  <p className="text-lg font-bold text-pink-700 tabular-nums">{quotaAmount} €</p>
                </div>
                <div className="bg-gray-50 rounded-xl p-3 col-span-2">
                  <p className="text-xs text-gray-400 mb-0.5">Livraison</p>
                  <p className="text-sm font-semibold text-gray-700">
                    {shippingFree ? '✓ Offerte' : `${shippingCost.toFixed(2)} € par box`}
                  </p>
                </div>
                {nextBillingDate && (
                  <div className="bg-amber-50 rounded-xl p-3 col-span-2 flex items-center gap-2">
                    <span className="text-base">📅</span>
                    <div>
                      <p className="text-xs text-amber-500 mb-0.5">Prochain prélèvement</p>
                      <p className="text-sm font-semibold text-amber-800">
                        {new Date(nextBillingDate).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* WhatsApp SAV */}
            <a
              href={`${WA_LINK}?text=${encodeURIComponent('Bonjour 💅\n\nJe suis abonnée à la box beauté LMDE et j\'ai besoin d\'aide.\n\nPouvez-vous me contacter ? Merci !')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-4 bg-[#25D366] text-white rounded-2xl px-5 py-4 shadow-sm"
            >
              <svg className="w-7 h-7 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
              <div className="flex-1">
                <p className="font-bold text-sm">Contacter le service client</p>
                <p className="text-xs opacity-90">Disponible via WhatsApp · Réponse rapide</p>
              </div>
              <svg className="w-4 h-4 shrink-0 opacity-80" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
            </a>

            {/* Gift surprise */}
            {hasSurpriseGift ? (
              <div className="bg-gradient-to-r from-rose-500 to-pink-500 rounded-2xl p-4 text-white shadow-sm">
                <div className="flex items-center gap-3">
                  <span className="text-3xl">🎁</span>
                  <div>
                    <p className="text-sm font-bold">Cadeau surprise offert chaque mois</p>
                    <p className="text-xs opacity-80 mt-0.5">Inclus dans votre formule {clientUser.planName}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-rose-50 border border-rose-100 rounded-2xl p-4">
                <div className="flex items-start gap-3">
                  <span className="text-2xl mt-0.5">🎁</span>
                  <div>
                    <p className="text-sm font-semibold text-gray-800">Cadeau surprise chaque mois</p>
                    <p className="text-xs text-gray-500 mt-0.5">Passez en Pro pour recevoir un cadeau surprise chaque mois !</p>
                    {upgradePlans.length > 0 && (
                      <button
                        onClick={() => { setUpgradeTarget(upgradePlans[0].name); setShowUpgradeModal(true); }}
                        className="mt-2 text-xs font-bold text-rose-500 hover:text-rose-600"
                      >
                        Découvrir la formule Pro →
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Avis sur l'application */}
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">⭐</span>
                <h3 className="text-sm font-bold text-gray-800">
                  {review ? 'Votre avis' : 'Donnez votre avis sur l\'application'}
                </h3>
              </div>
              {review && (
                <p className="text-[11px] text-gray-400">Votre avis a été enregistré. Vous pouvez le modifier ci-dessous.</p>
              )}
              {/* Étoiles */}
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setReviewRating(star)}
                    onMouseEnter={() => setReviewHover(star)}
                    onMouseLeave={() => setReviewHover(0)}
                    className="text-2xl transition-transform hover:scale-110 focus:outline-none"
                  >
                    <span className={(reviewHover || reviewRating) >= star ? 'text-amber-400' : 'text-gray-200'}>★</span>
                  </button>
                ))}
                {reviewRating > 0 && (
                  <span className="ml-2 text-xs text-gray-500">
                    {['', 'Mauvais', 'Passable', 'Bien', 'Très bien', 'Excellent !'][reviewRating]}
                  </span>
                )}
              </div>
              {/* Commentaire */}
              <textarea
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Laissez un commentaire (optionnel)…"
                rows={3}
                className="w-full text-xs rounded-xl border border-gray-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-rose-300 resize-none text-gray-700 placeholder-gray-300"
              />
              <button
                onClick={submitReview}
                disabled={submittingReview || reviewRating === 0}
                className="w-full py-2.5 bg-rose-500 text-white rounded-xl text-xs font-bold hover:bg-rose-600 transition-colors disabled:opacity-40"
              >
                {submittingReview ? '…' : review ? '✏️ Mettre à jour mon avis' : '📩 Envoyer mon avis'}
              </button>
            </div>

            {/* How it works */}
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
              <h3 className="text-sm font-semibold text-gray-800 mb-2">Comment ça marche ?</h3>
              <ul className="space-y-2 text-xs text-gray-500">
                {[
                  `Parcourez le catalogue et sélectionnez jusqu'à ${quotaAmount} € de produits.`,
                  `Confirmez votre box avant le ${deadlineDay} du mois.`,
                  'Votre conseillère prépare et expédie votre box.',
                  hasSurpriseGift ? 'Un cadeau surprise est glissé dans chaque box !' : null,
                ].filter(Boolean).map((step, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="w-5 h-5 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 text-[10px] font-bold">{i + 1}</span>
                    {step}
                  </li>
                ))}
              </ul>
            </div>

            {/* Upgrade section */}
            {upgradePlans.length > 0 && (
              <div>
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">Changer de formule</p>
                <div className="space-y-3">
                  {upgradePlans.map((plan) => (
                    <div key={plan.id} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 flex items-center gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <p className="text-sm font-bold text-gray-900">{plan.name}</p>
                          {plan.name === 'Elite' && <span className="text-[10px] font-bold bg-gradient-to-r from-rose-500 to-pink-500 text-white px-1.5 py-0.5 rounded-full">TOP</span>}
                        </div>
                        <p className="text-xs text-gray-500">
                          {plan.quota_amount} € de produits · {plan.shipping_free ? 'Livraison offerte' : `Livraison ${plan.shipping_cost} €`}
                        </p>
                        {plan.description && <p className="text-[11px] text-gray-400 mt-0.5 truncate">{plan.description}</p>}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-base font-bold text-rose-600 tabular-nums">{plan.price} €</p>
                        <p className="text-[10px] text-gray-400">/mois</p>
                        <button
                          onClick={() => { setUpgradeTarget(plan.name); setShowUpgradeModal(true); }}
                          className="mt-1.5 text-xs font-bold text-white bg-rose-500 px-2.5 py-1 rounded-lg hover:bg-rose-600 transition-colors"
                        >
                          Passer à {plan.name}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Unsubscribe button */}
            {unsubStep === 'idle' && (
              <div className="pt-2">
                <button
                  onClick={() => setUnsubStep('recovery')}
                  className="w-full py-3 text-xs font-semibold text-gray-400 hover:text-red-500 transition-colors"
                >
                  Se désabonner
                </button>
              </div>
            )}

            {/* Step done */}
            {unsubStep === 'done' && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 text-center space-y-3">
                <p className="text-2xl">💔</p>
                <p className="text-sm font-bold text-gray-800">Abonnement annulé</p>
                <p className="text-xs text-gray-500">Votre abonnement a bien été résilié. Vous pouvez nous recontacter à tout moment pour vous réabonner.</p>
                <a
                  href={`https://wa.me/596${process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? '0696000000'}?text=${encodeURIComponent('Bonjour, je souhaite me réabonner à la box beauté LMDE 💅')}`}
                  className="inline-block mt-2 text-xs font-bold text-green-600 hover:text-green-700"
                  target="_blank" rel="noopener noreferrer"
                >
                  Nous contacter pour se réabonner →
                </a>
              </div>
            )}
          </div>
        )}

        {/* ══ HISTORIQUE ════════════════════════════════════════════════════ */}
        {/* ══ MESSAGES ══════════════════════════════════════════════════════════ */}
        {tab === 'messages' && (
          <div className="space-y-3">
            <h2 className="text-sm font-bold text-gray-700 px-1">🔔 Mes notifications</h2>
            {loadingNotifs ? (
              <div className="flex justify-center py-10">
                <div className="w-6 h-6 border-2 border-rose-400 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : notifications.length === 0 ? (
              <div className="bg-white rounded-2xl p-10 shadow-sm border border-gray-100 text-center">
                <p className="text-3xl mb-3">📭</p>
                <p className="text-sm text-gray-400">Aucune notification pour le moment</p>
              </div>
            ) : notifications.map((n) => (
              <div key={n.id} className={`bg-white rounded-2xl p-4 shadow-sm border flex gap-3 ${!n.is_read ? 'border-rose-200 bg-rose-50' : 'border-gray-100'}`}>
                <div className="text-xl shrink-0 mt-0.5">
                  {n.type === 'success' ? '✅' : n.type === 'warning' ? '⚠️' : n.type === 'reminder' ? '⏰' : '💬'}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-gray-800">{n.title}</p>
                  <p className="text-sm text-gray-600 mt-0.5 whitespace-pre-wrap">{n.message}</p>
                  <p className="text-[10px] text-gray-400 mt-1.5">
                    {new Date(n.created_at).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ══ FAQ ══════════════════════════════════════════════════════════════ */}
        {tab === 'faq' && (
          <div className="space-y-3">
            <h2 className="text-sm font-bold text-gray-700 px-1">❓ Questions fréquentes</h2>

            <p className="text-xs font-bold text-rose-500 px-1 pt-1">📦 MA BOX</p>
            {[
              {
                q: 'Quand puis-je composer ma box ?',
                a: 'Du 1er au 28 de chaque mois.',
              },
              {
                q: 'Que se passe-t-il si je ne compose pas avant le 28 ?',
                a: "Nous composons automatiquement votre box selon vos préférences et votre historique d'achats. Vous recevez une notification de rappel avant le 28.",
              },
              {
                q: "Puis-je modifier ma sélection après l'avoir envoyée ?",
                a: "Oui, mais uniquement si la commande n'est pas encore en préparation. Depuis le portail, vous pouvez annuler votre sélection et la refaire tant que le statut est « Confirmée ». Une fois en préparation ou expédiée, aucune modification n'est possible. En cas d'urgence, contactez directement LMDE par WhatsApp.",
              },
              {
                q: 'Puis-je dépasser mon quota dans l\'application ?',
                a: "Non. Le quota est limité à votre formule dans l'application. Si vous souhaitez commander des produits supplémentaires au-delà de votre quota, cela se fait uniquement en boutique ou via la boutique en ligne, et sera facturé séparément.",
              },
              {
                q: 'Mon quota non utilisé est-il reporté au mois suivant ?',
                a: 'Non. Le quota est valable uniquement pour le mois en cours. Il ne se reporte pas.',
              },
            ].map((item, i) => (
              <FaqItem key={`box-${i}`} question={item.q} answer={item.a} />
            ))}

            <p className="text-xs font-bold text-rose-500 px-1 pt-2">🚚 LIVRAISON & EXPÉDITION</p>
            {[
              {
                q: 'La livraison est-elle incluse dans mon abonnement ?',
                a: "Cela dépend de votre formule :\n\n• Starter (89€) → livraison en option, +8€\n• Pro (149€) → livraison offerte\n• Elite (229€) → expédition offerte (Martinique, Guadeloupe, Guyane, France)",
              },
              {
                q: "Quel est le tarif de livraison ou d'expédition ?",
                a: 'Le tarif est de 8€ quelle que soit la destination : Martinique, Guadeloupe, Guyane ou France métropolitaine. Ce tarif est identique pour toutes les zones.',
              },
              {
                q: 'Comment activer l\'option livraison sur le Starter ?',
                a: 'Dans votre espace abonnement, cliquez sur "Activer la livraison (+8€)". Le paiement est prélevé automatiquement sur votre carte enregistrée.',
              },
              {
                q: 'Puis-je choisir le retrait en boutique ?',
                a: "Oui, le retrait en boutique est toujours disponible et gratuit pour toutes les formules. Si vous venez récupérer votre box sur place, elle est disponible immédiatement dès confirmation de votre sélection.",
              },
              {
                q: 'Dans quel délai vais-je recevoir ma box ?',
                a: "• Retrait en boutique → disponible immédiatement\n• Livraison ou expédition → 2 à 5 jours ouvrés après confirmation de votre sélection",
              },
            ].map((item, i) => (
              <FaqItem key={`livraison-${i}`} question={item.q} answer={item.a} />
            ))}

            <p className="text-xs font-bold text-rose-500 px-1 pt-2">💳 PAIEMENT & ABONNEMENT</p>
            {[
              {
                q: 'Quand est prélevé mon abonnement ?',
                a: "Votre abonnement est prélevé chaque mois à la date anniversaire de votre souscription. Par exemple, si vous avez souscrit le 10 juin, vous serez prélevée le 10 de chaque mois.",
              },
              {
                q: 'Que se passe-t-il si le paiement échoue ?',
                a: "Vous recevez une notification immédiatement. Votre box est mise en attente jusqu'à régularisation du paiement. Pensez à vérifier que votre carte est à jour.",
              },
              {
                q: 'Puis-je changer de formule ?',
                a: "Oui, à tout moment. Le changement prend effet le mois suivant. Contactez le service client LMDE pour toute modification.",
              },
              {
                q: 'Puis-je suspendre ou annuler mon abonnement ?',
                a: "Oui. Contactez le service client LMDE directement. Aucun prélèvement ne sera effectué le mois suivant si la demande est faite dans les délais.",
              },
            ].map((item, i) => (
              <FaqItem key={`paiement-${i}`} question={item.q} answer={item.a} />
            ))}

            <p className="text-xs font-bold text-rose-500 px-1 pt-2">🏆 POINTS FIDÉLITÉ & QUOTA</p>
            {[
              {
                q: 'Puis-je utiliser mes points fidélité dans ma box ?',
                a: "Non. Les points de fidélité ne s'appliquent pas sur le quota de votre box. Votre quota reste toujours le même selon votre formule.",
              },
              {
                q: 'À quoi servent mes points fidélité alors ?',
                a: "Vos achats d'abonnement vous rapportent des points, mais ces points sont utilisables uniquement sur vos achats hors abonnement, c'est-à-dire en boutique ou sur la boutique en ligne. Ils ne réduisent pas votre quota mensuel.",
              },
              {
                q: 'Les produits en rupture de stock sont-ils remplacés ?',
                a: "Oui. Si un produit de votre sélection est en rupture, nous vous proposons une alternative de valeur équivalente et vous en informons.",
              },
            ].map((item, i) => (
              <FaqItem key={`fidelite-${i}`} question={item.q} answer={item.a} />
            ))}

            <p className="text-xs font-bold text-rose-500 px-1 pt-2">📱 MON APPLICATION</p>
            {[
              {
                q: 'Comment installer l\'application sur mon téléphone ?',
                a: "• iPhone → Ouvrez Safari, allez sur lmdecaisse.com/client-portal/login, appuyez sur le bouton Partager ↑ puis \"Sur l'écran d'accueil\"\n• Android → Ouvrez Chrome, allez sur lmdecaisse.com/client-portal/login, appuyez sur le menu ⋮ puis \"Installer l'application\"",
              },
              {
                q: 'Comment voir mes notifications ?',
                a: "Dans votre espace, allez sur l'onglet \"🔔 Mes messages\". Un badge rouge indique les messages non lus.",
              },
              {
                q: "J'ai oublié mon code PIN, que faire ?",
                a: "Contactez directement le service client LMDE. Nous vous générons un nouveau code immédiatement.",
              },
            ].map((item, i) => (
              <FaqItem key={`app-${i}`} question={item.q} answer={item.a} />
            ))}
          </div>
        )}

        {tab === 'historique' && (
          <div className="space-y-3">
            {(() => {
              const histOrders = pastOrders.filter(o => o.id !== currentOrder?.id);
              if (histOrders.length === 0) {
                return (
                  <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center">
                    <p className="text-2xl mb-2">📦</p>
                    <p className="text-sm text-gray-400">Aucune commande passée</p>
                    <p className="text-xs text-gray-300 mt-1">Votre historique apparaîtra ici dès votre première box livrée</p>
                  </div>
                );
              }
              return histOrders.map((order) => {
              const items = pastOrderItems[order.id] ?? [];
              const isExpanded = expandedPastOrder === order.id;
              const isReordering = reordering === order.id;
              const monthLabel = new Date(order.order_month + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
              const createdLabel = order.created_at
                ? new Date(order.created_at).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
                : null;
              return (
                <div key={order.id} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                  {/* Header row */}
                  <button
                    className="w-full flex items-center justify-between px-4 py-3 text-left"
                    onClick={() => setExpandedPastOrder(isExpanded ? null : order.id)}
                  >
                    <div>
                      <span className="text-sm font-bold text-gray-800 capitalize">
                        {monthLabel}
                      </span>
                      {createdLabel && (
                        <p className="text-[10px] text-gray-400 mt-0.5">Commande du {createdLabel}</p>
                      )}
                      <span className="text-xs text-gray-400 block mt-0.5">
                        {items.length > 0 ? `${items.length} produit${items.length > 1 ? 's' : ''}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${STATUS_COLOR[orderDisplayKey(order.status, order.statut_livraison)]}`}>
                        {STATUS_LABEL[orderDisplayKey(order.status, order.statut_livraison)]}
                      </span>
                      <svg className={`w-4 h-4 text-gray-300 transition-transform ${isExpanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                      </svg>
                    </div>
                  </button>

                  {/* Totals summary */}
                  <div className="grid grid-cols-3 gap-2 text-center px-4 pb-3 border-b border-gray-50">
                    <div>
                      <p className="text-[10px] text-gray-400">Produits</p>
                      <p className="text-sm font-bold text-gray-700 tabular-nums">{(order.total_sell_price ?? 0).toFixed(2)} €</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-gray-400">Livraison</p>
                      <p className="text-sm font-bold">
                        {(order.shipping_cost ?? 0) === 0
                          ? <span className="text-emerald-600">Offerte</span>
                          : <span className="text-gray-700 tabular-nums">{(order.shipping_cost ?? 0).toFixed(2)} €</span>}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-gray-400">Forfait</p>
                      <p className="text-sm font-bold text-rose-600 tabular-nums">{clientUser.planPrice.toFixed(2)} €</p>
                    </div>
                  </div>

                  {/* Expanded: product list + reorder button */}
                  {isExpanded && (
                    <div className="px-4 py-3 space-y-3">
                      {items.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-2">Aucun produit enregistré pour cette box</p>
                      ) : (
                        <div className="space-y-2">
                          {items.map((item) => (
                            <div key={item.id} className="flex items-center gap-3">
                              {item.product?.image_url ? (
                                <img src={item.product.image_url} alt={item.product?.name} className="w-10 h-10 rounded-xl object-cover border border-gray-100 shrink-0" />
                              ) : (
                                <div className="w-10 h-10 rounded-xl bg-rose-50 flex items-center justify-center shrink-0">
                                  <span className="text-lg">💄</span>
                                </div>
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-semibold text-gray-800 truncate">{item.product?.name ?? 'Produit'}</p>
                                {item.color_variant && (
                                  <p className="text-[10px] text-gray-400">{item.color_variant}</p>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-xs font-bold text-gray-700">{item.unit_sell_price.toFixed(2)} €</p>
                                {item.quantity > 1 && <p className="text-[10px] text-gray-400">× {item.quantity}</p>}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Reorder button */}
                      {items.length > 0 && canEdit && (
                        <button
                          onClick={() => reorderFromPast(order.id)}
                          disabled={isReordering}
                          className="w-full mt-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-500 text-white text-sm font-bold hover:bg-rose-600 transition-colors disabled:opacity-60"
                        >
                          {isReordering ? (
                            <>
                              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"/>
                              </svg>
                              Ajout en cours…
                            </>
                          ) : (
                            <>🔁 Reprendre cette commande</>
                          )}
                        </button>
                      )}

                      {/* Invoice download button */}
                      {items.length > 0 && order.status !== 'open' && order.status !== 'cancelled' && (
                        <button
                          onClick={() => downloadInvoice(order, items)}
                          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-rose-200 bg-white text-rose-600 text-sm font-semibold hover:bg-rose-50 transition-colors"
                        >
                          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m.75 12l3 3m0 0l3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
                          </svg>
                          Télécharger la facture (PDF)
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            });
          })()}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function FaqItem({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full px-4 py-4 flex items-center justify-between gap-3 text-left"
      >
        <span className="text-sm font-semibold text-gray-800">{question}</span>
        <span className={`text-gray-400 text-lg shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>
      {open && (
        <div className="px-4 pb-4 text-sm text-gray-600 leading-relaxed border-t border-gray-50 pt-3">
          {answer}
        </div>
      )}
    </div>
  );
}

interface ProductCardProps {
  product: PortalProduct;
  inCart: OrderItem | undefined;
  canAdd: boolean;
  canEdit: boolean;
  onAdd: () => void;
  onRemove: (id: string) => void;
  onDetail: () => void;
}

function ProductCard({ product, inCart, canAdd, canEdit, onAdd, onRemove, onDetail }: ProductCardProps) {
  const isOutOfStock = product.stock <= 0;

  return (
    <div className={`bg-white rounded-xl shadow-sm border overflow-hidden flex flex-col ${isOutOfStock ? 'border-red-200 opacity-80' : 'border-gray-100'}`}>
      {/* Image */}
      <div className="relative cursor-pointer" onClick={onDetail}>
        {product.image_url ? (
          <img src={product.image_url} alt={product.name} className={`w-full h-24 object-cover ${isOutOfStock ? 'grayscale' : ''}`} loading="lazy" />
        ) : (
          <div className="w-full h-24 bg-rose-50 flex items-center justify-center">
            <svg className="w-7 h-7 text-rose-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909" />
            </svg>
          </div>
        )}
        {/* RUPTURE badge */}
        {isOutOfStock && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/20">
            <span className="text-[10px] font-black bg-red-600 text-white px-2 py-0.5 rounded tracking-widest uppercase shadow">
              RUPTURE
            </span>
          </div>
        )}
        {/* Low stock warning */}
        {!isOutOfStock && product.stock <= 4 && (
          <span className="absolute top-1 left-1 text-[8px] font-bold bg-amber-400 text-white px-1 py-0.5 rounded leading-none">
            {product.stock} restant{product.stock > 1 ? 's' : ''}
          </span>
        )}
        {inCart && !isOutOfStock && (
          <span className="absolute top-1 right-1 w-4 h-4 bg-rose-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
            {inCart.quantity}
          </span>
        )}
      </div>

      {/* Info */}
      <div className="p-2 flex flex-col flex-1">
        <p className="text-[11px] font-bold text-gray-800 leading-tight line-clamp-2 flex-1">{product.name}</p>
        {product.description && (
          <p className="text-[10px] text-gray-400 line-clamp-1 mt-0.5">{product.description}</p>
        )}
        <div className="flex items-center justify-between mt-1.5">
          <span className={`text-xs font-bold tabular-nums ${isOutOfStock ? 'text-gray-400' : 'text-rose-600'}`}>
            {product.sell_price_ttc.toFixed(2)} €
          </span>
          {isOutOfStock ? (
            <span className="text-[9px] font-bold text-red-500 uppercase tracking-wide">Indisponible</span>
          ) : inCart ? (
            <div className="flex items-center gap-1">
              <button onClick={() => onRemove(inCart.id)} className="w-5 h-5 rounded-full border border-gray-200 flex items-center justify-center text-gray-500 hover:bg-gray-50">
                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 12h-15" /></svg>
              </button>
              <span className="text-[10px] font-bold text-gray-700">{inCart.quantity}</span>
              <button onClick={onAdd} disabled={!canAdd} className="w-5 h-5 rounded-full bg-rose-500 flex items-center justify-center text-white hover:bg-rose-600 disabled:opacity-30">
                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
              </button>
            </div>
          ) : (
            <button onClick={onAdd} disabled={!canAdd} className="w-6 h-6 rounded-full bg-rose-500 flex items-center justify-center text-white hover:bg-rose-600 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function OffersCarousel({
  upgradePlans,
  onSelect,
}: {
  upgradePlans: SubscriptionPlan[];
  onSelect: (plan: SubscriptionPlan) => void;
}) {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (upgradePlans.length <= 1) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % upgradePlans.length), 4500);
    return () => clearInterval(t);
  }, [upgradePlans.length]);

  const plan = upgradePlans[idx];
  if (!plan) return null;

  return (
    <div className="relative overflow-hidden rounded-2xl shadow-md" style={{ background: 'linear-gradient(135deg, #ec4899 0%, #a855f7 100%)' }}>
      {/* Animated shimmer line */}
      <div className="absolute top-0 left-0 right-0 h-0.5 bg-white/30 animate-pulse" />

      <div className="p-4 text-white">
        {/* Badge + dots */}
        <div className="flex items-center justify-between mb-3">
          <span className="animate-pulse inline-flex items-center gap-1.5 text-[10px] font-bold bg-white/20 border border-white/30 px-2.5 py-1 rounded-full tracking-wide">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping inline-block" />
            OFFRE DU MOMENT
          </span>
          {upgradePlans.length > 1 && (
            <div className="flex gap-1.5">
              {upgradePlans.map((_, i) => (
                <button
                  key={i}
                  onClick={() => setIdx(i)}
                  className={`rounded-full transition-all ${i === idx ? 'w-4 h-1.5 bg-white' : 'w-1.5 h-1.5 bg-white/40'}`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Content */}
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-lg font-bold leading-tight">Formule {plan.name}</p>
            <p className="text-xs text-white/80 mt-0.5">
              {plan.quota_amount} € de produits · {plan.shipping_free ? 'Livraison offerte ✓' : `Livraison ${plan.shipping_cost} €`}
            </p>
            <div className="mt-2 flex items-baseline gap-1">
              <span className="text-2xl font-black tabular-nums">{plan.price} €</span>
              <span className="text-xs text-white/70">/mois</span>
            </div>
          </div>
          <button
            onClick={() => onSelect(plan)}
            className="shrink-0 px-4 py-2.5 bg-white text-rose-600 rounded-xl text-xs font-bold hover:bg-rose-50 transition-colors whitespace-nowrap shadow-sm"
          >
            Passer à {plan.name} →
          </button>
        </div>
      </div>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="bg-white rounded-xl p-3 shadow-sm border border-gray-100 flex items-center gap-3 animate-pulse">
      <div className="w-12 h-12 rounded-lg bg-gray-100 shrink-0" />
      <div className="flex-1 space-y-2">
        <div className="h-3 bg-gray-100 rounded w-3/4" />
        <div className="h-2.5 bg-gray-100 rounded w-1/2" />
      </div>
    </div>
  );
}

function SkeletonProductCard() {
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden animate-pulse">
      <div className="w-full h-24 bg-gray-100" />
      <div className="p-2 space-y-1.5">
        <div className="h-3 bg-gray-100 rounded" />
        <div className="h-2.5 bg-gray-100 rounded w-2/3" />
        <div className="h-4 bg-gray-100 rounded w-1/2" />
      </div>
    </div>
  );
}

function SmallSpinner() {
  return (
    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

function FullscreenSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-rose-50">
      <svg className="w-7 h-7 animate-spin text-rose-400" fill="none" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
    </div>
  );
}
