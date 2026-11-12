// Resource-request mode (ERC-6944, ERC-5219): the contract answers `request(string[] resource, (string,string)[] params)` with a
// status, a body and headers. Neither ERC says how a URL becomes the arguments; the rules here are the reference clients'.

import { AbiError, encodeCall } from './abi.js'
import { decode } from './abi-decode.js'
import { Web3Error } from './errors.js'
import { percentDecode } from './percent.js'

export const REQUEST_SIGNATURE = 'request(string[],(string,string)[])'

/**
 * The resource and the params of a path and query. The path is split on `/` and each segment percent-decoded; the first empty
 * element (the one before the leading slash) is dropped, interior empty segments stay and trailing ones go. The query is split on
 * `&`; each part is split on its first `=` and both halves decoded as a form; a key without `=` has the value "". Order and
 * duplicates are kept.
 */
export function buildResourceRequest (path: string, query: string | null): { resource: string[], params: [string, string][] } {
  const resource = path === '' ? [] : path.split('/').slice(1).map((segment) => percentDecode(segment))
  while (resource.length > 0 && resource[resource.length - 1] === '') resource.pop()
  const params: [string, string][] = []
  for (const part of query === null ? [] : query.split('&')) {
    if (part === '') continue
    const equals = part.indexOf('=')
    params.push(equals < 0 ? [percentDecode(part, { form: true }), ''] : [percentDecode(part.slice(0, equals), { form: true }), percentDecode(part.slice(equals + 1), { form: true })])
  }
  return { resource, params }
}

export function resourceCalldata (path: string, query: string | null): Uint8Array {
  const { resource, params } = buildResourceRequest(path, query)
  return encodeCall(REQUEST_SIGNATURE, [resource, params])
}

export interface ResourceAnswer {
  readonly status: number
  readonly body: Uint8Array
  readonly headers: readonly (readonly [string, string])[]
}

/**
 * The contract's answer: `(uint16 statusCode, bytes body, (string,string)[] headers)`. The body is read as `bytes` (the layout of
 * `string`) so it may hold any bytes. A status outside 100 to 599 is not one a response can carry.
 */
export function decodeResourceAnswer (answer: Uint8Array): ResourceAnswer {
  if (answer.length === 0) throw new Web3Error('bad-answer', { reason: 'empty', step: 'request' })
  let values
  try {
    values = decode(['uint16', 'bytes', '(string,string)[]'], answer)
  } catch (error) {
    if (!(error instanceof AbiError)) throw error
    throw new Web3Error('bad-answer', { reason: 'abi', step: 'request' }, error)
  }
  const status = Number(values[0])
  if (status < 100 || status > 599) throw new Web3Error('bad-answer', { reason: 'status', step: 'request', status })
  return { status, body: values[1] as Uint8Array, headers: values[2] as readonly (readonly [string, string])[] }
}
