import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The popover is a narrow column and its line about a name can carry an address of one unbroken word (a content address), so the rule of that line must let a word break wherever it has to.
// The pictures of the popover (qa:visual) show how it wraps; this holds that the rule is there.

const css = readFileSync(new URL('../site-info/style.css', import.meta.url), 'utf8')
const ruleOf = (selector: string): string => new RegExp(`^${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? ''

describe('the popover\'s line about a name', () => {
  it('breaks an address wherever it has to, so the line never leaves the column', () => {
    expect(ruleOf('.name-line')).toContain('overflow-wrap: anywhere')
  })
})
