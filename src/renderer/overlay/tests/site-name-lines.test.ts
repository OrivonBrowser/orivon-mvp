import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// A sheet that asks about a site names it in full: a name cut at its right end loses the part that says whose it is.
const LINES: ReadonlyArray<readonly [file: string, selector: string]> = [
  ['auth-sheet/auth-sheet.css', "body[data-overlay='auth-sheet'] .origin"],
  ['chooser/chooser.css', "body[data-overlay='chooser'] .origin"],
  ['cert-error/cert-error.css', "body[data-overlay='cert-error'] .origin"],
  ['https-warning/https-warning.css', "body[data-overlay='https-warning'] .https-host"],
  ['shortcut-sheet/shortcut-sheet.css', "body[data-overlay='shortcut-sheet'] .origin"],
  ['popups-blocked/popups-blocked.css', "body[data-overlay='popups-blocked'] .origin"]
]

const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

/** The declarations of the rule with exactly this selector. */
function ruleOf (css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`)
  return at === -1 ? '' : css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
}

describe('the line that names a site on a sheet', () => {
  it.each(LINES)('wraps instead of being cut (%s)', (file, selector) => {
    const rule = ruleOf(read(`../${file}`), selector)
    expect(rule).toContain('overflow-wrap: anywhere')
    expect(rule).not.toMatch(/nowrap|ellipsis|overflow: hidden/)
  })

  it('wraps a long name inside a warning banner too', () => {
    expect(ruleOf(read('../../pages/shared/kit.css'), '.banner')).toContain('overflow-wrap: anywhere')
  })
})
