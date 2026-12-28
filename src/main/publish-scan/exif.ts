// The EXIF block of a photo: a TIFF structure whose first directory names the camera, the time and the author, and may point at a directory
// of GPS tags. Only tag numbers are read, never values, so what a finding says is which kinds of fact the photo carries. Every offset is
// checked against the block: the bytes are the site's.

export interface ExifReading {
  /** The block had a GPS directory with at least one tag. */
  readonly gps: boolean
  /** Fixed words for the kinds of fact outside the structural tags. */
  readonly facts: readonly string[]
  /** Whether the block could not be read to its end. */
  readonly damaged: boolean
}

const FACT_OF_TAG: Readonly<Record<number, string>> = {
  0x010f: 'camera', 0x0110: 'camera', 0xa433: 'camera', 0xa434: 'camera', 0xa431: 'camera', 0xa435: 'camera', 0x927c: 'camera',
  0x0132: 'date', 0x9003: 'date', 0x9004: 'date', 0x9010: 'date', 0x9011: 'date', 0x9012: 'date',
  0x013b: 'author', 0x8298: 'author', 0xa430: 'author', 0x9c9d: 'author',
  0x0131: 'software', 0x013c: 'software',
  0x010e: 'description', 0x9286: 'description', 0x9c9b: 'description', 0x9c9c: 'description', 0x9c9f: 'description'
}
const EXIF_POINTER = 0x8769
const GPS_POINTER = 0x8825
const MAX_ENTRIES = 512
const ENTRY_BYTES = 12

class Damaged extends Error {}

/** The tags of the directory at `offset`: their numbers, and the pointers they hold. */
function directory (view: DataView, offset: number, little: boolean): Array<{ readonly tag: number, readonly value: number }> {
  if (offset < 8 || offset + 2 > view.byteLength) throw new Damaged()
  const count = view.getUint16(offset, little)
  if (count > MAX_ENTRIES || offset + 2 + count * ENTRY_BYTES > view.byteLength) throw new Damaged()
  const entries = []
  for (let at = offset + 2, n = 0; n < count; n += 1, at += ENTRY_BYTES) entries.push({ tag: view.getUint16(at, little), value: view.getUint32(at + 8, little) })
  return entries
}

/** What the TIFF structure `tiff` carries, or undefined when it is not one. */
export function readTiff (tiff: Uint8Array): ExifReading | undefined {
  if (tiff.length < 8) return undefined
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const order = String.fromCharCode(tiff[0] ?? 0, tiff[1] ?? 0)
  if (order !== 'II' && order !== 'MM') return undefined
  const little = order === 'II'
  if (view.getUint16(2, little) !== 42) return undefined
  const facts = new Set<string>()
  let gps = false
  let damaged = false
  const visit = (offset: number, depth: number): void => {
    for (const { tag, value } of directory(view, offset, little)) {
      const fact = FACT_OF_TAG[tag]
      if (fact !== undefined) facts.add(fact)
      if (tag === GPS_POINTER && depth < 2) gps = directory(view, value, little).length > 0 || gps
      else if (tag === EXIF_POINTER && depth < 2) visit(value, depth + 1)
    }
  }
  try {
    const first = view.getUint32(4, little)
    visit(first, 0)
    const next = view.getUint32(first + 2 + directory(view, first, little).length * ENTRY_BYTES, little)
    if (next !== 0) facts.add('thumbnail')
  } catch {
    damaged = true
  }
  return { gps, facts: [...facts], damaged }
}
