import { describe, expect, it } from 'vitest'
import { fail } from '../../errors.js'
import { DEFAULT_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../grants/code-grant-storage.js'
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

describe('LLM_0_1 respond, a metered group every holder may be granted', () => {
  it('is offered to a site, with the group as the module words it', () => {
    const { use } = build()
    expect(use.plan(SITE, [MODEL]).codes[0]).toMatchObject({ code: MODEL, known: true, groups: [{ id: 'respond', words: 'Use your AI model', risk: 5, alreadyGranted: false }] })
  })

  it('is offered to an extension too', () => {
    const { use } = build()
    expect(use.plan(EXTENSION, [MODEL]).codes[0]).toMatchObject({ known: true, groups: [{ id: 'respond' }] })
  })

  it('grants a site the group with the default daily budget, gives it a handle, and lets it call both functions', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [MODEL]), allowRespond)
    expect(ledger.get(SITE, MODEL, 'respond')?.dailyBudget).toBe(DEFAULT_DAILY_BUDGET)
    expect(use.handleFor(SITE, MODEL, { provided: true })).toEqual({ code: MODEL, functions: ['models', 'respond'], streams: ['respond'] })
    use.authorize(SITE, MODEL, 'respond', [{ input: REQUEST }]).release()
    use.authorize(SITE, MODEL, 'models', []).release()
  })

  it('keeps the budget the person set for a site, and an integration that is granted it holds no figure and no limit', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [MODEL]), { decision: 'remembered', groups: [{ code: MODEL, groups: ['respond'], budgets: { respond: 50_000 } }] })
    expect(ledger.get(SITE, MODEL, 'respond')?.dailyBudget).toBe(50_000)
    const plan = use.plan(SITE, [MODEL])
    use.grantPrincipal(INTEGRATION, { ...plan, codes: [{ code: MODEL, known: true, declined: false, groups: [{ id: 'respond', words: 'Use your AI model', risk: 5, section: 'read', alreadyGranted: false }] }] }, allowRespond, { askedAtInstall: true })
    expect(ledger.get(INTEGRATION, MODEL, 'respond')).not.toHaveProperty('dailyBudget')
    expect(use.budgets.holdings(INTEGRATION)).toMatchObject([{ code: MODEL, group: 'respond', budget: NO_DAILY_LIMIT }])
    expect(use.handleForPrincipal(INTEGRATION, MODEL, { provided: true })).toEqual({ code: MODEL, functions: ['models', 'respond'], streams: ['respond'] })
  })

  it('meters respond in tokens by the usage its final value reports and bounds it by the request and the input it carries, and lists models without counting them', () => {
    const registry = createOfficialRegistry()
    expect(registry.meterOf(MODEL, 'respond')).toEqual({ unit: 'tokens', used: ['usage.inputTokens', 'usage.outputTokens'], bound: 'request.maxOutputTokens', boundDefault: 8192, input: { arg: 'request', perBlob: 50000 } })
    expect(registry.meterFor(MODEL, 'respond')).not.toBeNull()
    expect(registry.meterFor(MODEL, 'models')).toBeNull()
  })
})
