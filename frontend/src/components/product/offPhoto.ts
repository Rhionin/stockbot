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

export type Rotation = 0 | 90 | 180 | 270;
/** A rectangle in pixels of the rotated picture. */
export interface Crop { x: number; y: number; width: number; height: number }
export type Corner = 'tl' | 'tr' | 'bl' | 'br';
export interface PhotoEdit { crop: Crop; rotation: Rotation }

/** The smallest crop box the editor allows, so a box can't collapse to nothing. */
export const MIN_BOX = 40;

/** The picture's size after turning it clockwise by `rotation`. */
export function rotatedSize(width: number, height: number, rotation: Rotation): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

export function nextRotation(rotation: Rotation): Rotation {
  return ((rotation + 90) % 360) as Rotation;
}

export function fullCrop(width: number, height: number, rotation: Rotation): Crop {
  const size = rotatedSize(width, height, rotation);
  return { x: 0, y: 0, width: size.width, height: size.height };
}

/** Keeps a crop box inside the picture and no smaller than MIN_BOX. */
export function clampCrop(crop: Crop, bounds: { width: number; height: number }): Crop {
  const width = Math.round(Math.min(Math.max(crop.width, Math.min(MIN_BOX, bounds.width)), bounds.width));
  const height = Math.round(Math.min(Math.max(crop.height, Math.min(MIN_BOX, bounds.height)), bounds.height));
  const x = Math.round(Math.min(Math.max(crop.x, 0), bounds.width - width));
  const y = Math.round(Math.min(Math.max(crop.y, 0), bounds.height - height));
  return { x, y, width, height };
}

export function moveCrop(crop: Crop, dx: number, dy: number, bounds: { width: number; height: number }): Crop {
  return clampCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }, bounds);
}

/** Drags one corner by (dx, dy); the opposite corner stays put. */
export function resizeCrop(crop: Crop, corner: Corner, dx: number, dy: number, bounds: { width: number; height: number }): Crop {
  let left = crop.x;
  let top = crop.y;
  let right = crop.x + crop.width;
  let bottom = crop.y + crop.height;
  if (corner === 'tl' || corner === 'bl') left = Math.min(Math.max(left + dx, 0), right - Math.min(MIN_BOX, bounds.width));
  else right = Math.max(Math.min(right + dx, bounds.width), left + Math.min(MIN_BOX, bounds.width));
  if (corner === 'tl' || corner === 'tr') top = Math.min(Math.max(top + dy, 0), bottom - Math.min(MIN_BOX, bounds.height));
  else bottom = Math.max(Math.min(bottom + dy, bounds.height), top + Math.min(MIN_BOX, bounds.height));
  return clampCrop({ x: left, y: top, width: right - left, height: bottom - top }, bounds);
}

export function cropTooSmall(crop: Crop): boolean {
  return Math.min(crop.width, crop.height) < MIN_SHORT_SIDE;
}

// Maps a point of the original picture into the rotated picture (clockwise turns).
function rotationMatrix(width: number, height: number, rotation: Rotation): [number, number, number, number, number, number] {
  switch (rotation) {
    case 90: return [0, 1, -1, 0, height, 0];
    case 180: return [-1, 0, 0, -1, width, height];
    case 270: return [0, -1, 1, 0, 0, width];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

async function decode(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new PhotoRefused(UNREADABLE_TEXT);
  }
}

/** Reads a picture's size and refuses one under 640 px on its short side. */
export async function inspectOffPhoto(file: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await decode(file);
  try {
    if (Math.min(bitmap.width, bitmap.height) < MIN_SHORT_SIDE) throw new PhotoRefused(TOO_SMALL_TEXT);
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

/**
 * Refuses pictures Open Food Facts would reject for size, turns and crops the
 * rest, scales the result down and encodes it as JPEG. Nothing is sent from here.
 */
export async function prepareOffPhoto(file: Blob, edit?: PhotoEdit): Promise<Blob> {
  const bitmap = await decode(file);
  try {
    if (Math.min(bitmap.width, bitmap.height) < MIN_SHORT_SIDE) throw new PhotoRefused(TOO_SMALL_TEXT);
    const rotation = edit?.rotation ?? 0;
    const crop = clampCrop(edit?.crop ?? fullCrop(bitmap.width, bitmap.height, rotation), rotatedSize(bitmap.width, bitmap.height, rotation));
    if (cropTooSmall(crop)) throw new PhotoRefused(TOO_SMALL_TEXT);
    const size = scaledSize(crop.width, crop.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (context === null) throw new PhotoRefused(UNREADABLE_TEXT);
    const scale = size.width / crop.width;
    const [a, b, c, d, e, f] = rotationMatrix(bitmap.width, bitmap.height, rotation);
    context.setTransform(a * scale, b * scale, c * scale, d * scale, (e - crop.x) * scale, (f - crop.y) * scale);
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.9); });
    if (blob === null) throw new PhotoRefused(UNREADABLE_TEXT);
    return blob;
  } finally {
    bitmap.close();
  }
}
