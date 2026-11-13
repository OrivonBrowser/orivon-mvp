// What the signing sheet needs to read a call to a contract a name-resolution integration declared: the declaration the person
// installed, found from the bytes being signed, and the node's own proven reads of the contract's code and of what the call changes.
import { createHash } from 'node:crypto'
import type { NameCallContract, NameCallShape } from '../../contracts/index.js'
import { canonicalJson } from '../../standards/canonical-json.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { NameChain } from '../integrations/name-call-reads.js'
import type { NameCallAnswer } from '../../wallet/eth/decoders/name-calls.js'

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
  readonly signer: string
  /** The origin the reads are made for, whose route they follow. */
  readonly origin: string | undefined
  readonly signal: AbortSignal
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
  /** The addresses of the integration's other declared contracts. */
  readonly siblings: readonly string[]
  read (input: NameCallInput): Promise<NameCallChain>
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
  /** The declared call `payload` makes, or undefined for a payload no installed declaration describes. */
  start (request: { readonly payload: Uint8Array, readonly caller: string, readonly signer: string }): NameCallStart | undefined
}

/** What a provider lists to confirm one entry of a declaration's `contracts`: `sha256:` and the digest of its canonical JSON, as a declaration's hash is made. */
export const nameCallHashOf = (entry: NameCallContract): string => `sha256:${createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(entry)))).digest('hex')}`

export function createNameCalls (_deps: NameCallDeps): NameCalls {
  return { start: () => undefined }
}
