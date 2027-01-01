import type { ImageAttachment } from '../../agent-core/index.ts';

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read file'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('File read error'));
    reader.readAsDataURL(file);
  });
}

/**
 * Resizes uploaded/captured photos on-device so mobile camera shots stay fast
 * and well below serverless payload limits.
 */
export async function resizeImageFile(
  file: File,
  maxDim = 1024,
  quality = 0.8,
): Promise<ImageAttachment> {
  const originalDataUrl = await readAsDataUrl(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = originalDataUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        name: file.name,
        mimeType: file.type || 'image/jpeg',
        dataUrl: originalDataUrl,
      };
    }

    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return {
      name: file.name,
      mimeType: 'image/jpeg',
      dataUrl,
    };
  } catch {
    return {
      name: file.name,
      mimeType: file.type || 'image/jpeg',
      dataUrl: originalDataUrl,
    };
  }
}
