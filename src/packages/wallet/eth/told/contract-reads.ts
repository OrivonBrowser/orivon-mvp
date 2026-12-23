// What a node says about a contract a name system declares: its code, the two ERC-1967 words at the block the code was read at and the declared implementation's code, and
// what a view of the contract answers. An answer the node did not prove is kept and said so; a read that did not come back is left out, which `checkCode` reads as unread and never as a match.
import type { NameCallContract } from '../../../../contracts/index.js'
import { ERC1967_BEACON_SLOT, ERC1967_IMPLEMENTATION_SLOT } from './code-walk.js'
import type { ChainReads } from './code-walk.js'
import type { ProvenAnswer, Reading } from './chain.js'

const WORD_BYTES = 32

/** The 32-byte word as `0x` and 64 digits: a node may leave a word's leading zeros out. A longer answer is no word. */
function wordOf (value: Uint8Array): string | undefined {
  if (value.length > WORD_BYTES) return undefined
  return `0x${Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('').padStart(WORD_BYTES * 2, '0')}`
}

/** What the node answered about one contract, and whether it proved every answer it gave. */
export interface ContractReads {
  readonly reads: ChainReads
  readonly proven: boolean
}

export async function readContract (entry: NameCallContract, reading: Reading): Promise<ContractReads> {
  const found: { -readonly [K in keyof ChainReads]: ChainReads[K] } = {}
  let proven = true
  let answered = false
  const ask = async (fn: string, args: readonly unknown[]): Promise<ProvenAnswer | undefined> => {
    const answer = await reading.ask(fn, args)
    if (answer === undefined) return undefined
    answered = true
    if (answer.proven !== true) proven = false
    return answer
  }
  const codeAt = async (address: string, block: string): Promise<Uint8Array | undefined> => {
    const answer = await ask('getCode', [address, block])
    return answer?.value instanceof Uint8Array ? answer.value : undefined
  }
  const slotAt = async (slot: string, block: string, pinned: number | undefined): Promise<string | undefined> => {
    const answer = await ask('getStorageAt', [entry.address, slot, block])
    if (!(answer?.value instanceof Uint8Array) || (pinned !== undefined && answer.block !== pinned)) return undefined
    return wordOf(answer.value)
  }
  const run = (async () => {
    const first = await ask('getCode', [entry.address, 'latest'])
    if (first?.value instanceof Uint8Array) found.code = first.value
    const pinned = first?.block !== undefined && Number.isSafeInteger(first.block) && first.block >= 0 ? first.block : undefined
    const block = pinned === undefined ? 'latest' : `0x${pinned.toString(16)}`
    await Promise.all([
      slotAt(ERC1967_IMPLEMENTATION_SLOT, block, pinned).then((word) => { found.implementationSlot = word }),
      slotAt(ERC1967_BEACON_SLOT, block, pinned).then((word) => { found.beaconSlot = word }),
      entry.implementation === undefined ? undefined : codeAt(entry.implementation.address, block).then((code) => { found.implementationCode = code })
    ])
  })()
  await Promise.race([run.catch(() => undefined), reading.expired])
  return { reads: { ...found }, proven: proven && answered }
}

/** What the contract answers to a view call at the newest block, with the offchain lookup left unfollowed; undefined for a revert, a lookup, a read that was not made in time. */
export async function callContract (entry: Pick<NameCallContract, 'address'>, data: Uint8Array, reading: Reading): Promise<{ readonly data: Uint8Array, readonly proven: boolean } | undefined> {
  const answer = await reading.ask('call', [{ to: entry.address, data }, 'latest', { ccipRead: false }])
  const value = answer?.value as { readonly data?: unknown } | null | undefined
  return answer !== undefined && value?.data instanceof Uint8Array ? { data: value.data, proven: answer.proven === true } : undefined
}
