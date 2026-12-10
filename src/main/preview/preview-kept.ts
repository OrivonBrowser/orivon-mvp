// Whether the site still keeps the content a preview shows. A preview reads its files from the node, which fetches from the network what
// it lacks; the one thing that keeps a read on this computer is that the content's root is pinned in the site's own space, so the root is
// looked up before a file is answered. The answer is held for a few seconds so a page of many files asks once, and only a list that was
// read is held: a list that could not be read is "no" for this file and asked again for the next.

import { canonicalContentId } from '../../standards/content-id.js'

export interface KeptCheckInputs {
  readonly cid: string
  /** The content ids the site keeps now; undefined when the list could not be had. */
  readonly list: () => Promise<readonly string[] | undefined>
  readonly now: () => number
  readonly holdMs: number
}

export function createKeptCheck (inputs: KeptCheckInputs): (signal: AbortSignal) => Promise<boolean> {
  const wanted = canonicalContentId(inputs.cid) ?? inputs.cid
  let held: { readonly at: number, readonly kept: boolean } | undefined
  let asking: Promise<boolean> | undefined

  async function ask (): Promise<boolean> {
    let listed: readonly string[] | undefined
    try {
      listed = await inputs.list()
    } catch {
      return false
    }
    if (listed === undefined) return false
    const kept = listed.some((cid) => (canonicalContentId(cid) ?? cid) === wanted)
    held = { at: inputs.now(), kept }
    return kept
  }

  return async (signal) => {
    signal.throwIfAborted()
    if (held !== undefined && inputs.now() - held.at < inputs.holdMs) return held.kept
    asking ??= ask().finally(() => { asking = undefined })
    return await asking
  }
}
