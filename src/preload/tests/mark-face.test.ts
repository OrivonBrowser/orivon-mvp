import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FACE_CSS } from '../mark-face.js'

/** The unit config imports a `?raw` stylesheet as empty text, so the sheet the mark shares is read from its file. */
const marksCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../renderer/pages/shared/web3-marks.css'), 'utf8')

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule (css: string, selector: string): string {
  const start = css.search(new RegExp(`(?:^|\\n)${selector.replace(/[[\]().*+?^$|\\]/g, '\\$&')} \\{`))
  if (start < 0) return ''
  return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
}

const pixels = (body: string, property: string): number => Number(new RegExp(`(?:^|[\\s;])${property}:\\s*(-?\\d+)px`).exec(body)?.[1] ?? Number.NaN)

describe('the drawn mark\'s box', () => {
  it('is as wide with no warning as with one, so a page that shrinks the element to its content learns nothing of the providers\' warnings', () => {
    const warned = rule(marksCss, '.web3-mark[data-warned]::after')
    const mark = rule(marksCss, '.web3-mark')
    const warning = pixels(mark, 'gap') + pixels(warned, 'width') + pixels(warned, 'margin-right')
    const spacer = rule(FACE_CSS, '.row:not(.warns)::after')
    const row = rule(FACE_CSS, '.row')
    expect(warning, 'the "!" the shared sheet adds inside the mark').toBe(17)
    expect(spacer).toContain("content: ''")
    expect(pixels(row, 'gap') + pixels(spacer, 'width'), 'what a mark with no warning ends in').toBe(warning)
  })
})

describe('the sheet a drawn mark adopts', () => {
  it('has no @import and no url(): a constructable sheet ignores an @import, so a rule that needed one would silently go unapplied', () => {
    const bare = `${marksCss}\n${FACE_CSS}`.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(bare).not.toMatch(/@import|url\(/)
  })
})
