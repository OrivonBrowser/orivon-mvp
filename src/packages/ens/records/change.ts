// What the record page does when the person presses Change: the address is checked as a contenthash, the one transaction is judged, signed and sent as `set-record.ts` does, and what happened is
// said in words. The page's `orivon.use` is a site's: it gives plain values, so every answer of the nodes is taken as not proven, and it asks the person for each code before it is used.
import { bytesToHex } from 'viem'
import type { OrivonUse } from '../../../contracts/index.js'
import { writeContenthash } from '../../../standards/record-writing.js'
import { CONTENTHASH_TYPES } from '../integration/contenthash-forms.js'
import type { Handle } from '../integration/use-nodes.js'
import { setRecord } from './set-record.js'
import type { SetRecordAnswer, SetRecordDeps } from './set-record.js'

/** How long a change may take from the press to the end of the wait for it to be seen: the person's time at the sheet is within it. */
const CHANGE_MS = 10 * 60_000

export const NOT_AN_ADDRESS = 'a contenthash is an ipfs://, ipns:// or bzz:// address with no path'
export const NO_NODE = 'no Ethereum node is set to answer'

type Read = (...args: unknown[]) => Promise<unknown>

/** A site's handle, each function of which resolves its plain value, as the handle `set-record.ts` reads: `{ value, proven }`, with nothing proven. */
export function unproven (handle: Readonly<Record<string, Read | undefined>>): Handle {
  return Object.fromEntries(Object.entries(handle).flatMap(([name, read]) => read === undefined ? [] : [[name, async (...args: unknown[]) => ({ value: await read(...args), proven: false })]]))
}

/** What the person is told of an answer: what was done, or why nothing was signed or sent. */
export function wordsOf (answer: SetRecordAnswer, name: string): string {
  switch (answer.status) {
    case 'seen': return `${name} now points to ${answer.value ?? 'the new address'}${answer.proven === true ? ', checked on this computer' : ', as your Ethereum nodes say'}.`
    case 'sent': return `The change of ${name} was sent${answer.transaction === undefined ? '' : ` (${answer.transaction})`} and is not on the chain yet.`
    case 'declined': return 'You did not confirm the change: nothing was signed or sent.'
    case 'not-manager': return `Your account does not control ${name}: nothing was signed or sent.`
    case 'no-resolver': return `${name} has no resolver to change: nothing was signed or sent.`
    case 'failed': return `The change of ${name} was sent and failed on the chain.`
  }
}

/** Changes where `name` points to `address`, and says how it ended. Never throws: a failure is its words. */
export async function changeRecord (use: OrivonUse, signal: AbortSignal, name: string, address: string, now: () => number = Date.now): Promise<string> {
  const encoded = writeContenthash(address.trim(), CONTENTHASH_TYPES)
  if (!encoded.ok) return NOT_AN_ADDRESS
  const deps: SetRecordDeps = {
    nodes: async () => {
      const handle = await use('ETH_NET_0_1_READONLY')
      if (handle === null) throw new Error(NO_NODE)
      return unproven(handle as unknown as Readonly<Record<string, Read | undefined>>)
    },
    refusal: (reason) => new Error(reason),
    unavailable: (words) => new Error(words),
    log: () => {},
    now
  }
  try {
    return wordsOf(await setRecord({ use, signal, deadlineAt: now() + CHANGE_MS }, deps, name.trim(), bytesToHex(encoded.bytes), encoded.address), name.trim())
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
