// The `evmcode:` identifier of the contract an operation calls, for the providers that file a per-person copy under its code
// (docs/architecture/web3-score-provider.md section Identifiers). Only a proven answer names a copy: the light client checks the
// code and then the ERC-1967 implementation slot at the block the code was read at; an answer from any other node reads as none.
import { CHAIN_PARAMS } from '../../protocols/verifier-host/chain-params.js'
import { ETH_NETWORKS } from '../../protocols/verifier-host/protocol.js'
import type { EthNetwork } from '../../protocols/verifier-host/protocol.js'
import type { CopyRead, NoCodeId } from '../../trust/operation-mix.js'
import { evmChainNumber, evmcodeFor } from '../../trust/operation-subject.js'
import type { OperationTarget } from '../../trust/operation-subject.js'
import { codeShapeHash } from '../../wallet/eth/code-shape.js'
import type { ProvenRead, ProvenReadOptions } from '../standards/builtin-providers/eth-net.js'

/** The slot an ERC-1967 proxy keeps its implementation in: keccak-256("eip1967.proxy.implementation") minus one. */
export const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'

/** The whole read, code and slot, must end before a confirmation's wait does (operation-score.ts) so that a bucket can still be asked. */
export const COPY_READ_MS = 1_200

const WORD_BYTES = 32

export type ProvenReader = (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>

export interface CopyReaderDeps {
  readonly provenRead: ProvenReader
  /** The internal principal the reads are made as. */
  readonly caller: string
  /** Overrides `COPY_READ_MS`; a test supplies its own. */
  readonly deadlineMs?: number
}

/** `origin` is the app the operation is for, so the read leaves by that app's route, as the balances do. Never throws. */
export type CopyReader = (target: OperationTarget, origin?: string) => Promise<CopyRead>

/** The light client's network of a chain: mainnet when it is, a test network by its chain id, none for a chain it does not follow. */
function networkOf (chain: number): EthNetwork | undefined {
  return ETH_NETWORKS.find((network) => CHAIN_PARAMS[network].chainId === chain)
}

/** The slot word as the 32 bytes `evmcodeFor` takes: a node may leave a word's leading zeros out. Too long a word stays as it is, to be refused. */
function wordOf (value: Uint8Array): Uint8Array {
  if (value.length >= WORD_BYTES) return value
  const word = new Uint8Array(WORD_BYTES)
  word.set(value, WORD_BYTES - value.length)
  return word
}

const isBlock = (block: number | undefined): block is number => block !== undefined && Number.isSafeInteger(block) && block >= 0

const none = (why: NoCodeId): CopyRead => ({ kind: 'none', why })

export function createCopyReader (deps: CopyReaderDeps): CopyReader {
  const deadlineMs = deps.deadlineMs ?? COPY_READ_MS
  return async (target, origin) => {
    const chain = evmChainNumber(target.chainId)
    const network = chain === undefined ? undefined : networkOf(chain)
    if (network === undefined) return none('not-proven')
    const address = target.address.toLowerCase()
    const controller = new AbortController()
    const began = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const expired = new Promise<'expired'>((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve('expired') }, deadlineMs)
    })
    const read = async (fn: string, args: readonly unknown[]): Promise<ProvenRead | 'expired' | 'failed'> => {
      const options: ProvenReadOptions = {
        caller: deps.caller,
        ...(origin === undefined ? {} : { onBehalfOf: origin }),
        signal: controller.signal,
        deadlineMs: Math.max(1, deadlineMs - (Date.now() - began)),
        ...(network === 'mainnet' ? {} : { network })
      }
      const answered = (async () => await deps.provenRead(fn, args, options))().catch(() => 'failed' as const)
      return await Promise.race([answered, expired])
    }
    const refused = (answer: 'expired' | 'failed'): CopyRead => none(answer === 'expired' || controller.signal.aborted ? 'timeout' : 'not-proven')
    try {
      const code = await read('getCode', [address, 'latest'])
      if (code === 'expired' || code === 'failed') return refused(code)
      if (!code.proven || !(code.value instanceof Uint8Array) || !isBlock(code.block)) return none('not-proven')
      const shape = codeShapeHash(code.value)
      if (shape === undefined) return none('no-code')
      const slot = await read('getStorageAt', [address, IMPLEMENTATION_SLOT, `0x${code.block.toString(16)}`])
      if (slot === 'expired' || slot === 'failed') return refused(slot)
      if (!slot.proven || !(slot.value instanceof Uint8Array) || slot.block !== code.block) return none('not-proven')
      const id = evmcodeFor(target.chainId, shape, wordOf(slot.value))
      return id === undefined ? none('slot-not-address') : { kind: 'read', id }
    } finally {
      clearTimeout(timer)
    }
  }
}
