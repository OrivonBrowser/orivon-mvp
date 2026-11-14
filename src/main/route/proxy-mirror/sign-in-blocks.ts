// The computer's settings that a proxy's sign-in blocked the bridge for. A block lapses after `SIGN_IN_RETRY_MS`, so the bridge is tried once
// more: a proxy that remembers its client once the person has signed in on the system's own config (a tab's prompt) then carries what it
// refused. Orivon passes no sign-in on; a retry that meets the 407 again blocks the setting for another interval. A proxy that asks for a
// scheme only a connection can answer (NTLM, Negotiate) remembers nobody, so its block never lapses. Pure over a clock.

/**
 * How long a setting stays blocked. Provisional: each retry puts the sessions on the bridge until the first 407 sends them back, so every load that
 * starts on the bridge in that window fails, and a person who signed in is carried again within this long. What would settle it is a measured need.
 */
export const SIGN_IN_RETRY_MS = 10 * 60_000

export interface SignInBlocks {
  /** Whether `key` is blocked now: a sign-in met it less than the retry interval ago, or asked for a scheme only a connection can answer. */
  readonly has: (key: string) => boolean
  /** Blocks `key` from now on, for a whole interval; for good when `connectionBased`, which no later call lifts. */
  readonly add: (key: string, connectionBased?: boolean) => void
  /** How many blocks have lapsed so far: it moves when a block does, so a pass that looks at it sees a retry as a change of its inputs. */
  readonly lapsed: () => number
}

export function createSignInBlocks (now: () => number = Date.now): SignInBlocks {
  const blockedAt = new Map<string, number>()
  const standing = new Set<string>()
  let gone = 0
  const sweep = (): void => {
    for (const [key, at] of blockedAt) {
      if (now() - at < SIGN_IN_RETRY_MS) continue
      blockedAt.delete(key)
      gone += 1
    }
  }
  return {
    has: (key) => { sweep(); return standing.has(key) || blockedAt.has(key) },
    add: (key, connectionBased = false) => {
      if (standing.has(key)) return
      if (connectionBased) {
        blockedAt.delete(key)
        standing.add(key)
        return
      }
      blockedAt.set(key, now())
    },
    lapsed: () => { sweep(); return gone }
  }
}
