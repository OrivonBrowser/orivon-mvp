// What the sender holds is bounded by memory, not by a count of sites: one integration's keeps by a byte budget, and the keeps of every integration together by a larger one, and a keep past any of the
// bounds is refused, never made room for by letting a kept stamp go. Each refusal is noted once for the integration and the cap, with counts and no site and no stamp.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { KEPT_ENTRY_BYTES, MAX_HANDED, MAX_KEPT, MAX_KEPT_BYTES, MAX_KEPT_TOTAL, MAX_LEDGER_BYTES, MAX_LEDGER_KEPT, MAX_LEDGER_PRINCIPALS, MAX_OWED, createForgetSender } from '../forget-sender.js'
import type { ForgetSender } from '../forget-sender.js'

const noted: NewProblem[] = []
beforeEach(() => { setProblemNoter((problem) => { noted.push(problem); return 'note' }) })
afterEach(() => {
  noted.length = 0
  setProblemNoter(() => undefined)
})

const principalOf = (at: number): Principal => `integration:https://reader${String(at)}.example#reader` as Principal
const stamp = (at: number): string => at.toString(36).padStart(43, '0')
const refused = expect.objectContaining({ code: 'unavailable' })
const siteOf = (at: number): string => `site${String(at % 16)}.example`

/** `count` keeps of `principal`, spread over sixteen sites so none is past its own share. */
function fill (sender: ForgetSender, principal: Principal, count: number, from = 0): void {
  for (let at = 0; at < count; at++) sender.handed(principal, stamp(from + at), { keeping: true, site: siteOf(at) })
}

const linesOf = (code: string): NewProblem[] => noted.filter((each) => each.code === code)

describe('the bounds on what an integration may hold', () => {
  it('come from a stated byte budget over what one kept stamp holds, and the owed list still has room for every stamp it may be handed', () => {
    expect(MAX_KEPT_TOTAL * KEPT_ENTRY_BYTES).toBe(MAX_KEPT_BYTES)
    expect(MAX_LEDGER_KEPT * KEPT_ENTRY_BYTES).toBe(MAX_LEDGER_BYTES)
    expect(MAX_KEPT_BYTES).toBe(16 * 1024 * 1024)
    expect(MAX_LEDGER_BYTES).toBe(64 * 1024 * 1024)
    expect(MAX_LEDGER_BYTES).toBeGreaterThan(MAX_KEPT_BYTES)
    expect(MAX_OWED).toBe(MAX_HANDED + MAX_KEPT_TOTAL)
  })
})

describe('a keep refused', () => {
  it('past a site\'s share is noted once for the integration, however often it is refused, with counts and no site and no stamp', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_KEPT; at++) sender.handed(principalOf(0), stamp(at), { keeping: true, site: 'full.example' })
    for (let at = 0; at < 3; at++) expect(() => { sender.handed(principalOf(0), stamp(MAX_KEPT + at), { keeping: true, site: 'full.example' }) }).toThrow(refused)
    expect(linesOf('keep-refused-site')).toHaveLength(1)
    const [line] = linesOf('keep-refused-site')
    expect(line?.summary).toContain(`${String(MAX_KEPT)} of at most ${String(MAX_KEPT)}`)
    expect(line?.summary).toContain('cap: site')
    expect(`${line?.summary ?? ''} ${line?.detail ?? ''}`).not.toContain('full.example')
    expect(`${line?.summary ?? ''} ${line?.detail ?? ''}`).not.toContain(stamp(0))
    // The detail gives the cap and the counts, never the integration, whose id names an origin.
    expect(line?.detail).toBe(`cap site: ${String(MAX_KEPT)} of at most ${String(MAX_KEPT)}`)
    expect(`${line?.summary ?? ''} ${line?.detail ?? ''}`).not.toContain(principalOf(0))
    // Another integration meeting the same cap is a line of its own.
    for (let at = 0; at < MAX_KEPT; at++) sender.handed(principalOf(1), stamp(at), { keeping: true, site: 'full.example' })
    expect(() => { sender.handed(principalOf(1), stamp(MAX_KEPT), { keeping: true, site: 'full.example' }) }).toThrow(refused)
    expect(linesOf('keep-refused-site')).toHaveLength(2)
  })

  it('past what one integration may hold for every site is noted once, nothing is let go of, and another integration is not refused for it', () => {
    const sender = createForgetSender()
    fill(sender, principalOf(0), MAX_KEPT_TOTAL)
    for (let at = 0; at < 3; at++) expect(() => { sender.handed(principalOf(0), stamp(MAX_KEPT_TOTAL + at), { keeping: true, site: 'other.example' }) }).toThrow(refused)
    expect(linesOf('keep-refused-integration')).toHaveLength(1)
    expect(linesOf('keep-refused-integration')[0]?.summary).toContain(`${String(MAX_KEPT_TOTAL)} of at most ${String(MAX_KEPT_TOTAL)}`)
    const heard: string[] = []
    sender.attach(principalOf(0), (spaces) => { heard.push(...spaces); return true })
    sender.retired([stamp(0), stamp(MAX_KEPT_TOTAL - 1)])
    expect(heard).toEqual([stamp(0), stamp(MAX_KEPT_TOTAL - 1)])
    sender.handed(principalOf(1), stamp(0), { keeping: true, site: 'other.example' })
  })

  it('past what every integration together may hold is refused while that integration is still under its own share, noted once with its own cap, and nothing is let go of', () => {
    const sender = createForgetSender()
    const full = MAX_LEDGER_KEPT / MAX_KEPT_TOTAL
    for (let at = 0; at < full; at++) fill(sender, principalOf(at), MAX_KEPT_TOTAL)
    const late = principalOf(full)
    for (let at = 0; at < 3; at++) expect(() => { sender.handed(late, stamp(at), { keeping: true, site: 'late.example' }) }).toThrow(refused)
    expect(linesOf('keep-refused-browser')).toHaveLength(1)
    expect(linesOf('keep-refused-browser')[0]?.summary).toContain(`${String(MAX_LEDGER_KEPT)} of at most ${String(MAX_LEDGER_KEPT)}`)
    expect(linesOf('keep-refused-integration')).toEqual([])
    // Nothing of the integrations that hold the budget was let go of, and a retirement gives room back to whoever asks next.
    const heard: string[] = []
    sender.attach(principalOf(0), (spaces) => { heard.push(...spaces); return true })
    sender.retired([stamp(0)])
    expect(heard).toEqual([stamp(0)])
    sender.handed(late, stamp(0), { keeping: true, site: 'late.example' })
  })

  it('past the integrations the sender keeps is noted once, and the integrations that hold a keep are never let go of', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_LEDGER_PRINCIPALS; at++) sender.handed(principalOf(at), stamp(at), { keeping: true, site: siteOf(at) })
    for (let at = 0; at < 3; at++) expect(() => { sender.handed(principalOf(MAX_LEDGER_PRINCIPALS + at), stamp(at), { keeping: true, site: 'new.example' }) }).toThrow(refused)
    expect(linesOf('keep-refused-integrations')).toHaveLength(3)
    const heard: string[] = []
    sender.attach(principalOf(0), (spaces) => { heard.push(...spaces); return true })
    sender.retired([stamp(0)])
    expect(heard).toEqual([stamp(0)])
  })

  it('is a line for each integration that meets a cap, in the notes of the area the sender names', () => {
    const sender = createForgetSender()
    for (let at = 0; at < 2; at++) {
      for (let site = 0; site < MAX_KEPT; site++) sender.handed(principalOf(at), stamp(site), { keeping: true, site: 'full.example' })
      expect(() => { sender.handed(principalOf(at), stamp(MAX_KEPT), { keeping: true, site: 'full.example' }) }).toThrow(refused)
    }
    expect(noted.map((each) => each.code)).toEqual(['keep-refused-site', 'keep-refused-site'])
    expect(noted.every((each) => each.area === 'forget-sender')).toBe(true)
  })
})
