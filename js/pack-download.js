/**
 * Pack download: saves every file of an order as one ZIP, built in the browser
 * from the signed links `download-book` already issued. Files are stored, not
 * recompressed (PDFs and images are compressed already).
 */
const safe = (s) => String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 100) || 'File';

function extensionOf(url) {
  try {
    return new URL(url).pathname.match(/\.([a-z0-9]{1,8})$/i)?.[0].toLowerCase() || '';
  } catch {
    return '';
  }
}

/** Unique, readable entry names: "Budget Planner.pdf", "Budget Planner (2).pdf". */
export function packEntryNames(files) {
  const used = new Set();
  return files.map((f) => {
    const base = safe(f.title);
    const ext = extensionOf(f.url);
    let name = `${base}${ext}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/**
 * Builds the ZIP. Returns { blob, failed }, where `failed` lists the titles
 * that could not be fetched (for example a file hosted on another site).
 */
export async function buildPack(files, { onProgress = () => {}, zipLib = null } = {}) {
  const { Zip, ZipPassThrough } = zipLib || await import('https://esm.sh/fflate@0.8.2');
  const names = packEntryNames(files);
  const parts = [];
  const failed = [];
  let zipError = null;
  const zip = new Zip((error, chunk) => { if (error) zipError = error; else parts.push(chunk); });

  for (const [i, file] of files.entries()) {
    onProgress(i + 1, files.length);
    try {
      const res = await fetch(file.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const entry = new ZipPassThrough(names[i]);
      zip.add(entry);
      entry.push(bytes, true);
    } catch {
      failed.push(file.title);
    }
  }
  if (failed.length === files.length) throw new Error('None of the files could be fetched.');
  zip.end();
  if (zipError) throw zipError;
  return { blob: new Blob(parts, { type: 'application/zip' }), failed };
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
