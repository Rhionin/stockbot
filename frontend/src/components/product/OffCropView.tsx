import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button, Group, Stack, Text } from '@stockbot/ui/primitives';
import {
  clampCrop, cropTooSmall, fullCrop, moveCrop, nextRotation, resizeCrop, rotatedSize, TOO_SMALL_TEXT,
  type Corner, type Crop, type PhotoEdit, type Rotation,
} from './offPhoto';

const CORNERS: { corner: Corner; label: string }[] = [
  { corner: 'tl', label: 'Top-left corner' },
  { corner: 'tr', label: 'Top-right corner' },
  { corner: 'bl', label: 'Bottom-left corner' },
  { corner: 'br', label: 'Bottom-right corner' },
];
const HANDLE = 44;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

interface Drag { corner: Corner | null; x: number; y: number; crop: Crop }

export interface OffCropViewProps {
  src: string;
  width: number;
  height: number;
  busy: boolean;
  onUse: (edit: PhotoEdit) => void;
  onCancel: () => void;
}

/** Crop and rotate a picked photo before it becomes a slot's photo. Edits are in pixels of the rotated picture. */
export function OffCropView({ src, width, height, busy, onUse, onCancel }: OffCropViewProps) {
  const [rotation, setRotation] = useState<Rotation>(0);
  const [crop, setCrop] = useState<Crop>(() => fullCrop(width, height, 0));
  const frame = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const bounds = rotatedSize(width, height, rotation);
  const tooSmall = cropTooSmall(crop);

  const rotate = () => {
    const next = nextRotation(rotation);
    setRotation(next);
    setCrop(fullCrop(width, height, next));
  };

  const start = (corner: Corner | null) => (event: PointerEvent<HTMLElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ corner, x: event.clientX, y: event.clientY, crop });
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const active = drag;
    const rect = frame.current?.getBoundingClientRect();
    if (active === null || rect === undefined || rect.width === 0) return;
    const factor = bounds.width / rect.width;
    const dx = (event.clientX - active.x) * factor;
    const dy = (event.clientY - active.y) * factor;
    setCrop(active.corner === null ? moveCrop(active.crop, dx, dy, bounds) : resizeCrop(active.crop, active.corner, dx, dy, bounds));
  };
  const end = () => { setDrag(null); };

  const key = (corner: Corner | null) => (event: KeyboardEvent<HTMLElement>) => {
    const arrow = ARROWS[event.key];
    if (arrow === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const step = Math.max(1, Math.round(Math.max(bounds.width, bounds.height) / 100)) * (event.shiftKey ? 10 : 1);
    const dx = arrow[0] * step;
    const dy = arrow[1] * step;
    setCrop((current) => (corner === null ? moveCrop(current, dx, dy, bounds) : resizeCrop(current, corner, dx, dy, bounds)));
  };

  const pct = (value: number, of: number) => `${(value / of) * 100}%`;
  const swapped = rotation === 90 || rotation === 270;
  const safe = clampCrop(crop, bounds);

  return (
    <Stack gap="md" webHook="off-crop">
      <div
        ref={frame}
        style={{ position: 'relative', width: '100%', maxWidth: 360, margin: '0 auto', aspectRatio: `${bounds.width} / ${bounds.height}`, touchAction: 'none', background: '#000', overflow: 'visible' }}
      >
        <img
          src={src}
          alt=""
          draggable={false}
          style={{
            position: 'absolute', left: '50%', top: '50%', userSelect: 'none',
            width: swapped ? `${(bounds.height / bounds.width) * 100}%` : '100%',
            aspectRatio: `${width} / ${height}`,
            transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          }}
        />
        <div
          role="group"
          aria-label="Crop area"
          tabIndex={0}
          onKeyDown={key(null)}
          onPointerDown={start(null)}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          style={{
            position: 'absolute', boxSizing: 'border-box', border: '2px solid #fff', outlineOffset: 2, cursor: 'move',
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.5)', clipPath: 'none',
            left: pct(safe.x, bounds.width), top: pct(safe.y, bounds.height),
            width: pct(safe.width, bounds.width), height: pct(safe.height, bounds.height),
          }}
        >
          {CORNERS.map(({ corner, label }) => (
            <button
              key={corner}
              type="button"
              aria-label={label}
              onKeyDown={key(corner)}
              onPointerDown={start(corner)}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              style={{
                position: 'absolute', width: HANDLE, height: HANDLE, padding: 0, background: 'transparent', border: 0, touchAction: 'none',
                left: corner === 'tl' || corner === 'bl' ? -HANDLE / 2 : undefined,
                right: corner === 'tr' || corner === 'br' ? -HANDLE / 2 : undefined,
                top: corner === 'tl' || corner === 'tr' ? -HANDLE / 2 : undefined,
                bottom: corner === 'bl' || corner === 'br' ? -HANDLE / 2 : undefined,
              }}
            >
              <span aria-hidden style={{ display: 'block', width: 16, height: 16, margin: 'auto', background: '#fff', border: '2px solid #000', borderRadius: 4 }} />
            </button>
          ))}
        </div>
      </div>
      {tooSmall && <Text size="sm" c="red" id="off-crop-hint" role="alert">{TOO_SMALL_TEXT}</Text>}
      <Group gap="sm" wrap="wrap">
        <Button variant="default" style={{ minHeight: 44 }} onPress={rotate}>Rotate</Button>
        <Button variant="default" style={{ minHeight: 44 }} onPress={onCancel}>Cancel</Button>
        <Button
          style={{ minHeight: 44 }}
          disabled={tooSmall}
          loading={busy}
          aria-describedby={tooSmall ? 'off-crop-hint' : undefined}
          onPress={() => onUse({ crop: safe, rotation })}
        >
          Use photo
        </Button>
      </Group>
    </Stack>
  );
}
