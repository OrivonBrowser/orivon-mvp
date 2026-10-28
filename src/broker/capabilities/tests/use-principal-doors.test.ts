import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { keyedModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { fail } from '../../errors.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const INTEGRATION = integrationPrincipal(SITE, 'node') ?? ''

/** The broker's own `canonical`, which refuses the principal of an integration as it refuses any string that is not an origin. */
function canonical (origin: string): string {
  if (origin.includes('#') || origin.startsWith('integration:') || origin.startsWith('internal:')) throw fail('internal', 'not an origin')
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
    expect(ledger.isDeclined(INTEGRATION, 'XMR_0_1')).toBe(true)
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

  it.each([SITE, 'internal:browser', 'internal:verifier', 'integration:not-an-origin#x', '', 'chrome-extension://abc'])('throws internal for %j, in both doors', (principal) => {
    const { use } = build()
    const plan = use.plan(SITE, [NET])
    expect(() => { use.grantPrincipal(principal, plan, allowRead) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { use.forgetPrincipal(principal) }).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('leaves the door for a site closed to an integration: grant still refuses the principal of one', () => {
    const { use } = build()
    expect(() => { use.grant(INTEGRATION, use.plan(SITE, [NET]), allowRead) }).toThrow(expect.objectContaining({ code: 'internal' }))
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
    const offenders = files.filter((file) => /\b(?:grantPrincipal|forgetPrincipal|forgetCodeEverywhere|handleForPrincipal|authorizePrincipal)\b/.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})
