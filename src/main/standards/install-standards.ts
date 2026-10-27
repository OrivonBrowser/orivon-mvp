// Puts the browser's own providers into the standards of the process and makes `orivon.trust.websiteScore` one of their
// callers. Called once, from the main process, after the Web3 Score lookup exists.

import type { WebsiteScore } from '../../contracts/index.js'
import { topLevel } from '../../standards/call-context.js'
import type { PageScoreLookup } from '../browsing/page-score-lookup.js'
import { publishWebsiteScore, type SubsystemContext } from '../registry.js'
import { rateBuiltins } from './builtin-providers/builtin-connection.js'
import type { BuiltinEnvironment, BuiltinVerifier } from './builtin-providers/environment.js'
import { createCryptoAccessProvider } from './builtin-providers/crypto-access.js'
import { createEthNetProvider } from './builtin-providers/eth-net.js'
import { createIpfsProvider } from './builtin-providers/ipfs.js'
import { createEnsNamesProvider } from './builtin-providers/names.js'
import { createSwarmProvider } from './builtin-providers/swarm.js'
import { createWeb3ScoreProvider } from './builtin-providers/web3-score.js'

export interface InstallStandardsInputs {
  readonly websiteScore: PageScoreLookup
  readonly verifier: BuiltinVerifier
  readonly now?: () => number
}

const SCORE_CODE = 'WEB3_SCORE_0_1'
const NO_SCORE: WebsiteScore = { provider: null, level: null }

/** Adds the providers the browser ships, rates them, and publishes `ctx.websiteScore` as a call of `WEB3_SCORE_0_1`. Throws when the standards have not started. */
export function installStandards (ctx: SubsystemContext, { websiteScore, verifier, now = Date.now }: InstallStandardsInputs): void {
  const standards = ctx.standards
  if (standards === undefined) throw new Error('the standards have not started')
  // Read at each call: the routes may be published after the standards.
  const env: BuiltinEnvironment = {
    now,
    partiesOf: (context) => standards.router.partiesOf(context),
    routedApp: (origin) => ctx.routes?.hub.isApp(origin) === true && ctx.routes.hub.isRouted(origin)
  }
  for (const provider of [createWeb3ScoreProvider(websiteScore, env), createEthNetProvider(verifier, env), createEnsNamesProvider(verifier, env), createIpfsProvider(verifier, env), createSwarmProvider(verifier, env)]) {
    standards.providers.add(provider)
  }
  // The code of the cryptocurrencies this browser supports is answered by the browser and by no provider an integration adds.
  standards.providers.add(createCryptoAccessProvider(), { core: true })
  rateBuiltins(standards.connectionLevels)

  // The grant is the broker's check (`trust.score`); this is the same path a page's `use` reaches, so a score is one answer however it is asked.
  publishWebsiteScore(ctx, async (origin, address) => {
    const deadlineMs = standards.view.lookup(SCORE_CODE)?.functions['websiteScore']?.deadlineMs ?? 60_000
    try {
      const answer = await standards.useRouter.call({ ...topLevel(origin, now(), deadlineMs), code: SCORE_CODE, fn: 'websiteScore', args: [address] }, new AbortController().signal)
      return answer as WebsiteScore
    } catch (error) {
      // The call's contract rejects only `limit`: a score that could not be had is no level.
      if ((error as { code?: string }).code === 'limit') throw error
      return NO_SCORE
    }
  })
}
