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
}

export interface ConnectionLevels {
  /** Orivon's curated level, else what the score providers last settled for the provider's pinned content, else "not rated". Asks no one. */
  levelOf (providerId: string): ConnectionRating | 'not rated'
  /** Sets Orivon's own level for a provider the browser ships. */
  rate (providerId: string, rating: ConnectionRating): void
  forget (providerId: string): void
  /** Where the levels of installed providers come from. A second call replaces the first. */
  attach (source: ConnectionSource): void
  /** Asks the score providers about content not installed yet, named by its identifier (`connectionIdOf`), then answers what they settled: what a person is told before they add it. Never rejects. */
  refreshContent (id: string, waitMs?: number): Promise<ConnectionRating | 'not rated'>
  /** Asks the score providers about an installed provider's pinned content, then answers `levelOf`. A curated level, or a provider with no pinned content, asks no one. Never rejects. */
  refresh (providerId: string, waitMs?: number): Promise<ConnectionRating | 'not rated'>
}

/** The line shown beside a provider: "Connection L2 · Orivon". */
export function connectionLine (rating: ConnectionRating | 'not rated'): string {
  return rating === 'not rated' ? 'Connection not rated' : `Connection L${String(rating.level)} · ${rating.by}`
}

export const isConnectionLevel = (value: unknown): value is ConnectionLevel => value === 1 || value === 2 || value === 3 || value === 4

export function createConnectionLevels (): ConnectionLevels {
  const rated = new Map<string, ConnectionRating>()
  let source: ConnectionSource | undefined

  function levelOf (providerId: string): ConnectionRating | 'not rated' {
    const curated = rated.get(providerId)
    if (curated !== undefined) return { level: curated.level, by: curated.by }
    const id = source?.contentIdOf(providerId)
    return id === undefined ? 'not rated' : settledFor(id)
  }

  function settledFor (id: string): ConnectionRating | 'not rated' {
    const settled = source?.known(id)
    return settled === undefined ? 'not rated' : { level: settled.level, by: settled.by }
  }

  async function ask (id: string, waitMs: number | undefined): Promise<void> {
    try {
      await source?.ask(id, waitMs)
    } catch {
      // A source that fails leaves the level as it was: the browser never invents one.
    }
  }

  return {
    levelOf,
    rate (providerId, rating) {
      if (!isConnectionLevel(rating.level)) throw new Error('connection level must be 1, 2, 3 or 4')
      if (typeof rating.by !== 'string' || rating.by.length === 0) throw new Error('connection rater must be named')
      rated.set(providerId, { level: rating.level, by: rating.by })
    },
    forget: (providerId) => { rated.delete(providerId) },
    attach: (next) => { source = next },
    async refresh (providerId, waitMs) {
      const id = rated.has(providerId) ? undefined : source?.contentIdOf(providerId)
      if (id === undefined) return levelOf(providerId)
      await ask(id, waitMs)
      return levelOf(providerId)
    },
    async refreshContent (id, waitMs) {
      await ask(id, waitMs)
      return settledFor(id)
    }
  }
}
