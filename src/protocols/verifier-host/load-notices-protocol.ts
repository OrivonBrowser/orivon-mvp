// What the verifier host tells main about a load of a name while it runs: that a source was held back (the person is to be asked), and
// the steps the load has taken so far (what the loading screen and a bug report read). `protocol.ts` re-exports it, so the host's whole
// vocabulary stays one import.

import type { LoadSteps } from '../resolution/progress.js'
import type { FetchRoute } from './protocol.js'

/**
 * A load of `host` reached a row nothing can check while the shell held the site back from one, and was answered with the holding page. `server`: the web server the row would load from.
 * `navigation`: the request was a page load, not a file. Main asks about the site `host` names, in the tabs showing it, whatever page the request came from.
 */
export interface SourceHeldNotice {
  readonly type: 'source-held'
  readonly host: string
  readonly row: string
  readonly server?: string
  /** The Ethereum node, or with `resolver` the installed name resolver, that said where the name points without proving it, for a load held because of that and not because of a server. */
  readonly node?: string
  readonly resolver?: true
  /** With `resolver`: the handle main gave that name resolver, and the handles main gave the providers its own reads went through. Main's words, which main checks against the lists it handed out before it words a question. */
  readonly resolverRow?: string
  readonly readThrough?: readonly string[]
  readonly navigation: boolean
}

/** The fewest milliseconds between two `load-progress` messages of one load; the message that ends the load is sent at once. */
export const LOAD_PROGRESS_INTERVAL_MS = 250
/** The longest `partition` a `load-progress` may carry: an origin, as the shell names the page a request came from. */
export const MAX_LOAD_PARTITION = 300

/**
 * The steps of a load of `host` in the space `partition` (the origin of the page the load is for) as they stand: `LoadSteps` is the whole
 * list every time, the latest replacing the one before. Sent at most once every `LOAD_PROGRESS_INTERVAL_MS` for a load, and always when the load ends.
 * `route`: how the load's fetches leave, so the same name opened direct and through a tunnel are two loads.
 */
export interface LoadProgressNotice {
  readonly type: 'load-progress'
  /** The request's host exactly: `vitalik.eth`, `<cid>.ipfs.orivon`. */
  readonly host: string
  readonly partition: string
  readonly route: FetchRoute
  readonly steps: LoadSteps
}
