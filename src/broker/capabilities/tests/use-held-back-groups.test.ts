import { describe, expect, it } from 'vitest'
import { fail } from '../../errors.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const OTHER_SITE = 'https://other.eth'
/** An ordinary website: the broker keys `orivon.use` by its origin as it does a Web3site's, and nothing registers it. */
const WEBSITE = 'https://plain.example'
const INTEGRATION = integrationPrincipal(SITE, 'agent') ?? ''
const EXTENSION = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop') ?? ''

/** The broker's own `canonical`, which refuses the principal of an integration as it refuses any string that is not an origin. */
function canonical (origin: string): string {
  if (origin.includes('#') || origin.startsWith('integration:') || origin.startsWith('internal:')) throw fail('internal', 'not an origin')
  return origin
}

/** The origins registered as Web3sites; a test adds to it and takes from it as the loader does. */
function build (registered: Set<string> = new Set([SITE, OTHER_SITE])) {
  const ledger = new CodeGrantLedger({ now: () => 1000 })
  const use = createUseCapability({ ledger, standards: createOfficialRegistry(), now: () => 1000, canonical, isWeb3site: (origin) => registered.has(origin) })
  return { ledger, use, registered }
}

describe('WEB_FETCH_0_1 read: held by a registered Web3site and by an integration, from an ordinary website and an extension', () => {
  const FETCH = 'WEB_FETCH_0_1'
  const allowRead: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: FETCH, groups: ['read'] }] }
  const ARGS = ['https://example.com/']

  it('is offered to a registered Web3site as the one group it has, as to any other code', () => {
    const { use } = build()
    const row = use.plan(SITE, [FETCH]).codes[0]
    expect(row).toMatchObject({ code: FETCH, known: true, declined: false })
    expect(row?.groups).toEqual([{ id: 'read', words: 'Read web pages as text', risk: 5, section: 'read', alreadyGranted: false }])
    expect(use.plan(SITE, [FETCH]).unasked).toBe(true)
  })

  it('is granted to a site by its answer, which then gets its handle and may call fetchText', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [FETCH]), allowRead)
    expect(ledger.has(SITE, FETCH, 'read')).toBe(true)
    expect(use.plan(SITE, [FETCH]).codes[0]?.groups[0]?.alreadyGranted).toBe(true)
    expect(use.handleFor(SITE, FETCH, { provided: true })?.functions).toEqual(['fetchText'])
    const call = use.authorize(SITE, FETCH, 'fetchText', ARGS)
    expect(call.caller).toBe(SITE)
    call.release()
  })

  it('keeps one site\'s grant to that site, and refuses a call of a site the person did not answer for', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [FETCH]), allowRead)
    expect(ledger.has(OTHER_SITE, FETCH, 'read')).toBe(false)
    expect(() => use.authorize(OTHER_SITE, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    expect(use.handleFor(OTHER_SITE, FETCH, { provided: true })).toBeNull()
  })

  it('grants a site nothing when it is told Not now, and refuses its call', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [FETCH]), { decision: 'not-now', groups: [] })
    expect(ledger.has(SITE, FETCH, 'read')).toBe(false)
    expect(use.plan(SITE, [FETCH]).codes[0]?.declined).toBe(true)
    expect(() => use.authorize(SITE, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    expect(use.handleFor(SITE, FETCH, { provided: true })).toBeNull()
  })

  it('ends a site\'s call when the person takes the group away', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [FETCH]), allowRead)
    const call = use.authorize(SITE, FETCH, 'fetchText', ARGS)
    expect(call.signal.aborted).toBe(false)
    expect(use.revoke(SITE, FETCH, 'read')).toBe(true)
    expect(call.signal.aborted).toBe(true)
    expect(() => use.authorize(SITE, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    call.release()
  })

  it('is not offered to an ordinary website, whose plan reads the code as one this browser does not support, whatever else it may ask for', () => {
    const { use } = build()
    expect(use.plan(WEBSITE, [FETCH]).codes[0]).toEqual({ code: FETCH, known: false, groups: [], declined: false })
    expect(use.plan(WEBSITE, ['WEB3_SCORE_0_1']).codes[0]).toMatchObject({ known: true })
  })

  it('grants an ordinary website nothing when its answer names the group, and refuses its call even when the ledger holds the group', () => {
    const { use, ledger } = build()
    use.grant(WEBSITE, use.plan(WEBSITE, [FETCH]), allowRead)
    expect(ledger.has(WEBSITE, FETCH, 'read')).toBe(false)
    ledger.grant(WEBSITE, FETCH, ['read'], { duration: 'remembered' })
    expect(() => use.authorize(WEBSITE, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    expect(use.handleFor(WEBSITE, FETCH, { provided: true })).toBeNull()
  })

  it('reads the registration when it is asked, so a site that is registered later is offered the group and one that is unregistered is refused at once', () => {
    const { use, registered } = build(new Set())
    expect(use.plan(SITE, [FETCH]).codes[0]?.known).toBe(false)
    registered.add(SITE)
    expect(use.plan(SITE, [FETCH]).codes[0]?.known).toBe(true)
    use.grant(SITE, use.plan(SITE, [FETCH]), allowRead)
    use.authorize(SITE, FETCH, 'fetchText', ARGS).release()
    registered.delete(SITE)
    expect(() => use.authorize(SITE, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    expect(use.handleFor(SITE, FETCH, { provided: true })).toBeNull()
  })

  it('offers no site the group when the broker is given no way to tell a Web3site', () => {
    const ledger = new CodeGrantLedger({ now: () => 1000 })
    const use = createUseCapability({ ledger, standards: createOfficialRegistry(), now: () => 1000, canonical })
    expect(use.plan(SITE, [FETCH]).codes[0]).toEqual({ code: FETCH, known: false, groups: [], declined: false })
  })

  it('leaves the other codes of an ordinary website as they are, and an integration of its site does not need the site to be registered', () => {
    const { use, ledger } = build(new Set())
    expect(use.plan(WEBSITE, ['ETH_NET_0_1']).codes[0]).toMatchObject({ known: true })
    const group = { id: 'read', words: 'Read web pages as text', risk: 5, section: 'read' as const, alreadyGranted: false }
    use.grantPrincipal(INTEGRATION, { ...use.plan(SITE, [FETCH]), codes: [{ code: FETCH, known: true, declined: false, groups: [group] }] }, allowRead, { askedAtInstall: true })
    expect(ledger.has(INTEGRATION, FETCH, 'read')).toBe(true)
    use.authorizePrincipal(INTEGRATION, FETCH, 'fetchText', ARGS).release()
  })

  it('is not offered to an extension, whose plan reads the code as one this browser does not support', () => {
    const { use } = build()
    expect(use.plan(EXTENSION, [FETCH]).codes[0]).toEqual({ code: FETCH, known: false, groups: [], declined: false })
  })

  it('grants an extension nothing when its answer names the group, and refuses its call even when the ledger holds the group', () => {
    const { use, ledger } = build()
    use.grant(EXTENSION, use.plan(EXTENSION, [FETCH]), allowRead)
    expect(ledger.has(EXTENSION, FETCH, 'read')).toBe(false)
    ledger.grant(EXTENSION, FETCH, ['read'], { duration: 'remembered' })
    expect(() => use.authorize(EXTENSION, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    expect(use.handleFor(EXTENSION, FETCH, { provided: true })).toBeNull()
  })

  it('is granted to an integration as before, which gets its handle and may call fetchText', () => {
    const { use, ledger } = build()
    const group = { id: 'read', words: 'Read web pages as text', risk: 5, section: 'read' as const, alreadyGranted: false }
    use.grantPrincipal(INTEGRATION, { ...use.plan(SITE, [FETCH]), codes: [{ code: FETCH, known: true, declined: false, groups: [group] }] }, allowRead, { askedAtInstall: true })
    expect(ledger.has(INTEGRATION, FETCH, 'read')).toBe(true)
    expect(use.handleForPrincipal(INTEGRATION, FETCH, { provided: true })?.functions).toEqual(['fetchText'])
    const call = use.authorizePrincipal(INTEGRATION, FETCH, 'fetchText', ARGS)
    expect(call.caller).toBe(INTEGRATION)
    call.release()
  })

  it('holds a site and its integration apart: the site\'s grant gives the integration nothing, and the integration\'s gives the site nothing', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [FETCH]), allowRead)
    expect(ledger.has(INTEGRATION, FETCH, 'read')).toBe(false)
    expect(() => use.authorizePrincipal(INTEGRATION, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    ledger.grant(INTEGRATION, FETCH, ['read'], { duration: 'remembered' })
    use.revoke(SITE, FETCH, 'read')
    expect(() => use.authorize(SITE, FETCH, 'fetchText', ARGS)).toThrowError(/not granted/)
    expect(use.authorizePrincipal(INTEGRATION, FETCH, 'fetchText', ARGS).caller).toBe(INTEGRATION)
  })
})
