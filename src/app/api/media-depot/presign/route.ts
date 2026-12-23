import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function makeAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const BUCKET = 'media-depot';
const SIZE_LIMIT = 4 * 1024 * 1024 * 1024; // 4 GB

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { fileName, uploaderName, mimeType, sizeBytes } = body;

    if (!fileName || !uploaderName || !mimeType) {
      return NextResponse.json({ error: 'Paramètres manquants' }, { status: 400 });
    }

    const supabase = makeAdmin();

    // Ensure bucket with 4 GB limit
    await supabase.storage.createBucket(BUCKET, { public: false, fileSizeLimit: SIZE_LIMIT }).catch(() => {});
    await supabase.storage.updateBucket(BUCKET, {
      public: false,
      fileSizeLimit: SIZE_LIMIT,
      allowedMimeTypes: ['image/*', 'video/*'],
    }).catch(() => {});

    const id = crypto.randomUUID();
    const ext = (fileName.split('.').pop() ?? 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
    const now = new Date();
    const filePath = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${id}.${ext}`;

    const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(filePath);
    if (error || !data) {
      return NextResponse.json({ error: error?.message ?? 'Erreur URL' }, { status: 500 });
    }

    return NextResponse.json({ signedUrl: data.signedUrl, token: data.token, filePath, id });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
