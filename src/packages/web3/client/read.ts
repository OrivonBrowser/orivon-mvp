// Reading a path and query from a mounted contract, in the mode the contract declared, into an Answer. Every limit is applied
// before the work it bounds: the request is checked before a call, a return before it is decoded, and a chunk chain before the next
// chunk is asked for.

import type { Answer, SliceCall } from './answer.js'
import { chunkedAnswer, wholeAnswer } from './answer.js'
import { buildAutoRequest, processAutoAnswer } from './auto.js'
import type { Piece } from './chunks.js'
import { checkContentEncoding } from './encoding.js'
import { Web3Error } from './errors.js'
import { NEXT_CHUNK, readHeaders, servedHeaders, type Header } from './headers.js'
import type { EthStorage } from './ethstorage/files.js'
import { LIMITS } from './limits.js'
import { readManual } from './manual.js'
import { sniffMime } from './mime.js'
import { resolveMode } from './mode.js'
import type { Web3Chain } from './chain.js'
import type { Web3Mount } from './mount.js'
import { openReader, revertError, type Reader } from './reader.js'
import { decodeResourceAnswer, resourceCalldata } from './resource.js'
import { sharedChain } from './shared-work.js'
import { formatWeb3Url, parseWeb3Url, resolveReference } from './url.js'

/** Refuses a request that is past what a read may carry, before any work is done for it. */
export function checkRequest (path: string, query: string): void {
  if (path.length > LIMITS.pathChars) throw new Web3Error('invalid-url', { reason: 'too-long', limit: LIMITS.pathChars })
  if (query.length > LIMITS.queryChars) throw new Web3Error('invalid-url', { reason: 'too-long', limit: LIMITS.queryChars })
}

/** The only header of a manual or auto answer: the type it declares, else the first bytes' guess, and none for an empty body. */
function typeHeader (declared: string, body: Uint8Array): Header[] {
  if (declared !== '') return [{ name: 'content-type', value: declared }]
  return body.length === 0 ? [] : [{ name: 'content-type', value: sniffMime(body) }]
}

/** The types a document of runs nothing as: a picture that is no markup, sound, film, a font, plain words, code read as text and data. A `+xml` type of any kind is markup that may run. */
const RUNS_NOTHING = /^(?:image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon)|audio\/[\w.-]+|video\/[\w.-]+|font\/[\w.-]+|text\/(?:plain|css|javascript)|application\/(?:json|octet-stream|pdf))(?:;[^,]*)?$/i

/** An opaque origin: the document shows and runs, with none of the site's storage and none of what the person allowed the site. */
const NO_ORIGIN = 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads'

/**
 * The headers of an auto-mode method's answer. The link chooses the method, its arguments and the type, so the body may be anyone's words: a type that could run them is shown
 * apart from the site's origin. The root is the contract's own page and keeps it, unless the link gives its bytes a type they do not say themselves.
 */
function autoHeaders (path: string, declared: string, body: Uint8Array): Header[] {
  const headers = typeHeader(declared, body)
  const type = headers[0]?.value
  if (type === undefined || RUNS_NOTHING.test(type)) return headers
  if ((path === '' || path === '/') && (declared === '' || declared.toLowerCase() === sniffMime(body))) return headers
  return [...headers, { name: 'content-security-policy', value: NO_ORIGIN }]
}

interface ResourcePiece extends Piece {
  readonly status: number
  readonly pairs: readonly (readonly [string, string])[]
}

/** One `request()` of resource-request mode. */
async function requestPiece (reader: Reader, address: string, path: string, query: string | null): Promise<ResourcePiece> {
  const answer = await reader.call(address, resourceCalldata(path, query))
  if (!('data' in answer)) throw revertError('request', address, answer.revert, answer.offchainLookup)
  const decoded = decodeResourceAnswer(answer.data)
  const next = nextChunkOf(decoded.headers)
  return {
    status: decoded.status,
    pairs: decoded.headers,
    body: decoded.body,
    next,
    url: formatWeb3Url({ host: address, chainGiven: false, userinfo: null, path, query, fragment: null }),
    key: `${address}|${path}|${query ?? ''}`
  }
}

/** The next-chunk header whatever its case, the last of it winning; null when it is absent or empty. */
function nextChunkOf (pairs: readonly (readonly [string, string])[]): string | null {
  let next: string | null = null
  for (const [name, value] of pairs) if (name.toLowerCase() === NEXT_CHUNK) next = value
  if (next !== null && next.length > LIMITS.headerValueChars) throw new Web3Error('bad-answer', { reason: 'header', step: 'chunk', detail: 'a next-chunk address that is too long' })
  return next === '' ? null : next
}

/** Resource-request mode: the first answer's status and headers are the page's, its chunks are read as the slices ask. */
async function readResource (mount: Web3Mount, reader: Reader, path: string, query: string | null): Promise<Answer> {
  const first = await requestPiece(reader, mount.address, path, query)
  const found = readHeaders(first.pairs)
  const encoding = checkContentEncoding(found.get('content-encoding'))
  if (encoding === undefined) found.delete('content-encoding')
  else found.set('content-encoding', encoding)
  const guessType = !found.has('content-type') && encoding === undefined && first.body.length > 0
  const served = servedHeaders(found, guessType ? 1 : 0)
  const headers = guessType ? [{ name: 'content-type', value: sniffMime(first.body) }, ...served] : served
  if (first.next === null) return wholeAnswer(first.status, headers, first.body)
  return chunkedAnswer(first.status, headers, first, (call) => ({
    request: (next, fromUrl) => nextPiece(mount, call, next, fromUrl),
    first: () => requestPiece(openReader(call.chain, mount.block, call.signal), mount.address, path, query)
  }))
}

/** The signal of work a mount shares between its readers: it ends when none of them waits, and when the mount does. */
const lasting = (mount: Web3Mount, work: AbortSignal): AbortSignal => AbortSignal.any([work, mount.signal])

/**
 * The chunk a next-chunk header names, read as the call that needs it: through its chain and until its signal fires. Only the contract being read,
 * or a contract written as an address, is followed: a name is not looked up.
 */
async function nextPiece (mount: Web3Mount, call: SliceCall, next: string, fromUrl: string): Promise<Piece> {
  const target = parseWeb3Url(resolveReference(fromUrl, next))
  let address: string
  if (target.hostKind === 'address') address = target.host
  else if (target.host === mount.name) address = mount.address
  else throw new Web3Error('bad-answer', { reason: 'chunk-name', step: 'chunk' })
  if (address !== mount.address && await mount.modes.get(address, call.signal, (work, turns) => resolveMode(openReader(sharedChain(work, turns), mount.block, lasting(mount, work)), address), call.chain) !== '5219') {
    throw new Web3Error('bad-answer', { reason: 'chunk-mode', step: 'chunk', address })
  }
  return await requestPiece(openReader(call.chain, mount.block, call.signal), address, target.path, target.query)
}

/** Reads `path` and `query` (null for none) from the mounted contract, until `work` ends or the mount does. */
export async function buildAnswer (chain: Web3Chain, mount: Web3Mount, path: string, query: string | null, work: AbortSignal, ethstorage?: EthStorage): Promise<Answer> {
  const signal = lasting(mount, work)
  const reader = openReader(chain, mount.block, signal)
  if (mount.mode === 'manual') {
    const page = await readManual(reader, mount.address, path, query, { ...(ethstorage === undefined ? {} : { ethstorage }), signal })
    return wholeAnswer(200, typeHeader(page.mime, page.body), page.body)
  }
  if (mount.mode === 'auto') {
    const request = buildAutoRequest(path, query)
    const answer = await reader.call(mount.address, request.calldata)
    if (!('data' in answer)) throw revertError('call', mount.address, answer.revert, answer.offchainLookup)
    const page = processAutoAnswer(request, answer.data)
    return wholeAnswer(200, autoHeaders(path, page.mime, page.body), page.body)
  }
  return await readResource(mount, reader, path, query)
}
