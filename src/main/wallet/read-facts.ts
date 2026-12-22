// What the reader of a prepared request answered: the Crypto of the job reads it, or the browser's own decoder when the browser confirmed something of it, and the sheet names who read.
import { answeredKeysOf } from '../../wallet/answer-check.js'
import type { CryptoFacts, CryptoIdentity, ReadHints } from '../../wallet/crypto.js'
import { providerNameShown } from '../../trust/provider-name.js'
import type { ConfirmChip, ConfirmFacts, ConfirmRow, ReadBy } from '../shell/confirm-sheet/confirm-spec.js'
import { factsFromLine } from './confirm-facts.js'
import type { SignFlowDeps, SignJob } from './sign-flow.js'

/** The facts a Crypto answered, drawn as an integration's words: every row is the request's own and never the shell's, whatever its label says, and every chip is the Crypto's and never one of the browser's flags. */
export const quoted = (facts: CryptoFacts): ConfirmFacts => ({
  headline: facts.headline,
  rows: facts.rows.map((row): ConfirmRow => ({ label: row.label, value: row.value, payload: true })),
  chips: facts.chips.map((chip): ConfirmChip => ({ kind: chip.kind, text: chip.text, quoted: true }))
})

/** Whether the browser itself confirmed something of a request that no Crypto is told: a call to a contract a name system declared, which it read from the node. */
const confirmedByBrowser = (hints: ReadHints): boolean => hints.eth?.nameCall !== undefined

/** Who a sheet names as the reader of what the browser's own decoder read and confirmed, in the browser's own name and rating. */
export const BROWSER_READER: ReadBy = { name: 'Orivon', level: null, quoted: false }

/**
 * What the reader of a job answered for its request, and who it was: the facts, or undefined when it could not read them. A job with no Crypto is read by the decoder of its code, with no reader named.
 * A request the browser confirmed something of is read by the browser's own decoder, whichever installed Crypto prepared it (the test is the hints the browser holds, never which Crypto it is), and
 * the sheet names the browser as its reader: it states what the browser confirmed and no Crypto's words stand in for it.
 */
export async function readFacts (deps: Pick<SignFlowDeps, 'decode' | 'levelOfRow'>, job: Pick<SignJob, 'session' | 'code' | 'request' | 'style' | 'crypto'>, hints: ReadHints): Promise<{ readonly facts: ConfirmFacts, readonly readBy?: ReadBy } | undefined> {
  const { crypto, request } = job
  if (crypto === undefined || (!crypto.by.browser && confirmedByBrowser(hints))) {
    const outcome = await deps.decode(job.code, request.payload, hints.btc, hints.eth)
    return outcome.ok ? { facts: factsFromLine(outcome.facts, job.style), ...(crypto === undefined ? {} : { readBy: BROWSER_READER }) } : undefined
  }
  const read = await crypto.read(request, hints, answeredKeysOf(request, job.session))
  if (!read.ok) return undefined
  return { facts: crypto.by.browser ? read.facts : quoted(read.facts), readBy: readByOf(deps, crypto.by) }
}

/** Who read a request: the browser's own code under its row's name, or an integration under the name it gave itself, qualified when that name would pass for the browser's, with the level its row holds. */
export function readByOf (deps: Pick<SignFlowDeps, 'levelOfRow'>, by: CryptoIdentity): ReadBy {
  return { name: by.browser ? by.name : providerNameShown(by.name, []), level: deps.levelOfRow?.(by.id) ?? null, quoted: !by.browser }
}
