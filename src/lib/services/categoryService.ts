import { createClient } from '@/lib/supabase/client';

export interface Category {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string;
  image_url?: string;
  is_active: boolean;
  sort_order: number;
  visible_in_client_portal: boolean;
  created_at: string;
  updated_at: string;
  // computed stats (from products)
  productCount?: number;
  totalStock?: number;
  avgMarginPct?: number;
  totalRevenue?: number;
}

export interface CategoryFormData {
  name: string;
  description: string;
  color: string;
  icon: string;
  image_url?: string;
  is_active: boolean;
  sort_order: number;
}

// Reads use anon client (public data, no mutation)
const supabase = createClient();

export async function fetchCategories(): Promise<Category[]> {
  const { data, error } = await supabase
    .from('categories')
    .select('*')
    .order('sort_order', { ascending: true });

  if (error) throw error;
  return data || [];
}

// Mutations go through API routes (service role key server-side)
export async function createCategory(form: CategoryFormData): Promise<Category> {
  const res = await fetch('/api/categories', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(form),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur création catégorie');
  return data;
}

export async function updateCategory(id: string, form: Partial<CategoryFormData>): Promise<Category> {
  const res = await fetch(`/api/categories/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(form),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Erreur mise à jour catégorie');
  return data;
}

export async function deleteCategory(id: string): Promise<void> {
  const res = await fetch(`/api/categories/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? 'Erreur suppression catégorie');
  }
}
