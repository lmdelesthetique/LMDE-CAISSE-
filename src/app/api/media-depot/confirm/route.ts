import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function makeAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function POST(req: NextRequest) {
  try {
    const { id, filePath, fileName, uploaderName, mimeType, sizeBytes } = await req.json();
    if (!id || !filePath || !fileName || !uploaderName) {
      return NextResponse.json({ error: 'Paramètres manquants' }, { status: 400 });
    }

    const supabase = makeAdmin();
    const fileType = (mimeType as string)?.startsWith('video/') ? 'video' : 'photo';

    const { data: row, error } = await supabase
      .from('media_depot')
      .insert({ id, file_path: filePath, file_name: fileName, file_type: fileType, mime_type: mimeType, uploader_name: uploaderName, size_bytes: sizeBytes ?? 0 })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ item: row }, { status: 201 });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
