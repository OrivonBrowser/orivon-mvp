// The person turns one group of a code on or off for an integration that holds it, from the integration's entry. A group is added by
// `grantPrincipal` for that group alone and taken away by `revokePrincipal`; neither touches another group's row, the budget a person set
// on it, or what the holder has used of a metered group today, which a forget and a grant again would drop.
import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { NO_DAILY_LIMIT } from '../../grants/code-grant-storage.js'
import { MeterLedger } from '../../grants/meter-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const OTHER = integrationPrincipal(SITE, 'other') ?? ''
const AGENT = integrationPrincipal(SITE, 'agent') ?? ''
const EXTENSION = extensionPrincipal('a'.repeat(32)) ?? ''
const CODE = 'TOKENS_0_1@tokens.eth'

/** The metered fixture with a second group that changes something, so a code has one group to leave on and one to turn on. */
function twoGroups (): StandardModule {
  const module = meteredModuleJson()
  module.groups.publish = { words: 'Publish a prompt', risk: 5, section: 'write', learns: 'the prompt', privacy: 'the prompt leaves this computer' }
  module.functions.publish = { group: 'publish', args: [], result: { kind: 'integer', min: 0, max: 10 }, deadlineMs: 5000, effect: 'network' }
  return module as StandardModule
}

function build () {
  const now = 1000
  const meter = new MeterLedger({ now: () => now })
  const ledger = new CodeGrantLedger({ now: () => now, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger, standards: createStandardRegistry([twoGroups()]), now: () => now, canonical: (origin) => origin, meter })
  return { use, ledger }
}

const allow = (groups: string[], budgets?: Record<string, number>): CodeGrantAnswer =>
  ({ decision: 'remembered', groups: [{ code: CODE, groups, ...(budgets === undefined ? {} : { budgets }) }] })

/** The integration holds `spend` under a budget the person set, and has used part of it today. */
function holding () {
  const built = build()
  built.use.grantPrincipal(AGENT, built.use.plan(SITE, [CODE]), allow(['spend'], { spend: 5000 }), { askedAtInstall: true })
  built.use.budgets.open(AGENT, CODE, 'spend').count(1200)
  return built
}

describe('turning a group on', () => {
  it('adds that group and leaves the other group\'s row, its budget and its use of today as they were', () => {
    const { use, ledger } = holding()
    const before = ledger.get(AGENT, CODE, 'spend')
    use.grantPrincipal(AGENT, use.plan(SITE, [CODE]), allow(['publish']), { askedAtInstall: true })
    expect(ledger.get(AGENT, CODE, 'spend')).toBe(before)
    expect(ledger.get(AGENT, CODE, 'publish')).toMatchObject({ duration: 'remembered', askedAtInstall: true })
    expect(use.budgets.holdings(AGENT)).toEqual([{ code: CODE, group: 'spend', unit: 'tokens', budget: 5000, used: 1200, refused: 0 }])
  })

  it('is on the integration\'s next call, with no restart: the handle built afterwards has the group\'s functions', () => {
    const { use } = holding()
    expect(use.handleForPrincipal(AGENT, CODE, { provided: true })?.functions).not.toContain('publish')
    expect(() => use.authorizePrincipal(AGENT, CODE, 'publish', [])).toThrow(expect.objectContaining({ code: 'denied' }))
    use.grantPrincipal(AGENT, use.plan(SITE, [CODE]), allow(['publish']), { askedAtInstall: true })
    expect(use.handleForPrincipal(AGENT, CODE, { provided: true })?.functions).toContain('publish')
    use.authorizePrincipal(AGENT, CODE, 'publish', []).release()
  })
})

describe('turning a group off', () => {
  it('removes that group alone: the other group keeps its row, its budget and its use of today', () => {
    const { use, ledger } = holding()
    use.grantPrincipal(AGENT, use.plan(SITE, [CODE]), allow(['publish']), { askedAtInstall: true })
    const kept = ledger.get(AGENT, CODE, 'spend')
    expect(use.revokePrincipal(AGENT, CODE, 'publish')).toBe(true)
    expect(ledger.has(AGENT, CODE, 'publish')).toBe(false)
    expect(ledger.get(AGENT, CODE, 'spend')).toBe(kept)
    expect(use.budgets.holdings(AGENT)).toEqual([{ code: CODE, group: 'spend', unit: 'tokens', budget: 5000, used: 1200, refused: 0 }])
  })

  it('is refused on the next call, and withdraws a call already running, while the other group is still answered', () => {
    const { use } = holding()
    use.grantPrincipal(AGENT, use.plan(SITE, [CODE]), allow(['publish']), { askedAtInstall: true })
    const running = use.authorizePrincipal(AGENT, CODE, 'publish', [])
    expect(running.stillGranted()).toBe(true)
    use.revokePrincipal(AGENT, CODE, 'publish')
    expect(running.stillGranted()).toBe(false)
    expect(running.signal.aborted).toBe(true)
    running.release()
    expect(() => use.authorizePrincipal(AGENT, CODE, 'publish', [])).toThrow(expect.objectContaining({ code: 'denied' }))
    expect(use.handleForPrincipal(AGENT, CODE, { provided: true })?.functions).not.toContain('publish')
    use.authorizePrincipal(AGENT, CODE, 'models', []).release()
  })

  it('is put back with the budget it held, so a limit the person set is not loosened by taking it for a moment, and with no limit only where it held none', () => {
    const { use } = holding()
    const held = use.grantedPrincipal(AGENT).find((row) => row.group === 'spend')?.dailyBudget
    expect(held).toBe(5000)
    expect(use.revokePrincipal(AGENT, CODE, 'spend')).toBe(true)
    use.restorePrincipal(AGENT, CODE, ['spend'], held === undefined ? {} : { spend: held })
    expect(use.budgets.holdings(AGENT).map((row) => row.budget)).toEqual([5000])
    use.revokePrincipal(AGENT, CODE, 'spend')
    use.restorePrincipal(AGENT, CODE, ['spend'], {})
    expect(use.budgets.holdings(AGENT).map((row) => row.budget)).toEqual([NO_DAILY_LIMIT])
  })

  it('leaves another integration\'s grant of the same group and its site\'s own', () => {
    const { use, ledger } = holding()
    use.grantPrincipal(OTHER, use.plan(SITE, [CODE]), allow(['publish']), { askedAtInstall: true })
    use.grant(SITE, use.plan(SITE, [CODE]), allow(['publish']))
    use.grantPrincipal(AGENT, use.plan(SITE, [CODE]), allow(['publish']), { askedAtInstall: true })
    use.revokePrincipal(AGENT, CODE, 'publish')
    expect(ledger.has(OTHER, CODE, 'publish')).toBe(true)
    expect(ledger.has(SITE, CODE, 'publish')).toBe(true)
  })

  it('answers false for a group the integration does not hold, and changes nothing', () => {
    const { use, ledger } = holding()
    const before = ledger.granted(AGENT)
    expect(use.revokePrincipal(AGENT, CODE, 'publish')).toBe(false)
    expect(use.revokePrincipal(OTHER, CODE, 'spend')).toBe(false)
    expect(ledger.granted(AGENT)).toEqual(before)
  })

  it.each([SITE, 'internal:browser', 'internal:wallet', 'integration:not-an-origin#x', '', EXTENSION])('throws internal for %j, a principal that is not an integration\'s', (principal) => {
    const { use, ledger } = holding()
    expect(() => use.revokePrincipal(principal, CODE, 'spend')).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.has(AGENT, CODE, 'spend')).toBe(true)
  })
})

describe('what a forget and a grant again would have dropped', () => {
  it('is the budget the person set and the use of today, which is why a group is changed by the two doors above', () => {
    const { use } = holding()
    use.forgetPrincipal(AGENT)
    use.grantPrincipal(AGENT, use.plan(SITE, [CODE]), allow(['spend']), { askedAtInstall: true })
    expect(use.budgets.holdings(AGENT)).toEqual([{ code: CODE, group: 'spend', unit: 'tokens', budget: NO_DAILY_LIMIT, used: 0, refused: 0 }])
  })
})
