import { describe, expect, it } from 'vitest'
import { fail } from '../../errors.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const INTEGRATION = integrationPrincipal(SITE, 'agent') ?? ''
const EXTENSION = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop') ?? ''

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
