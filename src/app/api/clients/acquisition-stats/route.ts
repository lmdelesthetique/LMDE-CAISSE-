import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/utils/fetchAll';

export async function GET() {
  try {
    const supabase = createAdminClient();

    const clients = await fetchAll<any>((from, to) =>
      supabase
        .from('clients')
        .select('id, created_at, acquisition_source')
        .order('created_at', { ascending: true })
        .range(from, to)
    );

    const now = new Date();

    // Build last 24 months map
    const months: Record<string, { total: number; sources: Record<string, number> }> = {};
    for (let i = 23; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      months[key] = { total: 0, sources: {} };
    }

    const allTimeSources: Record<string, number> = {};

    for (const c of clients) {
      if (!c.created_at) continue;
      const d = new Date(c.created_at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const source = (c.acquisition_source as string)?.trim() || 'Non renseigné';

      allTimeSources[source] = (allTimeSources[source] ?? 0) + 1;

      if (months[key]) {
        months[key].total += 1;
        months[key].sources[source] = (months[key].sources[source] ?? 0) + 1;
      }
    }

    const monthly = Object.entries(months).map(([month, data]) => {
      const d = new Date(month + '-01');
      return {
        month,
        label: d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }),
        total: data.total,
        sources: data.sources,
      };
    });

    const last30 = new Date(Date.now() - 30 * 86_400_000).toISOString();

    return NextResponse.json({
      monthly,
      allTimeSources: Object.entries(allTimeSources)
        .sort(([, a], [, b]) => b - a)
        .map(([source, count]) => ({ source, count })),
      totalClients: clients.length,
      last30DaysCount: clients.filter((c) => c.created_at >= last30).length,
      last12MonthsTotal: monthly.slice(-12).reduce((s, m) => s + m.total, 0),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
