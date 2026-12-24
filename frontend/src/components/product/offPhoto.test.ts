import { describe, expect, it } from 'vitest';
import { clampCrop, cropTooSmall, fullCrop, moveCrop, nextRotation, resizeCrop, rotatedSize, scaledSize } from './offPhoto';

describe('crop geometry', () => {
  it('caps a cropped 3000x4000 picture at 2000 on the long side and never enlarges', () => {
    expect(scaledSize(3000, 4000)).toEqual({ width: 1500, height: 2000 });
    expect(scaledSize(900, 700)).toEqual({ width: 900, height: 700 });
  });

  it('swaps width and height for a quarter turn', () => {
    expect(rotatedSize(3000, 4000, 90)).toEqual({ width: 4000, height: 3000 });
    expect(rotatedSize(3000, 4000, 180)).toEqual({ width: 3000, height: 4000 });
    expect(fullCrop(3000, 4000, 270)).toEqual({ x: 0, y: 0, width: 4000, height: 3000 });
    expect(nextRotation(270)).toBe(0);
  });

  it('keeps a crop box inside the picture', () => {
    const bounds = { width: 1000, height: 800 };
    expect(moveCrop({ x: 100, y: 100, width: 500, height: 500 }, 5000, -5000, bounds)).toEqual({ x: 500, y: 0, width: 500, height: 500 });
    expect(clampCrop({ x: -20, y: 0, width: 5000, height: 5000 }, bounds)).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
    expect(resizeCrop(fullCrop(1000, 800, 0), 'br', 900, 900, bounds)).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
    expect(resizeCrop(fullCrop(1000, 800, 0), 'tl', -50, -50, bounds)).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
  });

  it('cannot shrink a box to nothing', () => {
    const box = resizeCrop(fullCrop(1000, 800, 0), 'br', -5000, -5000, { width: 1000, height: 800 });
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
  });

  it('moves the corner that was dragged and keeps the opposite one', () => {
    expect(resizeCrop({ x: 100, y: 100, width: 600, height: 600 }, 'tl', 50, 80, { width: 1000, height: 1000 }))
      .toEqual({ x: 150, y: 180, width: 550, height: 520 });
  });

  it('reports a box under 640 px on its short side as too small', () => {
    expect(cropTooSmall({ x: 0, y: 0, width: 4000, height: 639 })).toBe(true);
    expect(cropTooSmall({ x: 0, y: 0, width: 640, height: 4000 })).toBe(false);
  });
});
