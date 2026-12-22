// The plan port over `plan/`: its sign-in records are sealed in the page's storage, its sign-in's answer returns to a listener of the package, and its output limit is kept here since the
// plan's route takes none.
import type { OrivonNet, OrivonSecrets } from '../../../contracts/index.js'
import { DEFAULT_OUTPUT_TOKENS } from '../../../standards/llm/model-types.js'
import { guardedFetch } from '../engine/guarded-fetch.js'
import type { EngineCall, EngineFinal, EngineItem, EngineRequest } from '../engine-port.js'
import { PLAN_ADDRESS, PLAN_MODELS, PLAN_NAME } from '../plan/plan-connection.js'
import { renewingFetch } from '../plan/plan-fetch.js'
import { createPlanFlow } from '../plan/plan-flow.js'
import { createHostIdentity } from '../plan/plan-host-id.js'
import { createOutputCut, cutUsage } from '../plan/plan-output.js'
import { createRedirectTab } from '../plan/plan-redirect.js'
import { createPlanSessions } from '../plan/plan-sessions.js'
import { OPENAI_ISSUER, SIGN_IN_WORDS } from '../plan/plan-sign-in.js'
import type { PlanTokens } from '../plan/plan-sign-in.js'
import { createPlanVault } from '../plan/plan-vault.js'
import { PLAN_WORDS } from '../plan/plan-words.js'
import type { PlanPort } from './plan-port.js'
import type { KeptText } from './storage.js'

export interface PlanAdapterDeps {
  readonly net: Pick<OrivonNet, 'listen'>
  readonly secrets: OrivonSecrets
  readonly kept: KeptText
  readonly fetch: EngineCall['fetch']
  readonly now: () => number
}

/** The name the sealed sign-in record of `id` is kept under. */
export const planName = (id: string): string => `plan:${id}`

/** The answer ended at the request's own output limit, as `length`, with `stop` ending the request upstream. */
export async function * limited (answer: AsyncGenerator<EngineItem, EngineFinal>, request: EngineRequest, stop: () => void): AsyncGenerator<EngineItem, EngineFinal> {
  const limit = request.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS
  const cut = createOutputCut(limit)
  try {
    for (;;) {
      const step = await answer.next()
      if (step.done === true) return step.value
      const kept = cut.admit(step.value)
      if (kept !== undefined) yield kept
      if (cut.reached) {
        stop()
        return { stopReason: 'length', usage: cutUsage(request, limit, cut.received) }
      }
    }
  } finally {
    await answer.return({ stopReason: 'cancelled', usage: { inputTokens: 0, outputTokens: 0 } }).catch(() => undefined)
  }
}

export function createPlan (deps: PlanAdapterDeps): PlanPort<PlanTokens> {
  const vault = createPlanVault(deps.secrets, {
    get: async (id) => deps.kept.get(planName(id)) ?? undefined,
    set: async (id, ciphertext) => { deps.kept.set(planName(id), ciphertext) },
    delete: async (id) => { deps.kept.remove(planName(id)) }
  })
  // The sign-in service is asked at its own origin alone.
  const fetch = guardedFetch(deps.fetch, OPENAI_ISSUER).fetch
  const sessions = createPlanSessions({ vault, fetch, now: deps.now })
  /** Where the address of the sign-in open now is told: one sign-in runs at a time. */
  let show: (url: string) => void = () => undefined
  const flow = createPlanFlow({ fetch, host: createHostIdentity(vault), tab: createRedirectTab({ net: deps.net, openPage: (url) => { show(url) } }), now: deps.now })

  return {
    name: PLAN_NAME,
    address: PLAN_ADDRESS,
    models: PLAN_MODELS,
    words: PLAN_WORDS,
    async signIn (clientId, shown, signal) {
      show = shown
      const result = await flow.signIn(clientId, signal)
      return result.ok ? { ok: true, tokens: result.tokens } : { ok: false, words: SIGN_IN_WORDS[result.failure] }
    },
    keep: async (id, tokens) => await sessions.keep(id, tokens),
    accessFor: async (id) => await sessions.accessFor(id),
    renewing: (id, base) => renewingFetch(base, async (rejected) => await sessions.renew(id, rejected)),
    limited,
    clientIdOf: async (id) => await sessions.clientIdOf(id),
    subjectOf: async (id) => await sessions.subjectOf(id),
    signInState: (id) => sessions.signInState(id),
    warm: async (ids) => { await sessions.warm(ids) },
    revoke: async (id) => await sessions.revoke(id),
    revokeTokens: async (tokens) => await sessions.revokeTokens(tokens),
    forget: (id) => {
      sessions.forget(id)
      void vault.remove(id).catch(() => undefined)
    }
  }
}
