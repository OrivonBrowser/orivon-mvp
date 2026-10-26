// How well connected the answer of a provider is, in Orivon's four levels. A provider never says it about itself:
// the browser fills this in from what it ships and from what the Web3 Score provider publishes about a third
// party's connection. A provider nobody rated is "not rated", not the lowest level.

/** The score levels, 1 to 4. */
export type ConnectionLevel = 1 | 2 | 3 | 4

export interface ConnectionRating {
  readonly level: ConnectionLevel
  /** Who rated it, as the person sees it ("Orivon", the score provider's name). */
  readonly by: string
}

export interface ConnectionLevels {
  levelOf (providerId: string): ConnectionRating | 'not rated'
  rate (providerId: string, rating: ConnectionRating): void
  forget (providerId: string): void
}

const isLevel = (value: unknown): value is ConnectionLevel => value === 1 || value === 2 || value === 3 || value === 4

export function createConnectionLevels (): ConnectionLevels {
  const rated = new Map<string, ConnectionRating>()
  return {
    levelOf: (providerId) => {
      const rating = rated.get(providerId)
      return rating === undefined ? 'not rated' : { level: rating.level, by: rating.by }
    },
    rate (providerId, rating) {
      if (!isLevel(rating.level)) throw new Error('connection level must be 1, 2, 3 or 4')
      if (typeof rating.by !== 'string' || rating.by.length === 0) throw new Error('connection rater must be named')
      rated.set(providerId, { level: rating.level, by: rating.by })
    },
    forget: (providerId) => { rated.delete(providerId) }
  }
}
