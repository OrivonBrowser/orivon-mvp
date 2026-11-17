import { describe, expect, it } from 'vitest'
import { encodingSteps, firstSize, fitPicture, stepSize } from '../preview-inspect-image.js'
import type { EncodingStep } from '../preview-inspect-image.js'
import { INSPECT_LIMITS } from '../preview-inspect-rules.js'

const BOUND = INSPECT_LIMITS.imageBytes

describe('the size a picture is first encoded at', () => {
  it('is its own while its longest side is within what an answer carries, and the same shape smaller past it', () => {
    expect(firstSize({ width: 1280, height: 800 })).toEqual({ width: 1280, height: 800 })
    expect(firstSize({ width: 2048, height: 100 })).toEqual({ width: 2048, height: 100 })
    expect(firstSize({ width: 4096, height: 1024 })).toEqual({ width: 2048, height: 512 })
    expect(firstSize({ width: 1280, height: 16_384 })).toEqual({ width: 160, height: 2048 })
    expect(firstSize({ width: 1, height: 100_000 })).toEqual({ width: 1, height: 2048 })
  })
})

describe('the ladder of encodings', () => {
  it('starts lossless at the full size and gets smaller at every step that is not the same size, never larger', () => {
    const steps = encodingSteps({ width: 1280, height: 800 })
    expect(steps[0]).toEqual({ format: 'png', quality: 100, scale: 1 })
    expect(steps.slice(1).every((step) => step.format === 'jpeg')).toBe(true)
    for (let at = 1; at < steps.length; at++) expect(steps[at]?.scale ?? 2).toBeLessThanOrEqual(steps[at - 1]?.scale ?? 0)
    const smallest = steps.at(-1) as EncodingStep
    expect(stepSize(firstSize({ width: 1280, height: 800 }), smallest)).toEqual({ width: 320, height: 200 })
  })

  it('leaves out a step that would leave a side too small to show anything, but never the full size', () => {
    expect(encodingSteps({ width: 100, height: 80 }).map((step) => step.scale)).toEqual([1, 1, 1, 0.75, 0.75])
    expect(encodingSteps({ width: 10, height: 10 }).every((step) => step.scale === 1)).toBe(true)
  })
})

describe('fitting a picture to the bytes an answer carries', () => {
  const sizeOf = (bytes: number): Uint8Array => new Uint8Array(bytes).fill(7)

  it('takes the first encoding that fits, lossless when it does, and says what type and size it is', () => {
    const tried: string[] = []
    const fit = fitPicture({ width: 1280, height: 800 }, false, BOUND, (step, at) => {
      tried.push(`${step.format}@${String(at.width)}x${String(at.height)}`)
      return sizeOf(10)
    })
    expect(tried).toEqual(['png@1280x800'])
    expect(fit).toMatchObject({ mediaType: 'image/png', width: 1280, height: 800, cut: false })
    expect(fit?.bytes.byteLength).toBe(10)
  })

  it('goes down the ladder until one is within the bound, and the picture is the one that fit', () => {
    const tried: string[] = []
    const fit = fitPicture({ width: 1280, height: 800 }, true, BOUND, (step, at) => {
      tried.push(`${step.format}${String(step.quality)}@${String(at.width)}`)
      return sizeOf(at.width >= 1000 ? BOUND + 1 : BOUND)
    })
    expect(tried).toEqual(['png100@1280', 'jpeg80@1280', 'jpeg55@1280', 'jpeg70@960'])
    expect(fit).toMatchObject({ mediaType: 'image/jpeg', width: 960, height: 600, cut: true })
    expect(fit?.bytes.byteLength).toBe(BOUND)
  })

  it('is nothing when no encoding fits, and passes over a step whose encoder failed or made nothing', () => {
    expect(fitPicture({ width: 800, height: 600 }, false, BOUND, () => sizeOf(BOUND + 1))).toBeUndefined()
    const fit = fitPicture({ width: 800, height: 600 }, false, BOUND, (step) => {
      if (step.format === 'png') throw new Error('the encoder failed')
      return step.quality === 80 ? undefined : step.quality === 55 ? new Uint8Array(0) : sizeOf(5)
    })
    expect(fit).toMatchObject({ mediaType: 'image/jpeg', width: 600 })
  })

  it('sizes a tall picture down to the longest side an answer carries before any step', () => {
    const fit = fitPicture({ width: 1280, height: 4096 }, true, BOUND, () => sizeOf(5))
    expect(fit).toMatchObject({ width: 640, height: 2048, cut: true })
  })
})
