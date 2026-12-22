// One ChatGPT sign-in from end to end: the service's description, the identity of this browser, a page for the person to sign in on, the address
// the page sends the browser back to, and the exchange of its code. The page is opened by a `SignInTab`, which gives the redirect back
// (`plan-redirect.ts`). Plain TypeScript: the tab, the route and the clock are handed in.
import type { LibraryFetch } from '../../../main/standards/model-providers/guarded-fetch.js'
import { ListenFailed } from './plan-redirect.js'
import type { HostIdentity } from './plan-host-id.js'
import { beginSignIn, completeSignIn, discover, readCallback } from './plan-sign-in.js'
import type { SignInResult } from './plan-sign-in.js'

/** The page the person signs in on, and where its answer comes back. */
export interface SignInTab {
  /**
   * Opens `url` and resolves with the first address the person's page arrives back at that `matches`, or with undefined when `signal` ends.
   */
  open (url: string, matches: (address: string) => boolean, signal: AbortSignal): Promise<string | undefined>
}

export interface PlanFlowDeps {
  /** Reaches the sign-in service: the person's route, held to its origin. */
  readonly fetch: LibraryFetch
  readonly host: HostIdentity
  readonly tab: SignInTab
  readonly now: () => number
  /** How long the person has to sign in. */
  readonly patienceMs?: number
}

export interface PlanFlow {
  /** Signs in as the client the service issued before, or registers this browser when none is given. One sign-in at a time. */
  signIn (clientId?: string, cancel?: AbortSignal): Promise<SignInResult>
}

const PATIENCE_MS = 10 * 60_000
const ASK_MS = 20_000

export function createPlanFlow (deps: PlanFlowDeps): PlanFlow {
  let open = false
  return {
    async signIn (clientId, cancel) {
      if (open) return { ok: false, failure: 'busy' }
      open = true
      const patience = new AbortController()
      const timer = setTimeout(() => { patience.abort() }, deps.patienceMs ?? PATIENCE_MS)
      try {
        const endpoints = await discover(deps.fetch, AbortSignal.timeout(ASK_MS))
        if (endpoints === undefined) return { ok: false, failure: 'unreachable' }
        const attempt = await beginSignIn(endpoints, await deps.host.hostId(), clientId)
        const signal = cancel === undefined ? patience.signal : AbortSignal.any([patience.signal, cancel])
        const answers = (candidate: string): boolean => {
          const read = readCallback(candidate, attempt)
          return read.ok || read.failure !== 'state'
        }
        const address = await deps.tab.open(attempt.url, answers, signal)
        if (address === undefined) return { ok: false, failure: 'cancelled' }
        const callback = readCallback(address, attempt)
        if (!callback.ok) return callback
        return await completeSignIn(deps.fetch, endpoints, attempt, callback, deps.now(), AbortSignal.timeout(ASK_MS))
      } catch (error) {
        if (error instanceof ListenFailed) return { ok: false, failure: error.taken ? 'port' : 'listen' }
        throw error
      } finally {
        clearTimeout(timer)
        open = false
      }
    }
  }
}
