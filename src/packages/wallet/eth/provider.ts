// What the Ethereum Crypto answers to `CRYPTO_RULES_0_2` in its host: the address of a public key, what each call of ETH_0_1 is (an answer, a request an Account signs, several
// confirmed once, or a series the browser keeps), the facts, the risk and who to rate of a request, and the answer built from the signature. Only the browser's wallet calls these,
// and it asks the person before any signature; the Crypto holds no key and keeps nothing between calls but what `prepare` hands back to `finish`. A refusal is one of the fixed
// words of the standard. A caller that hands no `about` is answered the request, its carry and its facts alone.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import type { CryptoOperation, CryptoRefusal, PlainValue, SigningSource } from '../../../wallet/crypto.js'
import { ETH_CODE, ethAddressFromKey } from '../../coin-lib/eth/eth-code.js'
import type { EthNetCall } from '../../coin-lib/eth/eth-code.js'
import { chainSymbol, chainTitle } from '../../coin-lib/eth/eth-known.js'
import { checkWords } from '../../coin-lib/eth/series-reading.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { conditionOf, MAX_PLAN_STEPS, MAX_STEP_CHECKS } from './asks.js'
import type { Condition } from './asks.js'
import { chainOf, createEthCrypto, limited, Refusal } from './crypto.js'
import type { EthFinished } from './crypto.js'
import { ethFacts, withDangers } from './facts.js'
import { preparePlan, prepareSeries } from './many.js'
import { createChainPicker } from './chains.js'
import { createChainReader } from './net.js'
import { createEthMoney } from './money/index.js'
import { createEthPage } from './page/ethereum.js'
import { addSteps, decodeSoFar, EMPTY, factsSoFar, MAX_SO_FAR } from './read-many.js'
import { RISK_NUMBER, screenEth, subjectsOf } from './risk.js'
import type { Risk } from './risk.js'
import { levelOf } from './told/levels.js'

/** The longest text a call or an answer carries: the standard's own bound. */
const MAX_TEXT = 262_144
const MAX_PAYLOAD = 262_144
const MAX_RECORD_ID = 128
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/

const refused = (reason: CryptoRefusal, words?: string): { readonly ok: false, readonly reason: CryptoRefusal, readonly words?: string } => ({ ok: false, reason, ...(words === undefined ? {} : { words }) })
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Record<string, unknown> : undefined

/** The call of ETH_0_1 as the wallet wrote it, with the bytes it wrote beside the text, or undefined for text that is not a name and its arguments. */
function operationOf (text: unknown, parts?: unknown): CryptoOperation | undefined {
  if (typeof text !== 'string') return undefined
  const read = record(decodePlain(text, MAX_TEXT, Array.isArray(parts) && parts.every((each) => each instanceof Uint8Array) ? parts as Uint8Array[] : undefined))
  return read !== undefined && typeof read['name'] === 'string' && Array.isArray(read['args']) ? { name: read['name'], args: read['args'] as readonly PlainValue[] } : undefined
}

/** What the person is asked to do, finishing 'asks you to'. */
const ASKS: Readonly<Record<string, string>> = { signMessage: 'sign a message', signTypedData: 'sign typed data', signTransaction: 'sign a transaction' }

/** The calls about a series or a plan the browser keeps, and the answer each gives an id it could not have kept. */
const RECORD_CALLS: Readonly<Record<string, { readonly do: 'status' | 'cancel', readonly none: null | false }>> = {
  seriesStatus: { do: 'status', none: null },
  seriesCancel: { do: 'cancel', none: false },
  planStatus: { do: 'status', none: null },
  planCancel: { do: 'cancel', none: false }
}

const answer = (value: PlainValue): Record<string, unknown> => ({ ok: true, kind: 'answer', value: encodePlain(value, MAX_TEXT) as string })

/** A transaction the caller gave no nonce, at the place in line the browser took for it. */
function atPlace (operation: CryptoOperation, place: unknown): CryptoOperation {
  const transaction = record(operation.args[0])
  if (operation.name !== 'signTransaction' || typeof place !== 'number' || transaction === undefined || transaction['nonce'] !== undefined) return operation
  return { name: operation.name, args: [{ ...transaction, nonce: place } as PlainValue] }
}

/** A request a Crypto was asked about, or undefined for one that is not a request of an Account. */
function requestOf (value: unknown): { readonly scheme: string, readonly path: string, readonly payloadType: string, readonly payload: Uint8Array } | undefined {
  const asked = record(value)
  const payload = asked?.['payload']
  if (asked === undefined || !(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_PAYLOAD) return undefined
  const { scheme, path, payloadType } = asked
  return { scheme: String(scheme), path: String(path), payloadType: String(payloadType), payload }
}

/** The address of the key the browser asked the Account for the request, at the request's own scheme and path; null when it gave none. */
function signerOf (keys: unknown, request: { readonly scheme: string, readonly path: string }): string | null {
  for (const each of Array.isArray(keys) ? keys as unknown[] : []) {
    const key = record(each)
    if (key?.['scheme'] === request.scheme && key['path'] === request.path && key['publicKey'] instanceof Uint8Array) return ethAddressFromKey(key['publicKey'])
  }
  return null
}

/** The conditions `checks` of one step carries, as `prepare` wrote them. */
function conditionsOf (checks: unknown): readonly Condition[] {
  const read = typeof checks === 'string' ? record(decodePlain(checks, MAX_TEXT)) : undefined
  const list = Array.isArray(read?.['conditions']) ? read['conditions'] as unknown[] : []
  return list.slice(0, MAX_STEP_CHECKS).flatMap((each) => conditionOf(each) ?? [])
}

export interface ToldJob {
  readonly request: { readonly scheme: string, readonly path: string, readonly payloadType: string, readonly payload: Uint8Array }
  readonly keys: unknown
  readonly about: unknown
  readonly told: unknown
  /** The reading the bytes alone give, which what the browser was told adds to. */
  readonly reading: Record<string, unknown>
  readonly use: IntegrationCallContext['use']
}

/** One request of `readMany` with what the browser was told of it, and the risk its bytes alone give. */
export interface ToldRiskJob {
  readonly request: ToldJob['request']
  readonly keys: unknown
  readonly told: unknown
  readonly base: number
}

export interface EthRulesDeps {
  /** The risk of one request of several once what the browser was told of it counts; left out, the reading of the bytes stands. */
  readonly toldRisk?: (job: ToldRiskJob) => number
  /** The reads of the chain, as `createChainReader` makes them; a test hands its own. */
  readonly reader?: ReturnType<typeof createChainReader>
  readonly sepolia?: ReturnType<typeof createChainReader>
  /** Reads a request again with what score providers and name systems say of it; left out, the reading of the bytes stands. */
  readonly told?: (job: ToldJob) => Promise<Record<string, unknown>> | Record<string, unknown>
}

/** The chain a transaction of the browser's own names, which its nodes are picked by. */
function chainNamedBy ({ name, args }: CryptoOperation): number | undefined {
  const chainId = name === 'signTransaction' ? record(args[0])?.['chainId'] : undefined
  return typeof chainId === 'number' ? chainId : undefined
}

/** The value of one JSON text, or undefined for anything else. */
function parsed (text: unknown): unknown {
  if (typeof text !== 'string') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The functions of `CRYPTO_RULES_0_2` for ETH_0_1, as `OrivonIntegrationHost.provide` takes them. */
export function createEthRules (deps: EthRulesDeps = {}): IntegrationImplementation {
  const reader = deps.reader ?? createChainReader()
  const nodes = createChainPicker(reader, deps.sepolia)

  /** The call as something other than a signature: an address, the chain, a batch or a record. Undefined for a call that signs, or one this code has not. */
  async function prepareOther (operation: CryptoOperation, source: SigningSource, internal: boolean, net: () => EthNetCall): Promise<Record<string, unknown> | undefined> {
    const { name, args } = operation
    // Asked before the browser read any address, which is how it finds the calls that need none.
    if (source.address === '' && (name === 'getAddresses' || name === 'sendSeries' || name === 'sendPlan')) return refused('unavailable')
    if (name === 'getAddresses') return answer([source.address])
    if (name === 'chainId') return answer(Number(await chainOf(limited(net()))))
    const kept = Object.hasOwn(RECORD_CALLS, name) ? RECORD_CALLS[name] : undefined
    if (kept === undefined && name !== 'sendSeries' && name !== 'sendPlan') return undefined
    // A series or a plan is a site's to ask, or an integration's for its site: the browser's own callers never ask one.
    if (internal) return refused('unsupported-operation')
    if (kept !== undefined) {
      const [id] = args
      return typeof id === 'string' && id.length <= MAX_RECORD_ID ? { ok: true, kind: 'record', record: { do: kept.do, id } } : answer(kept.none)
    }
    const prepare = name === 'sendSeries' ? prepareSeries : preparePlan
    return { ...await prepare(args[0], source, net()) }
  }

  return {
    page: createEthPage(),
    ...createEthMoney(nodes),

    addressFromKey: (_context: IntegrationCallContext, coin: unknown, publicKey: unknown) => coin === ETH_CODE && publicKey instanceof Uint8Array ? ethAddressFromKey(publicKey) : null,

    prepare: async (context: IntegrationCallContext, coin: unknown, text: unknown, from: unknown, _keys?: unknown, about?: unknown, parts?: unknown) => {
      const operation = operationOf(text, parts)
      const given = record(from)
      if (coin !== ETH_CODE || operation === undefined || given === undefined || typeof given['path'] !== 'string' || typeof given['scheme'] !== 'string' || typeof given['address'] !== 'string') return refused('bad-arguments')
      const source: SigningSource = { accountId: 'host', path: given['path'], scheme: given['scheme'], address: given['address'] }
      const asking = record(about)
      try {
        if (asking !== undefined) {
          const other = await prepareOther(operation, source, asking['internal'] === true, () => reader(context.use))
          if (other !== undefined) return other
        }
        const prepared = await createEthCrypto({ net: asking?.['internal'] === true ? (await nodes(context.use, chainNamedBy(operation))).net : reader(context.use) }).prepare(atPlace(operation, asking?.['place']), source)
        if (!prepared.ok) return refused(prepared.reason)
        const carry = prepared.carry === undefined ? undefined : encodePlain(prepared.carry, MAX_TEXT)
        if (carry === null) return refused('failed')
        return {
          ok: true,
          request: { ...prepared.request },
          ...(carry === undefined ? {} : { carry }),
          ...(asking === undefined ? {} : { asks: ASKS[operation.name] as string }),
          // A transaction's key is asked for so a reading of several can say who sends them.
          ...(asking !== undefined && operation.name === 'signTransaction' ? { keys: [{ scheme: source.scheme, path: source.path }] } : {})
        }
      } catch (error) {
        return error instanceof Refusal ? refused(error.reason, error.words) : refused('failed')
      }
    },

    read: async (context: IntegrationCallContext, coin: unknown, request: unknown, keys?: unknown, about?: unknown, told?: unknown) => {
      const asked = requestOf(request)
      if (coin !== ETH_CODE || asked === undefined) return refused('bad-arguments')
      let facts = ethFacts(asked.payload)
      if (facts === null) return refused('bad-arguments')
      const asking = record(about)
      if (asking === undefined && record(told) === undefined) return { ok: true, facts }
      const origin = typeof asking?.['origin'] === 'string' ? asking['origin'] : undefined
      const screening = screenEth(asked.payloadType, asked.payload, origin)
      if (screening === null) return refused('bad-arguments')
      const signer = signerOf(keys, asked) ?? ''
      const conditions = conditionsOf(asking?.['checks']).map((check) => checkWords(check, signer))
      facts = withDangers(facts, screening.warnings)
      const subjects = subjectsOf(screening)
      const reading = {
        ok: true,
        facts,
        risk: RISK_NUMBER[screening.risk],
        ...(subjects.length === 0 ? {} : { subjects }),
        ...(conditions.length === 0 ? {} : { conditions }),
        ...(screening.call !== undefined && record(told) === undefined ? { more: true } : {})
      }
      return deps.told !== undefined && record(told) !== undefined ? await deps.told({ request: asked, keys, about, told, reading, use: context.use }) : reading
    },

    readMany: async (context: IntegrationCallContext, coin: unknown, requests: unknown, keys: unknown, about: unknown, soFar: unknown, told?: unknown) => {
      const list = Array.isArray(requests) && requests.length <= MAX_PLAN_STEPS ? (requests as unknown[]).map(requestOf) : []
      const [first] = list
      if (coin !== ETH_CODE || first === undefined || list.some((each) => each === undefined || each.payloadType !== 'eth-transaction' || each.scheme !== first.scheme || each.path !== first.path)) return refused('bad-arguments')
      const before = soFar === null || soFar === undefined ? EMPTY : typeof soFar === 'string' ? decodeSoFar(soFar) : null
      if (before === null) return refused('bad-arguments')
      const from = signerOf(keys, first)
      if (from === null) return refused('failed')
      if (before.from !== '' && before.from !== from) return refused('bad-arguments')
      const asking = record(about)
      const toldOfStep = Array.isArray(told) ? told as unknown[] : []
      const rated = (at: number, screened: Risk): Risk => {
        const said = record(parsed(toldOfStep[at]))
        return said === undefined || deps.toldRisk === undefined ? screened : levelOf(deps.toldRisk({ request: list[at] as ToldJob['request'], keys, told: said, base: RISK_NUMBER[screened] }))
      }
      const state = addSteps({ ...before, from }, list.map((each) => (each as { readonly payload: Uint8Array }).payload), typeof asking?.['origin'] === 'string' ? asking['origin'] : undefined, rated)
      if (state === null) return refused('bad-arguments')
      const carried = JSON.stringify(state)
      if (carried.length > MAX_SO_FAR) return refused('bad-arguments')
      const facts = await factsSoFar(state, asking?.['checks'] !== undefined, async () => {
        const held = await reader(context.use)('getBalance', [from, 'latest']).catch((): null => null)
        return typeof held === 'string' && QUANTITY.test(held) ? BigInt(held) : null
      })
      const chainId = BigInt(state.steps[0]?.chain ?? '0')
      const symbol = chainSymbol(chainId)
      const network = { title: chainTitle(chainId), ...(symbol === undefined ? {} : { coin: symbol }) }
      return { ok: true, facts, risk: RISK_NUMBER[state.risk], network, ...(state.subjects === null || state.subjects.length === 0 ? {} : { subjects: state.subjects }), soFar: carried }
    },

    finish: async (_context: IntegrationCallContext, coin: unknown, text: unknown, carry: unknown, signature: unknown) => {
      const operation = operationOf(text)
      if (coin !== ETH_CODE || operation === undefined || !(signature instanceof Uint8Array) || (carry !== null && typeof carry !== 'string')) return refused('bad-arguments')
      const crypto = createEthCrypto({ net: async () => { throw new Error('a signature is finished with no read of the chain') } })
      const finished = await crypto.finish(operation, carry === null ? undefined : decodePlain(carry, MAX_TEXT), signature)
      if (!finished.ok) return refused(finished.reason)
      const result = encodePlain(finished.result, MAX_TEXT)
      const sent = (finished as EthFinished).sent
      return result === null ? refused('failed') : { ok: true, result, ...(sent === undefined ? {} : { sent: { id: sent.id } }) }
    }
  }
}
