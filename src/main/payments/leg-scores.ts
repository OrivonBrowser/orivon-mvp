// The Web3 Score of each leg of a payment route: the contracts the leg's signatures are for, asked of the person's providers
// through the operation lookup a confirmation uses. A leg with no contract this build can name stays "not rated", and so
// does the route that holds it. See README.md's Design notes for what a leg's contract is and whose word it is.
import { readDirectAsset } from '../../payments/assets.js'
import { MAX_LEGS, MAX_ROUTES } from '../../payments/compose.js'
import { readSwapPair } from '../../payments/facilitators/uniswap-swap.js'
import { sameAsset } from '../../payments/types.js'
import type { Leg, LegScore, Route } from '../../payments/types.js'
import { rateRoute, weakestLeg } from '../../payments/weakest-leg.js'
import type { OperationMix } from '../../trust/operation-mix.js'
import { NOT_RATED } from '../../trust/operation-mix.js'
import { caip10For } from '../../trust/operation-subject.js'
import type { OperationTarget } from '../../trust/operation-subject.js'
import { isScoreLevel } from '../../trust/website-level.js'
import { PERMIT2 } from '../../wallet/eth/eth-known.js'
import type { OperationScoreLookup } from '../browsing/operation-score.js'

/** The most contracts one call asks the providers about: what a composed ask can hold, so a quoter cannot widen the lookups. */
export const MAX_LOOKUPS = MAX_ROUTES * MAX_LEGS

export interface LegSubject {
  /** The CAIP-10 account the providers file the contract's rating under. */
  readonly id: string
  readonly target: OperationTarget
}

/**
 * The contract a leg's signature is for, or undefined when this build has no subject for it. The chain is the one of the asset the
 * person spends, and the contract is the one the leg's quote names. Only an Ethereum asset has a subject: a Bitcoin or Lightning leg is
 * never rated, whatever its target says, and a coin sent to an address calls no contract.
 */
export function legSubject (leg: Pick<Leg, 'from' | 'to' | 'target'>): LegSubject | undefined {
  const spent = readDirectAsset(leg.from)
  if (leg.target === undefined || spent === undefined || spent.kind === 'bitcoin') return undefined
  // A leg that changes assets is never rated by the token it spends: its signature does call that token, but only to hand it to a facilitator nobody judged.
  if (spent.kind === 'token' && leg.target.toLowerCase() === spent.token.contract.toLowerCase() && !sameAsset(leg.from, leg.to)) return undefined
  return subjectOf({ chainId: spent.chainId, address: leg.target })
}

function subjectOf (target: OperationTarget): LegSubject | undefined {
  const id = caip10For(target)
  return id === undefined ? undefined : { id, target }
}

/**
 * Every contract the signatures of a leg are for: the one its quote names and, for a token swapped through the Uniswap router, Permit2, whose
 * allowance to the router the leg also signs and which outlives the swap. The leg is rated by the weakest of them.
 */
export function legSubjects (leg: Pick<Leg, 'from' | 'to' | 'target'>): readonly LegSubject[] {
  const quoted = legSubject(leg)
  if (quoted === undefined) return []
  const pair = readSwapPair(leg.from, leg.to)
  const permit2 = pair?.input.kind === 'token' && leg.target?.toLowerCase() === pair.deployment.router.toLowerCase() ? subjectOf({ chainId: quoted.target.chainId, address: PERMIT2 }) : undefined
  return permit2 === undefined ? [quoted] : [quoted, permit2]
}

export interface LegScoresDeps {
  readonly scoreOf: OperationScoreLookup['scoreOf']
}

export interface LegScores {
  /**
   * The routes with every leg's score set from what the providers say of its contract, and each route's own score set to its weakest
   * leg's. A score a leg came with is dropped. `origin` is the site that is paid, so a routed site's lookups leave through its route.
   * Never throws and never waits past the lookup's own limit: what no provider answered reads "not rated".
   */
  readonly rate: (routes: readonly Route[], origin: string) => Promise<readonly Route[]>
}

const levelOf = (mix: OperationMix): LegScore => mix.shown !== null && isScoreLevel(mix.shown.level) ? mix.shown.level : 'not-rated'

export function createLegScores (deps: LegScoresDeps): LegScores {
  const ask = async (target: OperationTarget, origin: string): Promise<OperationMix> => {
    try {
      return await deps.scoreOf(target, origin)
    } catch {
      return NOT_RATED
    }
  }
  return {
    async rate (routes, origin) {
      const subjects = new Map<string, OperationTarget>()
      for (const route of routes) {
        for (const leg of route.legs) {
          for (const subject of legSubjects(leg)) {
            if (subjects.has(subject.id) || subjects.size < MAX_LOOKUPS) subjects.set(subject.id, subject.target)
          }
        }
      }
      const levels = new Map<string, LegScore>()
      await Promise.all([...subjects].map(async ([id, target]) => { levels.set(id, levelOf(await ask(target, origin))) }))
      return routes.map((route) => rateRoute(route, (leg) => weakestLeg(legSubjects(leg).map((subject) => ({ score: levels.get(subject.id) ?? 'not-rated' })))))
    }
  }
}
