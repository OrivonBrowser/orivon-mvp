import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { PageScoreLookup } from '../../browsing/page-score-lookup.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import { createWeb3ScoreProvider } from '../builtin-providers/web3-score.js'
import { connectionLine, createConnectionLevels } from '../connection-levels.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }
const registry = createStandardRegistry(OFFICIAL_MODULES)

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('WEB3_SCORE_0_1 over the chosen score provider', () => {
  const lookup = (answer: Awaited<ReturnType<PageScoreLookup['websiteScore']>>): PageScoreLookup & { calls: Array<[string, string]> } => {
    const calls: Array<[string, string]> = []
    return { calls, websiteScore: async (caller, address) => { calls.push([caller, address]); return answer } }
  }

  it('asks the lookup as the caller the router served, so each site keeps its own caches and limits', async () => {
    const asked = lookup({ provider: 'Web3 Score', level: 3 })
    const value = await createWeb3ScoreProvider(asked, env).call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy'], ctx)
    expect(value).toEqual({ provider: 'Web3 Score', level: 3 })
    expect(asked.calls).toEqual([[SITE, 'ipfs://bafy']])
    expect(registry.checkResult('WEB3_SCORE_0_1', 'websiteScore', value).ok).toBe(true)
  })

  it('asks as the site an integration came from, so the lookup follows that site\'s route', async () => {
    const asked = lookup({ provider: 'Web3 Score', level: 3 })
    const integration = { ...ctx }
    const integrationEnv: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === integration ? { caller: `integration:${SITE}#score` } : undefined, routedApp: () => false }
    await createWeb3ScoreProvider(asked, integrationEnv).call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy'], integration)
    expect(asked.calls).toEqual([[SITE, 'ipfs://bafy']])
  })

  it('asks as one caller for a site and for every integration it offered, and as another for another site, so installing integrations multiplies neither a site\'s share of the lookups nor its caches', async () => {
    const asked = lookup({ provider: 'Web3 Score', level: 3 })
    const callers = new Map<ProviderContext, string>()
    const call = async (principal: string): Promise<void> => {
      const context: ProviderContext = { ...ctx }
      callers.set(context, principal)
      const sharedEnv: BuiltinEnvironment = { now: () => NOW, partiesOf: (each) => callers.has(each) ? { caller: callers.get(each) as string } : undefined, routedApp: () => false }
      await createWeb3ScoreProvider(asked, sharedEnv).call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy'], context)
    }
    await call(SITE)
    await call(`integration:${SITE}#score`)
    await call(`integration:${SITE}#another`)
    await call('integration:https://other.example#score')
    expect(asked.calls.map(([caller]) => caller)).toEqual([SITE, SITE, SITE, 'https://other.example'])
  })

  it('keeps the provider name within what the module allows', async () => {
    const value = await createWeb3ScoreProvider(lookup({ provider: 'p'.repeat(500), level: null }), env).call('WEB3_SCORE_0_1', 'websiteScore', ['x'], ctx) as { provider: string }
    expect(value.provider).toHaveLength(200)
  })

  it('lets the lookup\'s own refusal through and refuses a context the router did not hand out', async () => {
    const limited: PageScoreLookup = { websiteScore: async () => { throw Object.assign(new Error('slow down'), { code: 'limit' }) } }
    expect(await failure(createWeb3ScoreProvider(limited, env).call('WEB3_SCORE_0_1', 'websiteScore', ['x'], ctx))).toBe('limit')
    expect(await failure(createWeb3ScoreProvider(lookup({ provider: null, level: null }), env).call('WEB3_SCORE_0_1', 'websiteScore', ['x'], { ...ctx }))).toBe('unavailable')
  })
})

describe('the connection levels Orivon gives what it ships', () => {
  it('rates no provider of this build: what the browser ships as an integration is rated by the Web3 Score provider, never by itself', () => {
    const levels = createConnectionLevels()
    const rows = describeBuiltins({ modules: OFFICIAL_MODULES })
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(levels.levelOf(row.provider ?? row.id), row.id).toBe('not rated')
    expect(levels.levelOf('builtin-gnosis')).toBe('not rated')
  })

  it('says it as the person reads it, and says "not rated" for a provider nobody rated', () => {
    const levels = createConnectionLevels()
    expect(connectionLine({ level: 2, by: 'Orivon' })).toBe('Integration L2 · Orivon')
    expect(connectionLine(levels.levelOf('someone-else'))).toBe('Integration not rated')
  })
})
