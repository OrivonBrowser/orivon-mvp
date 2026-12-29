import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { keyedModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { USE_LIMITS } from '../../../contracts/index.js'
import { fail } from '../../errors.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { NO_DAILY_LIMIT, budgetOfGrant } from '../../grants/code-grant-storage.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

// test:changed reads src/broker/transport/

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const INTEGRATION = integrationPrincipal(SITE, 'node') ?? ''

/** The broker's own `canonical`, which refuses the principal of an integration or an extension as it refuses any string that is not an origin. */
function canonical (origin: string): string {
  if (origin.includes('#') || origin.startsWith('integration:') || origin.startsWith('internal:') || origin.startsWith('chrome-extension:')) throw fail('internal', 'not an origin')
  return origin
}

function build () {
  const ledger = new CodeGrantLedger({ now: () => 1000 })
  const registry = createStandardRegistry([moduleJson() as StandardModule, keyedModuleJson() as StandardModule])
  return { ledger, use: createUseCapability({ ledger, standards: registry, now: () => 1000, canonical }) }
}

const allowRead: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] }

describe('the doors that take the principal of an integration', () => {
  it('grants an integration the groups the person left on, marked as asked at install', () => {
    const { use, ledger } = build()
    const plan = use.plan(SITE, [NET])
    use.grantPrincipal(INTEGRATION, plan, allowRead, { askedAtInstall: true })
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(true)
    expect(ledger.has(INTEGRATION, NET, 'broadcast')).toBe(false)
    expect(ledger.granted(INTEGRATION)).toMatchObject([{ code: NET, group: 'read', duration: 'remembered', askedAtInstall: true }])
  })

  it('keeps what an integration holds apart from its site', () => {
    const { use, ledger } = build()
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), allowRead)
    expect(ledger.has(SITE, NET, 'read')).toBe(false)
    expect(use.granted(SITE)).toEqual([])
  })

  it('records only groups the plan offered and a page may use, as grant does', () => {
    const { use, ledger } = build()
    const plan = use.plan(SITE, [NET], ['read'])
    use.grantPrincipal(INTEGRATION, plan, { decision: 'remembered', groups: [{ code: NET, groups: ['read', 'broadcast'] }, { code: 'XMR_0_1', groups: ['read'] }] })
    expect(ledger.granted(INTEGRATION).map((row) => `${row.code}.${row.group}`)).toEqual([`${NET}.read`])
  })

  it('declines a code nothing defines instead of storing it, and a Not now declines what was asked', () => {
    const { use, ledger } = build()
    use.grantPrincipal(INTEGRATION, use.plan(SITE, ['XMR_0_1']), { decision: 'remembered', groups: [{ code: 'XMR_0_1', groups: ['read'] }] })
    expect(ledger.granted(INTEGRATION)).toEqual([])
    expect(ledger.isDeclinedWhileUndefined(INTEGRATION, 'XMR_0_1'), 'declined only while nothing defines it').toBe(true)
    expect(ledger.isDeclined(INTEGRATION, 'XMR_0_1')).toBe(false)
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), { decision: 'not-now', groups: [] })
    expect(ledger.isDeclined(INTEGRATION, NET)).toBe(true)
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(false)
  })

  it('forgets everything held for the integration and nothing of its site', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allowRead)
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), allowRead)
    use.forgetPrincipal(INTEGRATION)
    expect(ledger.granted(INTEGRATION)).toEqual([])
    expect(ledger.has(SITE, NET, 'read')).toBe(true)
  })

  it('puts back a group that revokePrincipal took, also of a code nothing defines now, as a remembered grant asked at install, and no other row', () => {
    const { use, ledger } = build()
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read', 'broadcast'] }] })
    expect(use.revokePrincipal(INTEGRATION, NET, 'read')).toBe(true)
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(false)
    use.restorePrincipal(INTEGRATION, NET, ['read'], {})
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(true)
    expect(ledger.get(INTEGRATION, NET, 'read')).toMatchObject({ duration: 'remembered', askedAtInstall: true })
    // A code the registry holds no definition of cannot be granted through the plan, and can be put back.
    expect(ledger.has(INTEGRATION, 'XMR_0_1', 'read')).toBe(false)
    use.restorePrincipal(INTEGRATION, 'XMR_0_1', ['read'], {})
    expect(ledger.has(INTEGRATION, 'XMR_0_1', 'read')).toBe(true)
    expect(ledger.has(SITE, NET, 'read')).toBe(false)
  })

  it('puts a group back with the daily budget the caller names, and one it names none for with the default of an integration, which is no limit and is not written', () => {
    const { use, ledger } = build()
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read', 'broadcast'] }] })
    expect(ledger.setDailyBudget(INTEGRATION, NET, 'read', 100)).toBe(true)
    const held = use.grantedPrincipal(INTEGRATION)
    expect(held.map((row) => `${row.group} ${String(row.dailyBudget)}`).sort()).toEqual(['broadcast undefined', 'read 100'])
    for (const group of ['read', 'broadcast']) expect(use.revokePrincipal(INTEGRATION, NET, group)).toBe(true)
    expect(use.grantedPrincipal(INTEGRATION)).toEqual([])
    use.restorePrincipal(INTEGRATION, NET, ['read', 'broadcast'], { read: 100 })
    expect(ledger.get(INTEGRATION, NET, 'read')?.dailyBudget).toBe(100)
    expect(ledger.get(INTEGRATION, NET, 'broadcast')?.dailyBudget).toBeUndefined()
    expect(budgetOfGrant(ledger.get(INTEGRATION, NET, 'broadcast') ?? { principal: INTEGRATION })).toBe(NO_DAILY_LIMIT)
    use.revokePrincipal(INTEGRATION, NET, 'read')
    use.restorePrincipal(INTEGRATION, NET, ['read'], { read: NO_DAILY_LIMIT })
    expect(ledger.get(INTEGRATION, NET, 'read')?.dailyBudget).toBe(NO_DAILY_LIMIT)
  })

  it('keeps the figure of a group the ledger holds again by then, whatever figure the caller names, and puts back nothing for a budget that is none', () => {
    const { use, ledger } = build()
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), allowRead)
    expect(ledger.setDailyBudget(INTEGRATION, NET, 'read', 10)).toBe(true)
    use.restorePrincipal(INTEGRATION, NET, ['read'], { read: 100 })
    expect(ledger.get(INTEGRATION, NET, 'read')?.dailyBudget).toBe(10)
    use.revokePrincipal(INTEGRATION, NET, 'read')
    expect(() => { use.restorePrincipal(INTEGRATION, NET, ['read'], { read: 0 }) }).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(false)
  })

  it('puts back only the groups the ledger does not hold, so a grant given this time between the passes stays this time, with its own figure', () => {
    const { use, ledger } = build()
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read', 'broadcast'] }] })
    for (const group of ['read', 'broadcast']) use.revokePrincipal(INTEGRATION, NET, group)
    ledger.grant(INTEGRATION, NET, ['read'], { duration: 'this-time', budgets: { read: 10 } })
    const given = ledger.get(INTEGRATION, NET, 'read')
    use.restorePrincipal(INTEGRATION, NET, ['read', 'broadcast'], { read: 100, broadcast: 7 })
    expect(ledger.get(INTEGRATION, NET, 'read')).toBe(given)
    expect(ledger.get(INTEGRATION, NET, 'read')).toMatchObject({ duration: 'this-time', askedAtInstall: false, dailyBudget: 10 })
    expect(ledger.get(INTEGRATION, NET, 'broadcast')).toMatchObject({ duration: 'remembered', askedAtInstall: true, dailyBudget: 7 })
  })

  it('ends the grants of an integration given only this time at the end of its visit, and not its site\'s or the remembered ones', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), { decision: 'this-time', groups: [{ code: NET, groups: ['read'] }] })
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), { decision: 'this-time', groups: [{ code: NET, groups: ['read'] }] })
    use.endIntegrationVisit(INTEGRATION)
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(false)
    expect(ledger.has(SITE, NET, 'read')).toBe(true)
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), allowRead)
    use.endIntegrationVisit(INTEGRATION)
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(true)
  })

  it('lists the integrations that hold a row now, remembered or this time, and no site, extension or integration that holds none', () => {
    const { use } = build()
    const other = integrationPrincipal('https://other.eth', 'node') ?? ''
    const idle = integrationPrincipal(SITE, 'idle') ?? ''
    use.grant(SITE, use.plan(SITE, [NET]), allowRead)
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), allowRead)
    use.grantPrincipal(other, use.plan(SITE, [NET]), { decision: 'this-time', groups: [{ code: NET, groups: ['read'] }] })
    use.grantPrincipal(idle, use.plan(SITE, [NET]), { decision: 'not-now', groups: [] })
    expect([...use.integrationPrincipals()].sort()).toEqual([INTEGRATION, other].sort())
    use.forgetPrincipal(INTEGRATION)
    expect(use.integrationPrincipals()).toEqual([other])
  })

  it('reads the rows an integration holds with the budget each carries, and never a site\'s', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [NET]), allowRead)
    expect(use.grantedPrincipal(INTEGRATION)).toEqual([])
    use.grantPrincipal(INTEGRATION, use.plan(SITE, [NET]), allowRead)
    use.setDailyBudget(INTEGRATION, NET, 'read', 700)
    expect(use.grantedPrincipal(INTEGRATION)).toEqual(ledger.granted(INTEGRATION))
    expect(use.grantedPrincipal(INTEGRATION)).toMatchObject([{ code: NET, group: 'read', dailyBudget: 700 }])
  })

  it.each([SITE, 'internal:browser', 'internal:verifier', 'internal:passwords', 'internal:wallet', 'internal:payments', 'internal:ethfs', 'integration:not-an-origin#x', '', 'chrome-extension://abc'])('throws internal for %j, in every door', (principal) => {
    const { use } = build()
    const plan = use.plan(SITE, [NET])
    expect(() => { use.grantPrincipal(principal, plan, allowRead) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { use.restorePrincipal(principal, NET, ['read'], {}) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { use.grantedPrincipal(principal) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { use.forgetPrincipal(principal) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { use.endIntegrationVisit(principal) }).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('leaves the door for a site closed to an integration: grant still refuses the principal of one', () => {
    const { use } = build()
    expect(() => { use.grant(INTEGRATION, use.plan(SITE, [NET]), allowRead) }).toThrow(expect.objectContaining({ code: 'internal' }))
  })
})

describe('the principal of an extension', () => {
  const EXTENSION = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop') ?? ''

  it('is held by the ordinary doors, which the broker\'s canonical origin would refuse for any other string', () => {
    const { use, ledger } = build()
    const plan = use.plan(EXTENSION, [NET])
    expect(plan.origin).toBe(EXTENSION)
    use.grant(EXTENSION, plan, allowRead, { askedAtInstall: true })
    expect(ledger.granted(EXTENSION)).toMatchObject([{ principal: EXTENSION, code: NET, group: 'read', askedAtInstall: true }])
    expect(use.handleFor(EXTENSION, NET, { provided: true })).toEqual({ code: NET, functions: expect.arrayContaining(['getBlockHeight']) })
    const call = use.authorize(EXTENSION, NET, 'getBlockHeight', [])
    expect(call.caller).toBe(EXTENSION)
    call.release()
    expect(() => use.authorize(EXTENSION, NET, 'broadcastTransaction', [new Uint8Array(1)])).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  it('refuses an id that is not an extension\'s, as it refuses any string that is not an origin', () => {
    const { use } = build()
    for (const text of ['chrome-extension://abc', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/', 'chrome-extension://ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP']) {
      expect(() => use.plan(text, [NET])).toThrow(expect.objectContaining({ code: 'internal' }))
    }
  })

  it('keeps what it holds apart from every site and integration', () => {
    const { use, ledger } = build()
    use.grant(EXTENSION, use.plan(EXTENSION, [NET]), allowRead)
    expect(ledger.has(SITE, NET, 'read')).toBe(false)
    expect(ledger.has(INTEGRATION, NET, 'read')).toBe(false)
    expect(use.handleFor(SITE, NET, { provided: true })).toBeNull()
  })

  it('is forgotten through the door main uses, which still refuses a site and an internal principal', () => {
    const { use, ledger } = build()
    use.grant(EXTENSION, use.plan(EXTENSION, [NET]), allowRead)
    use.forgetPrincipal(EXTENSION)
    expect(ledger.granted(EXTENSION)).toEqual([])
    expect(() => { use.forgetPrincipal(SITE) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { use.forgetPrincipal('internal:browser') }).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('has no integration door: grantPrincipal, handleForPrincipal and authorizePrincipal refuse it', () => {
    const { use } = build()
    expect(() => { use.grantPrincipal(EXTENSION, use.plan(EXTENSION, [NET]), allowRead) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => use.handleForPrincipal(EXTENSION, NET, { provided: true })).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => use.authorizePrincipal(EXTENSION, NET, 'getBlockHeight', [])).toThrow(expect.objectContaining({ code: 'internal' }))
  })
})

describe('the doors that read and authorize as an integration', () => {
  const granted = (): ReturnType<typeof build> => {
    const built = build()
    built.use.grantPrincipal(INTEGRATION, built.use.plan(SITE, [NET]), allowRead)
    return built
  }

  it('builds a handle from what the integration was granted, and from nothing of its site', () => {
    const { use } = granted()
    expect(use.handleForPrincipal(INTEGRATION, NET, { provided: true })).toEqual({ code: NET, functions: expect.arrayContaining(['getBlockHeight']) })
    expect(use.handleForPrincipal(INTEGRATION, NET, { provided: false })).toBeNull()
    expect(use.handleForPrincipal(integrationPrincipal(SITE, 'other') ?? '', NET, { provided: true })).toBeNull()
    expect(use.handleFor(SITE, NET, { provided: true })).toBeNull()
  })

  it('lets a granted call through with the function\'s own deadline, and answers denied for a group never granted, declined or revoked', () => {
    const { use, ledger } = granted()
    const call = use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [])
    expect(call).toMatchObject({ caller: INTEGRATION, code: NET, fn: 'getBlockHeight' })
    expect(call.deadlineAt).toBeGreaterThan(1000)
    expect(call.stillGranted()).toBe(true)
    call.release()
    expect(() => use.authorizePrincipal(INTEGRATION, NET, 'broadcastTransaction', [new Uint8Array(1)])).toThrow(expect.objectContaining({ code: 'denied' }))
    expect(() => use.authorizePrincipal(integrationPrincipal(SITE, 'other') ?? '', NET, 'getBlockHeight', [])).toThrow(expect.objectContaining({ code: 'denied' }))
    const open = use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [])
    ledger.revoke(INTEGRATION, NET, 'read')
    expect(open.stillGranted()).toBe(false)
    expect(open.signal.aborted).toBe(true)
    open.release()
    expect(() => use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [])).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  it('keeps the slots of a chain apart: one site\'s flood through an integration leaves another site\'s calls their own', () => {
    const { use } = granted()
    const flood = Array.from({ length: USE_LIMITS.inFlightPerCode }, () => use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [], 'https://a.example'))
    expect(() => use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [], 'https://a.example')).toThrow(expect.objectContaining({ code: 'limit' }))
    const other = use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [], 'https://b.example')
    const own = use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [])
    other.release()
    own.release()
    for (const held of flood) held.release()
    use.authorizePrincipal(INTEGRATION, NET, 'getBlockHeight', [], 'https://a.example').release()
  })

  it.each([SITE, 'internal:browser', 'internal:verifier', 'internal:passwords', 'internal:wallet', 'internal:payments', 'internal:ethfs', 'integration:not-an-origin#x', '', 'chrome-extension://abc'])('throws internal for %j', (principal) => {
    const { use } = build()
    expect(() => use.handleForPrincipal(principal, NET, { provided: true })).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => use.authorizePrincipal(principal, NET, 'getBlockHeight', [])).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('leaves the doors for a site closed to an integration', () => {
    const { use } = granted()
    expect(() => use.handleFor(INTEGRATION, NET, { provided: true })).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => use.authorize(INTEGRATION, NET, 'getBlockHeight', [])).toThrow(expect.objectContaining({ code: 'internal' }))
  })
})

describe('who may open them', () => {
  /** Every source file under `dir`, tests excluded. */
  function sources (dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return name === 'tests' ? [] : sources(path)
      return name.endsWith('.ts') ? [path] : []
    })
  }

  it('is no file under the transport: a page, a worker or a frame cannot reach a door', () => {
    const transport = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'transport')
    const files = sources(transport)
    expect(files.length).toBeGreaterThan(5)
    const offenders = files.filter((file) => /\b(?:grantPrincipal|forgetPrincipal|revokePrincipal|restorePrincipal|grantedPrincipal|endIntegrationVisit|forgetCodeEverywhere|holders|integrationPrincipals|handleForPrincipal|authorizePrincipal)\b/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})
