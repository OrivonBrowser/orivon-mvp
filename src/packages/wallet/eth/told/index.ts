// The Ethereum Crypto's second reading of a request, with what the browser was told beside its bytes (`CRYPTO_RULES_0_2`, group `rules` `read` with `told`, and group `told`): the words
// score providers give a call, the name calls declared by name systems, the code walk, `codeId` and `landed`. `rules.ts` makes them the functions of the rules, read with the call's `use`; the Crypto holds no key.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { AnsweredKey, CryptoFacts } from '../../../../wallet/crypto.js'
import { readEthPayload } from '../../../coin-lib/eth/eth-decoder.js'
import { ethAddressFromKey } from '../../../coin-lib/eth/eth-code.js'
import type { ChainCall } from './chain.js'
import { applyWords, riskFor, sayWords, wordsFor } from './call-words.js'
import type { Explained, SheetWords } from './call-words.js'
import type { CallRisk } from './call-risk.js'
import { factsOfNameCall } from './name-facts.js'
import { levelOf, riskNumber } from './levels.js'
import { callOf, readLanding, readNameSystemCall, withChangedCode } from './name-call.js'
import type { Landing, LandingCheck } from './name-call.js'
import { cut } from './facts-fit.js'
import { readToldInput } from './told-input.js'
import type { Told } from './told-input.js'

export { codeId, COPY_READ_MS } from './code-id.js'
export type { ChainCall } from './chain.js'
export type { Explained } from './call-words.js'
export type { Landing } from './name-call.js'

/** The bound of `Reading.note`. */
const MAX_NOTE = 80
/** The most checks of a landing kept for `landed`: what was signed last is what is asked about. */
const MAX_LANDINGS = 16

/** What the first reading of a request said, which the second one adds to. */
export interface BaseReading {
  readonly facts: CryptoFacts
  readonly risk: number
}

/** What `read` answers with `told`, beside the `ok` of the first reading; the parts the first reading alone owns (`subjects`) stay as they were. */
export interface ToldReading extends BaseReading {
  readonly explained?: Explained
  /** The names whose record the request changes. */
  readonly names?: readonly string[]
  readonly note?: string
}

export interface ToldRequest {
  readonly payload: Uint8Array
  readonly path: string
  readonly scheme: string
}

export interface ToldRead {
  readonly request: ToldRequest
  /** The keys handed to `read`; the one at the request's own path says which account signs. */
  readonly keys: readonly AnsweredKey[]
  /** `about.names` of the call. */
  readonly names?: readonly string[] | undefined
  /** The `told` argument as it arrived. */
  readonly told: unknown
  readonly base: BaseReading
}

const signerOf = (request: ToldRequest, keys: readonly AnsweredKey[]): string | undefined => {
  const key = keys.find((each) => each.path === request.path && each.scheme === request.scheme)
  return key === undefined ? undefined : ethAddressFromKey(key.publicKey) ?? undefined
}

/** The words of the providers for a call no reader claimed and the risk they leave it at; undefined for a payload that is no such call. */
function judgedCall (request: ToldRequest, keys: readonly AnsweredKey[], told: Told, base: number): { readonly words: SheetWords, readonly risk: CallRisk } | undefined {
  const plain = readEthPayload(request.payload)
  if (plain?.unclaimed === undefined || plain.contract === undefined) return undefined
  const signer = signerOf(request, keys)
  const judged = told.providers.flatMap((each) => each.says === 'judged' && each.level !== undefined ? [each.level] : [])
  const lowest = judged.length === 0 ? null : Math.min(...judged)
  const words = wordsFor({
    functions: told.providers.flatMap((each) => each.functions === undefined ? [] : [{ by: each.by, functions: each.functions }]),
    contract: plain.contract, chainId: plain.chainId, data: plain.unclaimed.data, signer
  })
  // A level outside 1 to 4 is no score, which earns nothing.
  const level = lowest !== null && lowest >= 1 && lowest <= 4 ? lowest : null
  return { words, risk: riskFor(levelOf(base), { words, providers: told.providers.map((each) => each.says), level, value: plain.unclaimed.value }) }
}

/** The risk, on the scale of the rules, the second reading of `request` gives: what `read` says with `told`, found from the bytes and the words alone. */
export function toldRisk (request: ToldRequest, keys: readonly AnsweredKey[], told: unknown, base: number): number {
  const judged = judgedCall(request, keys, readToldInput(told), base)
  return judged === undefined ? base : riskNumber(base, judged.risk.risk)
}

/** The second reading of the Crypto and what it remembers for `landed`. */
export function createToldReader (): {
  readonly read: (call: ChainCall, input: ToldRead) => Promise<ToldReading>
  readonly landed: (call: ChainCall, payload: Uint8Array) => Promise<Landing>
} {
  // `landed` is handed the request alone, so what a signed call changes is kept here, by the digest of its bytes, for as long as this page lives.
  const landings = new Map<string, LandingCheck>()
  const keyOf = (payload: Uint8Array): string => bytesToHex(keccak_256(payload))
  const remember = (payload: Uint8Array, check: LandingCheck): void => {
    landings.delete(keyOf(payload))
    landings.set(keyOf(payload), check)
    if (landings.size > MAX_LANDINGS) landings.delete(landings.keys().next().value as string)
  }

  return {
    landed: async (call, payload) => {
      const check = landings.get(keyOf(payload))
      return check === undefined ? 'unread' : await readLanding(call, check)
    },
    read: async (call, input) => {
      const { base, request: { payload } } = input
      const plain = readEthPayload(payload)
      const tx = callOf(payload)
      if (plain?.unclaimed === undefined || plain.contract === undefined || tx === undefined) return base
      const told = readToldInput(input.told)
      const signer = signerOf(input.request, input.keys)
      const named = await readNameSystemCall(call, { payload, signer, names: input.names ?? [], told })
      if (named?.landing !== undefined) remember(payload, named.landing)

      let facts = named?.reading === undefined ? base.facts : factsOfNameCall(base.facts, named.reading, named.rows)
      if (named?.changed === true) facts = withChangedCode(facts)

      const { words, risk } = judgedCall(input.request, input.keys, told, base.risk) as { words: SheetWords, risk: CallRisk }
      facts = applyWords(facts, words, named?.reading !== undefined)
      return {
        facts,
        risk: riskNumber(base.risk, risk.risk),
        ...(words.kind === 'explained' ? { explained: words.explained } : {}),
        ...(named === undefined || named.names.length === 0 ? {} : { names: named.names }),
        note: cut(named?.line ?? sayWords(words, risk), MAX_NOTE)
      }
    }
  }
}
