'use client';

import React, { useState, useEffect } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import Icon from '@/components/ui/AppIcon';

// Source color palette
const SOURCE_COLORS: Record<string, { bg: string; text: string; bar: string; emoji: string }> = {
  'Instagram':         { bg: 'bg-pink-100',   text: 'text-pink-700',   bar: '#EC4899', emoji: '📸' },
  'TikTok':            { bg: 'bg-black/10',    text: 'text-gray-800',   bar: '#000000', emoji: '🎵' },
  'Facebook':          { bg: 'bg-blue-100',    text: 'text-blue-700',   bar: '#3B82F6', emoji: '👤' },
  'Bouche à oreille':  { bg: 'bg-emerald-100', text: 'text-emerald-700',bar: '#10B981', emoji: '💬' },
  'Parrainage':        { bg: 'bg-amber-100',   text: 'text-amber-700',  bar: '#F59E0B', emoji: '🤝' },
  'Google':            { bg: 'bg-orange-100',  text: 'text-orange-700', bar: '#F97316', emoji: '🔍' },
  'WhatsApp':          { bg: 'bg-green-100',   text: 'text-green-700',  bar: '#22C55E', emoji: '💬' },
  'Shopify':           { bg: 'bg-lime-100',    text: 'text-lime-700',   bar: '#84CC16', emoji: '🛍️' },
  'Non renseigné':     { bg: 'bg-gray-100',    text: 'text-gray-500',   bar: '#9CA3AF', emoji: '❓' },
};

function sourceColor(src: string) {
  return SOURCE_COLORS[src] ?? { bg: 'bg-violet-100', text: 'text-violet-700', bar: '#8B5CF6', emoji: '✨' };
}

interface MonthData {
  month: string;
  label: string;
  total: number;
  sources: Record<string, number>;
}

interface SourceRow { source: string; count: number }

interface StatsData {
  monthly: MonthData[];
  allTimeSources: SourceRow[];
  totalClients: number;
  last30DaysCount: number;
  last12MonthsTotal: number;
}

export default function ClientsReport() {
  const [data, setData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'12' | '24'>('12');

  useEffect(() => {
    setLoading(true);
    fetch('/api/clients/acquisition-stats')
      .then((r) => r.json())
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  if (loading) return (
    <div className="flex items-center justify-center py-20">
      <Icon name="ArrowPathIcon" size={22} className="animate-spin text-muted-foreground" />
    </div>
  );

  if (!data) return (
    <div className="text-center py-16 text-muted-foreground text-sm">Erreur de chargement</div>
  );

  const displayMonths = view === '12' ? data.monthly.slice(-12) : data.monthly;
  const maxMonthTotal = Math.max(...displayMonths.map((m) => m.total), 1);
  const totalWithSource = data.allTimeSources.filter((s) => s.source !== 'Non renseigné').reduce((s, r) => s + r.count, 0);
  const totalAll = data.allTimeSources.reduce((s, r) => s + r.count, 0);

  // Current month
  const currentMonthKey = (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  })();
  const currentMonth = data.monthly.find((m) => m.month === currentMonthKey);

  // Previous month
  const prevMonthKey = (() => {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  })();
  const prevMonth = data.monthly.find((m) => m.month === prevMonthKey);

  const delta = currentMonth && prevMonth && prevMonth.total > 0
    ? Math.round(((currentMonth.total - prevMonth.total) / prevMonth.total) * 100)
    : null;

  return (
    <div className="space-y-6">
      {/* KPI row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-border p-4">
          <p className="text-xs text-muted-foreground font-500 uppercase tracking-wide mb-1">Total clientes</p>
          <p className="text-2xl font-800 tabular-nums text-foreground">{data.totalClients.toLocaleString('fr-FR')}</p>
        </div>
        <div className="bg-white rounded-xl border border-border p-4">
          <p className="text-xs text-muted-foreground font-500 uppercase tracking-wide mb-1">Ce mois-ci</p>
          <div className="flex items-baseline gap-2">
            <p className="text-2xl font-800 tabular-nums text-foreground">{currentMonth?.total ?? 0}</p>
            {delta !== null && (
              <span className={`text-xs font-700 ${delta >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                {delta >= 0 ? '+' : ''}{delta}%
              </span>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">vs mois dernier ({prevMonth?.total ?? 0})</p>
        </div>
        <div className="bg-white rounded-xl border border-border p-4">
          <p className="text-xs text-muted-foreground font-500 uppercase tracking-wide mb-1">30 derniers jours</p>
          <p className="text-2xl font-800 tabular-nums text-foreground">{data.last30DaysCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-border p-4">
          <p className="text-xs text-muted-foreground font-500 uppercase tracking-wide mb-1">12 derniers mois</p>
          <p className="text-2xl font-800 tabular-nums text-foreground">{data.last12MonthsTotal}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">≈ {Math.round(data.last12MonthsTotal / 12)} / mois</p>
        </div>
      </div>

      {/* Monthly chart */}
      <div className="bg-white rounded-xl border border-border p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-700 text-foreground">Nouvelles clientes par mois</h2>
            <p className="text-[11px] text-muted-foreground">Sans doublon — basé sur la date d&apos;inscription</p>
          </div>
          <div className="flex gap-1">
            {(['12', '24'] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`text-xs px-3 py-1.5 rounded-lg font-600 transition-colors ${view === v ? 'bg-primary text-white' : 'border border-border text-muted-foreground hover:bg-muted'}`}
              >
                {v} mois
              </button>
            ))}
          </div>
        </div>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={displayMonths} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
            <Tooltip
              formatter={(value) => [`${value} cliente${Number(value) > 1 ? 's' : ''}`, 'Nouvelles']}
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
            />
            <Bar dataKey="total" radius={[4, 4, 0, 0]}>
              {displayMonths.map((m) => (
                <Cell
                  key={m.month}
                  fill={m.month === currentMonthKey ? '#B8960C' : '#E8D9A0'}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        {/* Source breakdown all-time */}
        <div className="bg-white rounded-xl border border-border p-5">
          <div className="mb-4">
            <h2 className="text-sm font-700 text-foreground">Provenance des clientes</h2>
            <p className="text-[11px] text-muted-foreground">
              {totalWithSource} sur {totalAll} avec source renseignée
            </p>
          </div>
          <div className="space-y-3">
            {data.allTimeSources.map(({ source, count }) => {
              const c = sourceColor(source);
              const pct = totalAll > 0 ? Math.round((count / totalAll) * 100) : 0;
              return (
                <div key={source}>
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm">{c.emoji}</span>
                      <span className="text-xs font-600 text-foreground">{source}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-700 tabular-nums text-foreground">{count}</span>
                      <span className="text-[10px] text-muted-foreground w-8 text-right">{pct}%</span>
                    </div>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${pct}%`, backgroundColor: c.bar }}
                    />
                  </div>
                </div>
              );
            })}
            {data.allTimeSources.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-4">
                Aucune donnée de provenance — renseignez le champ source dans les fiches clientes
              </p>
            )}
          </div>
        </div>

        {/* This month breakdown */}
        <div className="bg-white rounded-xl border border-border p-5">
          <div className="mb-4">
            <h2 className="text-sm font-700 text-foreground">Ce mois — par provenance</h2>
            <p className="text-[11px] text-muted-foreground">
              {currentMonth?.total ?? 0} nouvelles clientes en {currentMonth?.label ?? '—'}
            </p>
          </div>
          {currentMonth && Object.keys(currentMonth.sources).length > 0 ? (
            <div className="space-y-3">
              {Object.entries(currentMonth.sources)
                .sort(([, a], [, b]) => b - a)
                .map(([source, count]) => {
                  const c = sourceColor(source);
                  const pct = currentMonth.total > 0 ? Math.round((count / currentMonth.total) * 100) : 0;
                  return (
                    <div key={source}>
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm">{c.emoji}</span>
                          <span className="text-xs font-600 text-foreground">{source}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-700 tabular-nums">{count}</span>
                          <span className="text-[10px] text-muted-foreground w-8 text-right">{pct}%</span>
                        </div>
                      </div>
                      <div className="h-2 bg-muted rounded-full overflow-hidden">
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: c.bar }} />
                      </div>
                    </div>
                  );
                })}
            </div>
          ) : (
            <div className="flex flex-col items-center py-8 text-center">
              <span className="text-3xl mb-2">📭</span>
              <p className="text-sm text-muted-foreground">
                {(currentMonth?.total ?? 0) === 0
                  ? 'Aucune nouvelle cliente ce mois-ci'
                  : 'Source non renseignée pour les nouvelles clientes ce mois'}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Monthly table */}
      <div className="bg-white rounded-xl border border-border overflow-hidden">
        <div className="px-5 py-3 border-b border-border">
          <h2 className="text-sm font-700 text-foreground">Détail mois par mois</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/40 text-left">
                <th className="px-4 py-2.5 text-[11px] font-700 uppercase tracking-wide text-muted-foreground">Mois</th>
                <th className="px-4 py-2.5 text-[11px] font-700 uppercase tracking-wide text-muted-foreground text-right">Nouvelles clientes</th>
                <th className="px-4 py-2.5 text-[11px] font-700 uppercase tracking-wide text-muted-foreground">Sources principales</th>
                <th className="px-4 py-2.5 text-[11px] font-700 uppercase tracking-wide text-muted-foreground">Répartition</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.monthly.slice(-12).reverse().map((m) => {
                const topSources = Object.entries(m.sources).sort(([, a], [, b]) => b - a).slice(0, 3);
                const isCurrent = m.month === currentMonthKey;
                return (
                  <tr key={m.month} className={isCurrent ? 'bg-amber-50/40' : 'hover:bg-muted/20'}>
                    <td className="px-4 py-2.5">
                      <span className={`text-sm font-${isCurrent ? '700' : '500'} ${isCurrent ? 'text-[#B8960C]' : 'text-foreground'}`}>
                        {m.label} {isCurrent && '← ce mois'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-2 rounded-full bg-[#E8D9A0] overflow-hidden" style={{ width: 60 }}>
                          <div
                            className="h-full rounded-full bg-[#B8960C]"
                            style={{ width: `${maxMonthTotal > 0 ? (m.total / maxMonthTotal) * 100 : 0}%` }}
                          />
                        </div>
                        <span className="font-700 tabular-nums w-6 text-right">{m.total}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1 flex-wrap">
                        {topSources.map(([source, count]) => {
                          const c = sourceColor(source);
                          return (
                            <span key={source} className={`text-[10px] font-700 px-1.5 py-0.5 rounded-full ${c.bg} ${c.text}`}>
                              {c.emoji} {source} ·{count}
                            </span>
                          );
                        })}
                        {m.total === 0 && <span className="text-[11px] text-muted-foreground">—</span>}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 w-28">
                      {m.total > 0 && (
                        <div className="flex h-3 rounded-full overflow-hidden gap-0.5">
                          {Object.entries(m.sources)
                            .sort(([, a], [, b]) => b - a)
                            .map(([source, count]) => (
                              <div
                                key={source}
                                className="h-full first:rounded-l-full last:rounded-r-full"
                                style={{
                                  width: `${(count / m.total) * 100}%`,
                                  backgroundColor: sourceColor(source).bar,
                                }}
                                title={`${source}: ${count}`}
                              />
                            ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tip */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-start gap-2">
        <span className="text-lg shrink-0">💡</span>
        <p className="text-xs text-amber-800 leading-relaxed">
          Pour enrichir ces statistiques, renseignez le champ <strong>Provenance</strong> dans la fiche de chaque nouvelle cliente (Instagram, TikTok, Bouche à oreille, Parrainage, etc.). Les données sont mises à jour en temps réel.
        </p>
      </div>
    </div>
  );
}
