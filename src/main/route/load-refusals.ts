// What the sheet over a tab needs to tell a load a guard cancelled from any other failed load: the guard notes the main-frame
// load it cancelled and why, and the sheet claims it when that load fails. One memory for every guard that cancels a load
// (`onion-guard.ts`, `pending-namespace-guard.ts`). Pure.

export interface LoadRefusals<Reason> {
  /** Remembers that the main-frame load of `url` in the web contents `contentsId` was cancelled for `reason`; a request that belongs to no web contents is not remembered. */
  readonly note: (contentsId: number | undefined, url: string, reason: Reason) => void
  /** Why the load that failed at `url` in `contentsId` was cancelled, once per refusal; undefined for any other load. */
  readonly claims: (contentsId: number, url: string) => Reason | undefined
}

/** The newest refusal of each of at most `limit` web contents: a tab that is gone leaves one behind, and the oldest goes first. */
export function createLoadRefusals<Reason> (limit = 64): LoadRefusals<Reason> {
  const refused = new Map<number, { readonly url: string, readonly reason: Reason }>()
  return {
    note (contentsId, url, reason) {
      if (contentsId === undefined) return
      refused.delete(contentsId)
      refused.set(contentsId, { url, reason })
      while (refused.size > limit) refused.delete(refused.keys().next().value as number)
    },
    claims (contentsId, url) {
      const held = refused.get(contentsId)
      if (held?.url !== url) return undefined
      refused.delete(contentsId)
      return held.reason
    }
  }
}
