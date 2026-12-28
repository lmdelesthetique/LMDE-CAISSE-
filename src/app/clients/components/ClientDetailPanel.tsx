'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Icon from '@/components/ui/AppIcon';
import { normalizePhone } from '@/lib/utils/phoneUtils';
import ProDevisPanel from './ProDevisPanel';
import {
  clientService,
  type Client,
  type ClientPurchase,
  type LoyaltyTransaction,
  type ClientSubscription,
  type ClientInternalNote,
  getClientDiscount,
} from '@/lib/services/clientService';
import { loyaltyService, getNextTier, pointsToNextTier, REWARD_TYPE_ICONS, REWARD_TYPE_LABELS, type LoyaltyTier, type LoyaltyRedemption, type ClientLoyaltyReward } from '@/lib/services/loyaltyService';

function countryFlag(country: string): string {
  const c = country.toLowerCase().trim();
  if (c === 'martinique' || c === 'martinique (france)') return '🇲🇶';
  if (c === 'guadeloupe' || c === 'guadeloupe (france)') return '🇬🇵';
  if (c === 'réunion' || c === 'reunion' || c === 'la réunion') return '🇷🇪';
  if (c === 'guyane' || c === 'guyane française') return '🇬🇫';
  if (c === 'france' || c === 'france métropolitaine' || c === 'france metropolitaine') return '🇫🇷';
  if (c === 'belgique' || c === 'belgium') return '🇧🇪';
  if (c === 'suisse' || c === 'switzerland') return '🇨🇭';
  if (c === 'canada') return '🇨🇦';
  if (c === 'usa' || c === 'états-unis' || c === 'etats-unis') return '🇺🇸';
  if (c === 'royaume-uni' || c === 'uk' || c === 'united kingdom') return '🇬🇧';
  return '🌍';
}

interface SubscriptionPlan {
  id: string;
  name: string;
  price: number;
  quota_amount: number;
  shipping_free: boolean;
  shipping_cost: number;
  description: string | null;
}

interface ClientDetailPanelProps {
  client: Client;
  purchases: ClientPurchase[];
  loyaltyTransactions: LoyaltyTransaction[];
  subscription: ClientSubscription | null;
  notes: ClientInternalNote[];
  onEdit: () => void;
  onClose: () => void;
  onClientUpdated: (c: Client) => void;
  onNotesUpdated: (notes: ClientInternalNote[]) => void;
  onSubscriptionUpdated: (sub: ClientSubscription | null) => void;
  onDeleted?: () => void;
}

const TIER_CONFIG = {
  bronze: { label: 'Bronze', color: 'text-amber-700 bg-amber-50 border-amber-200' },
  silver: { label: 'Argent', color: 'text-slate-600 bg-slate-50 border-slate-200' },
  gold: { label: 'Or', color: 'text-yellow-700 bg-yellow-50 border-yellow-200' },
  platinum: { label: 'Platine', color: 'text-purple-700 bg-purple-50 border-purple-200' },
};

const STATUS_CONFIG = {
  completed: { label: 'Complété', color: 'text-emerald-700 bg-emerald-50' },
  refunded: { label: 'Remboursé', color: 'text-red-700 bg-red-50' },
  partial_refund: { label: 'Remb. partiel', color: 'text-amber-700 bg-amber-50' },
  cancelled: { label: 'Annulé', color: 'text-muted-foreground bg-muted' },
};

const STRIPE_PAYMENT_LINKS: Record<string, string> = {
  starter: 'https://buy.stripe.com/14A4gAdjtgy3cb89pJ7IY06',
  pro:     'https://buy.stripe.com/aFa28sdjt95B2Ay45p7IY08',
  elite:   'https://buy.stripe.com/6oUdRaa7h3Lh8YWeK37IY07',
};

function getStripePaymentLink(planName: string, email?: string | null): string | null {
  const lower = (planName ?? '').toLowerCase();
  for (const [key, url] of Object.entries(STRIPE_PAYMENT_LINKS)) {
    if (lower.includes(key)) return email ? `${url}?prefilled_email=${encodeURIComponent(email)}` : url;
  }
  return null;
}

const SUB_STATUS_CONFIG = {
  active: { label: 'Actif', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  inactive: { label: 'Inactif', color: 'text-slate-600 bg-slate-50 border-slate-200' },
  expired: { label: 'Expiré', color: 'text-red-700 bg-red-50 border-red-200' },
  suspended: { label: 'Suspendu', color: 'text-amber-700 bg-amber-50 border-amber-200' },
  pending: { label: 'En attente', color: 'text-blue-700 bg-blue-50 border-blue-200' },
};

const CLIENT_TYPE_CONFIG: Record<string, { label: string; color: string }> = {
  particulier: { label: 'Particulier', color: 'text-blue-700 bg-blue-50 border-blue-200' },
  professionnel: { label: 'Pro', color: 'text-indigo-700 bg-indigo-50 border-indigo-200' },
  vip: { label: 'VIP', color: 'text-yellow-700 bg-yellow-50 border-yellow-200' },
  abonne: { label: 'Abonné', color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  non_abonne: { label: 'Non abonné', color: 'text-slate-600 bg-slate-50 border-slate-200' },
};

const DISCOUNT_OPTIONS = [
  { value: 'pro_5', label: 'Pro -5%', percent: 5 },
  { value: 'pro_10', label: 'Pro -10%', percent: 10 },
  { value: 'pro_15', label: 'Pro -15%', percent: 15 },
  { value: 'vip', label: 'Avantages VIP', percent: 0 },
  { value: 'classic', label: 'Fidélité classique', percent: 0 },
  { value: 'custom', label: 'Remise personnalisée', percent: 0 },
];

type Tab = 'overview' | 'purchases' | 'loyalty' | 'subscription' | 'notes' | 'pro' | 'devis' | 'histoDevis';

const STATUT_COMMERCIAL_CONFIG: Record<string, { label: string; color: string }> = {
  prospect:        { label: 'Prospect',       color: 'text-blue-700 bg-blue-50 border-blue-200' },
  devis_envoye:    { label: 'Devis envoyé',   color: 'text-amber-700 bg-amber-50 border-amber-200' },
  contrat_signe:   { label: 'Contrat signé',  color: 'text-violet-700 bg-violet-50 border-violet-200' },
  actif:           { label: 'Actif',          color: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
};

interface ProProfile {
  salon_name: string;
  prestation_types: string[];
  nb_cabines: string;
  nb_clientes_semaine: string;
  nb_employes: string;
  budget_mensuel: string;
  fournisseur_principal: string;
  frequence_commande: string;
  mode_commande: string;
  marques_utilisees: string;
  produits_consommables: string;
  produits_recherches: string;
  problemes_fournisseurs: string;
  formule_box_proposee: string;
  date_premier_contact: string;
  statut_commercial: string;
  prochain_suivi: string;
  main_activity: string[];
  work_location: string[];
  activity_level: string;
  produits_utilises: string[];
  fournisseur_actuel: string[];
  budget_tranche: string;
  frequence_achat: string;
  besoin_principal: string[];
  accompagnement: string[];
  employe_referent: string;
  badge: string;
  note_pro: string;
}

const EMPTY_PRO: ProProfile = {
  salon_name: '', prestation_types: [], nb_cabines: '', nb_clientes_semaine: '', nb_employes: '',
  budget_mensuel: '', fournisseur_principal: '', frequence_commande: '', mode_commande: '',
  marques_utilisees: '', produits_consommables: '', produits_recherches: '', problemes_fournisseurs: '',
  formule_box_proposee: '', date_premier_contact: '', statut_commercial: 'prospect', prochain_suivi: '',
  main_activity: [], work_location: [], activity_level: '', produits_utilises: [],
  fournisseur_actuel: [], budget_tranche: '', frequence_achat: '', besoin_principal: [],
  accompagnement: [], employe_referent: '', badge: '', note_pro: '',
};

const CLIENT_BADGES = [
  { key: 'partenariat', label: 'Partenariat', emoji: '🤝', bg: 'bg-blue-100', color: 'text-blue-700', border: 'border-blue-300' },
  { key: 'vip', label: 'VIP', emoji: '⭐', bg: 'bg-yellow-100', color: 'text-yellow-700', border: 'border-yellow-300' },
  { key: 'express', label: 'Commande Express', emoji: '⚡', bg: 'bg-orange-100', color: 'text-orange-700', border: 'border-orange-300' },
];

const PRO_ACTIVITE_OPTIONS = [
  { value: 'onglerie', label: 'Onglerie' },
  { value: 'cils', label: 'Cils' },
  { value: 'pedicure', label: 'Pédicure' },
  { value: 'coiffure', label: 'Coiffure' },
  { value: 'esthetique', label: 'Esthétique' },
  { value: 'autre', label: 'Autre' },
];

const PRO_TRAVAILLE_OPTIONS = [
  { value: 'domicile', label: 'Domicile' },
  { value: 'salon', label: 'Salon' },
  { value: 'institut', label: 'Institut' },
  { value: 'mobile', label: 'Mobile' },
  { value: 'location_cabine', label: 'Location cabine' },
];

const PRO_NIVEAU_OPTIONS = [
  { value: 'debutante', label: 'Débutante' },
  { value: 'en_developpement', label: 'En développement' },
  { value: 'etablie', label: 'Établie' },
  { value: 'gros_volume', label: 'Gros volume' },
];

const PRO_PRODUITS_OPTIONS = [
  { value: 'gel_x', label: 'Gel X' },
  { value: 'gel', label: 'Gel' },
  { value: 'acrylique', label: 'Acrylique' },
  { value: 'vernis', label: 'Vernis' },
  { value: 'cils', label: 'Cils' },
  { value: 'pedicure', label: 'Pédicure' },
  { value: 'strass', label: 'Strass' },
  { value: 'uv', label: 'UV / Lampe' },
  { value: 'consommable', label: 'Consommable' },
  { value: 'other', label: 'Autre' },
];

const PRO_FOURNISSEUR_OPTIONS = [
  { value: 'local', label: 'Local' },
  { value: 'france', label: 'France' },
  { value: 'usa', label: 'USA' },
  { value: 'internet', label: 'Internet' },
  { value: 'plusieurs', label: 'Plusieurs' },
];

const PRO_BUDGET_OPTIONS = [
  { value: '<100', label: '< 100 €' },
  { value: '100-200', label: '100 – 200 €' },
  { value: '200-300', label: '200 – 300 €' },
  { value: '300-500', label: '300 – 500 €' },
  { value: '+500', label: '+ 500 €' },
];

const PRO_FREQUENCE_OPTIONS = [
  { value: 'hebdo', label: 'Hebdomadaire' },
  { value: '2x_mois', label: '2× / mois' },
  { value: 'mensuel', label: 'Mensuel' },
  { value: 'occasionnel', label: 'Occasionnel' },
];

const PRO_BESOIN_OPTIONS = [
  { value: 'prix', label: 'Prix' },
  { value: 'disponibilite', label: 'Disponibilité' },
  { value: 'livraison', label: 'Livraison rapide' },
  { value: 'qualite', label: 'Qualité' },
  { value: 'choix', label: 'Choix' },
  { value: 'conseil', label: 'Conseil' },
];

const PRO_ACCOMPAGNEMENT_OPTIONS = [
  { value: 'conseils_vocaux', label: 'Conseils vocaux' },
  { value: 'cadeau', label: 'Cadeau' },
  { value: 'reconnaissance', label: 'Reconnaissance' },
  { value: 'petit_mot', label: 'Petit mot' },
  { value: 'reduction', label: 'Réduction' },
];

const PRO_STATUT_OPTIONS = [
  { value: 'prospect', label: 'Prospect' },
  { value: 'a_relancer', label: 'À relancer' },
  { value: 'cliente_test', label: 'Cliente test' },
  { value: 'cliente_active', label: 'Cliente active' },
  { value: 'cliente_recurrente', label: 'Cliente récurrente' },
  { value: 'cliente_vip', label: 'Cliente VIP' },
  { value: 'devis_envoye', label: 'Devis envoyé' },
  { value: 'contrat_signe', label: 'Contrat signé' },
  { value: 'actif', label: 'Actif' },
  { value: 'inactive', label: 'Inactive' },
];

function ProMultiChip({ options, selected, onChange }: {
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (vals: string[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const active = selected.includes(o.value);
        return (
          <button key={o.value} type="button"
            onClick={() => onChange(active ? selected.filter((v) => v !== o.value) : [...selected, o.value])}
            className={`px-2.5 py-1 rounded-full text-xs font-600 transition-colors ${active ? 'bg-indigo-600 text-white' : 'bg-white border border-indigo-200 text-indigo-700 hover:border-indigo-400'}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function ProMultiChipWithCustom({ options, selected, onChange, placeholder }: {
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (vals: string[]) => void;
  placeholder?: string;
}) {
  const [customInput, setCustomInput] = React.useState('');
  const predefinedValues = new Set(options.map((o) => o.value));
  const customValues = selected.filter((v) => !predefinedValues.has(v));
  const addCustom = () => {
    const trimmed = customInput.trim();
    if (trimmed && !selected.includes(trimmed)) onChange([...selected, trimmed]);
    setCustomInput('');
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const active = selected.includes(o.value);
          return (
            <button key={o.value} type="button"
              onClick={() => onChange(active ? selected.filter((v) => v !== o.value) : [...selected, o.value])}
              className={`px-2.5 py-1 rounded-full text-xs font-600 transition-colors ${active ? 'bg-indigo-600 text-white' : 'bg-white border border-indigo-200 text-indigo-700 hover:border-indigo-400'}`}>
              {o.label}
            </button>
          );
        })}
        {customValues.map((v) => (
          <button key={v} type="button" onClick={() => onChange(selected.filter((s) => s !== v))}
            className="px-2.5 py-1 rounded-full text-xs font-600 bg-pink-500 text-white flex items-center gap-1">
            {v} ×
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input value={customInput} onChange={(e) => setCustomInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }}
          placeholder={placeholder ?? 'Autre… (Entrée pour ajouter)'}
          className="flex-1 px-2.5 py-1.5 border border-indigo-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-indigo-300" />
        <button type="button" onClick={addCustom}
          className="px-2.5 py-1.5 bg-indigo-100 text-indigo-700 rounded-lg text-xs font-600 hover:bg-indigo-200">+</button>
      </div>
    </div>
  );
}

export default function ClientDetailPanel({
  client,
  purchases,
  loyaltyTransactions,
  subscription,
  notes,
  onEdit,
  onClose,
  onClientUpdated,
  onNotesUpdated,
  onSubscriptionUpdated,
  onDeleted,
}: ClientDetailPanelProps) {
  const [tab, setTab] = useState<Tab>('overview');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [newNote, setNewNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [showSubForm, setShowSubForm] = useState(false);
  const [subForm, setSubForm] = useState({
    subscriptionType: subscription?.subscriptionType ?? 'Abonnement Standard',
    discountPercent: subscription?.discountPercent ?? 5,
    status: (subscription?.status ?? 'pending') as 'active' | 'inactive' | 'expired' | 'suspended' | 'pending',
    startDate: subscription?.startDate ?? new Date().toISOString().split('T')[0],
    endDate: subscription?.endDate ?? '',
    autoRenew: subscription?.autoRenew ?? false,
    notes: subscription?.notes ?? '',
  });
  const [savingSub, setSavingSub] = useState(false);
  const [savingDiscount, setSavingDiscount] = useState(false);
  const [avoirHistory, setAvoirHistory] = useState<Array<{ id: string; date: string; type: 'credit' | 'debit'; source: string; source_ref: string | null; amount: number; balance_after: number }> | null>(null);
  const [avoirLoading, setAvoirLoading] = useState(false);
  const [editingAvoir, setEditingAvoir] = useState(false);
  const [avoirEditValue, setAvoirEditValue] = useState('');
  const [savingAvoir, setSavingAvoir] = useState(false);

  // Box subscription portal state
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [portalPlanId, setPortalPlanId] = useState('');
  const [portalPhone, setPortalPhone] = useState('');
  const [portalPin, setPortalPin] = useState('');
  const [savingPortal, setSavingPortal] = useState(false);
  const [pinCopied, setPinCopied] = useState(false);
  const [sendingPayment, setSendingPayment] = useState(false);
  const [sendingAccess, setSendingAccess] = useState(false);
  const [clientReview, setClientReview] = useState<{ rating: number; comment: string | null; updated_at: string } | null>(null);
  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [referralCode, setReferralCode] = useState<string | null>(client.referralCode);
  const [generatingReferral, setGeneratingReferral] = useState(false);
  const [sendingReferral, setSendingReferral] = useState(false);
  const [discountType, setDiscountType] = useState(client.loyaltyDiscountType ?? '');
  const [discountValue, setDiscountValue] = useState(client.loyaltyDiscountValue ?? 0);

  // Loyalty tiers & redemptions
  const [loyaltyTiers, setLoyaltyTiers] = useState<LoyaltyTier[]>([]);
  const [clientRedemptions, setClientRedemptions] = useState<LoyaltyRedemption[]>([]);
  const [clientRewards, setClientRewards] = useState<ClientLoyaltyReward[]>([]);
  const [clientAvailableRewards, setClientAvailableRewards] = useState<ClientLoyaltyReward[]>([]);
  const [loadingLoyalty, setLoadingLoyalty] = useState(false);

  // Fiche Pro
  const [proProfile, setProProfile] = useState<ProProfile>(EMPTY_PRO);
  const [devisHistory, setDevisHistory] = useState<any[]>([]);
  const [loadingPro, setLoadingPro] = useState(false);
  const [savingPro, setSavingPro] = useState(false);
  const [proSaved, setProSaved] = useState(false);
  const [proLoaded, setProLoaded] = useState(false);
  const [hasProData, setHasProData] = useState(client.clientType === 'professionnel');
  const [autoSaving, setAutoSaving] = useState(false);
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Tracks the value saved in DB — field locks only once it's persisted, not while typing
  const [savedEmployeReferent, setSavedEmployeReferent] = useState('');

  const buildProPayload = useCallback((p: ProProfile) => ({
    ...p,
    nb_cabines: p.nb_cabines ? parseInt(p.nb_cabines) : null,
    nb_clientes_semaine: p.nb_clientes_semaine ? parseInt(p.nb_clientes_semaine) : null,
    nb_employes: p.nb_employes ? parseInt(p.nb_employes) : null,
    budget_mensuel: p.budget_mensuel ? parseFloat(p.budget_mensuel) : null,
    date_premier_contact: p.date_premier_contact || null,
    prochain_suivi: p.prochain_suivi || null,
  }), []);

  // Check if non-pro client already has a pro profile or général devis
  useEffect(() => {
    if (client.clientType === 'professionnel') return;
    fetch(`/api/devis-pro?client_id=${client.id}&limit=1`)
      .then(r => r.ok ? r.json() : { devis: [] })
      .then(({ devis }) => { if (Array.isArray(devis) && devis.length > 0) setHasProData(true); })
      .catch(() => {});
  }, [client.id, client.clientType]);

  // Load avoir history on first open
  useEffect(() => {
    if (avoirHistory !== null) return;
    setAvoirLoading(true);
    fetch(`/api/clients/${client.id}/avoir-history`)
      .then(r => r.ok ? r.json() : { history: [] })
      .then(({ history }) => setAvoirHistory(history ?? []))
      .catch(() => setAvoirHistory([]))
      .finally(() => setAvoirLoading(false));
  }, [client.id, avoirHistory]);

  useEffect(() => {
    if ((tab !== 'pro' && tab !== 'histoDevis') || proLoaded) return;
    setLoadingPro(true);
    fetch(`/api/clients/${client.id}/pro-profile`)
      .then((r) => r.json())
      .then(({ profile }) => {
        if (profile) {
          const toArr = (v: any) => Array.isArray(v) ? v : (v ? [v] : []);
          setProProfile({
            salon_name: profile.salon_name ?? '',
            prestation_types: profile.prestation_types ?? [],
            nb_cabines: profile.nb_cabines?.toString() ?? '',
            nb_clientes_semaine: profile.nb_clientes_semaine?.toString() ?? '',
            nb_employes: profile.nb_employes?.toString() ?? '',
            budget_mensuel: profile.budget_mensuel?.toString() ?? '',
            fournisseur_principal: profile.fournisseur_principal ?? '',
            frequence_commande: profile.frequence_commande ?? '',
            mode_commande: profile.mode_commande ?? '',
            marques_utilisees: profile.marques_utilisees ?? '',
            produits_consommables: profile.produits_consommables ?? '',
            produits_recherches: profile.produits_recherches ?? '',
            problemes_fournisseurs: profile.problemes_fournisseurs ?? '',
            formule_box_proposee: profile.formule_box_proposee ?? '',
            date_premier_contact: profile.date_premier_contact ?? '',
            statut_commercial: profile.statut_commercial ?? 'prospect',
            prochain_suivi: profile.prochain_suivi ?? '',
            main_activity: toArr(profile.main_activity),
            work_location: toArr(profile.work_location),
            activity_level: profile.activity_level ?? '',
            produits_utilises: toArr(profile.produits_utilises),
            fournisseur_actuel: toArr(profile.fournisseur_actuel),
            budget_tranche: profile.budget_tranche ?? '',
            frequence_achat: profile.frequence_achat ?? '',
            besoin_principal: toArr(profile.besoin_principal),
            accompagnement: toArr(profile.accompagnement),
            employe_referent: profile.employe_referent ?? '',
            badge: profile.badge ?? '',
            note_pro: profile.note_pro ?? '',
          });
          setSavedEmployeReferent(profile.employe_referent ?? '');
          setDevisHistory(profile.devis_history ?? []);
        }
      })
      .finally(() => { setLoadingPro(false); setProLoaded(true); });
  }, [tab, client.id, proLoaded]);

  // Auto-save 1.5s after every change (only once data is loaded from DB)
  useEffect(() => {
    if (!proLoaded) return;
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(async () => {
      setAutoSaving(true);
      try {
        const res = await fetch(`/api/clients/${client.id}/pro-profile`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildProPayload(proProfile)),
        });
        if (res.ok) {
          setProSaved(true);
          setTimeout(() => setProSaved(false), 2000);
          if (proProfile.employe_referent) setSavedEmployeReferent(proProfile.employe_referent);
        } else {
          const err = await res.json().catch(() => ({}));
          console.error('[auto-save pro-profile]', err.error ?? res.status);
        }
      } catch (e) {
        console.error('[auto-save pro-profile network]', e);
      } finally {
        setAutoSaving(false);
      }
    }, 1500);
    return () => { if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current); };
  }, [proProfile, proLoaded, client.id, buildProPayload]);

  useEffect(() => {
    if (tab === 'loyalty') {
      setLoadingLoyalty(true);
      Promise.all([
        loyaltyService.getTiers(),
        loyaltyService.getClientRedemptions(client.id),
        fetch(`/api/loyalty/client-rewards?clientId=${client.id}`).then(r => r.ok ? r.json() : { available: [], all: [] }),
      ]).then(([tiers, redemptions, rewardsJson]) => {
        setLoyaltyTiers(tiers);
        setClientRedemptions(redemptions);
        // 'available' is threshold-filtered and deduplicated by the API
        // 'all' is the full history for showing used/cancelled entries
        const mapRow = (r: any): ClientLoyaltyReward => ({
          id: r.id, clientId: r.client_id, tierId: r.tier_id ?? null,
          rewardType: r.reward_type, rewardDescription: r.reward_description,
          rewardValue: parseFloat(r.reward_value ?? 0), rewardProductId: r.reward_product_id ?? null,
          status: r.status, unlockedAt: r.unlocked_at, pointsAtUnlock: r.points_at_unlock ?? 0,
          expiryDate: r.expiry_date ?? null, usedAt: r.used_at ?? null,
          ticketRef: r.ticket_ref ?? null, cashierName: r.cashier_name ?? null,
          notes: r.notes ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
        });
        setClientAvailableRewards((rewardsJson.available ?? []).map(mapRow));
        setClientRewards((rewardsJson.all ?? []).map(mapRow));
        setLoadingLoyalty(false);
      });
    }
  }, [tab, client.id]);

  useEffect(() => {
    if (tab !== 'subscription') return;
    fetch('/api/subscription-plans').then(r => r.ok ? r.json() : []).then(data => {
      if (data) setPlans(data as SubscriptionPlan[]);
    });
    if (subscription) {
      fetch(`/api/client-subscriptions/${subscription.id}`)
        .then(r => r.ok ? r.json() : null)
        .then((data) => {
          if (data) {
            setPortalPlanId(data.plan_id ?? '');
            setPortalPhone(data.portal_phone ?? '');
            setPortalPin(data.pin_code ?? '');
          }
        });
      fetch(`/api/app-reviews?subscriptionId=${subscription.id}`)
        .then(r => r.ok ? r.json() : null)
        .then((data) => { if (data) setClientReview(data as any); });
    }
  }, [tab, subscription]);

  const nextTier = loyaltyTiers.length > 0 ? getNextTier(loyaltyTiers, client.loyaltyPoints) : null;
  const ptsToNext = loyaltyTiers.length > 0 ? pointsToNextTier(loyaltyTiers, client.loyaltyPoints) : 0;

  const tier = TIER_CONFIG[client.loyaltyTier as keyof typeof TIER_CONFIG] ?? TIER_CONFIG.bronze;
  const typeCfg = CLIENT_TYPE_CONFIG[client.clientType] ?? CLIENT_TYPE_CONFIG.particulier;
  const effectiveDiscount = getClientDiscount(client, subscription);

  const handleSavePro = async () => {
    setSavingPro(true);
    try {
      const res = await fetch(`/api/clients/${client.id}/pro-profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildProPayload(proProfile)),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error ?? 'Erreur serveur'); }
      setProSaved(true);
      setTimeout(() => setProSaved(false), 3000);
      if (proProfile.employe_referent) setSavedEmployeReferent(proProfile.employe_referent);
    } catch (err: any) {
      alert(`Erreur sauvegarde Fiche Pro : ${err.message}`);
    } finally {
      setSavingPro(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/clients/${client.id}`, { method: 'DELETE' });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error ?? 'Erreur serveur'); }
      onClose();
      onDeleted?.();
    } catch (err: any) {
      alert(`Erreur suppression : ${err.message}`);
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  const togglePrestation = (val: string) => {
    setProProfile((p) => ({
      ...p,
      prestation_types: p.prestation_types.includes(val)
        ? p.prestation_types.filter((x) => x !== val)
        : [...p.prestation_types, val],
    }));
  };

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'overview', label: 'Profil', icon: 'UserIcon' },
    { id: 'purchases', label: `Achats (${purchases.length})`, icon: 'ShoppingBagIcon' },
    { id: 'loyalty', label: 'Fidélité', icon: 'StarIcon' },
    { id: 'subscription', label: 'Abonnement', icon: 'CheckBadgeIcon' },
    { id: 'notes', label: `Notes (${notes.length})`, icon: 'ChatBubbleLeftEllipsisIcon' },
    ...(hasProData ? [{ id: 'pro' as Tab, label: 'Fiche Pro', icon: 'BriefcaseIcon' }] : []),
    ...(hasProData ? [{ id: 'devis' as Tab, label: 'Devis PRO', icon: 'DocumentTextIcon' }] : []),
    ...(hasProData ? [{ id: 'histoDevis' as Tab, label: `Historique${devisHistory.length > 0 ? ` (${devisHistory.length})` : ''}`, icon: 'ClockIcon' }] : []),
  ];

  const handleAddNote = async () => {
    if (!newNote.trim()) return;
    setSavingNote(true);
    const added = await clientService.addNote(client.id, newNote.trim());
    if (added) {
      onNotesUpdated([added, ...notes]);
      setNewNote('');
    }
    setSavingNote(false);
  };

  const handleDeleteNote = async (id: string) => {
    await clientService.deleteNote(id);
    onNotesUpdated(notes.filter((n) => n.id !== id));
  };

  const [taggingPro, setTaggingPro] = useState(false);
  const handleTagAsPro = async () => {
    setTaggingPro(true);
    const updated = await clientService.update(client.id, { clientType: 'professionnel' as any });
    if (updated) { onClientUpdated(updated); setHasProData(true); }
    setTaggingPro(false);
  };

  const handleSaveDiscount = async () => {
    setSavingDiscount(true);
    const updated = await clientService.update(client.id, {
      loyaltyDiscountType: (discountType || null) as any,
      loyaltyDiscountValue: discountValue,
    });
    if (updated) onClientUpdated(updated);
    setSavingDiscount(false);
  };

  const handleSaveSubscription = async () => {
    setSavingSub(true);
    if (subscription) {
      const updated = await clientService.updateSubscription(subscription.id, {
        subscriptionType: subForm.subscriptionType,
        discountPercent: subForm.discountPercent,
        status: subForm.status,
        startDate: subForm.startDate,
        endDate: subForm.endDate || undefined,
        autoRenew: subForm.autoRenew,
        notes: subForm.notes,
      });
      if (updated) onSubscriptionUpdated(updated);
    } else {
      const created = await clientService.createSubscription({
        clientId: client.id,
        subscriptionType: subForm.subscriptionType,
        discountPercent: subForm.discountPercent,
        status: subForm.status,
        startDate: subForm.startDate,
        endDate: subForm.endDate || undefined,
        autoRenew: subForm.autoRenew,
        notes: subForm.notes,
      });
      if (created) {
        onSubscriptionUpdated(created);
        const refreshed = await clientService.getById(client.id);
        if (refreshed) onClientUpdated(refreshed);
      }
    }
    setShowSubForm(false);
    setSavingSub(false);
  };

  const handleGeneratePin = () => {
    setPortalPin(Math.floor(1000 + Math.random() * 9000).toString());
  };

  const handleSavePortal = async () => {
    if (!subscription) return;
    setSavingPortal(true);
    await fetch(`/api/client-subscriptions/${subscription.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan_id: portalPlanId || null,
        pin_code: portalPin || null,
        portal_phone: portalPhone || null,
      }),
    });
    setSavingPortal(false);
  };

  const showEmailFeedback = (ok: boolean, text: string) => {
    setEmailMsg({ ok, text });
    setTimeout(() => setEmailMsg(null), 8000);
  };

  const handleSendPaymentLink = async () => {
    if (!subscription) return;
    if (!client.email) { showEmailFeedback(false, 'Email client manquant — vérifier la fiche'); return; }
    setSendingPayment(true);
    try {
      const res = await fetch('/api/subscriptions/send-payment-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscriptionId: subscription.id }),
      });
      const d = await res.json();
      showEmailFeedback(res.ok, res.ok
        ? `✅ Lien de paiement envoyé à ${d.sentTo ?? client.email}`
        : `❌ ${d.error ?? 'Erreur envoi'}`);
    } catch {
      showEmailFeedback(false, '❌ Erreur réseau — vérifier la connexion');
    } finally {
      setSendingPayment(false);
    }
  };

  const handleSendAccess = async () => {
    if (!subscription) return;
    if (!client.email) { showEmailFeedback(false, '❌ Email client manquant — ajouter dans la fiche'); return; }
    setSendingAccess(true);
    try {
      const res = await fetch('/api/subscriptions/send-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscriptionId: subscription.id }),
      });
      const d = await res.json();
      showEmailFeedback(res.ok, res.ok
        ? `✅ Accès portail (PIN + lien) envoyés à ${d.sentTo ?? client.email}`
        : `❌ ${d.error ?? 'Erreur envoi'}`);
    } catch {
      showEmailFeedback(false, '❌ Erreur réseau — vérifier la connexion');
    } finally {
      setSendingAccess(false);
    }
  };

  const handleGenerateReferral = async () => {
    setGeneratingReferral(true);
    try {
      const res = await fetch(`/api/clients/${client.id}/generate-referral-code`, { method: 'POST' });
      const d = await res.json();
      if (res.ok && d.referralCode) {
        setReferralCode(d.referralCode);
      } else {
        showEmailFeedback(false, `❌ ${d.error ?? 'Erreur génération code'}`);
      }
    } catch {
      showEmailFeedback(false, '❌ Erreur réseau');
    } finally {
      setGeneratingReferral(false);
    }
  };

  const handleSendReferralEmail = async () => {
    if (!client.email) { showEmailFeedback(false, '❌ Email client manquant — ajouter dans la fiche'); return; }
    setSendingReferral(true);
    try {
      const res = await fetch('/api/subscriptions/send-referral-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: client.id }),
      });
      const d = await res.json();
      showEmailFeedback(res.ok,
        res.ok ? `✅ Code parrainage envoyé à ${d.sentTo ?? client.email}` : `❌ ${d.error ?? 'Erreur envoi'}`);
    } catch {
      showEmailFeedback(false, '❌ Erreur réseau');
    } finally {
      setSendingReferral(false);
    }
  };

  const selectedPlan = plans.find((p) => p.id === portalPlanId) ?? null;
  const portalUrl = typeof window !== 'undefined' ? `${window.location.origin}/client-portal/login` : '/client-portal/login';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative bg-white rounded-t-2xl sm:rounded-2xl shadow-modal w-full max-w-2xl mx-0 sm:mx-4 max-h-[94vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center gap-4 px-6 py-4 border-b border-border shrink-0">
          <div className="w-12 h-12 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
            <span className="text-lg font-700 text-primary">{(client.firstName ?? '').charAt(0)}{(client.lastName ?? '').charAt(0)}</span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[17px] font-700 text-foreground">{client.fullName}</h2>
              <span className={`text-[11px] font-600 px-2 py-0.5 rounded-full border ${tier.color}`}>{tier.label}</span>
              <span className={`text-[11px] font-600 px-2 py-0.5 rounded-full border ${typeCfg.color}`}>{typeCfg.label}</span>
              {client.clientType !== 'professionnel' && (
                <button
                  onClick={handleTagAsPro}
                  disabled={taggingPro}
                  className="text-[10px] font-700 px-2 py-0.5 rounded-full border border-indigo-300 text-indigo-600 bg-indigo-50 hover:bg-indigo-100 transition-colors disabled:opacity-50"
                  title="Tagger cette cliente comme Pro"
                >
                  {taggingPro ? '…' : '+ Pro'}
                </button>
              )}
              {hasProData && proProfile.statut_commercial && (() => {
                const sc = STATUT_COMMERCIAL_CONFIG[proProfile.statut_commercial] ?? STATUT_COMMERCIAL_CONFIG.prospect;
                return <span className={`text-[11px] font-600 px-2 py-0.5 rounded-full border ${sc.color}`}>{sc.label}</span>;
              })()}
              {effectiveDiscount > 0 && (
                <span className="text-[11px] font-600 px-2 py-0.5 rounded-full border text-rose-700 bg-rose-50 border-rose-200">
                  -{effectiveDiscount}% remise
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">{client.phone ?? client.email ?? 'Aucun contact'}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={onEdit} className="flex items-center gap-1.5 px-3 py-1.5 border border-border rounded-lg text-sm font-500 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
              <Icon name="PencilIcon" size={14} />
              Modifier
            </button>
            <button onClick={() => setShowDeleteConfirm(true)} className="p-1.5 rounded-lg hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-colors" title="Supprimer ce client">
              <Icon name="TrashIcon" size={16} />
            </button>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
              <Icon name="XMarkIcon" size={18} />
            </button>
          </div>
        </div>

        {/* Stats bar */}
        <div className="grid grid-cols-4 divide-x divide-border border-b border-border shrink-0">
          {[
            { label: 'Total dépensé', value: `${client.totalSpent.toFixed(2)} €`, icon: 'BanknotesIcon' },
            { label: 'Points', value: `${client.loyaltyPoints} pts`, icon: 'StarIcon' },
            { label: 'Visites', value: client.totalVisits.toString(), icon: 'CalendarDaysIcon' },
            { label: 'Solde dû', value: `${client.balanceDue.toFixed(2)} €`, icon: 'ExclamationCircleIcon' },
          ].map((stat) => (
            <div key={stat.label} className="flex flex-col items-center py-3 px-2">
              <span className="text-[11px] text-muted-foreground">{stat.label}</span>
              <span className="text-sm font-700 text-foreground mt-0.5 tabular-nums">{stat.value}</span>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex border-b border-border shrink-0 px-2 overflow-x-auto">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-3 text-sm font-500 border-b-2 transition-colors whitespace-nowrap ${tab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
              <Icon name={t.icon as any} size={14} />
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto">

          {/* ── OVERVIEW ── */}
          {tab === 'overview' && (
            <div className="p-6 space-y-5">
              <div>
                <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-3">Coordonnées</h3>
                <div className="space-y-2">
                  {[
                    { icon: 'PhoneIcon', label: 'Téléphone', value: client.phone },
                    { icon: 'ChatBubbleLeftIcon', label: 'WhatsApp', value: client.whatsapp },
                    { icon: 'EnvelopeIcon', label: 'Email', value: client.email },
                    { icon: 'MapPinIcon', label: 'Adresse', value: [client.address, client.postalCode, client.city].filter(Boolean).join(', ') || null },
                  ].map((item) => item.value ? (
                    <div key={item.label} className="flex items-center gap-3">
                      <Icon name={item.icon as any} size={15} className="text-muted-foreground shrink-0" />
                      <span className="text-xs text-muted-foreground w-20 shrink-0">{item.label}</span>
                      <span className="text-sm text-foreground">{item.value}</span>
                    </div>
                  ) : null)}
                  {client.country && (
                    <div className="flex items-center gap-3">
                      <span className="text-base shrink-0 w-[15px] text-center">{countryFlag(client.country)}</span>
                      <span className="text-xs text-muted-foreground w-20 shrink-0">Pays</span>
                      <span className="text-sm text-foreground font-500">{client.country}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Discount badge */}
              {effectiveDiscount > 0 && (
                <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Icon name="TagIcon" size={16} className="text-rose-600" />
                    <span className="text-sm font-500 text-rose-800">Remise automatique en caisse</span>
                  </div>
                  <span className="text-lg font-700 tabular-nums text-rose-700">-{effectiveDiscount}%</span>
                </div>
              )}

              {/* Avoir — always shown with history */}
              <div className="bg-blue-50 border border-blue-200 rounded-xl overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Icon name="CreditCardIcon" size={16} className="text-blue-600" />
                    <span className="text-sm font-500 text-blue-800">Avoir</span>
                  </div>
                  {editingAvoir ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={avoirEditValue}
                        onChange={e => setAvoirEditValue(e.target.value)}
                        className="w-24 text-sm text-right border border-blue-300 rounded px-2 py-0.5 bg-white focus:outline-none"
                        autoFocus
                      />
                      <span className="text-sm text-blue-700">€</span>
                      <button
                        disabled={savingAvoir}
                        onClick={async () => {
                          const val = parseFloat(avoirEditValue);
                          if (isNaN(val) || val < 0) return;
                          setSavingAvoir(true);
                          await fetch(`/api/clients/${client.id}`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ store_credit: Math.round(val * 100) / 100 }),
                          }).catch(() => null);
                          onClientUpdated({ ...client, storeCredit: Math.round(val * 100) / 100 });
                          setAvoirHistory(null);
                          setEditingAvoir(false);
                          setSavingAvoir(false);
                        }}
                        className="text-xs px-2 py-0.5 bg-blue-600 text-white rounded disabled:opacity-50"
                      >
                        {savingAvoir ? '…' : 'OK'}
                      </button>
                      <button onClick={() => setEditingAvoir(false)} className="text-xs text-blue-500">✕</button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className={`text-lg font-700 tabular-nums ${client.storeCredit > 0 ? 'text-blue-700' : 'text-muted-foreground'}`}>
                        {client.storeCredit.toFixed(2)} €
                      </span>
                      <button
                        onClick={() => { setAvoirEditValue(client.storeCredit.toFixed(2)); setEditingAvoir(true); }}
                        className="text-[10px] text-blue-400 hover:text-blue-600 px-1"
                        title="Corriger manuellement"
                      >
                        ✏️
                      </button>
                    </div>
                  )}
                </div>
                {avoirLoading ? (
                  <div className="px-4 pb-3 space-y-1.5">
                    {[1,2].map(i => <div key={i} className="h-7 bg-blue-100 animate-pulse rounded" />)}
                  </div>
                ) : avoirHistory && avoirHistory.length > 0 ? (
                  <div className="border-t border-blue-200 divide-y divide-blue-100">
                    {avoirHistory.slice(0, 8).map(e => {
                      const isCredit = e.type === 'credit';
                      const isLegacy = e.id === 'legacy_gap';
                      const srcLabel = isLegacy
                        ? '⏮ Avant nov. 2026'
                        : e.source === 'retour' ? '↩ Retour'
                        : e.source === 'caisse' ? '🛒 Caisse'
                        : '📋 Devis';
                      const dateStr = isLegacy
                        ? 'Non tracé'
                        : new Date(e.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
                      return (
                        <div key={e.id} className={`flex items-center justify-between px-4 py-2 ${isLegacy ? 'opacity-60' : ''}`}>
                          <div>
                            <p className={`text-xs font-600 ${isLegacy ? 'text-blue-700 italic' : 'text-blue-900'}`}>{srcLabel}</p>
                            <p className="text-[10px] text-blue-500">{dateStr} · reste {e.balance_after.toFixed(2)} €</p>
                          </div>
                          <span className={`text-xs font-800 tabular-nums ${isCredit ? 'text-emerald-600' : 'text-red-500'}`}>
                            {isCredit ? '+' : '−'}{e.amount.toFixed(2)} €
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : avoirHistory && avoirHistory.length === 0 && client.storeCredit === 0 ? null : avoirHistory && avoirHistory.length === 0 ? (
                  <p className="px-4 pb-3 text-xs text-blue-500">Aucun mouvement enregistré</p>
                ) : null}
              </div>

              {/* Balance due */}
              {client.balanceDue > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Icon name="ExclamationCircleIcon" size={16} className="text-amber-600" />
                    <span className="text-sm font-500 text-amber-800">Solde restant dû</span>
                  </div>
                  <span className="text-lg font-700 tabular-nums text-amber-700">{client.balanceDue.toFixed(2)} €</span>
                </div>
              )}

              {/* Subscription summary */}
              {subscription && (() => {
                const subCfg = SUB_STATUS_CONFIG[subscription.status as keyof typeof SUB_STATUS_CONFIG] ?? { label: subscription.status, color: 'text-gray-600 bg-gray-50 border-gray-200' };
                return (
                <div className={`rounded-xl border px-4 py-3 flex items-center justify-between ${subCfg.color}`}>
                  <div className="flex items-center gap-2">
                    <Icon name="CheckBadgeIcon" size={16} />
                    <div>
                      <p className="text-sm font-600">{subscription.subscriptionType}</p>
                      <p className="text-xs opacity-70">-{subscription.discountPercent}% · {subscription.status === 'active' ? `jusqu'au ${subscription.endDate ? new Date(subscription.endDate).toLocaleDateString('fr-FR') : '∞'}` : subCfg.label}</p>
                    </div>
                  </div>
                  <span className={`text-xs font-600 px-2 py-0.5 rounded-full border ${subCfg.color}`}>{subCfg.label}</span>
                </div>
                );
              })()}

              {/* Parrainage */}
              <div className="border border-pink-100 rounded-xl p-4 bg-pink-50/40">
                <h3 className="text-xs font-700 uppercase tracking-wide text-pink-500 mb-3 flex items-center gap-1.5">
                  <Icon name="UserGroupIcon" size={13} />
                  Parrainage
                </h3>
                {referralCode ? (
                  <div className="space-y-3">
                    {/* Code display */}
                    <div className="flex items-center justify-between bg-white border border-pink-200 rounded-xl px-3 py-2.5">
                      <div>
                        <p className="text-[10px] text-pink-500 font-600 uppercase tracking-wide">Code</p>
                        <p className="text-2xl font-900 font-mono text-pink-700 tracking-widest">{referralCode}</p>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <button
                          onClick={() => { navigator.clipboard?.writeText(referralCode); showEmailFeedback(true, '✅ Code copié !'); }}
                          className="px-2.5 py-1.5 bg-pink-600 text-white rounded-lg text-[11px] font-600 hover:bg-pink-700 transition-colors"
                        >
                          Copier
                        </button>
                        <button
                          onClick={() => {
                            const link = `https://mondedelesthetique.fr/?ref=${referralCode}`;
                            const firstName = client.firstName ?? '';
                            const greeting = firstName ? `Bonjour ${firstName} ! 👋` : `Bonjour ! 👋`;
                            const msg = `${greeting}\n\nVoici votre code de parrainage personnel 🌸\n\n✨ Code : *${referralCode}*\n\n━━━━━━━━━━━━━━━━━━━━\n🎁 *Comment ça marche ?*\n\n1️⃣ Partagez ce code à vos amies\n2️⃣ Elles commandent sur notre boutique\n3️⃣ Elles entrent le code *${referralCode}* → elles reçoivent *-10% sur leur 1ère commande* 💄\n4️⃣ Vous gagnez des *points fidélité* à chaque filleule ! ⭐\n━━━━━━━━━━━━━━━━━━━━\n\n🛍️ *Lien direct pour vos amies :*\n👉 ${link}\n\nPlus vous parrainez, plus vous gagnez !\nMerci pour votre confiance 🤍\n\n*Le Monde de l'Esthétique* 💅`;
                            const phone = normalizePhone(client.whatsapp || client.phone || portalPhone || '');
                            const url = phone
                              ? `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`
                              : `https://wa.me/?text=${encodeURIComponent(msg)}`;
                            window.open(url, '_blank');
                          }}
                          className="px-2.5 py-1.5 bg-green-500 text-white rounded-lg text-[11px] font-600 hover:bg-green-600 transition-colors"
                        >
                          WhatsApp
                        </button>
                      </div>
                    </div>
                    {/* Send by email */}
                    <button
                      onClick={handleSendReferralEmail}
                      disabled={sendingReferral || !client.email}
                      className="w-full py-2 bg-pink-600 text-white rounded-lg text-xs font-600 hover:bg-pink-700 transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                      title={!client.email ? 'Email client manquant' : ''}
                    >
                      {sendingReferral
                        ? <><Icon name="ArrowPathIcon" size={12} className="animate-spin" />Envoi…</>
                        : <><Icon name="EnvelopeIcon" size={12} />Envoyer le code par email</>
                      }
                    </button>
                    {client.referralCount > 0 && (
                      <p className="text-[11px] text-pink-600 text-center font-600">
                        {client.referralCount} filleule{client.referralCount > 1 ? 's' : ''} · +{client.referralPointsEarned} pts gagnés
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="text-center space-y-2">
                    <p className="text-xs text-muted-foreground">Aucun code parrainage généré</p>
                    <button
                      onClick={handleGenerateReferral}
                      disabled={generatingReferral}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-pink-600 text-white rounded-lg text-sm font-600 hover:bg-pink-700 transition-colors disabled:opacity-60"
                    >
                      {generatingReferral
                        ? <><span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />Génération…</>
                        : <><Icon name="SparklesIcon" size={13} />Générer le code</>
                      }
                    </button>
                  </div>
                )}
              </div>

              {/* Notes */}
              {client.notes && (
                <div>
                  <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-2">Notes</h3>
                  <p className="text-sm text-foreground bg-muted/30 rounded-lg px-4 py-3">{client.notes}</p>
                </div>
              )}

              {/* Recent purchases */}
              {purchases.length > 0 && (
                <div>
                  <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-3">Derniers achats</h3>
                  <div className="space-y-2">
                    {purchases.slice(0, 3).map((p) => (
                      <div key={p.id} className="flex items-center justify-between py-2 px-3 bg-muted/20 rounded-lg">
                        <div>
                          <p className="text-sm font-500 text-foreground">{p.receiptNumber}</p>
                          <p className="text-[11px] text-muted-foreground">{new Date(p.purchasedAt).toLocaleDateString('fr-FR')} · {p.items.length} article{p.items.length > 1 ? 's' : ''}</p>
                        </div>
                        <span className="text-sm font-700 tabular-nums text-foreground">{p.totalTtc.toFixed(2)} €</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── PURCHASES ── */}
          {tab === 'purchases' && (
            <div className="p-6">
              {purchases.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <Icon name="ShoppingBagIcon" size={32} className="text-muted-foreground mb-3" />
                  <p className="text-sm text-muted-foreground">Aucun achat enregistré</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {purchases.map((p) => {
                    const statusCfg = STATUS_CONFIG[p.status as keyof typeof STATUS_CONFIG] ?? { label: p.status, color: 'text-gray-600 bg-gray-50' };
                    return (
                      <div key={p.id} className="border border-border rounded-xl overflow-hidden">
                        <div className="flex items-center justify-between px-4 py-3 bg-muted/20">
                          <div>
                            <p className="text-sm font-600 text-foreground">{p.receiptNumber}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {new Date(p.purchasedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })} · {p.paymentMethod}
                            </p>
                          </div>
                          <div className="text-right flex flex-col items-end gap-1">
                            <p className="text-base font-700 tabular-nums text-foreground">{p.totalTtc.toFixed(2)} €</p>
                            <span className={`text-[10px] font-600 px-2 py-0.5 rounded-full ${statusCfg.color}`}>{statusCfg.label}</span>
                          </div>
                        </div>
                        <div className="px-4 py-3 space-y-1.5">
                          {p.items.map((item, idx) => (
                            <div key={idx} className="flex items-center justify-between text-sm">
                              <span className="text-foreground">{item.name} <span className="text-muted-foreground">×{item.qty}</span></span>
                              <span className="tabular-nums text-muted-foreground">{item.total.toFixed(2)} €</span>
                            </div>
                          ))}
                        </div>
                        <div className="px-4 py-2 border-t border-border flex flex-col gap-1">
                          {p.loyaltyRewardUsed && (
                            <div className="flex items-center gap-1.5">
                              <Icon name="GiftIcon" size={11} className="text-violet-500" />
                              <span className="text-[11px] text-violet-700 font-500">Récompense utilisée — {p.loyaltyRewardUsed}</span>
                            </div>
                          )}
                          {p.discountAmount > 0 && (
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-rose-600 font-500">
                                {p.loyaltyRewardUsed ? 'dont remise totale' : 'Remise'}: -{p.discountAmount.toFixed(2)} €
                              </span>
                              {p.loyaltyPointsEarned > 0 && (
                                <div className="flex items-center gap-1.5">
                                  <Icon name="StarIcon" size={12} className="text-amber-500" />
                                  <span className="text-[11px] text-amber-700 font-500">+{p.loyaltyPointsEarned} pts</span>
                                </div>
                              )}
                            </div>
                          )}
                          {p.discountAmount === 0 && p.loyaltyPointsEarned > 0 && (
                            <div className="flex items-center gap-1.5 self-end">
                              <Icon name="StarIcon" size={12} className="text-amber-500" />
                              <span className="text-[11px] text-amber-700 font-500">+{p.loyaltyPointsEarned} pts</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── LOYALTY (ENHANCED) ── */}
          {tab === 'loyalty' && (
            <div className="p-6 space-y-5">
              {loadingLoyalty ? (
                <div className="flex items-center justify-center py-12">
                  <Icon name="ArrowPathIcon" size={20} className="animate-spin text-muted-foreground" />
                </div>
              ) : (
                <>
                  {/* Points summary with next tier progress */}
                  <div className={`rounded-xl border p-5 ${tier.color}`}>
                    <div className="flex items-center justify-between mb-3">
                      <div>
                        <p className="text-sm font-500 opacity-80">Solde de points</p>
                        <p className="text-3xl font-700 tabular-nums mt-1">{client.loyaltyPoints.toLocaleString('fr-FR')}</p>
                        <p className="text-xs opacity-70 mt-1">≈ {(client.loyaltyPoints / 100).toFixed(2)} € de réduction</p>
                      </div>
                      <div className="text-right">
                        <span className="text-sm font-700">{tier.label}</span>
                        <p className="text-xs opacity-70 mt-1">Niveau fidélité</p>
                      </div>
                    </div>
                    {/* Next tier progress */}
                    {nextTier && (
                      <div className="mt-3 pt-3 border-t border-current/20">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-600 opacity-80">🔥 Prochain palier : {nextTier.name}</span>
                          <span className="text-xs opacity-70 tabular-nums">Encore {ptsToNext.toLocaleString('fr-FR')} pts</span>
                        </div>
                        <div className="h-2 bg-current/20 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-current/60 rounded-full transition-all"
                            style={{
                              width: `${Math.min(100, Math.max(3, ((client.loyaltyPoints % nextTier.pointsRequired) / nextTier.pointsRequired) * 100))}%`,
                            }}
                          />
                        </div>
                        <p className="text-[10px] opacity-60 mt-1">{nextTier.rewardDescription}</p>
                      </div>
                    )}
                    {!nextTier && loyaltyTiers.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-current/20 text-center">
                        <span className="text-sm font-700 opacity-80">👑 Niveau maximum atteint !</span>
                      </div>
                    )}
                  </div>

                  {/* All tiers progress */}
                  {loyaltyTiers.length > 0 && (
                    <div className="border border-border rounded-xl p-4">
                      <h3 className="text-sm font-700 text-foreground mb-3 flex items-center gap-2">
                        <Icon name="TrophyIcon" size={15} className="text-amber-500" />
                        Progression des paliers
                      </h3>
                      <div className="space-y-2 max-h-48 overflow-y-auto">
                        {loyaltyTiers.map((lt) => {
                          const reached = client.loyaltyPoints >= lt.pointsRequired;
                          const isNext = !reached && lt.id === nextTier?.id;
                          return (
                            <div key={lt.id} className={`flex items-center gap-3 py-1.5 px-2 rounded-lg transition-colors ${reached ? 'bg-emerald-50' : isNext ? 'bg-amber-50' : 'opacity-40'}`}>
                              <span className="text-base shrink-0">{reached ? '✅' : isNext ? '🔥' : REWARD_TYPE_ICONS[lt.rewardType] ?? '🎁'}</span>
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-600 text-foreground truncate">{lt.name}</p>
                                <p className="text-[10px] text-muted-foreground truncate">{lt.rewardDescription}</p>
                              </div>
                              <span className={`text-[11px] font-700 tabular-nums shrink-0 ${reached ? 'text-emerald-600' : isNext ? 'text-amber-600' : 'text-muted-foreground'}`}>
                                {lt.pointsRequired.toLocaleString('fr-FR')} pts
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Discount configuration */}
                  <div className="border border-border rounded-xl p-4 space-y-3">
                    <h3 className="text-sm font-600 text-foreground flex items-center gap-2">
                      <Icon name="TagIcon" size={15} className="text-rose-500" />
                      Remise spéciale client
                    </h3>
                    <div className="grid grid-cols-2 gap-2">
                      {DISCOUNT_OPTIONS.map((opt) => (
                        <button key={opt.value} onClick={() => setDiscountType(opt.value)}
                          className={`px-3 py-2 rounded-lg text-xs font-600 border transition-colors text-left ${discountType === opt.value ? 'bg-rose-50 border-rose-300 text-rose-700' : 'border-border text-muted-foreground hover:bg-muted'}`}>
                          {opt.label}
                        </button>
                      ))}
                      <button onClick={() => setDiscountType('')}
                        className={`px-3 py-2 rounded-lg text-xs font-600 border transition-colors ${!discountType ? 'bg-muted border-border text-foreground' : 'border-border text-muted-foreground hover:bg-muted'}`}>
                        Aucune remise
                      </button>
                    </div>
                    {(discountType === 'custom' || discountType === 'vip' || discountType === 'classic') && (
                      <div>
                        <label className="text-xs font-600 text-muted-foreground block mb-1">Pourcentage de remise</label>
                        <div className="flex items-center gap-2">
                          <input type="number" min={0} max={100} value={discountValue}
                            onChange={(e) => setDiscountValue(parseFloat(e.target.value) || 0)}
                            className="w-24 px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                          <span className="text-sm text-muted-foreground">%</span>
                        </div>
                      </div>
                    )}
                    <button onClick={handleSaveDiscount} disabled={savingDiscount}
                      className="w-full py-2 bg-primary text-primary-foreground rounded-lg text-sm font-600 hover:opacity-90 transition-opacity disabled:opacity-40 flex items-center justify-center gap-2">
                      {savingDiscount ? <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Enregistrement…</> : <><Icon name="CheckIcon" size={14} />Appliquer la remise</>}
                    </button>
                  </div>

                  {/* Redemptions history — usage records only */}
                  {clientRedemptions.length > 0 && (
                    <div>
                      <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-3">Historique des utilisations</h3>
                      <div className="space-y-2">
                        {clientRedemptions.map((r) => (
                          <div key={r.id} className="flex items-center gap-3 py-2 px-3 rounded-lg hover:bg-muted/20 transition-colors border border-border">
                            <span className="text-lg shrink-0">{REWARD_TYPE_ICONS[r.rewardType] ?? '🎁'}</span>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-foreground truncate">{r.rewardDescription}</p>
                              <p className="text-[11px] text-muted-foreground">{new Date(r.redeemedAt).toLocaleDateString('fr-FR')} · {r.pointsAtRedemption.toLocaleString('fr-FR')} pts</p>
                            </div>
                            <span className={`text-[10px] font-600 px-2 py-0.5 rounded-full border shrink-0 ${r.status === 'validated' ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : r.status === 'cancelled' ? 'text-red-700 bg-red-50 border-red-200' : 'text-amber-700 bg-amber-50 border-amber-200'}`}>
                              {r.status === 'validated' ? 'Validé' : r.status === 'cancelled' ? 'Annulé' : 'En attente'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ── EARNED REWARDS ── */}
                  {(() => {
                    // 'clientAvailableRewards' is already threshold-filtered and deduplicated by the API
                    // Fallback to computed list for clients with no DB rows yet
                    const computedAvailable: ClientLoyaltyReward[] = clientRewards.length === 0 && loyaltyTiers.length > 0
                      ? loyaltyTiers
                          .filter((t) => t.isActive !== false && (client.loyaltyPoints ?? 0) >= t.pointsRequired)
                          .map((t) => ({
                            id: `computed-${t.id}`,
                            clientId: client.id,
                            tierId: t.id,
                            rewardType: t.rewardType,
                            rewardDescription: t.rewardDescription,
                            rewardValue: t.rewardValue ?? 0,
                            rewardProductId: t.rewardProductId ?? null,
                            status: 'available' as const,
                            unlockedAt: new Date().toISOString(),
                            pointsAtUnlock: t.pointsRequired,
                            expiryDate: null, usedAt: null, ticketRef: null,
                            cashierName: null, notes: null,
                            createdAt: new Date().toISOString(),
                            updatedAt: new Date().toISOString(),
                          }))
                      : [];
                    const available = clientAvailableRewards.length > 0
                      ? clientAvailableRewards
                      : computedAvailable;
                    const used = clientRewards.filter((r) => r.status === 'used');
                    const expired = clientRewards.filter((r) => r.status === 'expired' || r.status === 'cancelled');
                    if (available.length === 0 && used.length === 0 && expired.length === 0) {
                      return (
                        <div>
                          <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-3">Récompenses disponibles</h3>
                          <p className="text-sm text-muted-foreground text-center py-6">Aucune récompense débloquée</p>
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-4">
                        {/* Summary KPIs */}
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            { label: 'Disponibles', count: available.length, color: 'text-violet-700 bg-violet-50 border-violet-200', icon: '🎁' },
                            { label: 'Utilisées', count: used.length, color: 'text-emerald-700 bg-emerald-50 border-emerald-200', icon: '✅' },
                            { label: 'Expirées', count: expired.length, color: 'text-slate-600 bg-slate-50 border-slate-200', icon: '⏰' },
                          ].map((kpi) => (
                            <div key={kpi.label} className={`rounded-xl border p-3 text-center ${kpi.color}`}>
                              <p className="text-lg">{kpi.icon}</p>
                              <p className="text-xl font-700 tabular-nums">{kpi.count}</p>
                              <p className="text-[10px] font-600 opacity-80">{kpi.label}</p>
                            </div>
                          ))}
                        </div>

                        {/* Available rewards */}
                        {available.length > 0 && (
                          <div>
                            <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
                              <span>🎁</span> Récompenses disponibles ({available.length})
                            </h3>
                            <div className="space-y-2">
                              {available.map((r) => {
                                const isExpiringSoon = r.expiryDate && new Date(r.expiryDate).getTime() - Date.now() < 7 * 24 * 60 * 60 * 1000;
                                const daysLeft = r.expiryDate ? Math.ceil((new Date(r.expiryDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : null;
                                return (
                                  <div key={r.id} className="flex items-start gap-3 py-2.5 px-3 rounded-xl border-2 border-violet-200 bg-violet-50">
                                    <span className="text-lg shrink-0 mt-0.5">{REWARD_TYPE_ICONS[r.rewardType] ?? '🎁'}</span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-sm font-700 text-violet-900">{r.rewardDescription}</p>
                                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                        <span className="text-[10px] font-600 px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 border border-violet-200">
                                          {REWARD_TYPE_LABELS[r.rewardType] ?? r.rewardType}
                                        </span>
                                        {r.rewardValue > 0 && (
                                          <span className="text-[10px] font-700 text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                                            -{r.rewardValue}%
                                          </span>
                                        )}
                                        {isExpiringSoon && daysLeft !== null && (
                                          <span className="text-[10px] font-600 text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                                            ⚠️ Expire dans {daysLeft}j
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px] text-violet-600 mt-1">
                                        Débloquée le {new Date(r.unlockedAt).toLocaleDateString('fr-FR')}
                                        {r.expiryDate && <> · Expire le {new Date(r.expiryDate).toLocaleDateString('fr-FR')}</>}
                                      </p>
                                    </div>
                                    <span className="text-[10px] font-700 px-2 py-1 rounded-full bg-violet-200 text-violet-800 shrink-0">
                                      Disponible
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Used rewards */}
                        {used.length > 0 && (
                          <div>
                            <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
                              <span>✅</span> Récompenses utilisées ({used.length})
                            </h3>
                            <div className="space-y-2">
                              {used.map((r) => (
                                <div key={r.id} className="flex items-start gap-3 py-2.5 px-3 rounded-xl border border-emerald-200 bg-emerald-50">
                                  <span className="text-lg shrink-0 mt-0.5">{REWARD_TYPE_ICONS[r.rewardType] ?? '🎁'}</span>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-sm font-600 text-emerald-900">{r.rewardDescription}</p>
                                    <p className="text-[10px] text-emerald-700 mt-0.5">
                                      Utilisée le {r.usedAt ? new Date(r.usedAt).toLocaleDateString('fr-FR') : '—'}
                                      {r.ticketRef && <> · Ticket : {r.ticketRef}</>}
                                      {r.cashierName && <> · Par : {r.cashierName}</>}
                                    </p>
                                    <p className="text-[10px] text-emerald-600 mt-0.5">
                                      Débloquée le {new Date(r.unlockedAt).toLocaleDateString('fr-FR')}
                                    </p>
                                  </div>
                                  <span className="text-[10px] font-700 px-2 py-1 rounded-full bg-emerald-200 text-emerald-800 shrink-0">
                                    Utilisée
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Expired / cancelled rewards */}
                        {expired.length > 0 && (
                          <div>
                            <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
                              <span>⏰</span> Récompenses expirées ({expired.length})
                            </h3>
                            <div className="space-y-2">
                              {expired.map((r) => (
                                <div key={r.id} className="flex items-start gap-3 py-2 px-3 rounded-xl border border-border bg-muted/20 opacity-60">
                                  <span className="text-base shrink-0 mt-0.5">{REWARD_TYPE_ICONS[r.rewardType] ?? '🎁'}</span>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-sm text-muted-foreground line-through">{r.rewardDescription}</p>
                                    <p className="text-[10px] text-muted-foreground mt-0.5">
                                      {r.status === 'cancelled' ? 'Annulée' : 'Expirée'}
                                      {r.expiryDate && <> le {new Date(r.expiryDate).toLocaleDateString('fr-FR')}</>}
                                    </p>
                                  </div>
                                  <span className="text-[10px] font-600 px-2 py-1 rounded-full bg-muted text-muted-foreground shrink-0">
                                    {r.status === 'cancelled' ? 'Annulée' : 'Expirée'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Transactions */}
                  <div>
                    <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-3">Historique des points</h3>
                    {loyaltyTransactions.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-6">Aucune transaction</p>
                    ) : (
                      <div className="space-y-2">
                        {loyaltyTransactions.map((tx) => (
                          <div key={tx.id} className="flex items-center justify-between py-2 px-3 rounded-lg hover:bg-muted/20 transition-colors">
                            <div>
                              <p className="text-sm text-foreground">{tx.reason}</p>
                              <p className="text-[11px] text-muted-foreground">{new Date(tx.createdAt).toLocaleDateString('fr-FR')}</p>
                            </div>
                            <div className="text-right">
                              <span className={`text-sm font-700 tabular-nums ${tx.pointsChange >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                                {tx.pointsChange >= 0 ? '+' : ''}{tx.pointsChange} pts
                              </span>
                              <p className="text-[11px] text-muted-foreground tabular-nums">Solde: {tx.balanceAfter}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── SUBSCRIPTION ── */}
          {tab === 'subscription' && (
            <div className="p-6 space-y-5">
              {/* Email feedback toast */}
              {emailMsg && (
                <div className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-500 ${emailMsg.ok ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : 'bg-red-50 border border-red-200 text-red-700'}`}>
                  <Icon name={emailMsg.ok ? 'CheckCircleIcon' : 'ExclamationCircleIcon'} size={16} />
                  {emailMsg.text}
                </div>
              )}
              {/* Current subscription status */}
              {subscription ? (() => {
                const subCfg2 = SUB_STATUS_CONFIG[subscription.status as keyof typeof SUB_STATUS_CONFIG] ?? { label: subscription.status, color: 'text-gray-600 bg-gray-50 border-gray-200' };
                return (
                <div className={`rounded-xl border p-4 ${subCfg2.color}`}>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Icon name="CheckBadgeIcon" size={18} />
                      <span className="text-base font-700">{subscription.subscriptionType}</span>
                    </div>
                    <span className={`text-xs font-600 px-2 py-0.5 rounded-full border ${subCfg2.color}`}>
                      {subCfg2.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <p className="text-xs opacity-70">Réduction</p>
                      <p className="font-700">-{subscription.discountPercent}%</p>
                    </div>
                    <div>
                      <p className="text-xs opacity-70">Début</p>
                      <p className="font-600">{new Date(subscription.startDate).toLocaleDateString('fr-FR')}</p>
                    </div>
                    {subscription.endDate && (
                      <div>
                        <p className="text-xs opacity-70">Fin</p>
                        <p className="font-600">{new Date(subscription.endDate).toLocaleDateString('fr-FR')}</p>
                      </div>
                    )}
                    <div>
                      <p className="text-xs opacity-70">Renouvellement</p>
                      <p className="font-600">{subscription.autoRenew ? 'Automatique' : 'Manuel'}</p>
                    </div>
                  </div>
                  {subscription.notes && (
                    <p className="mt-3 text-xs opacity-80 bg-white/40 rounded-lg px-3 py-2">{subscription.notes}</p>
                  )}
                </div>
              ); })() : (
                <div className="flex flex-col items-center justify-center py-8 text-center border border-dashed border-border rounded-xl">
                  <Icon name="CheckBadgeIcon" size={32} className="text-muted-foreground mb-3" />
                  <p className="text-sm font-500 text-foreground">Aucun abonnement actif</p>
                  <p className="text-xs text-muted-foreground mt-1">Activez un abonnement pour appliquer une remise automatique</p>
                </div>
              )}

              {/* Quick status change */}
              {subscription && (
                <div>
                  <h3 className="text-xs font-600 uppercase tracking-wide text-muted-foreground mb-2">Changer le statut</h3>
                  <div className="flex gap-2 flex-wrap">
                    {(['active', 'pending', 'suspended', 'inactive', 'expired'] as const).map((s) => (
                      <button key={s} onClick={async () => {
                        const updated = await clientService.updateSubscription(subscription.id, { status: s });
                        if (updated) onSubscriptionUpdated(updated);
                      }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-600 border transition-colors ${subscription.status === s ? `${SUB_STATUS_CONFIG[s].color} border-current` : 'border-border text-muted-foreground hover:bg-muted'}`}>
                        {SUB_STATUS_CONFIG[s].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Box Beauté portal config */}
              {subscription && (
                <div className="border border-border rounded-xl p-4 space-y-3 bg-rose-50/40">
                  <h3 className="text-xs font-700 uppercase tracking-wide text-rose-600 flex items-center gap-1.5">
                    <Icon name="HeartIcon" size={13} />
                    Box Beauté — Portail client
                  </h3>

                  {/* Plan selector */}
                  <div>
                    <label className="text-xs font-600 text-muted-foreground block mb-1">Formule</label>
                    <select
                      value={portalPlanId}
                      onChange={(e) => setPortalPlanId(e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white"
                    >
                      <option value="">— Choisir une formule —</option>
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {p.price} €/mois · {p.quota_amount} € quota
                        </option>
                      ))}
                    </select>
                    {selectedPlan && (
                      <p className="text-xs text-muted-foreground mt-1">
                        Livraison : {selectedPlan.shipping_free ? 'offerte' : `${selectedPlan.shipping_cost} €`}
                        {selectedPlan.description ? ` · ${selectedPlan.description}` : ''}
                      </p>
                    )}
                  </div>

                  {/* Portal phone */}
                  <div>
                    <label className="text-xs font-600 text-muted-foreground block mb-1">Téléphone portail</label>
                    <input
                      type="tel"
                      value={portalPhone}
                      onChange={(e) => setPortalPhone(e.target.value)}
                      placeholder="Ex : 0692 00 00 00"
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                  </div>

                  {/* PIN */}
                  <div>
                    <label className="text-xs font-600 text-muted-foreground block mb-1">Code PIN (4 chiffres)</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={portalPin}
                        onChange={(e) => setPortalPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        placeholder="1234"
                        className="flex-1 px-3 py-2 border border-border rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/30 tracking-widest"
                      />
                      <button
                        onClick={handleGeneratePin}
                        className="px-3 py-2 border border-border rounded-lg text-xs font-600 text-muted-foreground hover:bg-muted transition-colors shrink-0"
                        title="Générer un PIN aléatoire"
                      >
                        <Icon name="ArrowPathIcon" size={14} />
                      </button>
                      {portalPin && (
                        <button
                          onClick={() => { navigator.clipboard.writeText(portalPin); setPinCopied(true); setTimeout(() => setPinCopied(false), 1500); }}
                          className="px-3 py-2 border border-border rounded-lg text-xs font-600 text-muted-foreground hover:bg-muted transition-colors shrink-0"
                          title="Copier le PIN"
                        >
                          <Icon name={pinCopied ? 'CheckIcon' : 'ClipboardDocumentIcon'} size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Portal link */}
                  <div className="flex items-center gap-2 p-2.5 bg-white rounded-lg border border-border">
                    <span className="text-xs text-muted-foreground flex-1 truncate">{portalUrl}</span>
                    <a
                      href="/client-portal/login"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1 rounded hover:bg-muted text-muted-foreground transition-colors shrink-0"
                      title="Ouvrir le portail"
                    >
                      <Icon name="ArrowTopRightOnSquareIcon" size={13} />
                    </a>
                  </div>

                  <button
                    onClick={handleSavePortal}
                    disabled={savingPortal}
                    className="w-full py-2 bg-rose-500 text-white rounded-lg text-sm font-600 hover:bg-rose-600 transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                  >
                    {savingPortal
                      ? <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Enregistrement…</>
                      : <><Icon name="CheckIcon" size={14} />Enregistrer le portail</>
                    }
                  </button>

                  {/* Send payment link */}
                  <div className="border-t border-rose-100 pt-3 space-y-2">
                    <p className="text-[11px] font-600 text-rose-500 uppercase tracking-wide">Envoyer le lien de paiement</p>
                    <button
                      onClick={handleSendPaymentLink}
                      disabled={sendingPayment || !client.email}
                      className="w-full py-2.5 bg-pink-600 text-white rounded-lg text-sm font-600 hover:bg-pink-700 transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                      title={!client.email ? 'Email client manquant' : ''}
                    >
                      {sendingPayment
                        ? <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Envoi…</>
                        : <><Icon name="CreditCardIcon" size={14} />Par email{selectedPlan ? ` — ${selectedPlan.price} €` : ''}</>
                      }
                    </button>
                    {(() => {
                      const planName = selectedPlan?.name ?? subscription?.subscriptionType ?? '';
                      const link = getStripePaymentLink(planName, client.email);
                      const phone = normalizePhone(client.whatsapp || client.phone || portalPhone || '');
                      if (!link || !phone) return null;
                      const firstName = client.firstName ?? 'Abonnée';
                      const msg = `Bonjour ${firstName},\n\nVoici votre lien de paiement pour votre abonnement ${planName}${selectedPlan ? ` (${selectedPlan.price} €/mois)` : ''} :\n\n${link}\n\nAprès paiement, votre abonnement sera activé automatiquement.\n\nLe Monde de l'Esthétique`;
                      return (
                        <a
                          href={`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`}
                          target="_blank" rel="noopener noreferrer"
                          className="w-full py-2.5 bg-[#25D366] text-white rounded-lg text-sm font-600 hover:opacity-90 transition-opacity flex items-center justify-center gap-2"
                        >
                          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                          Par WhatsApp
                        </a>
                      );
                    })()}
                    <button
                      onClick={handleSendAccess}
                      disabled={sendingAccess || !client.email || !portalPin}
                      className="w-full py-2.5 bg-emerald-600 text-white rounded-lg text-sm font-600 hover:bg-emerald-700 transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                      title={!portalPin ? 'Générer un PIN en premier' : !client.email ? 'Email client manquant' : ''}
                    >
                      {sendingAccess
                        ? <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Envoi…</>
                        : <><Icon name="KeyIcon" size={14} />Envoyer les accès portail (PIN + lien)</>
                      }
                    </button>
                    {!client.email && (
                      <p className="text-[11px] text-amber-600 text-center">⚠️ Ajouter l'email du client dans la fiche</p>
                    )}
                  </div>
                </div>
              )}

              {/* Form toggle */}
              <button onClick={() => setShowSubForm(!showSubForm)}
                className="w-full py-2.5 border border-primary text-primary rounded-xl text-sm font-600 hover:bg-primary/5 transition-colors flex items-center justify-center gap-2">
                <Icon name={subscription ? 'PencilIcon' : 'PlusIcon'} size={15} />
                {subscription ? 'Modifier l\'abonnement' : 'Activer un abonnement'}
              </button>

              {/* Subscription form */}
              {showSubForm && (
                <div className="border border-border rounded-xl p-4 space-y-3">
                  <div>
                    <label className="text-xs font-600 text-muted-foreground block mb-1">Type d'abonnement</label>
                    <select value={subForm.subscriptionType} onChange={(e) => setSubForm((f) => ({ ...f, subscriptionType: e.target.value }))}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
                      <option>Abonnement Pro -5%</option>
                      <option>Abonnement Pro -10%</option>
                      <option>Abonnement Premium -15%</option>
                      <option>Abonnement VIP personnalisé</option>
                      <option>Abonnement Standard</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-1">Réduction (%)</label>
                      <input type="number" min={0} max={100} value={subForm.discountPercent}
                        onChange={(e) => setSubForm((f) => ({ ...f, discountPercent: parseFloat(e.target.value) || 0 }))}
                        className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-1">Statut</label>
                      <select value={subForm.status} onChange={(e) => setSubForm((f) => ({ ...f, status: e.target.value as any }))}
                        className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
                        <option value="pending">En attente</option>
                        <option value="active">Actif</option>
                        <option value="suspended">Suspendu</option>
                        <option value="inactive">Inactif</option>
                        <option value="expired">Expiré</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-1">Date de début</label>
                      <input type="date" value={subForm.startDate}
                        onChange={(e) => setSubForm((f) => ({ ...f, startDate: e.target.value }))}
                        className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-1">Date de fin</label>
                      <input type="date" value={subForm.endDate}
                        onChange={(e) => setSubForm((f) => ({ ...f, endDate: e.target.value }))}
                        className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input type="checkbox" id="autoRenew" checked={subForm.autoRenew}
                      onChange={(e) => setSubForm((f) => ({ ...f, autoRenew: e.target.checked }))}
                      className="w-4 h-4 rounded border-border text-primary" />
                    <label htmlFor="autoRenew" className="text-sm text-foreground">Renouvellement automatique</label>
                  </div>
                  <div>
                    <label className="text-xs font-600 text-muted-foreground block mb-1">Notes internes</label>
                    <textarea value={subForm.notes} onChange={(e) => setSubForm((f) => ({ ...f, notes: e.target.value }))} rows={2}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setShowSubForm(false)} className="flex-1 py-2 border border-border rounded-lg text-sm font-600 text-muted-foreground hover:bg-muted transition-colors">
                      Annuler
                    </button>
                    <button onClick={handleSaveSubscription} disabled={savingSub}
                      className="flex-1 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-700 hover:opacity-90 transition-opacity disabled:opacity-40 flex items-center justify-center gap-2">
                      {savingSub ? <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Enregistrement…</> : <><Icon name="CheckIcon" size={14} />Enregistrer</>}
                    </button>
                  </div>
                </div>
              )}

              {/* Client review */}
              {clientReview && (
                <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-2">
                  <p className="text-xs font-700 text-amber-700 uppercase tracking-wide">Avis laissé par la cliente</p>
                  <div className="flex items-center gap-1">
                    {[1,2,3,4,5].map((s) => (
                      <span key={s} className={s <= clientReview.rating ? 'text-amber-400 text-lg' : 'text-gray-200 text-lg'}>★</span>
                    ))}
                    <span className="ml-2 text-xs font-600 text-amber-700">
                      {['','Mauvais','Passable','Bien','Très bien','Excellent !'][clientReview.rating]}
                    </span>
                  </div>
                  {clientReview.comment && (
                    <p className="text-sm text-gray-700 italic">&ldquo;{clientReview.comment}&rdquo;</p>
                  )}
                  <p className="text-[10px] text-muted-foreground">
                    Posté le {new Date(clientReview.updated_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ── FICHE PRO ── */}
          {tab === 'pro' && (
            <div className="p-6 space-y-6">
              {loadingPro ? (
                <div className="flex items-center justify-center py-16">
                  <Icon name="ArrowPathIcon" size={22} className="animate-spin text-muted-foreground" />
                </div>
              ) : (
                <>
                  {/* Section 1 — Profil salon */}
                  <div className="border border-indigo-100 rounded-xl p-4 bg-indigo-50/30 space-y-4">
                    <h3 className="text-xs font-700 uppercase tracking-wide text-indigo-600 flex items-center gap-1.5">
                      <Icon name="BuildingStorefrontIcon" size={13} />
                      Profil du salon
                    </h3>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <label className="text-xs font-600 text-muted-foreground block mb-1">Nom du salon / activité</label>
                        <input type="text" value={proProfile.salon_name}
                          onChange={(e) => setProProfile((p) => ({ ...p, salon_name: e.target.value }))}
                          placeholder="Ex: Chez Marie Beauty"
                          className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                      <div className="col-span-2">
                        <label className="text-xs font-600 text-muted-foreground block mb-1">Statut professionnel</label>
                        <select value={proProfile.statut_commercial}
                          onChange={(e) => setProProfile((p) => ({ ...p, statut_commercial: e.target.value }))}
                          className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
                          {PRO_STATUT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-2">Activité principale <span className="text-indigo-400 normal-case font-400">(plusieurs possibles)</span></label>
                      <ProMultiChipWithCustom
                        options={PRO_ACTIVITE_OPTIONS}
                        selected={proProfile.main_activity}
                        onChange={(v) => setProProfile((p) => ({ ...p, main_activity: v }))}
                        placeholder="Ex: Microblading, Cryolipolyse… (Entrée)"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-2">Travaille à <span className="text-indigo-400 normal-case font-400">(plusieurs possibles)</span></label>
                      <ProMultiChip
                        options={PRO_TRAVAILLE_OPTIONS}
                        selected={proProfile.work_location}
                        onChange={(v) => setProProfile((p) => ({ ...p, work_location: v }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-1">Niveau d&apos;activité</label>
                      <select value={proProfile.activity_level}
                        onChange={(e) => setProProfile((p) => ({ ...p, activity_level: e.target.value }))}
                        className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
                        <option value="">— Choisir —</option>
                        {PRO_NIVEAU_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      {[
                        { key: 'nb_cabines', label: 'Cabines / postes', placeholder: '3' },
                        { key: 'nb_clientes_semaine', label: 'Clientes/semaine', placeholder: '25' },
                        { key: 'nb_employes', label: 'Employées', placeholder: '2' },
                      ].map(({ key, label, placeholder }) => (
                        <div key={key}>
                          <label className="text-xs font-600 text-muted-foreground block mb-1">{label}</label>
                          <input type="number" min="0" value={(proProfile as any)[key]}
                            onChange={(e) => setProProfile((p) => ({ ...p, [key]: e.target.value }))}
                            placeholder={placeholder}
                            className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Section 2 — Budget & habitudes */}
                  <div className="border border-emerald-100 rounded-xl p-4 bg-emerald-50/30 space-y-4">
                    <h3 className="text-xs font-700 uppercase tracking-wide text-emerald-600 flex items-center gap-1.5">
                      <Icon name="BanknotesIcon" size={13} />
                      Budget & habitudes d&apos;achat
                    </h3>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-2">Fournisseur actuel <span className="text-emerald-400 normal-case font-400">(plusieurs possibles)</span></label>
                      <ProMultiChip
                        options={PRO_FOURNISSEUR_OPTIONS}
                        selected={proProfile.fournisseur_actuel}
                        onChange={(v) => setProProfile((p) => ({ ...p, fournisseur_actuel: v }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-1">Budget mensuel estimé (€)</label>
                      <input type="number" min="0" value={proProfile.budget_mensuel}
                        onChange={(e) => setProProfile((p) => ({ ...p, budget_mensuel: e.target.value }))}
                        placeholder="500"
                        className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-1">Fréquence de commande</label>
                      <select value={proProfile.frequence_commande}
                        onChange={(e) => setProProfile((p) => ({ ...p, frequence_commande: e.target.value }))}
                        className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
                        <option value="">Sélectionner…</option>
                        <option value="hebdo">Hebdomadaire</option>
                        <option value="bi_mensuel">Bi-mensuel</option>
                        <option value="mensuel">Mensuel</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-600 text-muted-foreground block mb-1">Fournisseur principal (texte)</label>
                        <input type="text" value={proProfile.fournisseur_principal}
                          onChange={(e) => setProProfile((p) => ({ ...p, fournisseur_principal: e.target.value }))}
                          placeholder="Ex: OPI, Manucurist…"
                          className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                      <div>
                        <label className="text-xs font-600 text-muted-foreground block mb-1">Mode de commande préféré</label>
                        <select value={proProfile.mode_commande}
                          onChange={(e) => setProProfile((p) => ({ ...p, mode_commande: e.target.value }))}
                          className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
                          <option value="">Sélectionner…</option>
                          <option value="boutique">En boutique</option>
                          <option value="whatsapp">WhatsApp</option>
                          <option value="en_ligne">En ligne</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-2">Besoin principal <span className="text-emerald-400 normal-case font-400">(plusieurs possibles)</span></label>
                      <ProMultiChip
                        options={PRO_BESOIN_OPTIONS}
                        selected={proProfile.besoin_principal}
                        onChange={(v) => setProProfile((p) => ({ ...p, besoin_principal: v }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-2">Qu&apos;est-ce qui te fait te sentir accompagné(e) ? <span className="text-emerald-400 normal-case font-400">(plusieurs possibles)</span></label>
                      <ProMultiChip
                        options={PRO_ACCOMPAGNEMENT_OPTIONS}
                        selected={proProfile.accompagnement}
                        onChange={(v) => setProProfile((p) => ({ ...p, accompagnement: v }))}
                      />
                    </div>
                  </div>

                  {/* Section 3 — Produits */}
                  <div className="border border-rose-100 rounded-xl p-4 bg-rose-50/30 space-y-4">
                    <h3 className="text-xs font-700 uppercase tracking-wide text-rose-600 flex items-center gap-1.5">
                      <Icon name="SparklesIcon" size={13} />
                      Produits utilisés
                    </h3>
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-2">Produits utilisés <span className="text-rose-400 normal-case font-400">(plusieurs possibles)</span></label>
                      <ProMultiChip
                        options={PRO_PRODUITS_OPTIONS}
                        selected={proProfile.produits_utilises}
                        onChange={(v) => setProProfile((p) => ({ ...p, produits_utilises: v }))}
                      />
                    </div>
                    {[
                      { key: 'marques_utilisees', label: 'Marques utilisées actuellement', placeholder: 'Ex: OPI, CND, Manucurist, Orly…' },
                      { key: 'produits_consommables', label: 'Produits consommables récurrents', placeholder: 'Ex: gels couleur x10/mois, top coat x5/mois…' },
                      { key: 'produits_recherches', label: 'Produits recherchés / introuvables', placeholder: 'Ex: durcisseur UV professionnel, limes 100/180…' },
                      { key: 'problemes_fournisseurs', label: 'Problèmes avec les fournisseurs actuels', placeholder: 'Ex: délais trop longs, prix élevés, ruptures de stock…' },
                    ].map(({ key, label, placeholder }) => (
                      <div key={key}>
                        <label className="text-xs font-600 text-muted-foreground block mb-1">{label}</label>
                        <textarea rows={2} value={(proProfile as any)[key]}
                          onChange={(e) => setProProfile((p) => ({ ...p, [key]: e.target.value }))}
                          placeholder={placeholder}
                          className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
                      </div>
                    ))}
                  </div>

                  {/* Section 4 — Proposition MDLE */}
                  <div className="border border-violet-100 rounded-xl p-4 bg-violet-50/30 space-y-4">
                    <h3 className="text-xs font-700 uppercase tracking-wide text-violet-600 flex items-center gap-1.5">
                      <Icon name="DocumentTextIcon" size={13} />
                      Proposition MDLE
                    </h3>

                    {/* Badge client — se répercute automatiquement sur les nouveaux devis */}
                    <div>
                      <label className="text-xs font-600 text-muted-foreground block mb-2">Type de partenariat (badge devis)</label>
                      <div className="flex items-center gap-2 flex-wrap">
                        {CLIENT_BADGES.map((b) => (
                          <button
                            key={b.key}
                            type="button"
                            onClick={() => setProProfile((p) => ({ ...p, badge: p.badge === b.key ? '' : b.key }))}
                            className={`px-3 py-1.5 rounded-full text-xs font-700 border transition-all ${
                              proProfile.badge === b.key
                                ? `${b.bg} ${b.color} ${b.border}`
                                : 'border-border text-muted-foreground hover:bg-muted'
                            }`}
                          >
                            {b.emoji} {b.label}
                          </button>
                        ))}
                        {proProfile.badge && (
                          <button type="button" onClick={() => setProProfile((p) => ({ ...p, badge: '' }))}
                            className="text-xs text-muted-foreground/60 hover:text-red-500 transition-colors px-1">
                            ✕ Retirer
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1">Ce badge s&apos;applique automatiquement aux nouveaux devis de cette cliente.</p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-600 text-muted-foreground block mb-1 flex items-center gap-1">
                          Employé(e) qui s&apos;est occupé(e) d&apos;elle
                          {savedEmployeReferent && <Icon name="LockClosedIcon" size={11} className="text-amber-600" />}
                        </label>
                        <input type="text" value={proProfile.employe_referent}
                          onChange={(e) => { if (!savedEmployeReferent) setProProfile((p) => ({ ...p, employe_referent: e.target.value })); }}
                          placeholder="Ex: Marie, Léa…"
                          readOnly={!!savedEmployeReferent}
                          title={savedEmployeReferent ? 'Verrouillé — contactez l\'admin pour modifier' : ''}
                          className={`w-full px-3 py-2 border rounded-lg text-sm focus:outline-none ${savedEmployeReferent ? 'border-amber-300 bg-amber-50 text-amber-900 cursor-not-allowed' : 'border-border focus:ring-2 focus:ring-primary/30'}`} />
                        {savedEmployeReferent && (
                          <p className="text-[11px] text-amber-600 mt-0.5">🔒 Verrouillé une fois défini</p>
                        )}
                      </div>
                      <div>
                        <label className="text-xs font-600 text-muted-foreground block mb-1">Date du premier contact</label>
                        <input type="date" value={proProfile.date_premier_contact}
                          onChange={(e) => setProProfile((p) => ({ ...p, date_premier_contact: e.target.value }))}
                          className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                      <div className="col-span-2">
                        <label className="text-xs font-600 text-muted-foreground block mb-1">Prochain suivi prévu</label>
                        <input type="date" value={proProfile.prochain_suivi}
                          onChange={(e) => setProProfile((p) => ({ ...p, prochain_suivi: e.target.value }))}
                          className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                      </div>
                    </div>
                  </div>

                  {/* Note pro */}
                  <div>
                    <label className="text-xs font-600 text-muted-foreground block mb-1">Note pro / infos complémentaires</label>
                    <textarea rows={3} value={proProfile.note_pro}
                      onChange={(e) => setProProfile((p) => ({ ...p, note_pro: e.target.value }))}
                      placeholder="Infos complémentaires, habitudes, remarques…"
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
                  </div>

                  {/* Save */}
                  <div className="flex items-center gap-3">
                    <button onClick={handleSavePro} disabled={savingPro || autoSaving}
                      className="flex-1 py-3 bg-primary text-primary-foreground rounded-xl text-sm font-700 hover:opacity-90 transition-opacity disabled:opacity-40 flex items-center justify-center gap-2">
                      {savingPro ? (
                        <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Enregistrement…</>
                      ) : proSaved ? (
                        <><Icon name="CheckIcon" size={14} />Fiche Pro enregistrée !</>
                      ) : (
                        <><Icon name="CheckIcon" size={14} />Enregistrer la Fiche Pro</>
                      )}
                    </button>
                    {autoSaving && (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
                        <Icon name="ArrowPathIcon" size={12} className="animate-spin" />
                        <span>Sauvegarde auto…</span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── DEVIS PRO ── */}
          {tab === 'devis' && (
            <ProDevisPanel client={client} onHistoryChanged={(h) => setDevisHistory(h)} />
          )}

          {/* ── HISTORIQUE DEVIS ── */}
          {tab === 'histoDevis' && (
            <div className="p-6 space-y-4">
              {loadingPro ? (
                <div className="flex items-center justify-center py-12">
                  <Icon name="ArrowPathIcon" size={22} className="animate-spin text-muted-foreground" />
                </div>
              ) : devisHistory.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <span className="text-5xl mb-4">📋</span>
                  <p className="text-base font-600 text-foreground">Aucun devis archivé</p>
                  <p className="text-sm text-muted-foreground mt-1">Les devis archivés depuis l&apos;onglet Devis PRO apparaîtront ici.</p>
                  <button
                    onClick={() => setTab('devis' as Tab)}
                    className="mt-4 flex items-center gap-2 px-4 py-2 bg-[#B8960C] text-white rounded-xl text-sm font-700 hover:bg-[#8B7009] transition-colors"
                  >
                    <Icon name="DocumentTextIcon" size={14} />
                    Aller au Devis PRO
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-[#FDF8E7] border border-[#B8960C]/20 rounded-xl p-3 text-center">
                      <p className="text-2xl font-800 text-[#B8960C] tabular-nums">{devisHistory.length}</p>
                      <p className="text-[11px] text-[#8B7009]">Devis archivés</p>
                    </div>
                    <div className="bg-[#FDF8E7] border border-[#B8960C]/20 rounded-xl p-3 text-center">
                      <p className="text-2xl font-800 text-[#B8960C] tabular-nums">
                        {devisHistory.reduce((s: number, d: any) => s + Number(d.clientPays ?? 0), 0).toFixed(0)} €
                      </p>
                      <p className="text-[11px] text-[#8B7009]">Total payé</p>
                    </div>
                    <div className="bg-pink-50 border border-pink-200 rounded-xl p-3 text-center">
                      <p className="text-2xl font-800 text-pink-600 tabular-nums">
                        {devisHistory.reduce((s: number, d: any) => s + Number(d.totalValue ?? d.clientPays ?? 0), 0).toFixed(0)} €
                      </p>
                      <p className="text-[11px] text-pink-700">Val. totale reçue</p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    {devisHistory.map((d: any, i: number) => {
                      const baseIt = (d.items ?? []).filter((it: any) => !it.isBonus);
                      const bonusIt = (d.items ?? []).filter((it: any) => it.isBonus);
                      const discPct = d.discountPct ?? d.discount ?? 0;
                      const pays = Number(d.clientPays ?? 0);
                      const totalVal = Number(d.totalValue ?? pays);
                      const savings = totalVal - pays;
                      return (
                        <div key={i} className="bg-white border border-border rounded-xl overflow-hidden">
                          <div className="bg-[#FDF8E7] px-4 py-3 flex items-center justify-between border-b border-[#B8960C]/15">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-700 text-[#8B7009]">
                                {d.date ? new Date(d.date).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }) : `Devis #${devisHistory.length - i}`}
                              </span>
                              {discPct > 0 && <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-700">-{discPct}%</span>}
                              {d.freeShipping && <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full font-700">🚚 livraison offerte</span>}
                            </div>
                            <div className="flex items-center gap-2">
                              {savings > 0 && <span className="text-[10px] text-pink-600 font-700">+{savings.toFixed(0)} € offerts</span>}
                              <span className="text-sm font-800 text-[#B8960C] tabular-nums">{pays.toFixed(2)} €</span>
                            </div>
                          </div>
                          <div className="px-4 py-3 space-y-2">
                            {baseIt.length > 0 && (
                              <div>
                                <p className="text-[10px] font-700 uppercase tracking-wide text-muted-foreground mb-1.5">Commande principale</p>
                                <div className="space-y-1">
                                  {baseIt.map((it: any, j: number) => (
                                    <div key={j} className="flex items-center justify-between text-xs">
                                      <span className="flex items-center gap-1.5 text-foreground min-w-0">
                                        {it.imageUrl && <img src={it.imageUrl} alt="" className="w-6 h-6 rounded object-cover shrink-0 border border-border" />}
                                        <span className="truncate">{it.qty > 1 ? `${it.qty}× ` : ''}{it.name}</span>
                                      </span>
                                      <span className="tabular-nums text-muted-foreground shrink-0 ml-2">{((it.sellPrice ?? it.price ?? 0) * (it.qty ?? 1)).toFixed(2)} €</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                            {bonusIt.length > 0 && (
                              <div>
                                <p className="text-[10px] font-700 uppercase tracking-wide text-pink-600 mb-1.5">Produits offerts (Budget Pro)</p>
                                <div className="space-y-1">
                                  {bonusIt.map((it: any, j: number) => (
                                    <div key={j} className="flex items-center justify-between text-xs">
                                      <span className="flex items-center gap-1.5 text-pink-700 min-w-0">
                                        {it.imageUrl && <img src={it.imageUrl} alt="" className="w-6 h-6 rounded object-cover shrink-0 border border-pink-200" />}
                                        <span className="truncate">✨ {it.qty > 1 ? `${it.qty}× ` : ''}{it.name}</span>
                                      </span>
                                      <span className="tabular-nums text-pink-500 shrink-0 ml-2 font-600">OFFERT</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                          <div className="border-t border-border px-4 py-2.5 flex items-center justify-between">
                            <span className="text-[11px] text-muted-foreground">
                              {baseIt.length} produit(s){bonusIt.length > 0 ? ` · ${bonusIt.length} offert(s)` : ''}
                              {totalVal > pays ? ` · valeur totale ${totalVal.toFixed(2)} €` : ''}
                            </span>
                            <button onClick={() => setTab('devis' as Tab)} className="text-[11px] font-700 text-[#B8960C] hover:text-[#8B7009] flex items-center gap-1">
                              <Icon name="DocumentTextIcon" size={11} />
                              Ouvrir Devis PRO
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── NOTES ── */}
          {tab === 'notes' && (
            <div className="p-6 space-y-4">
              {/* Add note */}
              <div className="border border-border rounded-xl p-4 space-y-3">
                <h3 className="text-sm font-600 text-foreground">Ajouter une note interne</h3>
                <textarea value={newNote} onChange={(e) => setNewNote(e.target.value)} rows={3}
                  placeholder="Commentaire, préférence, information importante…"
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
                <button onClick={handleAddNote} disabled={savingNote || !newNote.trim()}
                  className="w-full py-2 bg-primary text-primary-foreground rounded-lg text-sm font-600 hover:opacity-90 transition-opacity disabled:opacity-40 flex items-center justify-center gap-2">
                  {savingNote ? <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Enregistrement…</> : <><Icon name="PlusIcon" size={14} />Ajouter la note</>}
                </button>
              </div>

              {/* Notes list */}
              {notes.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <Icon name="ChatBubbleLeftEllipsisIcon" size={32} className="text-muted-foreground mb-3" />
                  <p className="text-sm text-muted-foreground">Aucune note interne</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {notes.map((note) => (
                    <div key={note.id} className="border border-border rounded-xl p-4">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm text-foreground flex-1">{note.content}</p>
                        <button onClick={() => handleDeleteNote(note.id)}
                          className="p-1 rounded hover:bg-red-50 text-muted-foreground hover:text-red-500 transition-colors shrink-0">
                          <Icon name="TrashIcon" size={14} />
                        </button>
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <Icon name="UserIcon" size={11} className="text-muted-foreground" />
                        <span className="text-[11px] text-muted-foreground">{note.author} · {new Date(note.createdAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Delete confirmation modal */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center">
          <div className="absolute inset-0 bg-black/50" onClick={() => !deleting && setShowDeleteConfirm(false)} />
          <div className="relative bg-white rounded-2xl shadow-modal w-full max-w-sm mx-4 p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                <Icon name="TrashIcon" size={18} className="text-red-600" />
              </div>
              <div>
                <h3 className="text-sm font-700 text-foreground">Supprimer ce client ?</h3>
                <p className="text-xs text-muted-foreground mt-0.5">{client.fullName}</p>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              Cette action est <strong>irréversible</strong>. La fiche client, la fiche pro et les notes seront supprimées définitivement. L&apos;historique des achats sera conservé.
            </p>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setShowDeleteConfirm(false)}
                disabled={deleting}
                className="flex-1 py-2.5 border border-border rounded-xl text-sm font-500 text-foreground hover:bg-muted transition-colors disabled:opacity-40"
              >
                Annuler
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="flex-1 py-2.5 bg-red-600 text-white rounded-xl text-sm font-600 hover:bg-red-700 transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {deleting ? <><Icon name="ArrowPathIcon" size={14} className="animate-spin" />Suppression…</> : <><Icon name="TrashIcon" size={14} />Supprimer</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
