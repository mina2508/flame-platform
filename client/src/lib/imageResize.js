// Shrink a photo in the browser before upload. Phone photos are often 2-6 MB;
// resizing to ~1600px and re-encoding as JPEG makes them ~200-400 KB, which makes
// every list/card that shows them load much faster. Any failure (unsupported type,
// old browser, decode error) falls back to the original file, so uploads never break.
export async function shrinkImage(file, maxDim = 1600, quality = 0.82) {
  try {
    if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) return file; // keep gif/svg/other as-is
    if (file.size < 300 * 1024) return file; // already small
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // flatten transparency for JPEG
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file; // never make it bigger
    const name = (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    return file;
  }
}

export const shrinkImages = (files) => Promise.all([...files].map((f) => shrinkImage(f)));
