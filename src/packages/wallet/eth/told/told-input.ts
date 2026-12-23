// What the browser says of a request beside its bytes, read as data another party wrote: providers' words about the contract and the declarations
// installed name systems made of it. Every member is checked and bounded, what does not read is left out, and nothing here throws. Pure.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { NameCallContract } from '../../../../contracts/index.js'
import { canonicalJson } from '../../../../standards/canonical-json.js'
import { readFunctions } from '../../../../trust/operation-functions.js'
import type { ScoreFunction } from '../../../../trust/operation-functions.js'
import { checkNameCallContract } from './name-call-check.js'
import { CHAIN_READ_CODES } from './chain-codes.js'

const MAX_ENTRIES = 16
const MAX_CONFIRMS = 64
const MAX_SIBLINGS = 64
const MAX_PUBLISHED = 256
const MAX_TEXT = 262_144
/** The shape of a declaration's id: what a log line may name. */
const ID = /^[A-Za-z0-9._-]{1,128}$/
const SAYS: ReadonlySet<string> = new Set(['judged', 'not-judged', 'no-answer', 'asking'])

export interface ToldProvider {
  readonly by: string
  readonly says: 'judged' | 'not-judged' | 'no-answer' | 'asking'
  readonly level?: number
  /** The functions the provider lists for the contract, read by shape; only for one that judged it. */
  readonly functions?: readonly ScoreFunction[]
  readonly confirms?: readonly string[]
}

export interface ToldDeclared {
  /** The integration's name. */
  readonly by: string
  /** The id its declaration wrote, which the log names it by; absent when what was handed over is not an id. */
  readonly id?: string
  /** Whether the router asks this integration to answer for the namespace of the contract. */
  readonly answers: boolean
  /** What a provider lists to confirm the entry, checked against the entry itself. */
  readonly hash: string
  readonly entry: NameCallContract
  readonly siblings: readonly string[]
}

export interface Told {
  readonly providers: readonly ToldProvider[]
  readonly declared: readonly ToldDeclared[]
  readonly published?: readonly string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const list = (value: unknown, max: number): readonly unknown[] => Array.isArray(value) ? value.slice(0, max) : []
const strings = (value: unknown, max: number): readonly string[] => list(value, max).filter((each): each is string => typeof each === 'string')

function parsed (text: unknown): unknown {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function providerOf (value: unknown): ToldProvider | undefined {
  if (!isRecord(value) || typeof value['by'] !== 'string' || typeof value['says'] !== 'string' || !SAYS.has(value['says'])) return undefined
  const says = value['says'] as ToldProvider['says']
  const level = typeof value['level'] === 'number' && Number.isInteger(value['level']) ? value['level'] : undefined
  const functions = says === 'judged' && value['functions'] !== undefined ? readFunctions(parsed(value['functions'])).functions : []
  return {
    by: value['by'], says,
    ...(level === undefined ? {} : { level }),
    ...(functions.length === 0 ? {} : { functions }),
    confirms: strings(value['confirms'], MAX_CONFIRMS)
  }
}

/** What a provider lists to confirm one entry: `sha256:` and the digest of its canonical JSON, as a declaration's hash is made. */
export const nameCallHashOf = (entry: NameCallContract): string => `sha256:${bytesToHex(sha256(utf8ToBytes(canonicalJson(JSON.parse(JSON.stringify(entry))))))}`

/** The declaration, when it passes the checks an install made of it and its hash is the one the browser named: a provider's confirmation then covers exactly what is read. */
function declaredOf (value: unknown): ToldDeclared | undefined {
  if (!isRecord(value) || typeof value['by'] !== 'string' || typeof value['hash'] !== 'string') return undefined
  const entry = parsed(value['contract'])
  if (!isRecord(entry) || typeof entry['namespace'] !== 'string') return undefined
  const contract = entry as unknown as NameCallContract
  if (!checkNameCallContract(contract, [contract.namespace], [], CHAIN_READ_CODES.map((each) => each.chainId)).ok || nameCallHashOf(contract) !== value['hash']) return undefined
  const id = typeof value['id'] === 'string' && ID.test(value['id']) ? value['id'] : undefined
  return { by: value['by'], ...(id === undefined ? {} : { id }), answers: value['answers'] === true, hash: value['hash'], entry: contract, siblings: strings(value['siblings'], MAX_SIBLINGS) }
}

/** `value` read as `Told`; anything else, and nothing at all, reads as nothing said. */
export function readToldInput (value: unknown): Told {
  const given = isRecord(value) ? value : {}
  const providers = list(given['providers'], MAX_ENTRIES).flatMap((each) => providerOf(each) ?? [])
  const declared = list(given['declared'], MAX_ENTRIES).flatMap((each) => declaredOf(each) ?? [])
  const published = given['published'] === undefined ? undefined : strings(given['published'], MAX_PUBLISHED)
  return { providers, declared, ...(published === undefined ? {} : { published }) }
}
