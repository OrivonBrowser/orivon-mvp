import { describe, expect, it } from 'vitest'
import { fail } from '../../errors.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const MODEL = 'LLM_0_1'
const INTEGRATION = integrationPrincipal(SITE, 'agent') ?? ''
const EXTENSION = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop') ?? ''
const REQUEST = [{ role: 'user', parts: [{ type: 'text', text: 'Hello' }] }]

/** The broker's own `canonical`, which refuses the principal of an integration as it refuses any string that is not an origin. */
function canonical (origin: string): string {
  if (origin.includes('#') || origin.startsWith('integration:') || origin.startsWith('internal:')) throw fail('internal', 'not an origin')
  return origin
}

function build () {
  const ledger = new CodeGrantLedger({ now: () => 1000 })
  const use = createUseCapability({ ledger, standards: createOfficialRegistry(), now: () => 1000, canonical })
  return { ledger, use }
}

const allowRespond: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: MODEL, groups: ['respond'] }] }

describe('a group only an integration may hold: LLM_0_1 respond', () => {
  it('is not offered to a site, whose plan reads the code as one this browser does not support', () => {
    const { use } = build()
    expect(use.plan(SITE, [MODEL]).codes[0]).toEqual({ code: MODEL, known: false, groups: [], declined: false })
  })

  it('is not offered to an extension either', () => {
    const { use } = build()
    expect(use.plan(EXTENSION, [MODEL]).codes[0]).toMatchObject({ known: false, groups: [] })
  })

  it('grants a site nothing when its answer names the group, and the site gets no handle', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [MODEL]), allowRespond)
    expect(ledger.has(SITE, MODEL, 'respond')).toBe(false)
    expect(use.handleFor(SITE, MODEL, { provided: true })).toBeNull()
  })

  it('refuses a call from a site and gives it no handle even when the ledger holds the group', () => {
    const { use, ledger } = build()
    ledger.grant(SITE, MODEL, ['respond'], { duration: 'remembered' })
    expect(() => use.authorize(SITE, MODEL, 'respond', [{ input: REQUEST }])).toThrowError(/not granted/)
    expect(use.handleFor(SITE, MODEL, { provided: true })).toBeNull()
  })

  it('is offered to an integration, which is granted it, gets its handle and may call both functions', () => {
    const { use, ledger } = build()
    const plan = use.plan(SITE, [MODEL])
    // The plan an install builds for an integration lists the group from the module, not from a site's plan.
    use.grantPrincipal(INTEGRATION, { ...plan, codes: [{ code: MODEL, known: true, declined: false, groups: [{ id: 'respond', words: 'Use your AI model', risk: 5, section: 'read', alreadyGranted: false }] }] }, allowRespond, { askedAtInstall: true })
    expect(ledger.has(INTEGRATION, MODEL, 'respond')).toBe(true)
    expect(use.handleForPrincipal(INTEGRATION, MODEL, { provided: true })).toEqual({ code: MODEL, functions: ['models', 'respond'], streams: ['respond'] })
    const call = use.authorizePrincipal(INTEGRATION, MODEL, 'respond', [{ input: REQUEST }])
    expect(call.caller).toBe(INTEGRATION)
    call.release()
    use.authorizePrincipal(INTEGRATION, MODEL, 'models', []).release()
  })

  it('holds back only that group: a site still gets every other code', () => {
    const { use } = build()
    expect(use.plan(SITE, ['IPFS_0_1']).codes[0]?.known).toBe(true)
  })
})

describe('a group only an integration may hold: WEB_FETCH_0_1 read', () => {
  const FETCH = 'WEB_FETCH_0_1'
  const allowRead: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: FETCH, groups: ['read'] }] }

  it('is not offered to a site or an extension, whose plan reads the code as one this browser does not support', () => {
    const { use } = build()
    expect(use.plan(SITE, [FETCH]).codes[0]).toEqual({ code: FETCH, known: false, groups: [], declined: false })
    expect(use.plan(EXTENSION, [FETCH]).codes[0]).toMatchObject({ known: false, groups: [] })
  })

  it('grants a site nothing when its answer names the group, and refuses its call even when the ledger holds the group', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [FETCH]), allowRead)
    expect(ledger.has(SITE, FETCH, 'read')).toBe(false)
    ledger.grant(SITE, FETCH, ['read'], { duration: 'remembered' })
    expect(() => use.authorize(SITE, FETCH, 'fetchText', ['https://example.com/'])).toThrowError(/not granted/)
    expect(use.handleFor(SITE, FETCH, { provided: true })).toBeNull()
  })

  it('is granted to an integration, which gets its handle and may call fetchText', () => {
    const { use, ledger } = build()
    const group = { id: 'read', words: 'Read web pages as text', risk: 5, section: 'read' as const, alreadyGranted: false }
    use.grantPrincipal(INTEGRATION, { ...use.plan(SITE, [FETCH]), codes: [{ code: FETCH, known: true, declined: false, groups: [group] }] }, allowRead, { askedAtInstall: true })
    expect(ledger.has(INTEGRATION, FETCH, 'read')).toBe(true)
    expect(use.handleForPrincipal(INTEGRATION, FETCH, { provided: true })?.functions).toEqual(['fetchText'])
    const call = use.authorizePrincipal(INTEGRATION, FETCH, 'fetchText', ['https://example.com/'])
    expect(call.caller).toBe(INTEGRATION)
    call.release()
  })
})
