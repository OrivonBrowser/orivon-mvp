import { describe, expect, it } from 'vitest'
import { ProtocolAddresses } from '../../address.js'
import { BUILTIN_PROTOCOLS } from '../../builtin.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { createSchemeRows } from '../scheme-rows.js'

const claim = (scheme: string): SchemeClaim => ({ scheme, followsNames: false, by: { row: `p${scheme}`, name: `${scheme} integration` } })

describe('the schemes the host is told integrations claim', () => {
  it('are kept as main sent them, once checked, and applied to each table that follows, at once and at every change', () => {
    const rows = createSchemeRows([claim('mynet')])
    const one = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    const two = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    rows.follow(one)
    rows.follow(two)
    expect(one.servesScheme('mynet') && two.servesScheme('mynet')).toBe(true)
    expect(rows.claimOf('mynet')?.by.row).toBe('pmynet')
    rows.set([claim('othernet')])
    expect([one.servesScheme('mynet'), two.servesScheme('mynet'), one.servesScheme('othernet'), two.servesScheme('othernet')]).toEqual([false, false, true, true])
    expect(rows.claimOf('mynet')).toBeUndefined()
    expect(rows.claims().map((each) => each.scheme)).toEqual(['othernet'])
  })

  it('drop a claim of a scheme the browser, the internet or a descriptor keeps, and one that is not a claim, and say so', () => {
    const lines: string[] = []
    const rows = createSchemeRows([claim('https'), claim('ipfs'), claim('eth'), claim('Upper'), { scheme: 'bare' }, claim('mynet')], (line) => lines.push(line))
    expect(rows.claims().map((each) => each.scheme)).toEqual(['mynet'])
    expect(lines).toHaveLength(5)
    expect(lines.every((line) => line.startsWith('[verifier] a claimed address scheme was dropped: '))).toBe(true)
  })

  it('are none until main says, and none again when main sends none', () => {
    const rows = createSchemeRows(undefined)
    expect(rows.claims()).toEqual([])
    rows.set([claim('mynet')])
    rows.set([])
    expect(rows.claimOf('mynet')).toBeUndefined()
  })
})
