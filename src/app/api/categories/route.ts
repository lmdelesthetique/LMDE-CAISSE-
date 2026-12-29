import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

// GET /api/categories
export async function GET() {
  const supabase = createAdminClient();
  const { data, error } = await supabase.from('categories').select('id, name').order('name');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

// POST /api/categories — create
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || !body.name) return NextResponse.json({ error: 'name requis' }, { status: 400 });
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('categories')
    .insert([{ ...body, updated_at: new Date().toISOString() }])
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
