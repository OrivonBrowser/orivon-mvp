import { describe, expect, it } from 'vitest'
import { fail } from '../../errors.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { CodeGrantAnswer, StandardSwitch } from '../../use-contracts.js'
import { STANDARD_OFF_WORDS, createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const OTHER_SITE = 'https://other.eth'
const INTEGRATION = integrationPrincipal(SITE, 'agent') ?? ''
const EXTENSION = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop') ?? ''
/** One standard with a call and nothing to wait for: its group `read` holds `supported`. */
const CODE = 'CRYPTO_ACCESS_0_1'
const OTHER_CODE = 'NAMES_0_1'
const ANSWER: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: CODE, groups: ['read'] }] }

function canonical (origin: string): string {
  if (origin.includes('#') || origin.startsWith('integration:') || origin.startsWith('internal:') || origin.startsWith('chrome-extension:')) throw fail('internal', 'not an origin')
  return origin
}

/** A broker's use capability over the official modules and a switch the test turns: the standards in `off` read as off. */
function build (off = new Set<string>()) {
  const ledger = new CodeGrantLedger({ now: () => 1000 })
  const refused: string[] = []
  const standardSwitch: StandardSwitch = { isOn: (moduleCode) => !off.has(moduleCode), refused: (moduleCode) => { refused.push(moduleCode) } }
  const use = createUseCapability({ ledger, standards: createOfficialRegistry(), standardSwitch, now: () => 1000, canonical })
  return { ledger, use, off, refused }
}

describe('a standard the person switched off', () => {
  it('is asked about by no site: the code reads as declined, so no question is put, and nothing is granted', () => {
    const { use, ledger } = build(new Set([CODE]))
    const plan = use.plan(SITE, [CODE])
    expect(plan.codes[0]).toEqual({ code: CODE, known: false, groups: [], declined: true })
    expect(plan.unasked).toBe(false)
    use.grant(SITE, plan, ANSWER)
    expect(ledger.has(SITE, CODE, 'read')).toBe(false)
    expect(use.handleFor(SITE, CODE, { provided: true })).toBeNull()
  })

  it('asks as before while it is on, and on again after it was off', () => {
    const { use, off } = build()
    expect(use.plan(SITE, [CODE]).codes[0]).toMatchObject({ code: CODE, known: true, declined: false })
    expect(use.plan(SITE, [CODE]).unasked).toBe(true)
    off.add(CODE)
    expect(use.plan(SITE, [CODE]).unasked).toBe(false)
    off.delete(CODE)
    expect(use.plan(SITE, [CODE]).codes[0]).toMatchObject({ known: true, declined: false })
  })

  it('stops a held grant, keeps it in the ledger, and serves it again when the switch is on', () => {
    const { use, ledger, off } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), ANSWER)
    expect(use.handleFor(SITE, CODE, { provided: true })?.functions).toEqual(['supported'])
    use.authorize(SITE, CODE, 'supported', []).release()

    off.add(CODE)
    expect(use.handleFor(SITE, CODE, { provided: true })).toBeNull()
    expect(() => use.authorize(SITE, CODE, 'supported', [])).toThrowError(STANDARD_OFF_WORDS)
    expect(ledger.has(SITE, CODE, 'read')).toBe(true)
    expect(use.granted(SITE).map((row) => `${row.code}.${row.group}`)).toEqual([`${CODE}.read`])

    off.delete(CODE)
    expect(use.handleFor(SITE, CODE, { provided: true })?.functions).toEqual(['supported'])
    use.authorize(SITE, CODE, 'supported', []).release()
  })

  it('records an answer given after the switch was turned off, which waits for the switch like any held grant', () => {
    const { use, ledger, off } = build()
    const plan = use.plan(SITE, [CODE])
    off.add(CODE)
    use.grant(SITE, plan, ANSWER)
    expect(ledger.has(SITE, CODE, 'read')).toBe(true)
    expect(use.handleFor(SITE, CODE, { provided: true })).toBeNull()
    off.delete(CODE)
    expect(use.handleFor(SITE, CODE, { provided: true })?.functions).toEqual(['supported'])
  })

  it('refuses a held grant with `unavailable` and the words, and a caller that holds none with the denial it always had', () => {
    const { use, ledger, off, refused } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), ANSWER)
    off.add(CODE)
    let caught: unknown
    try { use.authorize(SITE, CODE, 'supported', []) } catch (error) { caught = error }
    expect(caught).toMatchObject({ code: 'unavailable', message: STANDARD_OFF_WORDS })
    expect(refused).toEqual([CODE])
    // A site the person never answered for is told nothing of the switch: its refusal is the one it has with the switch on.
    expect(() => use.authorize(OTHER_SITE, CODE, 'supported', [])).toThrowError(/not granted/)
    expect(() => use.authorize(SITE, CODE, 'nothing', [])).toThrowError(/not granted/)
    expect(ledger.has(OTHER_SITE, CODE, 'read')).toBe(false)
    expect(refused).toEqual([CODE])
  })

  it('withholds the answer of a call that was running when the switch was turned off, and gives it back with the switch', () => {
    const { use, off } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), ANSWER)
    const call = use.authorize(SITE, CODE, 'supported', [])
    expect(call.stillGranted()).toBe(true)
    off.add(CODE)
    expect(call.stillGranted()).toBe(false)
    off.delete(CODE)
    expect(call.stillGranted()).toBe(true)
    call.release()
  })

  it('holds for an integration and an extension that pass the same doors', () => {
    const { use, ledger, off } = build()
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [CODE]), ANSWER, { askedAtInstall: true })
    expect(ledger.has(INTEGRATION, CODE, 'read')).toBe(true)
    use.authorizePrincipal(INTEGRATION, CODE, 'supported', []).release()
    expect(use.handleForPrincipal(INTEGRATION, CODE, { provided: true })?.functions).toEqual(['supported'])

    off.add(CODE)
    expect(() => use.authorizePrincipal(INTEGRATION, CODE, 'supported', [])).toThrowError(STANDARD_OFF_WORDS)
    expect(use.handleForPrincipal(INTEGRATION, CODE, { provided: true })).toBeNull()
    expect(use.plan(EXTENSION, [CODE]).codes[0]).toMatchObject({ known: false, declined: true })
    expect(ledger.has(INTEGRATION, CODE, 'read')).toBe(true)

    off.delete(CODE)
    use.authorizePrincipal(INTEGRATION, CODE, 'supported', []).release()
  })

  it('switches one standard and no other, whichever code of it is asked: a profile reads through the module that defines it', () => {
    const { use, off } = build(new Set(['ETH_NET_0_1']))
    expect(use.plan(SITE, ['ETH_NET_0_1_READONLY']).codes[0]).toMatchObject({ known: false, declined: true })
    expect(use.plan(SITE, ['ETH_NET_0_1']).codes[0]).toMatchObject({ known: false, declined: true })
    expect(use.plan(SITE, [OTHER_CODE]).codes[0]).toMatchObject({ known: true, declined: false })
    off.clear()
    expect(use.plan(SITE, ['ETH_NET_0_1_READONLY']).codes[0]).toMatchObject({ known: true, declined: false })
  })

  it('leaves a code no module defines as unknown, not as turned off', () => {
    const { use, refused } = build(new Set(['ETH_NET_0_1']))
    expect(use.plan(SITE, ['NOT_A_CODE_0_1']).codes[0]).toEqual({ code: 'NOT_A_CODE_0_1', known: false, groups: [], declined: false })
    expect(use.handleFor(SITE, 'NOT_A_CODE_0_1', { provided: true })).toBeNull()
    expect(() => use.authorize(SITE, 'NOT_A_CODE_0_1', 'x', [])).toThrowError(/not granted/)
    expect(refused).toEqual([])
  })

  it('tells the report the standard that refused an ask, never the caller', () => {
    const { use, off, refused } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), ANSWER)
    off.add(CODE)
    use.handleFor(SITE, CODE, { provided: true })
    try { use.authorize(SITE, CODE, 'supported', []) } catch { /* the refusal is the point */ }
    expect(refused).toEqual([CODE, CODE])
  })

  it('gives a door that serves a code without a grant of the ledger the one read of the switch: off by the standard, refused with the words, and the report told', () => {
    const { use, off, refused } = build()
    expect(use.standardOff(CODE)).toBe(false)
    expect(() => { use.requireStandardOn(CODE) }).not.toThrow()
    expect(refused).toEqual([])

    off.add(CODE)
    expect(use.standardOff(CODE)).toBe(true)
    // A code of the same standard is off through whichever name a caller uses, and another standard is not.
    expect(use.standardOff(OTHER_CODE)).toBe(false)
    let caught: unknown
    try { use.requireStandardOn(CODE) } catch (error) { caught = error }
    expect(caught).toMatchObject({ code: 'unavailable', message: STANDARD_OFF_WORDS })
    expect(refused).toEqual([CODE])
    // Reading the switch is no refusal: only an ask that was refused is told to the report.
    use.standardOff(CODE)
    expect(refused).toEqual([CODE])

    off.delete(CODE)
    expect(use.standardOff(CODE)).toBe(false)
    expect(() => { use.requireStandardOn(CODE) }).not.toThrow()
  })

  it('reads a code no module defines as not off, for a door as for a page', () => {
    const { use, refused } = build(new Set(['ETH_NET_0_1']))
    expect(use.standardOff('NOT_A_CODE_0_1')).toBe(false)
    expect(() => { use.requireStandardOn('NOT_A_CODE_0_1') }).not.toThrow()
    expect(refused).toEqual([])
  })

  it('serves as before in a broker that was given no switch', () => {
    const ledger = new CodeGrantLedger({ now: () => 1000 })
    const use = createUseCapability({ ledger, standards: createOfficialRegistry(), now: () => 1000, canonical })
    use.grant(SITE, use.plan(SITE, [CODE]), ANSWER)
    use.authorize(SITE, CODE, 'supported', []).release()
    expect(use.standardOff(CODE)).toBe(false)
  })
})
