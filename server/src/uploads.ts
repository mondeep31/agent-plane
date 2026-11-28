// Phone → Mac file uploads. Files land in ~/.agent-plane/uploads/<uuid>/<name>
// so agents can read them by path; images are also inlined for providers that accept them.
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Attachment } from '@agent-plane/shared';
import { DATA_DIR } from './db';

export const UPLOAD_DIR = join(DATA_DIR, 'uploads');
export const MAX_UPLOAD = 25 * 1024 * 1024;
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

function safeName(name: string) {
  const n = basename(name || 'file').replace(/[^\w.\- ()]+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return n || 'file';
}

export async function handleUpload(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_UPLOAD * 1.1) return Response.json({ error: 'File is larger than 25 MB.' }, { status: 413 });
  let form: Awaited<ReturnType<Request['formData']>>;
  try { form = await req.formData(); } catch { return Response.json({ error: 'Expected multipart form data.' }, { status: 400 }); }
  const out: Attachment[] = [];
  for (const entry of form.getAll('file')) {
    if (typeof entry === 'string') continue;
    const v = entry as File;
    if (v.size > MAX_UPLOAD) return Response.json({ error: `${v.name} is larger than 25 MB.` }, { status: 413 });
    const id = crypto.randomUUID();
    const dir = join(UPLOAD_DIR, id);
    mkdirSync(dir, { recursive: true });
    const name = safeName(v.name);
    const path = join(dir, name);
    await Bun.write(path, v);
    out.push({ id, name, mime: v.type || 'application/octet-stream', size: v.size, path });
  }
  if (!out.length) return Response.json({ error: 'No file received.' }, { status: 400 });
  return Response.json({ attachments: out });
}

/** Serve an uploaded file back (thumbnails in the thread view). */
export function serveUpload(pathname: string): Response {
  const [, , id, ...rest] = pathname.split('/'); // /uploads/<id>/<name>
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return new Response('not found', { status: 404 });
  const file = Bun.file(join(UPLOAD_DIR, id, safeName(decodeURIComponent(rest.join('/')))));
  return new Response(file, { headers: { 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' } });
}

/** Drop uploads older than 30 days. */
export function pruneUploads() {
  try {
    const now = Date.now();
    for (const d of readdirSync(UPLOAD_DIR)) {
      const p = join(UPLOAD_DIR, d);
      if (now - statSync(p).mtimeMs > MAX_AGE_MS) rmSync(p, { recursive: true, force: true });
    }
  } catch {}
}
