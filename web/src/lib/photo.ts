import { useEffect, useState } from 'react';
import { call, supabase } from './supabase';

const BUCKET = 'person-photos';

// A phone photo is shrunk to at most 800 px on its longer side before upload (the bucket takes JPEG up to 300 KB).
export function fitSize(w: number, h: number, max = 800) {
  const s = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * s), h: Math.round(h * s) };
}

export async function shrinkToJpeg(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const { w, h } = fitSize(bmp.width, bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const encode = (q: number) => new Promise<Blob>((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error('photo'))), 'image/jpeg', q));
  let q = 0.82;
  let blob = await encode(q);
  while (blob.size > 280_000 && q > 0.4) { q -= 0.15; blob = await encode(q); }
  return blob;
}

// Upload into the person's folder, set it on the person, then delete the photo it replaced (allowed only once
// no person uses that file, so a page never shows a broken photo).
export async function setPhoto(personId: string, blob: Blob, oldPath?: string | null): Promise<string> {
  const path = `${personId}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  await call('set_person_photo', { p_person_id: personId, p_path: path });
  if (oldPath) await supabase.storage.from(BUCKET).remove([oldPath]);
  cache.delete(oldPath ?? '');
  return path;
}

export async function removePhoto(personId: string): Promise<void> {
  const old = await call<string | null>('remove_person_photo', { p_person_id: personId });
  if (old) { await supabase.storage.from(BUCKET).remove([old]); cache.delete(old); }
}

// The bucket is private: photos are shown through links that work for an hour, made only for signed-in,
// paid-up lathis (the storage rules check that).
const cache = new Map<string, { url: string; until: number }>();

export function usePhotoUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (path && cache.get(path)?.url) || null);
  useEffect(() => {
    if (!path) { setUrl(null); return; }
    const hit = cache.get(path);
    if (hit && hit.until > Date.now()) { setUrl(hit.url); return; }
    let gone = false;
    supabase.storage.from(BUCKET).createSignedUrl(path, 3600).then(({ data }) => {
      if (!data?.signedUrl || gone) return;
      cache.set(path, { url: data.signedUrl, until: Date.now() + 50 * 60_000 });
      setUrl(data.signedUrl);
    });
    return () => { gone = true; };
  }, [path]);
  return url;
}
