// On-device probes shown in the demo, so a screenshot is the result.
export interface FrameStats {
  frames: number
  avgMs: number
  p95Ms: number
  worstMs: number
  slowFrames: number
}

/** Counts JS-thread frame gaps for `durationMs`, then reports. A 60 Hz frame is 16.7 ms. */
export function sampleFrames(durationMs: number): Promise<FrameStats> {
  return new Promise((resolve) => {
    const gaps: number[] = []
    const start = performance.now()
    let last = start
    const tick = (now: number) => {
      gaps.push(now - last)
      last = now
      if (now - start < durationMs) {
        requestAnimationFrame(tick)
        return
      }
      const sorted = [...gaps].sort((a, b) => a - b)
      const sum = gaps.reduce((total, gap) => total + gap, 0)
      resolve({
        frames: gaps.length,
        avgMs: sum / gaps.length,
        p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0,
        worstMs: sorted[sorted.length - 1] ?? 0,
        slowFrames: gaps.filter((gap) => gap > 25).length,
      })
    }
    requestAnimationFrame(tick)
  })
}

/** Milliseconds from now until two frames have painted after `action` runs. */
export function timeToPaint(action: () => void): Promise<number> {
  return new Promise((resolve) => {
    const start = performance.now()
    action()
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start)))
  })
}
