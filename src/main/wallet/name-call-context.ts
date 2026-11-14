// What the signing sheet needs to read a call to a contract a name-resolution integration declared: the declaration the person
// installed, found from the bytes being signed, and the node's own proven reads of the contract's code and of what the call changes.
import { createHash } from 'node:crypto'
import { bytesToHex } from '@noble/hashes/utils.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import type { NameCallContract, NameCallFunction, NameCallShape, NameResolutionIntegration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
import { canonicalJson } from '../../standards/canonical-json.js'
import { selectorOf } from '../../wallet/eth/abi-read.js'
import { checkCode } from '../../wallet/eth/code-walk.js'
import { planNameCall, readNameCall } from '../../wallet/eth/decoders/name-calls.js'
import type { NameCallAnswer, NameCallContext, NameCallPlan } from '../../wallet/eth/decoders/name-calls.js'
import { ethBody } from '../../wallet/sign-payloads/eth.js'
import { parseUnsignedTransaction } from '../../wallet/sign-payloads/eth-transaction.js'
import { callContract, openReading, readContract } from '../integrations/name-call-reads.js'
import type { NameChain } from '../integrations/name-call-reads.js'

/** All the reads a sheet makes for one declared call together: a slow node delays the sheet by no more, and past it the declaration is not read. */
export const NAME_CALL_SHEET_MS = 5_000

/** Why a declared call is drawn as the unknown call it is without a declaration: the fixed words of the log line. */
export type NameCallNotRead =
  | 'unconfirmed' | 'pending' | 'some-silent'
  | 'code-changed' | 'implementation-changed' | 'code-unread'
  | 'value-sent' | 'not-canonical' | 'name-outside' | 'name-unreadable' | 'answerer-elsewhere'

/** What the node showed of the contract and of what the call changes. */
export type NameCallChain =
  | { readonly kind: 'read', readonly code: 'proven' | 'unproven', readonly now?: NameCallAnswer, readonly nameOf?: NameCallAnswer }
  | { readonly kind: 'changed', readonly why: 'code-changed' | 'implementation-changed' }
  | { readonly kind: 'unread' }

export interface NameCallInput {
  /** The origin the reads are made for, whose route they follow. */
  readonly origin: string | undefined
  readonly signal: AbortSignal
  /** What the call has left: the reads end by it, and by `NAME_CALL_SHEET_MS` if that is sooner. */
  readonly deadlineMs: number
}

/** A declared function the call names, found among the installed integrations that answer for its namespace. */
export interface NameCallCandidate {
  readonly entry: NameCallContract
  readonly shape: NameCallShape
  /** The integration's id, as its declaration wrote it. */
  readonly integrationId: string
  /** The integration's name as the shell draws it. */
  readonly integration: string
  /** `sha256:` and 64 hexadecimal digits: what a provider lists to confirm the entry. */
  readonly hash: string
  /** The addresses of the integration's other declared contracts on the entry's chain. */
  readonly siblings: readonly string[]
  /** The signer of the call. */
  readonly signer: string
  /** Asks the node for the code and for what the call changes, once, within the deadline. Never throws. */
  read (input: NameCallInput): Promise<NameCallChain>
  /** Whether the reader of the sheet words the call under `context`: it may still refuse a call whose answers it cannot use. */
  reads (context: NameCallContext): boolean
}

export type NameCallStart =
  | { readonly kind: 'candidate', readonly candidate: NameCallCandidate }
  | { readonly kind: 'not-read', readonly why: NameCallNotRead }

export interface NameCallDeps {
  readonly entries: () => readonly IntegrationEntry[]
  /** Whether Orivon turned the integration's row off. */
  readonly revoked: (entry: IntegrationEntry) => boolean
  /** The id of the provider the router picks to answer for a namespace, for the caller that asks. */
  readonly answerer: (namespace: string, caller: string) => string | undefined
  readonly chain: NameChain
}

export interface NameCalls {
  /** The declared call a payload makes, or undefined for a payload no installed declaration describes. */
  start (request: { readonly payload: Uint8Array, readonly caller: string, readonly signer: string }): NameCallStart | undefined
}

/** What a provider lists to confirm one entry of a declaration's `contracts`: `sha256:` and the digest of its canonical JSON, as a declaration's hash is made. */
export const nameCallHashOf = (entry: NameCallContract): string => `sha256:${createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(entry)))).digest('hex')}`

/** An installed row of a name resolver that declares a function with this selector on this contract. */
interface Claim {
  readonly row: IntegrationEntry
  readonly declaration: NameResolutionIntegration
  readonly contract: NameCallContract
  readonly fn: NameCallFunction
}

function claimsOn (rows: readonly IntegrationEntry[], chainId: number, address: string, selector: string): Claim[] {
  return rows.flatMap((row) => {
    const { declaration } = row
    if (row.builtIn || declaration?.type !== 'name-resolution') return []
    return (declaration.contracts ?? []).flatMap((contract) => {
      const fn = contract.chainId === chainId && contract.address.toLowerCase() === address ? contract.functions.find((one) => selectorOf(one.signature) === selector) : undefined
      return fn === undefined ? [] : [{ row, declaration, contract, fn }]
    })
  })
}

const NO_FEE = { label: 'Fee', value: '' }

/** The mismatches that name the proxy's implementation rather than the contract's own code. */
const IMPLEMENTATION_MISMATCH: ReadonlySet<string> = new Set(['mismatch: implementation-slot', 'mismatch: implementation-code-hash', 'mismatch: beacon-slot'])

/** The chain's reads of one candidate: the code against the declaration, then the views the declaration names. */
async function readChain (entry: NameCallContract, fn: NameCallFunction, views: Extract<NameCallPlan, { readonly ok: true }>, chain: NameChain, input: NameCallInput): Promise<NameCallChain> {
  const deadlineMs = Math.min(chain.deadlineMs ?? NAME_CALL_SHEET_MS, Math.max(1, input.deadlineMs))
  const { reading, close } = openReading({ ...chain, deadlineMs }, input.origin, { caller: WALLET_PRINCIPAL, signal: input.signal })
  try {
    const answer = async (declared: unknown, data: Uint8Array | undefined): Promise<NameCallAnswer | undefined> => {
      if (declared === undefined) return undefined
      const got = data === undefined ? undefined : await callContract(entry, data, reading)
      return got === undefined ? 'unread' : { value: got.data, proven: got.proven }
    }
    const [code, now, nameOf] = await Promise.all([readContract(entry, reading, true), answer(fn.now, views.now), answer(fn.nameOf, views.nameOf)])
    const verdict = checkCode(entry, code.reads)
    if (verdict === 'unread') return { kind: 'unread' }
    if (verdict !== 'match') return { kind: 'changed', why: IMPLEMENTATION_MISMATCH.has(verdict) ? 'implementation-changed' : 'code-changed' }
    return { kind: 'read', code: code.proven ? 'proven' : 'unproven', ...(now === undefined ? {} : { now }), ...(nameOf === undefined ? {} : { nameOf }) }
  } catch {
    return { kind: 'unread' }
  } finally {
    close()
  }
}

export function createNameCalls (deps: NameCallDeps): NameCalls {
  return {
    start ({ payload, caller, signer }) {
      const body = ethBody('eth-transaction', payload)
      const tx = body === null ? null : parseUnsignedTransaction(body)
      if (tx === null || tx.to === null || tx.data.length < 4 || tx.chainId > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
      const to = `0x${bytesToHex(tx.to)}`
      const claims = claimsOn(deps.entries(), Number(tx.chainId), to, `0x${bytesToHex(tx.data.subarray(0, 4))}`)
      if (claims.length === 0) return undefined
      // The integration answers for the name only while it is on and the router would ask it: a row of another integration, one that is off and one Orivon turned off do not.
      const answering = claims.find(({ row, contract }) => row.key === contract.namespace && row.state === 'on' && row.principal !== undefined && !deps.revoked(row) && deps.answerer(contract.namespace, caller) === row.principal)
      if (answering === undefined) return { kind: 'not-read', why: 'answerer-elsewhere' }
      const { declaration, contract, fn } = answering
      const siblings = (declaration.contracts ?? []).filter((one) => one !== contract && one.chainId === contract.chainId).map((one) => one.address)
      const integration = integrationSourceName(answering.row.name)
      const shell: NameCallContext = { entry: contract, siblings, integration, providers: [], signer, code: 'unproven' }
      const plan = planNameCall(to, tx.chainId, tx.data, tx.value, shell)
      if (!plan.ok) return { kind: 'not-read', why: plan.why }
      return {
        kind: 'candidate',
        candidate: {
          entry: contract,
          shape: fn.shape,
          integrationId: declaration.id,
          integration,
          hash: nameCallHashOf(contract),
          siblings,
          signer,
          read: async (input) => await readChain(contract, fn, plan, deps.chain, input),
          reads: (context) => readNameCall(to, tx.chainId, tx.data, tx.value, NO_FEE, context) !== null
        }
      }
    }
  }
}
