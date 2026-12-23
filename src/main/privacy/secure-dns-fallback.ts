// The default Secure DNS choice ("Quad9 first; when it cannot be reached the platform's own DNS answers") kept for
// real. Chromium's `automatic` mode asks the platform's resolver until its own probe of the DoH server succeeds, which
// took tens of seconds on a network that hijacks DNS, and what that resolver answered stays in the host cache. So the
// choice runs in `secure` mode with Quad9 from the start, and falls back to `automatic` only when a lookup made through
// that very stack, cache bypassed, does not answer. In the fallback, Quad9 is asked directly, outside the resolver, so
// that trying it again costs no lookup anything; `secure` mode returns once it answers. A late answer on a slow line is
// common, so the first such question is asked at once and waits longer. On a network with only IPv6, where the
// computer's own DNS writes IPv4 servers inside a translator's addresses, Quad9's answers have no route, so that DNS
// answers alone. Tied to Electron only through the functions it is given.
import type { ConfigureHostResolverOptions } from 'electron'
import { secureDnsOptions } from './secure-dns.js'

/** How often Quad9 is checked in `secure` mode, and the longest wait between two tries in the fallback. */
export const QUAD9_CHECK_MS = 5 * 60_000
/** How often the network is looked at for coming back online, which triggers a check at once. */
export const ONLINE_POLL_MS = 10_000
/** How long a check waits for Quad9 before the fallback applies. */
export const QUAD9_PROBE_TIMEOUT_MS = 3000
/** How long Quad9 gets once it is already known to be late: a slow, lossy line needs several round trips. */
export const QUAD9_PATIENT_TIMEOUT_MS = 10_000
/** The waits before each try in the fallback, counted from the end of the one before; after the last, `QUAD9_CHECK_MS`. */
export const QUAD9_RETRY_MS: readonly number[] = [0, 5_000, 15_000, 45_000, 120_000]
/** A timer this much later than asked says the event loop was held up, and an answer may be waiting behind it. */
export const PROBE_HELD_MS = 100
/** How long such an answer then has to be delivered. */
export const PROBE_HELD_GRACE_MS = 1_000
/** A stable name whose address is not what is being asked: only whether an answer arrives. */
export const PROBE_NAME = 'example.com'

type ResolveHost = (host: string, options: { readonly cacheUsage: 'disallowed' }) => Promise<{ readonly endpoints: readonly unknown[] }>

/** Whether `resolveHost` answers `name` with an address within `timeoutMs`, bypassing the host cache. */
export async function probeWithin (resolveHost: ResolveHost, name: string, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const due = Date.now() + timeoutMs
  // A start keeps the computer busy, and a timer that is run late runs before the answer that came in meanwhile.
  const silent = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      if (Date.now() - due <= PROBE_HELD_MS) resolve(false)
      else timer = setTimeout(() => { resolve(false) }, PROBE_HELD_GRACE_MS)
    }, timeoutMs)
  })
  try {
    const answered = resolveHost(name, { cacheUsage: 'disallowed' }).then((resolved) => resolved.endpoints.length > 0, () => false)
    return await Promise.race([answered, silent])
  } finally {
    clearTimeout(timer)
  }
}

export interface Quad9FallbackDeps {
  readonly configure: (options: ConfigureHostResolverOptions) => void
  /** Whether Quad9 answers within `timeoutMs` through the resolver as configured now. */
  readonly probe: (timeoutMs: number) => Promise<boolean>
  /** Whether Quad9 answers within `timeoutMs` a question put to it directly, which leaves the resolver as it is. */
  readonly ask: (timeoutMs: number) => Promise<boolean>
  /** Forgets every address looked up so far, in the sessions that matter. */
  readonly clearCaches: () => Promise<void>
  readonly online: () => boolean
  /** Whether this computer reaches IPv4 servers only through a translator its own DNS names (broker/adapters/nat64.ts). */
  readonly translated: () => Promise<boolean>
  /** The network was seen to come back. */
  readonly reconnected?: () => void
  readonly now?: () => number
  readonly log: (line: string) => void
  /** Runs `task` every `ms` until the returned function is called. */
  readonly every: (task: () => void, ms: number) => () => void
  /** Runs `task` once after `ms` unless the returned function is called first. */
  readonly after: (task: () => void, ms: number) => () => void
}

export interface Quad9Fallback {
  start: () => void
  stop: () => void
  /** Who the lookups ask now: Quad9 (`secure`), or this computer's DNS because Quad9 is silent (`fallback`) or its answers have no route (`translated`). */
  mode: () => 'secure' | 'fallback' | 'translated'
  /** Since when `mode` has been what it is, and how many checks Quad9 failed in this fallback. */
  history: () => { readonly since: number, readonly failedTries: number }
}

export function createQuad9Fallback (deps: Quad9FallbackDeps): Quad9Fallback {
  const secure = secureDnsOptions('quad9')
  const fallback = secureDnsOptions('quad9Fallback')
  const system = secureDnsOptions('off')
  let mode: 'secure' | 'fallback' | 'translated' = 'secure'
  let checking = false
  let stopped = false
  let tries = 0
  const now = deps.now ?? Date.now
  let since = now()
  let failedTries = 0
  let cancels: Array<() => void> = []
  let cancelRetry: () => void = () => {}

  const forget = (): void => { deps.clearCaches().catch((error: unknown) => { console.error('[privacy] could not clear the host cache:', error) }) }
  const failed = (error: unknown): void => { console.error('[privacy] the Secure DNS check failed:', error) }

  function retryLater (): void {
    cancelRetry = deps.after(() => { retry().catch(failed) }, QUAD9_RETRY_MS[tries] ?? QUAD9_CHECK_MS)
    tries += 1
  }

  /** In `secure` mode: asks through the resolver, and falls back when it is late. */
  async function check (): Promise<void> {
    if (checking || stopped || mode !== 'secure') return
    checking = true
    try {
      const answered = await deps.probe(QUAD9_PROBE_TIMEOUT_MS).catch(() => false)
      if (stopped || answered || mode !== 'secure') return
      mode = 'fallback'
      since = now()
      failedTries = 1
      deps.log('[privacy] Secure DNS: Quad9 does not answer, so this computer\'s DNS answers until it does')
      deps.configure(fallback)
      tries = 0
      retryLater()
    } finally {
      checking = false
    }
  }

  /** In the fallback: `secure` mode is set again only once Quad9 has answered directly, and kept only if it answers through it too. */
  async function retry (): Promise<void> {
    if (checking || stopped || mode !== 'fallback') return
    checking = true
    try {
      let answered = await deps.ask(QUAD9_PATIENT_TIMEOUT_MS).catch(() => false)
      if (stopped || mode !== 'fallback') return
      if (answered) {
        deps.configure(secure)
        answered = await deps.probe(QUAD9_PATIENT_TIMEOUT_MS).catch(() => false)
        if (stopped || mode !== 'fallback') return
        if (!answered) deps.configure(fallback)
      }
      if (!answered) {
        failedTries += 1
        retryLater()
        return
      }
      mode = 'secure'
      since = now()
      failedTries = 0
      forget()
      deps.log('[privacy] Secure DNS: Quad9 answers again, so it is used first')
    } finally {
      checking = false
    }
  }

  const runCheck = (): void => { check().catch(failed) }

  /** Takes up or leaves the translated network's rule, by what the network is now. */
  async function look (): Promise<void> {
    const translated = await deps.translated().catch(() => false)
    if (stopped) return
    if (translated && mode !== 'translated') {
      mode = 'translated'
      since = now()
      failedTries = 0
      cancelRetry()
      deps.log('[privacy] Secure DNS: this network has only IPv6 and translates IPv4, so this computer\'s DNS answers')
      deps.configure(system)
      forget()
    } else if (!translated && mode === 'translated') {
      mode = 'secure'
      since = now()
      tries = 0
      deps.configure(secure)
      forget()
      runCheck()
    }
  }
  const runLook = (): void => { look().catch(failed) }

  /** The network came back: whatever the wait had grown to, it starts over. */
  const networkReturned = (): void => {
    if (mode === 'translated') return
    if (mode === 'secure') {
      runCheck()
      return
    }
    cancelRetry()
    tries = 1
    retry().catch(failed)
  }

  return {
    mode: () => mode,
    history: () => ({ since, failedTries }),
    start: () => {
      stopped = false
      mode = 'secure'
      since = now()
      failedTries = 0
      tries = 0
      deps.configure(secure)
      forget()
      let wasOnline = deps.online()
      cancels = [
        deps.every(() => { runCheck() }, QUAD9_CHECK_MS),
        deps.every(() => {
          const now = deps.online()
          runLook()
          if (now && !wasOnline) {
            networkReturned()
            deps.reconnected?.()
          }
          wasOnline = now
        }, ONLINE_POLL_MS)
      ]
      runCheck()
      runLook()
    },
    stop: () => {
      stopped = true
      cancelRetry()
      for (const cancel of cancels) cancel()
      cancels = []
    }
  }
}
