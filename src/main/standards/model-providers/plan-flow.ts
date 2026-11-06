// One ChatGPT sign-in from end to end: the service's description, the identity of this browser, a page for the person to sign in on, the address
// the page sends the browser back to, and the exchange of its code. The page is opened by a `SignInTab`, which gives the redirect back before any
// request leaves for it. Plain TypeScript: the tab, the route and the clock are handed in.
import type { LibraryFetch } from './guarded-fetch.js'
import type { HostIdentity } from './plan-host-id.js'
import { beginSignIn, completeSignIn, discover, isCallback, readCallback } from './plan-sign-in.js'
import type { SignInResult } from './plan-sign-in.js'

/** The page the person signs in on, in a tab the browser controls. */
export interface SignInTab {
  /**
   * Opens `url` and resolves with the first address of the tab's own page that `matches`, stopped before it is requested, or with undefined when
   * the person closes the tab or `signal` ends. The tab is closed when this settles.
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
  signIn (clientId?: string): Promise<SignInResult>
}

const PATIENCE_MS = 10 * 60_000
const ASK_MS = 20_000

export function createPlanFlow (deps: PlanFlowDeps): PlanFlow {
  let open = false
  return {
    async signIn (clientId) {
      if (open) return { ok: false, failure: 'busy' }
      open = true
      const patience = new AbortController()
      const timer = setTimeout(() => { patience.abort() }, deps.patienceMs ?? PATIENCE_MS)
      try {
        const endpoints = await discover(deps.fetch, AbortSignal.timeout(ASK_MS))
        if (endpoints === undefined) return { ok: false, failure: 'unreachable' }
        const attempt = beginSignIn(endpoints, await deps.host.hostId(), clientId)
        const address = await deps.tab.open(attempt.url, isCallback, patience.signal)
        if (address === undefined) return { ok: false, failure: 'cancelled' }
        const callback = readCallback(address, attempt)
        if (!callback.ok) return callback
        return await completeSignIn(deps.fetch, endpoints, attempt, callback, deps.now(), AbortSignal.timeout(ASK_MS))
      } finally {
        clearTimeout(timer)
        open = false
      }
    }
  }
}
