import type { OverlayViewSpec } from '../overlay-view.js'

/** A fake view's `setBounds` whose page has drawn by the time it is placed, for tests about anything but the wait for the drawing (overlay-host-drawn.test.ts). */
export function drawsAtOnce <Bounds extends { height: number }> (spec: OverlayViewSpec, setBounds: (bounds: Bounds) => void = () => {}): (bounds: Bounds) => void {
  let drawn = false
  return (bounds) => {
    setBounds(bounds)
    if (drawn) return
    drawn = true
    spec.port.size(bounds.height, true)
  }
}
