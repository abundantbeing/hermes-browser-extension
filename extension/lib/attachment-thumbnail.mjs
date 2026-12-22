export const ATTACHMENT_THUMBNAIL_EDGE = 128;

export async function attachmentThumbnail(blob, {
  edge = ATTACHMENT_THUMBNAIL_EDGE,
  createBitmap = globalThis.createImageBitmap,
  Canvas = globalThis.OffscreenCanvas,
  toDataUrl,
} = {}) {
  if (typeof createBitmap !== 'function' || typeof Canvas !== 'function' || typeof toDataUrl !== 'function') return '';
  let bitmap = null;
  try {
    bitmap = await createBitmap(blob, { resizeWidth: edge, resizeQuality: 'medium' });
    const scale = Math.min(1, edge / Math.max(1, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new Canvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) return '';
    context.drawImage(bitmap, 0, 0, width, height);
    return await toDataUrl(await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 }));
  } catch {
    return '';
  } finally {
    bitmap?.close?.();
  }
}
