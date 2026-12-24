// The picture Windows lays over the taskbar entry for a count: a filled round dot. The number itself is said in the
// overlay's description.
export const BADGE_PIXELS = 16

/** BGRA pixels of a red dot, `BADGE_PIXELS` square. */
export function dotBitmap (size: number = BADGE_PIXELS): Buffer {
  const pixels = Buffer.alloc(size * size * 4)
  const centre = (size - 1) / 2
  const radius = size / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - centre, y - centre) > radius) continue
      pixels.set([0x2e, 0x25, 0xd9, 0xff], (y * size + x) * 4)
    }
  }
  return pixels
}
