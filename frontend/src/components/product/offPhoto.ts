export const MAX_LONG_SIDE = 2000;
export const MIN_SHORT_SIDE = 640;

export const TOO_SMALL_TEXT = 'That picture is too small. Use a photo at least 640 pixels on its shorter side.';
export const UNREADABLE_TEXT = "Couldn't read that picture. Try a different one.";

/** A picture the device refused; `text` is the fixed wording to show. */
export class PhotoRefused extends Error {
  readonly text: string;
  constructor(text: string) {
    super(text);
    this.text = text;
  }
}

/** The size a picture is sent at: no more than 2000 px on its long side, never enlarged. */
export function scaledSize(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= MAX_LONG_SIDE) return { width, height };
  const factor = MAX_LONG_SIDE / long;
  return { width: Math.round(width * factor), height: Math.round(height * factor) };
}

/**
 * Refuses pictures Open Food Facts would reject for size, then scales the rest
 * down and encodes them as JPEG. Nothing is sent from here.
 */
export async function prepareOffPhoto(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoRefused(UNREADABLE_TEXT);
  }
  try {
    if (Math.min(bitmap.width, bitmap.height) < MIN_SHORT_SIDE) throw new PhotoRefused(TOO_SMALL_TEXT);
    const size = scaledSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (context === null) throw new PhotoRefused(UNREADABLE_TEXT);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.9); });
    if (blob === null) throw new PhotoRefused(UNREADABLE_TEXT);
    return blob;
  } finally {
    bitmap.close();
  }
}
