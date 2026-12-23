// Any coin's side of the one sender: the browser itself sends the bytes the person signed, and what became of them is the `look` of the Crypto that answers for the coin. No Crypto is ever handed bytes to
// send. It says what the chain shows; what the browser knows of its own sends stays here. The spender of the coins of a send is asked for no more often than `SPEND_READ_STEP_MS`, and never inside the grace of a send. A transaction this
// wallet signed that no node showed is never believed to have taken the coins of another, whatever the Crypto says. A Crypto that does not answer has said nothing.
import { hexToBytes } from '@noble/hashes/utils.js'
import type { CryptoMoney, Looked } from '../../wallet/crypto-money.js'
import { codeOfLeg } from '../leg-names.js'
import { isShown } from './chain-port.js'
import type { ChainPort, Seen } from './chain-port.js'
import type { Graces, LegState, PendingStep } from './executor.js'
import { sentLately, SPEND_READ_STEP_MS } from './executor.js'
import type { EthPort } from './ports.js'
import { signedInputs } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'

/** The money of the active Crypto of a coin, every read of which is made for the site `payer`; undefined while no Crypto of it is active. */
export type MoneyFor = (code: string, payer: string, signal: AbortSignal) => CryptoMoney | undefined

/** What the port reads of a signed transaction to follow it: a leg's own, or one a leg sent ahead of it. */
export type Followed = Pick<LegState, 'network' | 'code' | 'payer' | 'chainId' | 'from' | 'nonce' | 'signedHex' | 'txid' | 'move' | 'phase' | 'signedAt' | 'broadcastAt'>

/** A transaction a leg sent ahead of its own, as the port follows it. */
export const followedStep = (step: PendingStep, payer: string): Followed => ({
  network: 'ethereum', payer, chainId: step.chainId, from: step.from, nonce: step.nonce, signedHex: step.signedHex ?? '', txid: step.txid, phase: 'broadcast', signedAt: step.sentAt, broadcastAt: step.sentAt
})

export interface CryptoPort extends ChainPort {
  /**
   * What became of an earlier send, read once and now, what took its coins with it: a payment the person is making waits on the answer, so neither the grace of the send nor the time of the last
   * read puts it off. What is believed of the answer is the same as for `look`, save that one a node says spent its own coin, and none lists, is `known`: the person must not pay again.
   */
  readonly fate: (sent: Followed, signal: AbortSignal) => Promise<Seen | undefined>
  readonly look: (sent: Followed, signal: AbortSignal) => Promise<Seen | undefined>
  readonly next: (sent: Followed, signal: AbortSignal) => Promise<number | undefined>
}

export interface CryptoPortDeps {
  /** The browser's own sending of the bytes a leg holds, once, to a node of its coin. `unsent` only when no node was asked. */
  readonly send: ChainPort['send']
  readonly money: (...asked: Parameters<MoneyFor>) => Pick<CryptoMoney, 'by' | 'look' | 'place'> | undefined
  readonly graces: Graces
  /** What this launch knows of its own transactions as the spenders of a coin. */
  readonly unresolved?: Pick<UnresolvedSends, 'spenderOf'>
}

const coinOf = (outpoint: string): { readonly txid: string, readonly index: number } => {
  const [txid = '', index = ''] = outpoint.split(':')
  return { txid, index: Number(index) }
}

/** Whether the browser may believe that `by` took a coin of the leg: one it knows only when a node showed it and it spends such a coin, one it does not know on the Crypto's word that it is the person's. */
function believed (unresolved: CryptoPortDeps['unresolved'], state: Followed, by: string | undefined): boolean {
  if (by === undefined || by === state.txid) return false
  if (unresolved === undefined) return true
  const standings = (signedInputs(hexToBytes(state.signedHex)) ?? []).map((outpoint) => unresolved.spenderOf(by, coinOf(outpoint)))
  return standings.includes('proved') || (standings.length > 0 && standings.every((standing) => standing === 'unknown'))
}

/** The place a leg holds in the line of its address, with the chain it is of; undefined for one that spends coins. */
const lineKeyOf = (state: Followed): string | undefined => state.nonce === undefined || state.chainId === undefined ? undefined : `eip155:${String(state.chainId)}`

/**
 * What the holds of an address ask the chain (`place-holds.ts`), for one transaction in its line. What cannot be read throws, so it never reads as a transaction the network dropped; nor does one whose
 * bytes the record does not have, which no Crypto can look for.
 */
export function lineReads (port: Pick<CryptoPort, 'look' | 'next'>, sent: Followed): Pick<EthPort, 'transactionCount' | 'isKnown'> {
  const unread = (): never => { throw new Error('the chain could not be read') }
  return {
    transactionCount: async (_address, signal) => await port.next(sent, signal) ?? unread(),
    async isKnown (_id, signal) {
      const seen = sent.signedHex === '' ? undefined : await port.look(sent, signal)
      return seen === undefined ? unread() : isShown(seen)
    }
  }
}

export function createCryptoPort (deps: CryptoPortDeps): CryptoPort {
  const { graces } = deps
  /** Whether what took the coins of a send may be read now. A leg with a place asks it never: a count that passed its place ends no leg. */
  const mayAskSpender = (state: Followed): boolean => {
    if (state.nonce !== undefined) return false
    // A send that was given up is read whatever the time since it was sent.
    if (state.phase !== 'failed' && sentLately(state, graces)) return false
    const last = graces.spendReads.get(state.txid)
    return last === undefined || graces.monotonic() - last >= SPEND_READ_STEP_MS
  }
  const seenOf = (state: Followed, by: CryptoMoney['by'], looked: Looked): Seen => {
    const { proven } = looked
    if (looked.state === 'replaced') return { state: believed(deps.unresolved, state, looked.by) ? 'replaced' : 'none', proven }
    // The Crypto's own words are kept under its name, beside the browser's.
    return { state: looked.state, proven, ...(looked.partlyProven === true && looked.have !== undefined ? { buried: looked.have } : {}), ...(looked.state === 'failed' && looked.words !== undefined ? { said: { by: by.name, words: looked.words } } : {}) }
  }
  const lookAt = async (state: Followed, askSpender: boolean, signal: AbortSignal, spentItself?: Seen['state']): Promise<Seen | undefined> => {
    const money = deps.money(codeOfLeg(state), state.payer, signal)
    if (money === undefined) return undefined
    // Counted when it is asked, not when it is answered: a node that keeps failing is asked no more often than one that answers.
    if (askSpender) graces.spendReads.set(state.txid, graces.monotonic())
    const answer = await money.look(state.txid, state.signedHex, state.move ?? null, !askSpender)
    if (!answer.ok) return undefined
    const { by } = answer.value
    const seen = spentItself !== undefined && answer.value.state === 'none' && by === state.txid ? { state: spentItself, proven: false } : seenOf(state, money.by, answer.value)
    // The time of that read is kept only while the send is waited on.
    if (seen.state !== 'none') graces.spendReads.delete(state.txid)
    return seen
  }
  return {
    send: async (state, signal) => signal.aborted ? 'unsent' : await deps.send(state, signal),
    look: async (state, signal) => await lookAt(state, mayAskSpender(state), signal),
    // No node lists it and one says it spent its own coin: it has arrived, as far as a payment about to be made is concerned.
    fate: async (state, signal) => await lookAt(state, state.nonce === undefined, signal, 'known'),
    async next (state, signal) {
      const key = lineKeyOf(state)
      const money = key === undefined ? undefined : deps.money(codeOfLeg(state), state.payer, signal)
      // Asked of the leg's own chain: a transaction that names none is placed on the first network of its coin. The line is the address's, whatever key signs for it.
      const answer = await money?.place({ name: 'signTransaction', args: [{ chainId: state.chainId as number }] }, { path: '', scheme: '', address: state.from })
      return answer?.ok === true && answer.value?.key === key ? answer.value?.next : undefined
    }
  }
}
