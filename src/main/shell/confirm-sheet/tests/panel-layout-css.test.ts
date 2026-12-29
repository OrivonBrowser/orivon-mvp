import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BAND_CSS } from '../panel-layout.js'

const css = readFileSync(new URL('../../../../renderer/overlay/confirm-sheet/confirm-sheet.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const PREFIX = "body[data-overlay='confirm-sheet'] "

/** The declarations of every rule that names `selector` (alone or in a list), in the order the file has them: a later one wins. */
function declared (selector: string, property: string): string[] {
  const values: string[] = []
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!(selectors as string).split(',').some((each) => each.trim() === `${PREFIX}${selector}`)) continue
    for (const declaration of (body as string).split(';')) {
      const at = declaration.indexOf(':')
      if (at > 0 && declaration.slice(0, at).trim() === property) values.push(declaration.slice(at + 1).trim())
    }
  }
  return values
}

/** The pixels of a value like `14px 18px 12px`, or null when a part of it is not a length in pixels. */
const pixels = (value: string): number[] | null => {
  const numbers = value.split(/\s+/u).map((part) => (part === '0' ? 0 : Number(/^(\d+(?:\.\d+)?)px$/u.exec(part)?.[1] ?? Number.NaN)))
  return numbers.some(Number.isNaN) ? null : numbers
}

describe('the sizes the stylesheet draws the band of an Account\'s panel with', () => {
  for (const rule of BAND_CSS) {
    it(`${rule.selector} has ${rule.property} ${rule.px.map((px) => `${String(px)}px`).join(' ')}, as the estimate of the band counts it`, () => {
      const values = declared(rule.selector, rule.property)
      expect(values.length, `confirm-sheet.css has no rule for ${rule.selector} with ${rule.property}`).toBeGreaterThan(0)
      expect(pixels(values[values.length - 1] as string), `${rule.selector} ${rule.property}: ${values.join(' | ')}`).toEqual(rule.px)
    })
  }
})
