// What the automatic update remembers between runs of one profile, and how a saved file is read back. Times are epoch
// milliseconds; versions have no leading `v`. A file that is missing or damaged reads as nothing remembered.

export interface AutoSaved {
  /** When the name was last read, and whether that left something to do again soon (it failed, or a download did). */
  readonly nameAt?: number
  readonly nameRetry?: boolean
  /** The newest version the name answered. */
  readonly nameVersion?: string
  /** A newer release was seen and is not ready yet, so the name is read at the next start whatever the clock says. */
  readonly pending?: boolean
  /** When GitHub was last reached, and whether it had a signed release newer than the running one. */
  readonly githubAt?: number
  readonly githubNewer?: boolean
  /** A full release that is out without a signed list. */
  readonly unsigned?: { readonly version: string, readonly publishedAt?: number }
  /** Downloads of one version from the name that failed in a row. */
  readonly nameFails?: { readonly version: string, readonly count: number }
  /** The version the person was asked about using GitHub for. */
  readonly askedVersion?: string
  /** Tries of one version that failed, from GitHub or while being made ready, with the words of the last. */
  readonly fails?: { readonly version: string, readonly count: number, readonly words: string, readonly after?: number }
  /** A version whose installs did not take, or that failed too often: it is the person's to install. */
  readonly handedVersion?: string
  /** What the person's question says of why, when it says anything. */
  readonly handedWhy?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function parseAutoSaved (text: string): AutoSaved {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {}
  }
  if (!isRecord(parsed)) return {}
  const saved: Record<string, unknown> = {}
  const keep = (key: keyof AutoSaved, ok: (value: unknown) => boolean): void => {
    if (ok(parsed[key])) saved[key] = parsed[key]
  }
  const num = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value)
  const str = (value: unknown): boolean => typeof value === 'string'
  const bool = (value: unknown): boolean => typeof value === 'boolean'
  keep('nameAt', num)
  keep('nameRetry', bool)
  keep('nameVersion', str)
  keep('pending', bool)
  keep('githubAt', num)
  keep('githubNewer', bool)
  keep('askedVersion', str)
  keep('handedVersion', str)
  keep('handedWhy', str)
  keep('unsigned', (value) => isRecord(value) && str(value['version']) && (value['publishedAt'] === undefined || num(value['publishedAt'])))
  keep('fails', (value) => isRecord(value) && str(value['version']) && num(value['count']) && str(value['words']) && (value['after'] === undefined || num(value['after'])))
  keep('nameFails', (value) => isRecord(value) && str(value['version']) && num(value['count']))
  return saved as AutoSaved
}
