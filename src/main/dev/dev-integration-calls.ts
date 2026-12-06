// Test builds only: the calls an end-to-end run makes to prove what the channel of a page-hosted integration does. A routed call
// asks one installed integration through the standards router, as the browser would, with a depth, a deadline and a moment the
// asker leaves chosen by the run; a recording provider of WEB3_SCORE_0_1 stands where a nested call lands and tells what it was
// handed; and a stand-in for the install-time conformance, which runs a node's vectors through its channel, answers them.
// Gated like dev-integration-install.ts, which hands these in: an ordinary build carries none of it.
import { performance } from 'node:perf_hooks'
import type { Integration } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { ConformanceInvoke } from '../../standards/conformance.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { CallContext } from '../../standards/call-context.js'
import type { IntegrationChannel } from '../integration-host/channel.js'
import type { CallTracker } from '../standards/call-tracker.js'
import type { StandardRouter } from '../standards/standard-router.js'
import type { ProviderBook } from '../standards/standards-service.js'

export interface RoutedRequest {
  readonly code: string
  readonly fn: string
  readonly args: readonly unknown[]
  /** The integration to ask, and no other; absent, the providers in the person's order, as a site's call goes. */
  readonly provider?: Principal
  /** Asks as the wallet and the payments do: the answer comes back as `{ value, proven, block? }`, `'only'` passing over a provider that did not prove it. Absent, the plain value. */
  readonly proof?: 'with' | 'only'
  /** The depth of the call this one is made inside: 0 for a call that is the first of its chain. */
  readonly parentDepth?: number
  /** Whom the chain serves. */
  readonly onBehalfOf?: string
  /** Milliseconds the asker allows, which the function's own deadline can only shorten. */
  readonly timeoutMs?: number
  /** The asker leaves this many milliseconds after asking. */
  readonly leaveAfterMs?: number
}

export type Routed =
  | { readonly ok: true, readonly value: unknown, readonly ms: number }
  /** `message` is the text of the error the call ended with: the words a page that asked would be told. */
  | { readonly ok: false, readonly code: string, readonly message: string, readonly ms: number }

export interface ScoreCall {
  readonly fn: string
  readonly address: unknown
  readonly caller: string | undefined
  readonly onBehalfOf: string | undefined
  readonly depth: number
  readonly deadlineAt: number
  /** True once the browser withdrew the call. */
  aborted: boolean
}

export interface TrackedWait {
  readonly caller: string
  readonly onBehalfOf: string | undefined
  readonly code: string
}

export interface HostCallSeam {
  routed: (request: RoutedRequest) => Promise<Routed>
  /** The same call put to the channel of the host itself, below the router: the code is the one the integration reported. */
  viaChannel: (request: RoutedRequest) => Promise<Routed>
  /** `count` calls one after the other, through the router or straight to the host's channel; the milliseconds each took and the codes of those that failed. */
  roundTrips: (request: RoutedRequest, count: number, via?: 'router' | 'channel') => Promise<{ readonly durations: readonly number[], readonly failures: readonly string[] }>
  /** Puts a provider of WEB3_SCORE_0_1 that records what it is asked first in the order, or takes it out. */
  recordScores: (on: boolean) => void
  scoreCalls: () => readonly ScoreCall[]
  /** Who the router is waiting for now. */
  tracked: () => readonly TrackedWait[]
  /** Tells the host of `principal` the spaces the browser retired, or with `cleared` that it retired every one, as the sender does at a Delete and at a Clear; resolves with whether its handler received them. */
  forget: (principal: Principal, spaces: readonly string[], cleared?: true) => Promise<boolean>
}

const SCORE = 'WEB3_SCORE_0_1'
const RECORDER = 'dev-score-recorder'
/** The address a recorded score call never answers, so a run can hold a nested call open. */
export const SLOW_ADDRESS = 'slow.example'
const ASKER = 'https://asker.test'
/** What the router takes off a nested call's deadline. */
const HOP_MS = 250
const DEFAULT_TIMEOUT_MS = 10_000

export function createHostCallSeam (deps: {
  readonly router: Pick<StandardRouter, 'callInternal' | 'partiesOf'>
  readonly providers: Pick<ProviderBook, 'add' | 'remove' | 'order'>
  readonly tracker: Pick<CallTracker, 'list'>
  readonly channels: () => { readonly channelFor: (principal: Principal) => Promise<IntegrationChannel> } | undefined
}): HostCallSeam {
  const scores: ScoreCall[] = []

  async function viaChannel (request: RoutedRequest): Promise<Routed> {
    const started = performance.now()
    const asker = new AbortController()
    const leaving = request.leaveAfterMs === undefined ? undefined : setTimeout(() => { asker.abort() }, request.leaveAfterMs)
    const depth = (request.parentDepth ?? 0) + 1
    const deadlineAt = Date.now() + (request.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    try {
      const channel = request.provider === undefined ? undefined : await deps.channels()?.channelFor(request.provider)
      if (channel === undefined) return { ok: false, code: 'unavailable', message: '', ms: performance.now() - started }
      const value = await channel.call({ code: request.code, fn: request.fn, args: request.args, depth, deadlineAt, signal: asker.signal, serves: { caller: ASKER, ...(request.onBehalfOf === undefined ? {} : { onBehalfOf: request.onBehalfOf }), depth, deadlineAt } })
      return { ok: true, value, ms: performance.now() - started }
    } catch (error) {
      const { code, message } = (error ?? {}) as { code?: unknown, message?: unknown }
      return { ok: false, code: typeof code === 'string' ? code : 'unknown', message: typeof message === 'string' ? message : '', ms: performance.now() - started }
    } finally {
      clearTimeout(leaving)
    }
  }

  async function routed (request: RoutedRequest): Promise<Routed> {
    const started = performance.now()
    const asker = new AbortController()
    const leaving = request.leaveAfterMs === undefined ? undefined : setTimeout(() => { asker.abort() }, request.leaveAfterMs)
    const parent: CallContext = {
      caller: ASKER,
      ...(request.onBehalfOf === undefined ? {} : { onBehalfOf: request.onBehalfOf }),
      depth: request.parentDepth ?? 0,
      deadlineAt: Date.now() + (request.timeoutMs ?? DEFAULT_TIMEOUT_MS) + HOP_MS
    }
    try {
      const value = await deps.router.callInternal('internal:browser', request.code, request.fn, request.args, { ...(request.provider === undefined ? {} : { provider: request.provider }), ...(request.proof === undefined ? {} : { proof: request.proof }), parent, signal: asker.signal })
      return { ok: true, value, ms: performance.now() - started }
    } catch (error) {
      const { code, message } = (error ?? {}) as { code?: unknown, message?: unknown }
      return { ok: false, code: typeof code === 'string' ? code : 'unknown', message: typeof message === 'string' ? message : '', ms: performance.now() - started }
    } finally {
      clearTimeout(leaving)
    }
  }

  return {
    routed,
    viaChannel,
    async roundTrips (request, count, via = 'router') {
      const durations: number[] = []
      const failures: string[] = []
      for (let index = 0; index < count; index++) {
        const result = await (via === 'router' ? routed(request) : viaChannel(request))
        if (result.ok) durations.push(result.ms)
        else failures.push(result.code)
      }
      return { durations, failures }
    },
    recordScores (on) {
      if (!on) {
        deps.providers.remove(RECORDER)
        return
      }
      deps.providers.add({
        id: RECORDER,
        name: 'Recording score provider',
        where: 'a test build',
        codes: [SCORE],
        call: async (_code, fn, args, context) => {
          const parties = deps.router.partiesOf(context)
          const entry: ScoreCall = { fn, address: args[0], caller: parties?.caller, onBehalfOf: parties?.onBehalfOf, depth: context.depth, deadlineAt: context.deadlineAt, aborted: false }
          scores.push(entry)
          context.signal.addEventListener('abort', () => { entry.aborted = true }, { once: true })
          if (args[0] === SLOW_ADDRESS) return await new Promise<never>(() => {})
          return { provider: 'recording', level: 3 }
        }
      })
      deps.providers.order(SCORE, [RECORDER])
    },
    scoreCalls: () => scores.map((call) => ({ ...call })),
    tracked: () => deps.tracker.list().map((call) => ({ caller: call.caller, onBehalfOf: call.onBehalfOf, code: call.code })),
    forget: async (principal, spaces, cleared) => {
      const channel = await deps.channels()?.channelFor(principal)
      return channel === undefined ? false : await channel.forget(spaces, cleared)
    }
  }
}

/**
 * Stands in for the conformance of an integration the install tests through no host of its own: answers each vector that expects
 * a refusal with that refusal, and reaches nothing for a vector that expects an answer, which a run with no network leaves out
 * anyway. A network node, whatever it runs as, is not tested with it; its vectors go through its own host.
 */
export function conformanceStandIn (view: Pick<StandardRegistryView, 'lookup'>): (integration: Integration, code: string) => ConformanceInvoke | undefined {
  return (_integration, code) => {
    const module = view.lookup(code)
    if (module === null) return undefined
    return async (fn) => {
      const vector = module.behaviour.vectors.find((candidate) => candidate.fn === fn && candidate.expect.kind === 'error')
      const expected = vector?.expect.kind === 'error' ? vector.expect.code : 'unavailable'
      throw Object.assign(new Error(expected), { code: expected })
    }
  }
}
