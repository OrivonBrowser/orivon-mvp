// Which main-frame loads Orivon cancelled before sending them, and why, so the sheet over the tab can say so instead of
// naming an extension. Pure: no `electron` import.

/**
 * Why a load was cancelled because its name is under a found domain (`found-domain-fence.ts`): `found-proxy` and `found-tunnel`, the domain was found for the person's
 * own proxy or for a tunnel integration and the tab's session does not go through it; `found-off`, the domain is switched off.
 */
export type FoundRefusal = 'found-proxy' | 'found-tunnel' | 'found-off'

/**
 * Why a load was cancelled: a `FoundRefusal`; `would-see`, its name is one the verifier serves and the session's proxy would carry it; `unsure`, the
 * session did not say which proxy it would use; `unasked`, it was not asked, since the system's settings may run a script; `plain`, its name is one the verifier serves and it asked for plain http; `sign-in`, its name is
 * on the integration path and the computer's proxy asks for a sign-in that Orivon cannot pass on; `untold`, its name is on the integration path and nothing could be told yet of the system's proxy settings.
 */
export type LoadRefusal = FoundRefusal | 'would-see' | 'unsure' | 'plain' | 'sign-in' | 'untold' | 'unasked'

/** What the sheet over a tab needs to tell a cancelled load from any other failed one. */
export interface LoadRefusals<Reason extends string = LoadRefusal> {
  /** Remembers that the main-frame load of `url` in the web contents `contentsId` was cancelled for `reason`; a request that belongs to no web contents is not remembered. Each cancelled load is one note. */
  readonly note: (contentsId: number | undefined, url: string, reason: Reason) => void
  /** Why the load that failed at `url` in `contentsId` was cancelled, or undefined when it was not one of these; defined once for each load that was cancelled, so a failure with no cancelled load behind it is none of these. */
  readonly claims: (contentsId: number, url: string) => Reason | undefined
}

/** How long a cancelled load is remembered: the failure it ends in is reported at once, so a note older than this was never claimed and is not a later load's. */
export const LOAD_REFUSAL_MEMORY_MS = 30_000

/**
 * The newest refusal of each of at most `limit` web contents: a tab that is gone leaves one behind, and the oldest goes first. A tab can cancel the same address more than once before the first
 * failure is reported, and each failure claims one of them, so a refusal is counted by the loads cancelled for it and ends with the last of those.
 */
export function createLoadRefusals<Reason extends string = LoadRefusal> (limit = 64, now: () => number = Date.now): LoadRefusals<Reason> {
  const refused = new Map<number, { readonly url: string, readonly reason: Reason, readonly loads: number, readonly at: number }>()
  return {
    note (contentsId, url, reason) {
      if (contentsId === undefined) return
      const at = now()
      const before = refused.get(contentsId)
      refused.delete(contentsId)
      refused.set(contentsId, { url, reason, loads: before?.url === url && at - before.at < LOAD_REFUSAL_MEMORY_MS ? before.loads + 1 : 1, at })
      while (refused.size > limit) refused.delete(refused.keys().next().value as number)
    },
    claims (contentsId, url) {
      const found = refused.get(contentsId)
      if (found?.url !== url) return undefined
      if (now() - found.at >= LOAD_REFUSAL_MEMORY_MS) {
        refused.delete(contentsId)
        return undefined
      }
      if (found.loads > 1) refused.set(contentsId, { ...found, loads: found.loads - 1 })
      else refused.delete(contentsId)
      return found.reason
    }
  }
}

/** The refusals of this run, shared by the guards on every session and the sheet. */
export const loadRefusals: LoadRefusals = createLoadRefusals()
