import { PARITY_CASES } from './cases';

const column = { width: 360, padding: 8, boxSizing: 'border-box' } as const;

export function ParityPage() {
  return (
    <main style={{ padding: 16, background: 'var(--mantine-color-body)', overflow: 'auto', height: '100%' }}>
      {PARITY_CASES.map((parityCase) => (
        <section key={parityCase.name} data-parity-case={parityCase.name} data-skip-pixels={parityCase.skipPixels ? '' : undefined} data-pixel-tolerance={parityCase.pixelTolerance} style={{ display: 'flex', gap: 24, marginBottom: 12 }}>
          <div data-parity-side="mantine" style={column}>{parityCase.mantine}</div>
          <div data-parity-side="shared" style={column}>{parityCase.shared}</div>
        </section>
      ))}
    </main>
  );
}
