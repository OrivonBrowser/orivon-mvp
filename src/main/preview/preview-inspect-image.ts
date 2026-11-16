// How the picture of a page is made to fit the answer: a ladder of encodings, lossless first and then smaller and smaller, and the first
// that is within the byte bound wins. Pure over an encoder it is handed, so the order and the bounds are a unit test; the encoder is the
// browser's (`preview-inspect-view.ts`).

import { INSPECT_LIMITS } from './preview-inspect-rules.js'
import type { InspectedPicture } from './preview-inspect-rules.js'

export interface EncodingStep {
  readonly format: 'png' | 'jpeg'
  /** JPEG quality, 1 to 100; unused for PNG. */
  readonly quality: number
  /** The share of the first size the step encodes at. */
  readonly scale: number
}

/** The sides no picture goes below: a thumbnail this small shows nothing of a page. */
const MIN_SIDE = 48

const LADDER: readonly EncodingStep[] = [
  { format: 'png', quality: 100, scale: 1 },
  { format: 'jpeg', quality: 80, scale: 1 },
  { format: 'jpeg', quality: 55, scale: 1 },
  { format: 'jpeg', quality: 70, scale: 0.75 },
  { format: 'jpeg', quality: 45, scale: 0.75 },
  { format: 'jpeg', quality: 60, scale: 0.5 },
  { format: 'jpeg', quality: 40, scale: 0.5 },
  { format: 'jpeg', quality: 50, scale: 0.35 },
  { format: 'jpeg', quality: 40, scale: 0.25 }
]

export interface Size { readonly width: number, readonly height: number }

/** The size a picture of `size` is first encoded at: itself, or smaller when a side is past the longest one an answer carries. */
export function firstSize (size: Size): Size {
  const longest = Math.max(size.width, size.height)
  if (longest <= INSPECT_LIMITS.imageSide) return size
  const share = INSPECT_LIMITS.imageSide / longest
  return { width: Math.max(1, Math.round(size.width * share)), height: Math.max(1, Math.round(size.height * share)) }
}

/** The size of `step` for a picture first encoded at `first`. */
export function stepSize (first: Size, step: EncodingStep): Size {
  return { width: Math.max(1, Math.round(first.width * step.scale)), height: Math.max(1, Math.round(first.height * step.scale)) }
}

/** The steps a picture of `size` may be tried at, in order: the ones that would leave a side under the least a picture holds are left out. */
export function encodingSteps (size: Size): readonly EncodingStep[] {
  const first = firstSize(size)
  const kept = LADDER.filter((step) => {
    const at = stepSize(first, step)
    return step.scale === 1 || Math.min(at.width, at.height) >= MIN_SIDE
  })
  return kept
}

/**
 * The first encoding within `maxBytes`, or undefined when none is. `encode` makes the bytes of one step at the size given, or nothing when
 * it could not; a step that fails is passed over, never fatal.
 */
export function fitPicture (size: Size, cut: boolean, maxBytes: number, encode: (step: EncodingStep, at: Size) => Uint8Array | undefined): InspectedPicture | undefined {
  const first = firstSize(size)
  for (const step of encodingSteps(size)) {
    const at = stepSize(first, step)
    let bytes: Uint8Array | undefined
    try {
      bytes = encode(step, at)
    } catch {
      bytes = undefined
    }
    if (bytes !== undefined && bytes.byteLength > 0 && bytes.byteLength <= maxBytes) {
      return { bytes, mediaType: step.format === 'png' ? 'image/png' : 'image/jpeg', width: at.width, height: at.height, cut }
    }
  }
  return undefined
}
