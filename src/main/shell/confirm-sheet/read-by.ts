import type { ScoreLevel } from '../../../trust/website-level.js'

/**
 * Who read the facts of the request: the Crypto's row name and its level (null when it has none), and whether its words are an integration's (`quoted`: the sheet draws them as
 * quoted words under that name and never as its own) or the browser's own code's. Set by main for the Crypto whose `read` answered the facts, and for no other reading.
 */
export interface ReadBy {
  readonly name: string
  readonly level: ScoreLevel | null
  readonly quoted: boolean
}
