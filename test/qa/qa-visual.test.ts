// The deterministic parts of qa-visual.ts, with synthetic PNGs and no
// Electron: if these lie, every visual verdict downstream lies with them.
//
// Run: npx vitest run --config test/vitest.e2e.config.ts test/qa/qa-visual.test.ts

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pngjs from 'pngjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAllowlist, auditOptionsFor, baselineDir, compareBaseline, describeDiff, diffPngs, distinctColours, scrollbarGutter } from '../support/qa-visual'

const { PNG } = pngjs

function image (width: number, height: number, paint: (x: number, y: number) => number): Buffer {
  const img = new PNG({ width, height })
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) img.data.writeUInt32LE(paint(x, y), (y * width + x) * 4)
  }
  return PNG.sync.write(img)
}

const OPAQUE_WHITE = 0xffffffff
const OPAQUE_BLACK = 0xff000000
const flat = (w = 40, h = 40): Buffer => image(w, h, () => OPAQUE_WHITE)
/** White with a black square at x,y..x+size. */
const withSquare = (x0: number, y0: number, size: number): Buffer =>
  image(40, 40, (x, y) => (x >= x0 && x < x0 + size && y >= y0 && y < y0 + size ? OPAQUE_BLACK : OPAQUE_WHITE))

describe('applyAllowlist', () => {
  const findings = [
    { rule: 'clipped-text', selector: 'span.title "Long name"', detail: 'scrollWidth 90 > 80' },
    { rule: 'overlapped-control', selector: 'button "Save"', detail: 'covered by div.toast' }
  ]

  it('keeps every finding when nothing is allowed', () => {
    expect(applyAllowlist(findings).findings).toEqual(findings)
  })

  it('removes only the finding whose rule and selector match, and records its reason', () => {
    const r = applyAllowlist(findings, [{ rule: 'clipped-text', selector: 'span.title', reason: 'tab titles are cut on purpose' }])
    expect(r.findings.map((f) => f.rule)).toEqual(['overlapped-control'])
    expect(r.allowed).toEqual([{ ...findings[0], reason: 'tab titles are cut on purpose' }])
  })

  it('does not let a matching selector on a different rule hide a finding', () => {
    const r = applyAllowlist(findings, [{ rule: 'modal-placement', selector: 'span.title', reason: 'n/a' }])
    expect(r.findings).toHaveLength(2)
  })

  it('refuses an exemption with no reason', () => {
    expect(() => applyAllowlist(findings, [{ rule: 'clipped-text', reason: '  ' }])).toThrow(/needs a reason/)
  })
})

describe('auditOptionsFor', () => {
  it('forbids a scrolling document on every Settings page, over what a spec asked for', () => {
    expect(auditOptionsFor('orivon://settings/integrations/entry/x', undefined).verticalScroll).toBe('forbid')
    expect(auditOptionsFor('orivon://settings', { verticalScroll: 'allow' }).verticalScroll).toBe('forbid')
  })

  it('leaves the options of any other page as they were', () => {
    const allow = [{ rule: 'clipped-text', reason: 'cut on purpose' }]
    expect(auditOptionsFor('orivon://wallet/', undefined)).toEqual({})
    expect(auditOptionsFor('orivon://wallet/', { verticalScroll: 'allow', allow })).toEqual({ verticalScroll: 'allow', allow })
  })

  it('keeps the other options of a Settings page', () => {
    const allow = [{ rule: 'clipped-text', reason: 'cut on purpose' }]
    expect(auditOptionsFor('orivon://settings/', { allow })).toEqual({ verticalScroll: 'forbid', allow })
  })
})

describe('diffPngs', () => {
  it('reports zero difference for identical images', () => {
    const d = diffPngs(withSquare(5, 5, 10), withSquare(5, 5, 10))
    expect(d.sizeMismatch).toBe(false)
    if (!d.sizeMismatch) expect(d.diffPixels).toBe(0)
  })

  it('counts a moved square as a real difference', () => {
    const d = diffPngs(withSquare(5, 5, 10), withSquare(20, 20, 10))
    expect(d.sizeMismatch).toBe(false)
    if (!d.sizeMismatch) {
      expect(d.diffPixels).toBe(200)
      expect(d.ratio).toBeCloseTo(200 / 1600, 6)
    }
  })

  it('ignores a difference inside an ignore rectangle but not one outside it', () => {
    const base = withSquare(5, 5, 10)
    const moved = withSquare(20, 20, 10)
    const covering = diffPngs(base, moved, { ignore: [{ x: 0, y: 0, width: 40, height: 40 }] })
    expect(covering.sizeMismatch === false && covering.diffPixels).toBe(0)
    const partial = diffPngs(base, moved, { ignore: [{ x: 0, y: 0, width: 15, height: 15 }] })
    expect(partial.sizeMismatch === false && partial.diffPixels).toBeGreaterThan(0)
  })

  it('refuses to compare images of different sizes instead of resizing one', () => {
    const d = diffPngs(flat(40, 40), flat(40, 41))
    expect(d).toEqual({ sizeMismatch: true, expected: '40x40', actual: '40x41' })
  })

  it('names the box that holds every differing pixel, and none for identical images', () => {
    const moved = diffPngs(withSquare(5, 5, 10), withSquare(20, 20, 10))
    expect(moved.sizeMismatch === false && moved.box).toEqual({ x: 5, y: 5, width: 25, height: 25 })
    const same = diffPngs(withSquare(5, 5, 10), withSquare(5, 5, 10))
    expect(same.sizeMismatch === false && same.box).toBeNull()
  })

  it('leaves the ignored rectangle out of the box', () => {
    const d = diffPngs(withSquare(5, 5, 10), withSquare(20, 20, 10), { ignore: [{ x: 0, y: 0, width: 16, height: 16 }] })
    expect(d.sizeMismatch === false && d.box).toEqual({ x: 20, y: 20, width: 10, height: 10 })
  })
})

describe('scrollbarGutter', () => {
  const differing = (d: ReturnType<typeof diffPngs>): number => (d.sizeMismatch ? -1 : d.diffPixels)

  it('is the last 10 px of the scrolling column, in window coordinates', () => {
    expect(scrollbarGutter({ x: 0, y: 76, width: 1280, height: 724 }, { x: 272, y: 0, width: 1000, height: 724 })).toEqual({ x: 1262, y: 76, width: 10, height: 724 })
  })

  it('leaves a thumb of any length out of a comparison but not a difference in view', () => {
    const gutter = scrollbarGutter({ x: 0, y: 76, width: 1280, height: 724 }, { x: 272, y: 0, width: 1000, height: 724 })
    const thumb = (length: number): Buffer => image(1280, 800, (x, y) => (x >= 1266 && x < 1270 && y >= 100 && y < 100 + length ? OPAQUE_BLACK : OPAQUE_WHITE))
    expect(differing(diffPngs(thumb(300), thumb(260)))).toBe(160)
    expect(differing(diffPngs(thumb(300), thumb(260), { ignore: [gutter] }))).toBe(0)
    const inView = image(1280, 800, (x, y) => (x >= 600 && x < 604 && y >= 300 && y < 320 ? OPAQUE_BLACK : OPAQUE_WHITE))
    expect(differing(diffPngs(flat(1280, 800), inView, { ignore: [gutter] }))).toBe(80)
  })
})

describe('describeDiff', () => {
  it('says how many pixels differ and where', () => {
    expect(describeDiff(diffPngs(withSquare(5, 5, 10), withSquare(20, 20, 10)))).toBe('200 pixels differ, inside the box x 5-29, y 5-29 (25x25)')
  })

  it('says so when nothing differs, and when the sizes do', () => {
    expect(describeDiff(diffPngs(flat(), flat()))).toBe('no pixel differs')
    expect(describeDiff(diffPngs(flat(40, 40), flat(40, 41)))).toBe('the pictures differ in size: 40x40 before, 40x41 after')
  })
})

describe('distinctColours', () => {
  it('counts a flat image as one colour, so a blank view is detectable', () => {
    expect(distinctColours(flat())).toBe(1)
  })

  it('counts a varied image as many', () => {
    expect(distinctColours(image(60, 60, (x, y) => (0xff000000 | (x * 4) | ((y * 4) << 8)) >>> 0), 1)).toBeGreaterThan(100)
  })
})

describe('compareBaseline', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'orivon-qa-baseline-test-'))
    vi.stubEnv('ORIVON_QA_BASELINES', join(dir, 'baselines'))
    vi.stubEnv('CI', '')
    vi.stubEnv('ORIVON_QA_PIXELS', '1')
    vi.stubEnv('ORIVON_QA_UPDATE_BASELINES', '')
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  })
  const opts = (): { outDir: string } => ({ outDir: join(dir, 'out') })

  it('records the first run, then matches an unchanged image', async () => {
    const first = await compareBaseline('State One', withSquare(5, 5, 10), opts())
    expect(first.status).toBe('recorded')
    expect(first.baselinePath).toBe(join(baselineDir(), 'State-One.png'))
    expect((await compareBaseline('State One', withSquare(5, 5, 10), opts())).status).toBe('match')
  })

  it('fails a changed image and leaves a diff image next to the baseline copy', async () => {
    await compareBaseline('s', withSquare(5, 5, 10), opts())
    const r = await compareBaseline('s', withSquare(20, 20, 10), opts())
    expect(r.status).toBe('mismatch')
    expect(r.ratio).toBeGreaterThan(r.maxDiffRatio)
    expect((await stat(r.diffPath ?? '')).size).toBeGreaterThan(0)
    expect((await stat(join(dir, 'out', 's.baseline.png'))).size).toBeGreaterThan(0)
  })

  it('tolerates a difference under the configured ratio', async () => {
    await compareBaseline('s', withSquare(5, 5, 10), opts())
    const r = await compareBaseline('s', withSquare(20, 20, 10), { ...opts(), maxDiffRatio: 0.2 })
    expect(r.status).toBe('match')
  })

  it('reports a size change as its own failure', async () => {
    await compareBaseline('s', flat(40, 40), opts())
    expect((await compareBaseline('s', flat(50, 40), opts())).status).toBe('size-mismatch')
  })

  it('re-records when asked to update, and then matches the new image', async () => {
    await compareBaseline('s', withSquare(5, 5, 10), opts())
    vi.stubEnv('ORIVON_QA_UPDATE_BASELINES', '1')
    expect((await compareBaseline('s', withSquare(20, 20, 10), opts())).status).toBe('recorded')
    vi.stubEnv('ORIVON_QA_UPDATE_BASELINES', '')
    expect((await compareBaseline('s', withSquare(20, 20, 10), opts())).status).toBe('match')
  })

  it('does nothing unless the qa scripts asked for pixels: no comparison, no baseline written', async () => {
    vi.stubEnv('ORIVON_QA_PIXELS', '')
    const r = await compareBaseline('s', flat(), opts())
    expect(r.status).toBe('skipped')
    await expect(readFile(join(baselineDir(), 's.png'))).rejects.toThrow()
  })

  it('does nothing under CI=true: no comparison, no baseline written', async () => {
    vi.stubEnv('CI', 'true')
    const r = await compareBaseline('s', flat(), opts())
    expect(r.status).toBe('skipped')
    await expect(readFile(join(baselineDir(), 's.png'))).rejects.toThrow()
  })
})
