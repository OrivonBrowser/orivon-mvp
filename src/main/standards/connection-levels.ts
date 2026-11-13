// How well connected the answer of a provider is, in Orivon's levels. A provider never says it about itself: the browser
// fills this in from what it ships (Orivon's own review) and, for what a person installed, from what the Web3 Score
// providers publish about the content it was pinned from. A provider nobody rated is "not rated", not the lowest level.

/** The score levels, 1 to 4. */
export type ConnectionLevel = 1 | 2 | 3 | 4

export interface ConnectionRating {
  readonly level: ConnectionLevel
  /** Who rated it, as the person sees it ("Orivon", the score provider's name). */
  readonly by: string
}

/** Where the ratings of installed providers come from: the Web3 Score providers the person has on. */
export interface ConnectionSource {
  /** The identifier of the content the provider was pinned from, as the score providers file it (`connectionIdOf`); undefined for a provider with none. */
  contentIdOf (providerId: string): string | undefined
  /** Asks the score providers about `id`'s connection and settles what they answer. Never throws. */
  ask (id: string, waitMs?: number): Promise<void>
  /** What the score providers last settled for `id`: the first provider in the person's order that rated it. */
  known (id: string): ConnectionRating | undefined
  /** The first provider in the person's order has yet to answer for `id`, so what it says may yet rate content nobody has. A source that cannot tell leaves this out, and nothing is ever pending. */
  pending? (id: string): boolean
}

export interface ConnectionLevels {
  /** Orivon's curated level, else what the score providers last settled for the provider's pinned content, else "not rated". Asks no one. */
  levelOf (providerId: string): ConnectionRating | 'not rated'
  /** Sets Orivon's own level for a provider the browser ships. */
  rate (providerId: string, rating: ConnectionRating): void
  /**
   * Makes the level of `providerId`, a provider that has none of its own, that of the provider `of` names each time it is read: a
   * provider that works through another is as well connected as the one that answers it. `of` names nobody while nothing answers.
   */
  follow (providerId: string, of: () => string | undefined): void
  forget (providerId: string): void
  /** Where the levels of installed providers come from. A second call replaces the first. */
  attach (source: ConnectionSource): void
  /** Asks the score providers about content not installed yet, named by its identifier (`connectionIdOf`), then answers what they settled: what a person is told before they add it. Never rejects. */
  refreshContent (id: string, waitMs?: number): Promise<ConnectionRating | 'not rated'>
  /** Asks the score providers about an installed provider's pinned content, then answers `levelOf`. A curated level, or a provider with no pinned content, asks no one. Never rejects. */
  refresh (providerId: string, waitMs?: number): Promise<ConnectionRating | 'not rated'>
  /** Whether `levelOf` reads "not rated" only because the first score provider has yet to answer for the provider's pinned content: asking again soon may rate it. Asks no one. */
  pending (providerId: string): boolean
}

/** The line shown beside a provider: "Connection L2 · Orivon". */
export function connectionLine (rating: ConnectionRating | 'not rated'): string {
  return rating === 'not rated' ? 'Connection not rated' : `Connection L${String(rating.level)} · ${rating.by}`
}

export const isConnectionLevel = (value: unknown): value is ConnectionLevel => value === 1 || value === 2 || value === 3 || value === 4

/** How many providers a level is followed through before it is called "not rated": two that follow each other settle on nothing. */
const MAX_FOLLOWED = 4

export function createConnectionLevels (): ConnectionLevels {
  const rated = new Map<string, ConnectionRating>()
  const followed = new Map<string, () => string | undefined>()
  let source: ConnectionSource | undefined

  /** The provider whose level `providerId` shows, when it has no level of its own. */
  function followedBy (providerId: string): string | undefined {
    return rated.has(providerId) ? undefined : followed.get(providerId)?.()
  }

  function levelOf (providerId: string, hops = 0): ConnectionRating | 'not rated' {
    const curated = rated.get(providerId)
    if (curated !== undefined) return { level: curated.level, by: curated.by }
    if (followed.has(providerId)) {
      const target = followedBy(providerId)
      return target === undefined || hops >= MAX_FOLLOWED ? 'not rated' : levelOf(target, hops + 1)
    }
    const id = source?.contentIdOf(providerId)
    return id === undefined ? 'not rated' : settledFor(id)
  }

  function settledFor (id: string): ConnectionRating | 'not rated' {
    const settled = source?.known(id)
    return settled === undefined ? 'not rated' : { level: settled.level, by: settled.by }
  }

  function pending (providerId: string, hops = 0): boolean {
    if (rated.has(providerId)) return false
    if (followed.has(providerId)) {
      const target = followedBy(providerId)
      return target !== undefined && hops < MAX_FOLLOWED && pending(target, hops + 1)
    }
    const id = source?.contentIdOf(providerId)
    return id !== undefined && settledFor(id) === 'not rated' && source?.pending?.(id) === true
  }

  async function ask (id: string, waitMs: number | undefined): Promise<void> {
    try {
      await source?.ask(id, waitMs)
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
    const id = rated.has(providerId) ? undefined : source?.contentIdOf(providerId)
    if (id === undefined) return levelOf(providerId)
    await ask(id, waitMs)
    return levelOf(providerId)
  }

  return {
    levelOf: (providerId) => levelOf(providerId),
    follow: (providerId, of) => { followed.set(providerId, of) },
    rate (providerId, rating) {
      if (!isConnectionLevel(rating.level)) throw new Error('connection level must be 1, 2, 3 or 4')
      if (typeof rating.by !== 'string' || rating.by.length === 0) throw new Error('connection rater must be named')
      rated.set(providerId, { level: rating.level, by: rating.by })
    },
    forget: (providerId) => { rated.delete(providerId); followed.delete(providerId) },
    attach: (next) => { source = next },
    refresh: async (providerId, waitMs) => await refresh(providerId, waitMs),
    pending: (providerId) => pending(providerId),
    async refreshContent (id, waitMs) {
      await ask(id, waitMs)
      return settledFor(id)
    }
  }
}
