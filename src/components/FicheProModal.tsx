'use client';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';

// ── Types ─────────────────────────────────────────────────────────────────────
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

// ── Constants ─────────────────────────────────────────────────────────────────
const CLIENT_BADGES = [
  { key: 'partenariat', label: 'Partenariat', emoji: '🤝', bg: 'bg-blue-100', color: 'text-blue-700', border: 'border-blue-300' },
  { key: 'vip', label: 'VIP', emoji: '⭐', bg: 'bg-yellow-100', color: 'text-yellow-700', border: 'border-yellow-300' },
  { key: 'express', label: 'Commande Express', emoji: '⚡', bg: 'bg-orange-100', color: 'text-orange-700', border: 'border-orange-300' },
];

const PRO_ACTIVITE_OPTIONS = [
  { value: 'onglerie', label: 'Onglerie' }, { value: 'cils', label: 'Cils' },
  { value: 'pedicure', label: 'Pédicure' }, { value: 'coiffure', label: 'Coiffure' },
  { value: 'esthetique', label: 'Esthétique' }, { value: 'autre', label: 'Autre' },
];
const PRO_TRAVAILLE_OPTIONS = [
  { value: 'domicile', label: 'Domicile' }, { value: 'salon', label: 'Salon' },
  { value: 'institut', label: 'Institut' }, { value: 'mobile', label: 'Mobile' },
  { value: 'location_cabine', label: 'Location cabine' },
];
const PRO_NIVEAU_OPTIONS = [
  { value: 'debutante', label: 'Débutante' }, { value: 'en_developpement', label: 'En développement' },
  { value: 'etablie', label: 'Établie' }, { value: 'gros_volume', label: 'Gros volume' },
];
const PRO_PRODUITS_OPTIONS = [
  { value: 'gel_x', label: 'Gel X' }, { value: 'gel', label: 'Gel' },
  { value: 'acrylique', label: 'Acrylique' }, { value: 'vernis', label: 'Vernis' },
  { value: 'cils', label: 'Cils' }, { value: 'pedicure', label: 'Pédicure' },
  { value: 'strass', label: 'Strass' }, { value: 'uv', label: 'UV / Lampe' },
  { value: 'consommable', label: 'Consommable' }, { value: 'other', label: 'Autre' },
];
const PRO_FOURNISSEUR_OPTIONS = [
  { value: 'local', label: 'Local' }, { value: 'france', label: 'France' },
  { value: 'usa', label: 'USA' }, { value: 'internet', label: 'Internet' },
  { value: 'plusieurs', label: 'Plusieurs' },
];
const PRO_BESOIN_OPTIONS = [
  { value: 'prix', label: 'Prix' }, { value: 'disponibilite', label: 'Disponibilité' },
  { value: 'livraison', label: 'Livraison rapide' }, { value: 'qualite', label: 'Qualité' },
  { value: 'choix', label: 'Choix' }, { value: 'conseil', label: 'Conseil' },
];
const PRO_ACCOMPAGNEMENT_OPTIONS = [
  { value: 'conseils_vocaux', label: 'Conseils vocaux' }, { value: 'cadeau', label: 'Cadeau' },
  { value: 'reconnaissance', label: 'Reconnaissance' }, { value: 'petit_mot', label: 'Petit mot' },
  { value: 'reduction', label: 'Réduction' },
];
const PRO_STATUT_OPTIONS = [
  { value: 'prospect', label: 'Prospect' }, { value: 'a_relancer', label: 'À relancer' },
  { value: 'cliente_test', label: 'Cliente test' }, { value: 'cliente_active', label: 'Cliente active' },
  { value: 'cliente_recurrente', label: 'Cliente récurrente' }, { value: 'cliente_vip', label: 'Cliente VIP' },
  { value: 'devis_envoye', label: 'Devis envoyé' }, { value: 'contrat_signe', label: 'Contrat signé' },
  { value: 'actif', label: 'Actif' }, { value: 'inactive', label: 'Inactive' },
];

// ── Sub-components ────────────────────────────────────────────────────────────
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
            onClick={() => onChange(active ? selected.filter(v => v !== o.value) : [...selected, o.value])}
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
  const [customInput, setCustomInput] = useState('');
  const predefinedValues = new Set(options.map(o => o.value));
  const customValues = selected.filter(v => !predefinedValues.has(v));
  const addCustom = () => {
    const trimmed = customInput.trim();
    if (trimmed && !selected.includes(trimmed)) onChange([...selected, trimmed]);
    setCustomInput('');
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {options.map(o => {
          const active = selected.includes(o.value);
          return (
            <button key={o.value} type="button"
              onClick={() => onChange(active ? selected.filter(v => v !== o.value) : [...selected, o.value])}
              className={`px-2.5 py-1 rounded-full text-xs font-600 transition-colors ${active ? 'bg-indigo-600 text-white' : 'bg-white border border-indigo-200 text-indigo-700 hover:border-indigo-400'}`}>
              {o.label}
            </button>
          );
        })}
        {customValues.map(v => (
          <button key={v} type="button" onClick={() => onChange(selected.filter(s => s !== v))}
            className="px-2.5 py-1 rounded-full text-xs font-600 bg-pink-500 text-white flex items-center gap-1">
            {v} ×
          </button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input value={customInput} onChange={e => setCustomInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }}
          placeholder={placeholder ?? 'Autre… (Entrée pour ajouter)'}
          className="flex-1 px-2.5 py-1.5 border border-indigo-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-indigo-300" />
        <button type="button" onClick={addCustom}
          className="px-2.5 py-1.5 bg-indigo-100 text-indigo-700 rounded-lg text-xs font-600 hover:bg-indigo-200">+</button>
      </div>
    </div>
  );
}

// ── Shared form content ───────────────────────────────────────────────────────
function FicheProFormContent({ profile, setProfile }: { profile: ProProfile; setProfile: React.Dispatch<React.SetStateAction<ProProfile>> }) {
  return (
    <>
      {/* Section 1 — Profil salon */}
      <div className="border border-indigo-100 rounded-xl p-4 bg-indigo-50/30 space-y-4">
        <h3 className="text-xs font-700 uppercase tracking-wide text-indigo-600">🏪 Profil du salon</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="text-xs font-600 text-muted-foreground block mb-1">Nom du salon / activité</label>
            <input type="text" value={profile.salon_name} onChange={e => setProfile(p => ({ ...p, salon_name: e.target.value }))}
              placeholder="Ex: Chez Marie Beauty"
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          </div>
          <div className="col-span-2">
            <label className="text-xs font-600 text-muted-foreground block mb-1">Statut professionnel</label>
            <select value={profile.statut_commercial} onChange={e => setProfile(p => ({ ...p, statut_commercial: e.target.value }))}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
              {PRO_STATUT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-2">Activité principale <span className="text-indigo-400 normal-case font-400">(plusieurs possibles)</span></label>
          <ProMultiChipWithCustom options={PRO_ACTIVITE_OPTIONS} selected={profile.main_activity}
            onChange={v => setProfile(p => ({ ...p, main_activity: v }))} placeholder="Ex: Microblading… (Entrée)" />
        </div>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-2">Travaille à</label>
          <ProMultiChip options={PRO_TRAVAILLE_OPTIONS} selected={profile.work_location}
            onChange={v => setProfile(p => ({ ...p, work_location: v }))} />
        </div>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-1">Niveau d'activité</label>
          <select value={profile.activity_level} onChange={e => setProfile(p => ({ ...p, activity_level: e.target.value }))}
            className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
            <option value="">— Choisir —</option>
            {PRO_NIVEAU_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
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
              <input type="number" min="0" value={(profile as any)[key]}
                onChange={e => setProfile(p => ({ ...p, [key]: e.target.value }))}
                placeholder={placeholder}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
          ))}
        </div>
      </div>

      {/* Section 2 — Budget & habitudes */}
      <div className="border border-emerald-100 rounded-xl p-4 bg-emerald-50/30 space-y-4">
        <h3 className="text-xs font-700 uppercase tracking-wide text-emerald-600">💰 Budget & habitudes d'achat</h3>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-2">Fournisseur actuel</label>
          <ProMultiChip options={PRO_FOURNISSEUR_OPTIONS} selected={profile.fournisseur_actuel}
            onChange={v => setProfile(p => ({ ...p, fournisseur_actuel: v }))} />
        </div>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-1">Budget mensuel estimé (€)</label>
          <input type="number" min="0" value={profile.budget_mensuel}
            onChange={e => setProfile(p => ({ ...p, budget_mensuel: e.target.value }))}
            placeholder="500"
            className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
        </div>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-1">Fréquence de commande</label>
          <select value={profile.frequence_commande} onChange={e => setProfile(p => ({ ...p, frequence_commande: e.target.value }))}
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
            <input type="text" value={profile.fournisseur_principal}
              onChange={e => setProfile(p => ({ ...p, fournisseur_principal: e.target.value }))}
              placeholder="Ex: OPI, Manucurist…"
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          </div>
          <div>
            <label className="text-xs font-600 text-muted-foreground block mb-1">Mode de commande préféré</label>
            <select value={profile.mode_commande} onChange={e => setProfile(p => ({ ...p, mode_commande: e.target.value }))}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 bg-white">
              <option value="">Sélectionner…</option>
              <option value="boutique">En boutique</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="en_ligne">En ligne</option>
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-2">Besoin principal</label>
          <ProMultiChip options={PRO_BESOIN_OPTIONS} selected={profile.besoin_principal}
            onChange={v => setProfile(p => ({ ...p, besoin_principal: v }))} />
        </div>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-2">Qu'est-ce qui te fait te sentir accompagné(e) ?</label>
          <ProMultiChip options={PRO_ACCOMPAGNEMENT_OPTIONS} selected={profile.accompagnement}
            onChange={v => setProfile(p => ({ ...p, accompagnement: v }))} />
        </div>
      </div>

      {/* Section 3 — Produits */}
      <div className="border border-rose-100 rounded-xl p-4 bg-rose-50/30 space-y-4">
        <h3 className="text-xs font-700 uppercase tracking-wide text-rose-600">✨ Produits utilisés</h3>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-2">Produits utilisés</label>
          <ProMultiChip options={PRO_PRODUITS_OPTIONS} selected={profile.produits_utilises}
            onChange={v => setProfile(p => ({ ...p, produits_utilises: v }))} />
        </div>
        {[
          { key: 'marques_utilisees', label: 'Marques utilisées actuellement', placeholder: 'Ex: OPI, CND, Manucurist…' },
          { key: 'produits_consommables', label: 'Produits consommables récurrents', placeholder: 'Ex: gels couleur x10/mois…' },
          { key: 'produits_recherches', label: 'Produits recherchés / introuvables', placeholder: 'Ex: durcisseur UV professionnel…' },
          { key: 'problemes_fournisseurs', label: 'Problèmes avec les fournisseurs actuels', placeholder: 'Ex: délais trop longs, prix élevés…' },
        ].map(({ key, label, placeholder }) => (
          <div key={key}>
            <label className="text-xs font-600 text-muted-foreground block mb-1">{label}</label>
            <textarea rows={2} value={(profile as any)[key]}
              onChange={e => setProfile(p => ({ ...p, [key]: e.target.value }))}
              placeholder={placeholder}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
          </div>
        ))}
      </div>

      {/* Section 4 — Proposition MDLE */}
      <div className="border border-violet-100 rounded-xl p-4 bg-violet-50/30 space-y-4">
        <h3 className="text-xs font-700 uppercase tracking-wide text-violet-600">📋 Proposition MDLE</h3>
        <div>
          <label className="text-xs font-600 text-muted-foreground block mb-2">Type de partenariat (badge devis)</label>
          <div className="flex items-center gap-2 flex-wrap">
            {CLIENT_BADGES.map(b => (
              <button key={b.key} type="button"
                onClick={() => setProfile(p => ({ ...p, badge: p.badge === b.key ? '' : b.key }))}
                className={`px-3 py-1.5 rounded-full text-xs font-700 border transition-all ${profile.badge === b.key ? `${b.bg} ${b.color} ${b.border}` : 'border-border text-muted-foreground hover:bg-muted'}`}>
                {b.emoji} {b.label}
              </button>
            ))}
            {profile.badge && (
              <button type="button" onClick={() => setProfile(p => ({ ...p, badge: '' }))}
                className="text-xs text-muted-foreground/60 hover:text-red-500 px-1">✕ Retirer</button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">Ce badge s'applique automatiquement aux nouveaux devis.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-600 text-muted-foreground block mb-1">Employé(e) référent(e)</label>
            <input type="text" value={profile.employe_referent}
              onChange={e => setProfile(p => ({ ...p, employe_referent: e.target.value }))}
              placeholder="Ex: Marie, Léa…"
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          </div>
          <div>
            <label className="text-xs font-600 text-muted-foreground block mb-1">Date du premier contact</label>
            <input type="date" value={profile.date_premier_contact}
              onChange={e => setProfile(p => ({ ...p, date_premier_contact: e.target.value }))}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          </div>
          <div className="col-span-2">
            <label className="text-xs font-600 text-muted-foreground block mb-1">Prochain suivi prévu</label>
            <input type="date" value={profile.prochain_suivi}
              onChange={e => setProfile(p => ({ ...p, prochain_suivi: e.target.value }))}
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          </div>
          <div className="col-span-2">
            <label className="text-xs font-600 text-muted-foreground block mb-1">Note pro</label>
            <textarea rows={2} value={profile.note_pro}
              onChange={e => setProfile(p => ({ ...p, note_pro: e.target.value }))}
              placeholder="Infos complémentaires…"
              className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
          </div>
        </div>
      </div>
    </>
  );
}

// ── New client form state ─────────────────────────────────────────────────────
const EMPTY_NEW_CLIENT = {
  firstName: '', lastName: '', clientType: 'professionnel', gender: 'not_specified',
  phone: '', whatsapp: '', email: '', loyaltyDiscountType: '', loyaltyDiscountValue: 0,
  dateOfBirth: '', address: '', postalCode: '', city: '', country: 'Martinique',
  acquisitionSource: '', notes: '',
};

const CLIENT_TYPE_OPTIONS = [
  { value: 'particulier', label: 'Particulier' }, { value: 'professionnel', label: 'Professionnel' },
  { value: 'vip', label: 'VIP' }, { value: 'abonne', label: 'Abonné' },
];
const GENDER_OPTIONS = [
  { value: 'female', label: 'Femme' }, { value: 'male', label: 'Homme' },
  { value: 'other', label: 'Autre' }, { value: 'not_specified', label: 'Non précisé' },
];
const DISCOUNT_OPTIONS = [
  { value: '', label: 'Aucune remise' }, { value: 'pro_5', label: 'Pro -5%' },
  { value: 'pro_10', label: 'Pro -10%' }, { value: 'pro_15', label: 'Pro -15%' },
  { value: 'vip', label: 'Avantages VIP' }, { value: 'custom', label: 'Remise personnalisée' },
];
const COUNTRY_OPTIONS = ['Martinique', 'Guadeloupe', 'Guyane', 'La Réunion', 'Mayotte', 'France', 'Autre'];
const ACQ_OPTIONS = ['Instagram', 'TikTok', 'Facebook', 'Bouche à oreille', 'Parrainage', 'Google', 'WhatsApp', 'Shopify', 'Autre'];

// ── Main modal ────────────────────────────────────────────────────────────────
interface Client { id: string; firstName: string; lastName: string; first_name?: string; last_name?: string; }

interface FicheProModalProps {
  open: boolean;
  onClose: () => void;
  initialClient?: Client | null;
  embedded?: boolean; // renders form inline without overlay
  onSaved?: () => void;
}

export default function FicheProModal({ open, onClose, initialClient, embedded, onSaved }: FicheProModalProps) {
  const [step, setStep] = useState<'picker' | 'form' | 'new_client'>(initialClient ? 'form' : 'picker');
  const [client, setClient] = useState<Client | null>(initialClient ?? null);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Client[]>([]);
  const [searching, setSearching] = useState(false);
  const [profile, setProfile] = useState<ProProfile>(EMPTY_PRO);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [newClientForm, setNewClientForm] = useState(EMPTY_NEW_CLIENT);
  const [creatingClient, setCreatingClient] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const setNC = (field: string, value: any) => setNewClientForm(p => ({ ...p, [field]: value }));

  useEffect(() => {
    if (!open) {
      setStep(initialClient ? 'form' : 'picker');
      setSearch(''); setResults([]); setSaved(false);
      setNewClientForm(EMPTY_NEW_CLIENT);
    } else if (open && step === 'picker') {
      setTimeout(() => searchRef.current?.focus(), 100);
    }
  }, [open, initialClient]);

  useEffect(() => {
    if (initialClient) { setClient(initialClient); setStep('form'); }
  }, [initialClient]);

  const handleCreateClient = async () => {
    if (!newClientForm.firstName.trim() || !newClientForm.lastName.trim()) return;
    setCreatingClient(true);
    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: newClientForm.firstName.trim(),
          last_name: newClientForm.lastName.trim(),
          client_type: newClientForm.clientType,
          gender: newClientForm.gender,
          phone: newClientForm.phone.trim() || null,
          whatsapp: newClientForm.whatsapp.trim() || null,
          email: newClientForm.email.trim() || null,
          loyalty_discount_type: newClientForm.loyaltyDiscountType || null,
          loyalty_discount_value: newClientForm.loyaltyDiscountValue || 0,
          date_of_birth: newClientForm.dateOfBirth || null,
          address: newClientForm.address.trim() || null,
          postal_code: newClientForm.postalCode.trim() || null,
          city: newClientForm.city.trim() || null,
          country: newClientForm.country || 'Martinique',
          acquisition_source: newClientForm.acquisitionSource || null,
          notes: newClientForm.notes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) { toast.error(data.error ?? 'Erreur création client'); return; }
      const created = data.client ?? data;
      const newClient: Client = {
        id: created.id,
        firstName: created.first_name ?? newClientForm.firstName,
        lastName: created.last_name ?? newClientForm.lastName,
      };
      toast.success(`${newClient.firstName} ${newClient.lastName} créé(e) ✓`);
      setClient(newClient);
      setNewClientForm(EMPTY_NEW_CLIENT);
      setStep('form');
    } catch { toast.error('Erreur création client'); }
    finally { setCreatingClient(false); }
  };

  useEffect(() => {
    if (step !== 'form' || !client) return;
    setLoading(true);
    fetch(`/api/clients/${client.id}/pro-profile`)
      .then(r => r.json())
      .then(d => {
        const p = d.profile ?? {};
        const toArr = (v: any) => Array.isArray(v) ? v : v ? [v] : [];
        setProfile({
          salon_name: p.salon_name ?? '',
          prestation_types: toArr(p.prestation_types),
          nb_cabines: p.nb_cabines?.toString() ?? '',
          nb_clientes_semaine: p.nb_clientes_semaine?.toString() ?? '',
          nb_employes: p.nb_employes?.toString() ?? '',
          budget_mensuel: p.budget_mensuel?.toString() ?? '',
          fournisseur_principal: p.fournisseur_principal ?? '',
          frequence_commande: p.frequence_commande ?? '',
          mode_commande: p.mode_commande ?? '',
          marques_utilisees: p.marques_utilisees ?? '',
          produits_consommables: p.produits_consommables ?? '',
          produits_recherches: p.produits_recherches ?? '',
          problemes_fournisseurs: p.problemes_fournisseurs ?? '',
          formule_box_proposee: p.formule_box_proposee ?? '',
          date_premier_contact: p.date_premier_contact ?? '',
          statut_commercial: p.statut_commercial ?? 'prospect',
          prochain_suivi: p.prochain_suivi ?? '',
          main_activity: toArr(p.main_activity),
          work_location: toArr(p.work_location),
          activity_level: p.activity_level ?? '',
          produits_utilises: toArr(p.produits_utilises),
          fournisseur_actuel: toArr(p.fournisseur_actuel),
          budget_tranche: p.budget_tranche ?? '',
          frequence_achat: p.frequence_achat ?? '',
          besoin_principal: toArr(p.besoin_principal),
          accompagnement: toArr(p.accompagnement),
          employe_referent: p.employe_referent ?? '',
          badge: p.badge ?? '',
          note_pro: p.note_pro ?? '',
        });
      })
      .catch(() => setProfile(EMPTY_PRO))
      .finally(() => setLoading(false));
  }, [step, client]);

  const doSearch = useCallback(async (q: string) => {
    if (q.trim().length < 2) { setResults([]); return; }
    setSearching(true);
    try {
      const r = await fetch(`/api/clients?search=${encodeURIComponent(q)}&limit=10`);
      const d = await r.json();
      setResults((d.clients ?? d ?? []).map((c: any) => ({
        id: c.id,
        firstName: c.firstName ?? c.first_name ?? '',
        lastName: c.lastName ?? c.last_name ?? '',
      })));
    } catch { setResults([]); }
    finally { setSearching(false); }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => doSearch(search), 300);
    return () => clearTimeout(t);
  }, [search, doSearch]);

  const handleSave = async () => {
    if (!client) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/clients/${client.id}/pro-profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          salon_name: profile.salon_name,
          prestation_types: profile.prestation_types,
          nb_cabines: profile.nb_cabines ? parseInt(profile.nb_cabines) : null,
          nb_clientes_semaine: profile.nb_clientes_semaine ? parseInt(profile.nb_clientes_semaine) : null,
          nb_employes: profile.nb_employes ? parseInt(profile.nb_employes) : null,
          budget_mensuel: profile.budget_mensuel ? parseFloat(profile.budget_mensuel) : null,
          fournisseur_principal: profile.fournisseur_principal,
          frequence_commande: profile.frequence_commande,
          mode_commande: profile.mode_commande,
          marques_utilisees: profile.marques_utilisees,
          produits_consommables: profile.produits_consommables,
          produits_recherches: profile.produits_recherches,
          problemes_fournisseurs: profile.problemes_fournisseurs,
          formule_box_proposee: profile.formule_box_proposee,
          date_premier_contact: profile.date_premier_contact || null,
          statut_commercial: profile.statut_commercial,
          prochain_suivi: profile.prochain_suivi || null,
          main_activity: profile.main_activity,
          work_location: profile.work_location,
          activity_level: profile.activity_level,
          produits_utilises: profile.produits_utilises,
          fournisseur_actuel: profile.fournisseur_actuel,
          budget_tranche: profile.budget_tranche,
          frequence_achat: profile.frequence_achat,
          besoin_principal: profile.besoin_principal,
          accompagnement: profile.accompagnement,
          employe_referent: profile.employe_referent,
          badge: profile.badge,
          note_pro: profile.note_pro,
        }),
      });
      const data = await res.json();
      if (data.error) { toast.error(data.error); return; }
      setSaved(true);
      toast.success('Fiche Pro enregistrée ✓');
      onSaved?.();
      setTimeout(() => setSaved(false), 3000);
    } catch { toast.error('Erreur sauvegarde'); }
    finally { setSaving(false); }
  };

  if (!open && !embedded) return null;

  const clientName = client ? `${client.firstName || client.first_name} ${client.lastName || client.last_name}`.trim() : '';

  // Embedded mode: render form inline without overlay (used in new devis tab)
  if (embedded && client) {
    return (
      <div className="flex flex-col h-full">
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="flex items-center justify-center py-20 text-muted-foreground text-sm">Chargement…</div>
          ) : <FicheProFormContent profile={profile} setProfile={setProfile} />}
        </div>
        {!loading && (
          <div className="shrink-0 px-5 py-4 border-t border-border bg-white flex items-center gap-3">
            <a href={`/clients?id=${client.id}`} target="_blank" rel="noopener noreferrer"
              className="shrink-0 text-xs font-600 text-primary hover:underline whitespace-nowrap">
              👤 Voir fiche client →
            </a>
            <button onClick={handleSave} disabled={saving}
              className="flex-1 py-2.5 bg-pink-500 text-white rounded-xl text-sm font-700 hover:bg-pink-600 disabled:opacity-50 transition-colors">
              {saving ? 'Enregistrement...' : saved ? '✓ Enregistrée !' : '✅ Enregistrer et aller au devis'}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-stretch">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => step === 'picker' && onClose()} />

      {/* Step 1 — Client picker */}
      {step === 'picker' && (
        <div className="relative m-auto w-full max-w-md bg-white rounded-2xl shadow-2xl flex flex-col max-h-[80vh]">
          <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
            <h2 className="text-base font-800 text-foreground">💅 Fiche Pro — Choisir un client</h2>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">✕</button>
          </div>
          <div className="px-4 py-3 border-b border-border shrink-0 space-y-2">
            <input
              ref={searchRef}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Rechercher un client existant..."
              className="w-full px-3 py-2 text-sm border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            <button
              onClick={() => setStep('new_client')}
              className="w-full py-2 text-sm font-700 text-primary border-2 border-dashed border-primary/30 rounded-xl hover:bg-primary/5 transition-colors flex items-center justify-center gap-2"
            >
              + Créer un nouveau client
            </button>
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            {searching && <p className="text-center py-4 text-sm text-muted-foreground">Recherche…</p>}
            {!searching && search.trim().length >= 2 && results.length === 0 && (
              <p className="text-center py-4 text-sm text-muted-foreground">Aucun client trouvé</p>
            )}
            {results.map(c => (
              <button key={c.id} onClick={() => { setClient(c); setStep('form'); }}
                className="w-full text-left px-4 py-3 hover:bg-muted transition-colors flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                  <span className="text-[11px] font-800 text-primary">
                    {(c.firstName || c.first_name)?.[0]}{(c.lastName || c.last_name)?.[0]}
                  </span>
                </div>
                <span className="text-sm font-600 text-foreground">
                  {c.firstName || c.first_name} {c.lastName || c.last_name}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Step 1b — Nouveau client form */}
      {step === 'new_client' && (
        <div className="relative m-auto w-full max-w-lg bg-white rounded-2xl shadow-2xl flex flex-col max-h-[95vh]">
          <div className="shrink-0 flex items-center gap-2 px-5 py-4 border-b border-border">
            <button onClick={() => setStep('picker')} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">←</button>
            <h2 className="text-base font-800 text-foreground">Nouveau client</h2>
            <button onClick={onClose} className="ml-auto p-1.5 rounded-lg hover:bg-muted text-muted-foreground">✕</button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Prénom *</label>
                <input value={newClientForm.firstName} onChange={e => setNC('firstName', e.target.value)}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
              <div>
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Nom *</label>
                <input value={newClientForm.lastName} onChange={e => setNC('lastName', e.target.value)}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Type</label>
                <select value={newClientForm.clientType} onChange={e => setNC('clientType', e.target.value)}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                  {CLIENT_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Genre</label>
                <select value={newClientForm.gender} onChange={e => setNC('gender', e.target.value)}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                  {GENDER_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Téléphone</label>
                <input value={newClientForm.phone} onChange={e => setNC('phone', e.target.value)} placeholder="06 96 00 00 00"
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
              <div>
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">WhatsApp</label>
                <input value={newClientForm.whatsapp} onChange={e => setNC('whatsapp', e.target.value)} placeholder="06 96 00 00 00"
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
            </div>
            <div>
              <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Email</label>
              <input type="email" value={newClientForm.email} onChange={e => setNC('email', e.target.value)} placeholder="client@email.com"
                className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div className="border border-border rounded-xl p-3 space-y-2 bg-muted/20">
              <p className="text-xs font-600 text-muted-foreground uppercase tracking-wide">Remise fidélité</p>
              <select value={newClientForm.loyaltyDiscountType} onChange={e => setNC('loyaltyDiscountType', e.target.value)}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                {DISCOUNT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {(newClientForm.loyaltyDiscountType === 'custom' || newClientForm.loyaltyDiscountType === 'vip') && (
                <div className="flex items-center gap-2">
                  <input type="number" min={0} max={100} value={newClientForm.loyaltyDiscountValue}
                    onChange={e => setNC('loyaltyDiscountValue', parseFloat(e.target.value) || 0)}
                    className="w-24 px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
                  <span className="text-sm text-muted-foreground">% de remise</span>
                </div>
              )}
            </div>
            <div>
              <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Date de naissance</label>
              <input type="date" value={newClientForm.dateOfBirth} onChange={e => setNC('dateOfBirth', e.target.value)}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div>
              <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Adresse</label>
              <input value={newClientForm.address} onChange={e => setNC('address', e.target.value)} placeholder="Rue, numéro..."
                className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Code postal</label>
                <input value={newClientForm.postalCode} onChange={e => setNC('postalCode', e.target.value)}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
              <div className="col-span-2">
                <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Ville</label>
                <input value={newClientForm.city} onChange={e => setNC('city', e.target.value)}
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              </div>
            </div>
            <div>
              <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Pays</label>
              <select value={newClientForm.country} onChange={e => setNC('country', e.target.value)}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                {COUNTRY_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Source d'acquisition</label>
              <select value={newClientForm.acquisitionSource} onChange={e => setNC('acquisitionSource', e.target.value)}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30">
                <option value="">Non renseigné</option>
                {ACQ_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-600 text-muted-foreground uppercase tracking-wide block mb-1">Notes internes</label>
              <textarea value={newClientForm.notes} onChange={e => setNC('notes', e.target.value)} rows={2}
                placeholder="Préférences, informations importantes..."
                className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
            </div>
          </div>
          <div className="shrink-0 flex gap-3 px-5 py-4 border-t border-border">
            <button onClick={() => setStep('picker')}
              className="flex-1 py-2.5 border border-border rounded-xl text-sm font-600 text-muted-foreground hover:bg-muted transition-colors">
              Annuler
            </button>
            <button onClick={handleCreateClient} disabled={creatingClient || !newClientForm.firstName.trim() || !newClientForm.lastName.trim()}
              className="flex-1 py-2.5 bg-primary text-primary-foreground rounded-xl text-sm font-700 hover:opacity-90 disabled:opacity-40 transition-opacity flex items-center justify-center gap-2">
              {creatingClient ? 'Création…' : 'Créer et remplir la Fiche Pro →'}
            </button>
          </div>
        </div>
      )}

      {/* Step 2 — Full fiche pro form */}
      {step === 'form' && client && (
        <div className="relative m-auto w-full max-w-2xl bg-white rounded-2xl shadow-2xl flex flex-col max-h-[95vh]">
          {/* Header */}
          <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              {!initialClient && (
                <button onClick={() => { setStep('picker'); setClient(null); setProfile(EMPTY_PRO); }}
                  className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">←</button>
              )}
              <div>
                <p className="text-sm font-800 text-foreground">💅 Fiche Pro — {clientName}</p>
                <p className="text-xs text-muted-foreground">Données partagées avec la fiche client</p>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">✕</button>
          </div>

          {/* Form */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {loading ? (
              <div className="flex items-center justify-center py-20 text-muted-foreground">Chargement…</div>
            ) : (
              <FicheProFormContent profile={profile} setProfile={setProfile} />
            )}
          </div>

          {/* Footer */}
          {!loading && (
            <div className="shrink-0 px-5 py-4 border-t border-border flex items-center gap-3 bg-white">
              <a href={`/clients?id=${client.id}`} target="_blank" rel="noopener noreferrer"
                className="text-xs font-600 text-primary hover:underline">
                Voir fiche client complète →
              </a>
              <button onClick={handleSave} disabled={saving}
                className="ml-auto px-6 py-2.5 bg-primary text-primary-foreground rounded-xl text-sm font-700 hover:opacity-90 disabled:opacity-40 transition-opacity flex items-center gap-2">
                {saving ? 'Enregistrement…' : saved ? '✓ Enregistrée !' : 'Enregistrer la Fiche Pro'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
