// The computer's settings that a proxy's sign-in blocked the bridge for. A block lapses after `SIGN_IN_RETRY_MS`, so the bridge is tried once
// more: a proxy that remembers its client once the person has signed in on the system's own config (a tab's prompt) then carries what it
// refused. Orivon passes no sign-in on; a retry that meets the 407 again blocks the setting for another interval. Pure over a clock.

/**
 * How long a setting stays blocked. Provisional: each retry puts the sessions on the bridge until the first 407 sends them back, so a load
 * under way at that moment fails once; a person who signed in is carried again within this long. What would settle it is a measured need.
 */
export const SIGN_IN_RETRY_MS = 10 * 60_000

export interface SignInBlocks {
  /** Whether `key` is blocked now: a sign-in met it less than the retry interval ago. */
  readonly has: (key: string) => boolean
  /** Blocks `key` from now on, for a whole interval. */
  readonly add: (key: string) => void
  /** How many blocks have lapsed so far: it moves when a block does, so a pass that looks at it sees a retry as a change of its inputs. */
  readonly lapsed: () => number
}

export function createSignInBlocks (now: () => number = Date.now): SignInBlocks {
  const blockedAt = new Map<string, number>()
  let gone = 0
  const sweep = (): void => {
    for (const [key, at] of blockedAt) {
      if (now() - at < SIGN_IN_RETRY_MS) continue
      blockedAt.delete(key)
      gone += 1
    }
  }
  return {
    has: (key) => { sweep(); return blockedAt.has(key) },
    add: (key) => { blockedAt.set(key, now()) },
    lapsed: () => { sweep(); return gone }
  }
}
