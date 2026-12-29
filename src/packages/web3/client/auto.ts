// Auto mode (ERC-6860): the path is a method and its arguments, `/balanceOf/0xd8da...`, and the contract is called as a view. The
// argument types come from the text (`uint256!5`, or detected), the answer is the contract's `bytes` or, with `returns=(types)`,
// those types as a JSON array. ERC-7087's `mime.content` and `mime.type` choose the type of the answer when no `returns` is given.

import { AbiError, encodeCall, parseType, typeName, type AbiType, type AbiValue } from './abi.js'
import { decodeTypes } from './abi-decode.js'
import { toHex, utf8 } from './bytes.js'
import { readArgument } from './auto-args.js'
import { Web3Error } from './errors.js'
import { invalid } from './host.js'
import { LIMITS } from './limits.js'
import { decodeBytesAnswer } from './manual.js'
import { checkedContentType, extensionOf, typeOfExtension } from './mime.js'
import { percentDecode } from './percent.js'

export type Returns = { readonly types: readonly AbiType[] } | { readonly raw: true } | null

export interface AutoRequest {
  readonly calldata: Uint8Array
  /** How the answer is shown: null for the contract's `bytes`. */
  readonly returns: Returns
  /** The type the URL declares for the answer, '' for none. */
  readonly mime: string
}

const METHOD = /^[A-Za-z$_][A-Za-z0-9$_]*$/

/** `returns` and its alias `returnTypes` (the last in URL order wins), `mime.content` and `mime.type` (the last of each wins). Any other attribute is ignored. */
export function parseAutoQuery (query: string | null): { returns: string | null, content: string | null, type: string | null } {
  const found: { returns: string | null, content: string | null, type: string | null } = { returns: null, content: null, type: null }
  for (const part of query === null ? [] : query.split('&')) {
    const equals = part.indexOf('=')
    const key = equals < 0 ? part : part.slice(0, equals)
    const value = equals < 0 ? '' : percentDecode(part.slice(equals + 1))
    if (key === 'returns' || key === 'returnTypes') found.returns = value
    else if (key === 'mime.content') found.content = value
    else if (key === 'mime.type') found.type = value
  }
  return found
}

/** The members a `returns` value lists, counted by its commas without splitting it, and not past one more than the limit. */
function membersIn (value: string): number {
  let members = 1
  for (let at = value.indexOf(','); at >= 0 && members <= LIMITS.returnsMembers; at = value.indexOf(',', at + 1)) members += 1
  return members
}

/** `(t1,t2,...)` as the types of a JSON answer. `()` is the raw answer. An empty value is no `returns` at all. */
export function parseReturns (value: string | null): Returns {
  if (value === null || value === '') return null
  if (!value.startsWith('(') || !value.endsWith(')')) throw invalid('returns', { detail: 'not a list of types in parentheses' })
  if (value === '()') return { raw: true }
  if (membersIn(value) > LIMITS.returnsMembers) throw invalid('returns', { detail: 'too many members' })
  try {
    const tuple = parseType(value)
    if (tuple.kind !== 'tuple') throw invalid('returns', { detail: 'not a list of types' })
    return { types: tuple.of }
  } catch (error) {
    if (error instanceof AbiError) throw invalid('returns', { detail: error.message })
    throw error
  }
}

/** The type the URL declares for an answer with no `returns`: `mime.content`, else `mime.type` (an extension), else the extension of the last path segment; '' for none. */
function declaredMime (path: string, attributes: { content: string | null, type: string | null }): string {
  if (attributes.content !== null) {
    const content = checkedContentType(attributes.content)
    if (content === '') throw invalid('mime', { detail: 'mime.content is not type/subtype' })
    return content
  }
  if (attributes.type !== null) {
    const ext = attributes.type.replace(/^\./, '')
    if (!/^[A-Za-z0-9]+$/.test(ext)) throw invalid('mime', { detail: 'mime.type is not an extension' })
    const found = typeOfExtension(ext)
    if (found !== '') return found
  }
  const ext = extensionOf(percentDecode(path.slice(path.lastIndexOf('/') + 1)))
  return ext === null ? '' : typeOfExtension(ext)
}

/** The call a path and query ask for. */
export function buildAutoRequest (path: string, query: string | null): AutoRequest {
  const attributes = parseAutoQuery(query)
  const returns = parseReturns(attributes.returns)
  const mime = returns === null ? declaredMime(path, attributes) : 'application/json'
  if (path === '' || path === '/') return { calldata: new Uint8Array(0), returns, mime }
  if (!path.startsWith('/')) throw invalid('path')
  const [method = '', ...segments] = path.slice(1).split('/')
  if (!METHOD.test(method)) throw invalid('method', { method: method.slice(0, 64) })
  const args = segments.map(readArgument)
  const signature = `${method}(${args.map((argument) => typeName(argument.type)).join(',')})`
  try {
    return { calldata: encodeCall(signature, args.map((argument) => argument.value)), returns, mime }
  } catch (error) {
    if (error instanceof AbiError) throw invalid('argument', { detail: error.message })
    throw error
  }
}

/** The shortest 0x quantity, zero as 0x0, a negative with a leading minus. */
const quantity = (number: bigint): string => (number < 0n ? `-0x${(-number).toString(16)}` : `0x${number.toString(16)}`)

/** A decoded value as JSON, the way Ethereum's JSON-RPC writes it: integers as quantities, bytes and addresses as 0x hex, bools and strings as themselves, arrays and tuples as lists. */
function jsonOf (type: AbiType, value: AbiValue): unknown {
  switch (type.kind) {
    case 'uint':
    case 'int':
      return quantity(value as bigint)
    case 'bytes':
    case 'bytesN':
      return '0x' + toHex(value as Uint8Array)
    case 'array':
      return (value as readonly AbiValue[]).map((item) => jsonOf(type.of, item))
    case 'tuple':
      return (value as readonly AbiValue[]).map((item, index) => jsonOf(type.of[index] as AbiType, item))
    default:
      return value
  }
}

/** The text of a JSON answer as the page body, refused when it is past `LIMITS.jsonBytes` before it is kept. */
function jsonBody (values: unknown): Uint8Array {
  const text = JSON.stringify(values)
  const body = text.length > LIMITS.jsonBytes ? null : utf8(text)
  if (body === null || body.length > LIMITS.jsonBytes) throw new Web3Error('too-large', { what: 'json', limit: LIMITS.jsonBytes })
  return body
}

/** What the contract answered, as the page body: its ABI-decoded `bytes`, or the JSON array of `returns=`. */
export function processAutoAnswer (request: AutoRequest, data: Uint8Array): { body: Uint8Array, mime: string } {
  const { returns } = request
  if (returns === null) return { body: decodeBytesAnswer(data, 'call'), mime: request.mime }
  if ('raw' in returns) return { body: jsonBody(['0x' + toHex(data)]), mime: request.mime }
  let values: AbiValue[]
  try {
    values = decodeTypes(returns.types, data)
  } catch (error) {
    if (!(error instanceof AbiError)) throw error
    throw new Web3Error('bad-answer', { reason: 'abi', step: 'call', detail: error.message }, error)
  }
  return { body: jsonBody(values.map((value, index) => jsonOf(returns.types[index] as AbiType, value))), mime: request.mime }
}
