// What the specs that send Ethereum transactions one after another share to stand a chain up without a node of the build: the site of the network node that is a page and mines what it is
// sent (`test/apps/integrations/node-pages/eth-chain/`) is installed on a rig started with `ethNode: 'chain'`, and `ethChain` is the spec's hand on the chain that page holds. The chain is in
// the page, so a spec runs it and reads it through the functions the page puts on its window (`chainHold`, `chainRelease`, `chainSetCall`, `chainOnMined`, `chainReverts`,
// `chainTakeNonce`, `chainSnapshot`, `chainNonce`), asking the host of the node, each with the one argument the host seam hands a page function.
import type { ElectronApplication } from 'playwright'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { seam } from './channel-support.js'
import { ETH_NODE_ID, installEthNode } from './eth-node-support.js'

/** A transaction a send carried and the node took. Addresses and hex are lower case. */
export interface SentTransaction {
  readonly raw: string
  readonly hash: string
  /** The address the signature recovers to. */
  readonly from: string
  readonly nonce: number
  readonly to: string
  readonly data: string
  readonly value: bigint
  readonly chainId: number
  readonly gas: bigint
  readonly maxFeePerGas: bigint
  readonly maxPriorityFeePerGas: bigint
  /** The head when the node took it. */
  readonly headWhenSent: number
}

export interface MinedTransaction {
  readonly tx: SentTransaction
  readonly block: number
  /** 0 for a transaction whose data a spec marked in `reverts`. */
  readonly status: 0 | 1
  readonly gasUsed: bigint
  readonly effectiveGasPrice: bigint
  /** True for one `takeNonce` made, which no send carried (its `tx.raw` is empty). */
  readonly foreign: boolean
}

/** A call the node was asked, as it was handed it. */
export interface ReadCall {
  readonly to: string | null
  readonly data: string
  readonly from: string | null
  /** The block the call named, `latest` when it named none. */
  readonly block: string
}

/** What the node holds of the transactions it was given. */
export interface ChainSnapshot {
  readonly head: number
  readonly sent: readonly SentTransaction[]
  readonly mined: readonly MinedTransaction[]
  /** The transactions taken and not yet in a block, in the order they were taken. */
  readonly pending: readonly SentTransaction[]
  /** How many times each raw transaction reached `sendRawTransaction`, taken or refused. */
  readonly sendCounts: ReadonlyMap<string, number>
  readonly calls: readonly ReadCall[]
}

/** Which transactions the node keeps out of every block when it takes them: all (`true`), none (`false`), or those that match every member given. */
export type Hold = boolean | { readonly data?: string, readonly nonce?: number, readonly from?: string }

/** What a call answers: its bytes, or a revert with its data. */
export type CallAnswer = string | { readonly revert: string }

export interface EthChain {
  /** Everything the node holds, read at once: a spec that reads several things reads them from one. */
  readonly snapshot: () => Promise<ChainSnapshot>
  readonly sent: () => Promise<readonly SentTransaction[]>
  readonly mined: () => Promise<readonly MinedTransaction[]>
  /** The transactions taken and not yet in a block. */
  readonly pending: () => Promise<readonly SentTransaction[]>
  /** The calls that were made to `to` with `data`, in order. */
  readonly callsTo: (to: string, data: string) => Promise<readonly ReadCall[]>
  /** The count of an address in the head's block. */
  readonly nonceOf: (address: string) => Promise<number>
  /** Keeps the transactions taken from now on out of every block until `release`. Setting it to false does not release what is held. */
  readonly hold: (spec: Hold) => Promise<void>
  /** Puts held transactions into blocks: all, or the first `count` taken. What is behind a nonce that is not in a block waits. */
  readonly release: (count?: number) => Promise<ReadonlyArray<{ readonly hash: string, readonly block: number, readonly status: number }>>
  /** What `to` answers to a call with `data` from the head's block on, whoever calls. */
  readonly setCall: (to: string, data: string, answer: CallAnswer) => Promise<void>
  /** Sets the calls given after a transaction with `data` is mined and did not revert, in the block it is in. */
  readonly onMined: (data: string, calls: ReadonlyArray<{ readonly to: string, readonly data: string, readonly answer: CallAnswer }>) => Promise<void>
  /** Makes the transactions with `data` mine with status 0. */
  readonly reverts: (data: string) => Promise<void>
}

interface PlainTransaction extends Omit<SentTransaction, 'value' | 'gas' | 'maxFeePerGas' | 'maxPriorityFeePerGas'> {
  readonly value: string
  readonly gas: string
  readonly maxFeePerGas: string
  readonly maxPriorityFeePerGas: string
}
interface PlainMined extends Omit<MinedTransaction, 'tx' | 'gasUsed' | 'effectiveGasPrice'> {
  readonly tx: PlainTransaction
  readonly gasUsed: string
  readonly effectiveGasPrice: string
}
interface PlainSnapshot {
  readonly head: number
  readonly sent: readonly PlainTransaction[]
  readonly mined: readonly PlainMined[]
  readonly pending: readonly PlainTransaction[]
  readonly sendCounts: ReadonlyArray<readonly [string, number]>
  readonly calls: readonly ReadCall[]
}

const transactionOf = (plain: PlainTransaction): SentTransaction => ({ ...plain, value: BigInt(plain.value), gas: BigInt(plain.gas), maxFeePerGas: BigInt(plain.maxFeePerGas), maxPriorityFeePerGas: BigInt(plain.maxPriorityFeePerGas) })
const minedOf = (plain: PlainMined): MinedTransaction => ({ ...plain, tx: transactionOf(plain.tx), gasUsed: BigInt(plain.gasUsed), effectiveGasPrice: BigInt(plain.effectiveGasPrice) })

/** The spec's hand on the chain the node installed from `origin` holds; the host of the node is started, so the page is running and its chain is the one every send reaches. */
export async function installEthChain (app: ElectronApplication, origin: string): Promise<EthChain> {
  await installEthNode(app, origin)
  const principal = integrationPrincipal(origin, ETH_NODE_ID) ?? ''
  const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', principal)
  expect(started.ok, `the host of the chain node started: ${JSON.stringify(started)}`).toBe(true)
  // The host seam hands a page function one argument: a function that takes several takes them as the members of one object.
  const page = async <T>(name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', principal, name, argument)
  const snapshot = async (): Promise<ChainSnapshot> => {
    const plain = await page<PlainSnapshot>('chainSnapshot')
    return { head: plain.head, sent: plain.sent.map(transactionOf), mined: plain.mined.map(minedOf), pending: plain.pending.map(transactionOf), sendCounts: new Map(plain.sendCounts), calls: plain.calls }
  }
  return {
    snapshot,
    sent: async () => (await snapshot()).sent,
    mined: async () => (await snapshot()).mined,
    pending: async () => (await snapshot()).pending,
    callsTo: async (to, data) => (await snapshot()).calls.filter((call) => call.to?.toLowerCase() === to.toLowerCase() && call.data.toLowerCase() === data.toLowerCase()),
    nonceOf: async (address) => await page<number>('chainNonce', address),
    hold: async (spec) => { await page('chainHold', spec) },
    release: async (count) => await page('chainRelease', count),
    setCall: async (to, data, answer) => { await page('chainSetCall', { to, data, answer }) },
    onMined: async (data, calls) => { await page('chainOnMined', { data, calls }) },
    reverts: async (data) => { await page('chainReverts', data) }
  }
}
