/** Short-lived links to product files, shared by download-book and gift. */
import type { SupabaseClient } from './payments.ts';

/** A one-hour link for a file in the private bucket, or the address of a file hosted elsewhere. Null if there is none. */
export async function fileUrl(db: SupabaseClient, path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path.includes('download=') ? path : `${path}${path.includes('?') ? '&' : '?'}download=`;
  const { data, error } = await db.storage.from('books').createSignedUrl(path.replace(/^books\//, ''), 3600, { download: true });
  return error ? null : data?.signedUrl || null;
}
