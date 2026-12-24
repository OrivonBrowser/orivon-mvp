// How well connected the answer of a provider is, in Orivon's levels. A provider never says it about itself: the browser
// fills this in from what it ships (Orivon's own review) and, for what a person installed, from what the Web3 Score
// providers judge the integration that answers, on the `integration` subject as for any other integration. A provider
// nobody rated is "not rated", not the lowest level.
import type { IntegrationIdentity } from '../../trust/integration-subject.js'

/** Who rates what the browser ships, as the person reads it beside a level Orivon gave. */
export const RATER = 'Orivon'

/** The score levels, 1 to 4. */
export type ConnectionLevel = 1 | 2 | 3 | 4

export interface ConnectionRating {
  readonly level: ConnectionLevel
  /** Who rated it, as the person sees it ("Orivon", the score provider's name). */
  readonly by: string
}

/** Where the ratings of installed providers come from: the Web3 Score providers the person has on. */
export interface ConnectionSource {
  /** What the score providers file the integration that answers as the provider `providerId` under (`identityOfEntry`); undefined for a provider that is not installed or whose install pinned nothing. */
  identityOf (providerId: string): IntegrationIdentity | undefined
  /** Asks the score providers about the integration `identity` names and settles what they answer, on the route of the site at `origin` when one is given. Never throws. */
  ask (identity: IntegrationIdentity, waitMs?: number, origin?: string): Promise<void>
  /** What the score providers last settled for `identity`, asked on the route of `origin` when one is given: the first provider in the person's order that judged it. */
  known (identity: IntegrationIdentity, origin?: string): ConnectionRating | undefined
  /** The first provider in the person's order has yet to answer for `identity`, so what it says may yet rate an integration nobody has. A source that cannot tell leaves this out, and nothing is ever pending. */
  pending? (identity: IntegrationIdentity): boolean
}

export interface ConnectionLevels {
  /** Orivon's curated level, else what the score providers last settled for the integration that answers, else "not rated". Asks no one. */
  levelOf (providerId: string): ConnectionRating | 'not rated'
  /** Sets Orivon's own level for a provider the browser ships. */
  rate (providerId: string, rating: ConnectionRating): void
  /**
   * Makes the level of `providerId`, a provider that has none of its own, that of the provider `of` names each time it is read: a
   * provider that works through another is as well connected as the one that answers it. `of` names nobody while nothing answers.
   */
  follow (providerId: string, of: () => string | undefined): void
  /**
   * Caps the level of `providerId`, a provider that has a level of its own, by the provider `of` names each time it is read: a provider that reads through another is never shown better connected
   * than the one that answers it. The level is the lower of the two; when either is "not rated", or `of` names nobody, it is "not rated". A second call replaces the first.
   */
  bound (providerId: string, of: () => string | undefined): void
  /** Takes the cap of `bound` off: the provider shows the level it has of its own. */
  unbound (providerId: string): void
  forget (providerId: string): void
  /** Where the levels of installed providers come from. A second call replaces the first. */
  attach (source: ConnectionSource): void
  /** Asks the score providers about an integration not installed yet, named by what it will be filed under, then answers what they settled: what a person is told before they add it. With `origin`, on the route of that site, and kept for it alone. Never rejects. */
  refreshIdentity (identity: IntegrationIdentity, waitMs?: number, origin?: string): Promise<ConnectionRating | 'not rated'>
  /** Asks the score providers about an installed provider's integration, then answers `levelOf`. A curated level, or a provider that is not installed, asks no one. Never rejects. */
  refresh (providerId: string, waitMs?: number): Promise<ConnectionRating | 'not rated'>
  /** Whether `levelOf` reads "not rated" only because the first score provider has yet to answer for the provider's integration: asking again soon may rate it. Asks no one. */
  pending (providerId: string): boolean
}

/** The line shown beside a provider, its integration level: "Integration L2 · Orivon". */
export function connectionLine (rating: ConnectionRating | 'not rated'): string {
  return rating === 'not rated' ? 'Integration not rated' : `Integration L${String(rating.level)} · ${rating.by}`
}

export const isConnectionLevel = (value: unknown): value is ConnectionLevel => value === 1 || value === 2 || value === 3 || value === 4

/** How many providers a level is followed through before it is called "not rated": two that follow each other settle on nothing. */
const MAX_FOLLOWED = 4

export function createConnectionLevels (): ConnectionLevels {
  const rated = new Map<string, ConnectionRating>()
  const followed = new Map<string, () => string | undefined>()
  const bounded = new Map<string, () => string | undefined>()
  let source: ConnectionSource | undefined

  /** The provider whose level `providerId` shows, when it has no level of its own. */
  function followedBy (providerId: string): string | undefined {
    return rated.has(providerId) ? undefined : followed.get(providerId)?.()
  }

  /** What the provider earns on its own: Orivon's curated level, else what the score providers settled for its integration. */
  function ownLevel (providerId: string): ConnectionRating | 'not rated' {
    const curated = rated.get(providerId)
    if (curated !== undefined) return { level: curated.level, by: curated.by }
    const identity = source?.identityOf(providerId)
    return identity === undefined ? 'not rated' : settledFor(identity)
  }

  function levelOf (providerId: string, hops = 0): ConnectionRating | 'not rated' {
    if (!rated.has(providerId) && followed.has(providerId)) {
      const target = followedBy(providerId)
      return target === undefined || hops >= MAX_FOLLOWED ? 'not rated' : levelOf(target, hops + 1)
    }
    const own = ownLevel(providerId)
    const cap = bounded.get(providerId)
    if (cap === undefined) return own
    const target = cap()
    if (target === undefined || hops >= MAX_FOLLOWED || own === 'not rated') return 'not rated'
    const limit = levelOf(target, hops + 1)
    return limit === 'not rated' ? 'not rated' : limit.level < own.level ? limit : own
  }

  function settledFor (identity: IntegrationIdentity, origin?: string): ConnectionRating | 'not rated' {
    const settled = source?.known(identity, origin)
    return settled === undefined ? 'not rated' : { level: settled.level, by: settled.by }
  }

  function pending (providerId: string, hops = 0): boolean {
    if (rated.has(providerId)) return false
    if (followed.has(providerId)) {
      const target = followedBy(providerId)
      return target !== undefined && hops < MAX_FOLLOWED && pending(target, hops + 1)
    }
    const identity = source?.identityOf(providerId)
    if (identity !== undefined && settledFor(identity) === 'not rated' && source?.pending?.(identity) === true) return true
    // A capped provider is not rated while the provider that caps it has yet to answer, too.
    const target = bounded.get(providerId)?.()
    return identity !== undefined && target !== undefined && hops < MAX_FOLLOWED && pending(target, hops + 1)
  }

  async function ask (identity: IntegrationIdentity, waitMs: number | undefined, origin?: string): Promise<void> {
    try {
      await source?.ask(identity, waitMs, origin)
    } catch {
      // A source that fails leaves the level as it was: the browser never invents one.
    }
  }

  async function refresh (providerId: string, waitMs: number | undefined, hops = 0): Promise<ConnectionRating | 'not rated'> {
    if (followed.has(providerId)) {
      const target = followedBy(providerId)
      if (target !== undefined && hops < MAX_FOLLOWED) await refresh(target, waitMs, hops + 1)
      return levelOf(providerId)
    }
    const identity = rated.has(providerId) ? undefined : source?.identityOf(providerId)
    if (identity !== undefined) await ask(identity, waitMs)
    const cap = bounded.get(providerId)?.()
    if (cap !== undefined && hops < MAX_FOLLOWED) await refresh(cap, waitMs, hops + 1)
    return levelOf(providerId)
  }

  return {
    levelOf: (providerId) => levelOf(providerId),
    follow: (providerId, of) => { followed.set(providerId, of) },
    bound: (providerId, of) => { bounded.set(providerId, of) },
    unbound: (providerId) => { bounded.delete(providerId) },
    rate (providerId, rating) {
      if (!isConnectionLevel(rating.level)) throw new Error('connection level must be 1, 2, 3 or 4')
      if (typeof rating.by !== 'string' || rating.by.length === 0) throw new Error('connection rater must be named')
      rated.set(providerId, { level: rating.level, by: rating.by })
    },
    forget: (providerId) => { rated.delete(providerId); followed.delete(providerId); bounded.delete(providerId) },
    attach: (next) => { source = next },
    refresh: async (providerId, waitMs) => await refresh(providerId, waitMs),
    pending: (providerId) => pending(providerId),
    async refreshIdentity (identity, waitMs, origin) {
      await ask(identity, waitMs, origin)
      return settledFor(identity, origin)
    }
  }
}
