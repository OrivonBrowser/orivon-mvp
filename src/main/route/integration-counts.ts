// What a front that carries integration-path hosts did, as counts and a fixed word for the last refusal: the numbers `orivon://report`
// shows (`name-router-hook.ts` reads them), so a person who reports a name that did not open can say which way the front took it.
// Never a host, an address or a URL. Pure: no `electron`.

import { setNameFrontsReader } from '../diagnostics/name-router-hook.js'

/** Which front: the one for the sessions that follow the computer, the bridge for those whose setting is not copied, the tunnels' (one count for all of them), the name relay's, and the apps' third-party reach (one count for all of them). */
export type FrontLabel = 'name' | 'bridge' | 'tunnel' | 'relay' | 'reach'

/** How the front took a host: the verifier serves it (`content`, error pages included), it dials an address the chain gave, or it dials by name the way the engine does; `refused` carried nothing. */
export type FrontOutcome = 'content' | 'address' | 'engine' | 'refused'

/** Why a front carried nothing, in words that name no host. */
export type RefusalReason =
  | 'not-integration'
  | 'spelling'
  | 'port'
  | 'no-listener'
  | 'outcome-failed'
  | 'outcome-timeout'
  | 'busy'
  | 'no-public-address'
  | 'dial-failed'
  | 'answer-moved'
  | 'abandoned'

export interface FrontReading {
  readonly label: FrontLabel
  readonly content: number
  readonly address: number
  readonly engine: number
  readonly refused: number
  /** The reason of the latest refusal; null while none was. */
  readonly lastRefusal: RefusalReason | null
  /** Whether the front is listening, for the front that has a listener of its own (the name front); absent for the others. */
  readonly listening?: boolean
}

export interface FrontCounts {
  /** Counts a host the front carried (`content`, `address`, `engine`). */
  readonly carried: (outcome: Exclude<FrontOutcome, 'refused'>) => void
  /** Counts a host the front would not carry. */
  readonly refused: (reason: RefusalReason) => void
  readonly reading: () => FrontReading
}

/** `listening`, for a front with a listener of its own, says whether it is up now: a report then tells a front that never started from one that was never asked. */
export function createFrontCounts (label: FrontLabel, listening?: () => boolean): FrontCounts {
  const counted = { content: 0, address: 0, engine: 0, refused: 0 }
  let last: RefusalReason | null = null
  return {
    carried: (outcome) => { counted[outcome] += 1 },
    refused: (reason) => { counted.refused += 1; last = reason },
    reading: () => ({ label, ...counted, lastRefusal: last, ...(listening === undefined ? {} : { listening: listening() }) })
  }
}

const registered = new Map<FrontLabel, FrontCounts>()

/** Makes `counts` what a report says of its front, in place of an earlier one of the same label. Returns it. */
export function registerFrontCounts (counts: FrontCounts): FrontCounts {
  registered.set(counts.reading().label, counts)
  setNameFrontsReader(frontReadings)
  return counts
}

/** What every registered front did, in the order name, bridge, tunnel, relay, reach. */
export function frontReadings (): readonly FrontReading[] {
  return (['name', 'bridge', 'tunnel', 'relay', 'reach'] as const).flatMap((label) => {
    const counts = registered.get(label)
    return counts === undefined ? [] : [counts.reading()]
  })
}
