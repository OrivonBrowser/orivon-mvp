// Puts the browser's own providers into the standards of the process, puts the person's registry in charge of their
// order, and makes `orivon.trust.websiteScore` one of their callers. Called once, from the main process, after the Web3
// Score lookup exists.

import type { WebsiteScore } from '../../contracts/index.js'
import { topLevel } from '../../standards/call-context.js'
import type { PageScoreLookup } from '../browsing/page-score-lookup.js'
import { ENS_ID } from '../integrations/builtins/name-resolution.js'
import { HELIOS_ID, IPFS_NODE_ID, SWARM_NODE_ID } from '../integrations/builtins/network-nodes.js'
import { publishWebsiteScore, type SubsystemContext } from '../registry.js'
import { rateBuiltins } from './builtin-providers/builtin-connection.js'
import type { BuiltinEnvironment, BuiltinVerifier } from './builtin-providers/environment.js'
import { createCryptoAccessProvider } from './builtin-providers/crypto-access.js'
import { ETH_NET_PROVIDER_ID, createEthNetProvider } from './builtin-providers/eth-net.js'
import { IPFS_PROVIDER_ID, createIpfsProvider } from './builtin-providers/ipfs.js'
import { ENS_PROVIDER_ID, createEnsNamesProvider } from './builtin-providers/names.js'
import { SWARM_PROVIDER_ID, createSwarmProvider } from './builtin-providers/swarm.js'
import { createWeb3ScoreProvider } from './builtin-providers/web3-score.js'
import { createRegistryProviders } from './registry-providers.js'

export interface InstallStandardsInputs {
  readonly websiteScore: PageScoreLookup
  readonly verifier: BuiltinVerifier
  readonly now?: () => number
}

const SCORE_CODE = 'WEB3_SCORE_0_1'
const NO_SCORE: WebsiteScore = { provider: null, level: null }

/** The codes of the cryptocurrencies with a row that is on, in the registry as it is now. */
function cryptoCodesOn (ctx: SubsystemContext): readonly string[] {
  const rows = ctx.integrations?.entries() ?? []
  return [...new Set(rows.filter((row) => row.type === 'crypto' && row.state === 'on').map((row) => row.key))].sort()
}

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
  standards.providers.add(createCryptoAccessProvider(() => cryptoCodesOn(ctx)), { core: true })
  rateBuiltins(standards.connectionLevels)

  // A node or the ENS resolver answers while its row in the registry is on, and in the place the person gave it. The Web3 Score rows are not bound here: the one provider above answers through the lookup, which asks every score row that is on, and it answers after the rows.
  if (ctx.integrations !== undefined) {
    const table = createRegistryProviders({ integrations: ctx.integrations, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
    table.bind(HELIOS_ID, ETH_NET_PROVIDER_ID)
    table.bind(ENS_ID, ENS_PROVIDER_ID)
    table.bind(IPFS_NODE_ID, IPFS_PROVIDER_ID)
    table.bind(SWARM_NODE_ID, SWARM_PROVIDER_ID)
    standards.providers.govern(table)
  }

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
