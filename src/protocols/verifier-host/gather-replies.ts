// The replies a source that runs as a page gives, read as far as the host takes them: each whole and in bounds, or a fault of the source.

import { canonicalAssetPath } from '../../broker/policy/canonical-path.js'
import { IDENTITY_TEXT, ResolutionError } from '../resolution/records.js'
import { MAX_GATHER_HOPS, MAX_GATHER_PATH, MAX_GATHER_REFUSALS, MAX_MOUNT_ID, clipMessage } from './protocol.js'

/** The most one file may weigh, whichever way it is read: 512 MiB is 512 chunks, which one load's bucket of internal calls (1024) holds with room for the calls around it. */
export const MAX_GATHER_FILE_BYTES = 512 * 1024 * 1024

const MOUNT_ID = /^[\x21-\x7e]{1,64}$/
const SHOWN_TEXT = /^[\x20-\x7e]{1,1024}$/

export const unavailable = (message: string): ResolutionError => new ResolutionError('unavailable', clipMessage(message))
export const fault = (message: string): ResolutionError => new ResolutionError('unverifiable', clipMessage(message), true)

interface Shaped { readonly [key: string]: unknown }
const isObject = (value: unknown): value is Shaped => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a source said of how it checked its files, as far as the host reads it. */
export interface SourceAccount {
  readonly status: 'met' | 'unchecked' | 'failed'
  readonly resource?: string
  readonly refusals: readonly string[]
}

export function accountOf (value: unknown): SourceAccount {
  if (!isObject(value)) throw fault('it reported on its files in a shape that is not one')
  const { status, resource, refusals } = value
  if (status !== 'met' && status !== 'unchecked' && status !== 'failed') throw fault('it reported a status that is not one')
  if (resource !== undefined && (typeof resource !== 'string' || !SHOWN_TEXT.test(resource))) throw fault('it named a resource that is not text a path can be')
  if (!Array.isArray(refusals) || refusals.length > MAX_GATHER_REFUSALS || !refusals.every((item) => typeof item === 'string' && SHOWN_TEXT.test(item))) throw fault('it listed refusals that are not a short list of paths')
  return { status, ...(resource !== undefined && { resource }), refusals: refusals as string[] }
}

export interface Mounted {
  readonly mountId: string
  readonly identity: string | undefined
  readonly account: SourceAccount
}

export function mountedOf (value: unknown): Mounted {
  if (!isObject(value)) throw fault('it answered a mount in a shape that is not one')
  const { mountId, identity, pointers, ddoc } = value
  if (typeof mountId !== 'string' || !MOUNT_ID.test(mountId) || mountId.length > MAX_MOUNT_ID) throw fault('it chose a mount id that is not a short word')
  if (identity !== null && (typeof identity !== 'string' || !IDENTITY_TEXT.test(identity))) throw fault('it reported an identity that is not text a score provider files content under')
  if (!Array.isArray(pointers) || pointers.length > MAX_GATHER_HOPS || !pointers.every(isObject)) throw fault('it reported hops in a shape that is not a short list')
  return { mountId, identity: identity ?? undefined, account: accountOf(ddoc) }
}

export interface Chunk {
  readonly found: boolean
  readonly servedPath: string
  readonly size: number
  readonly contentType: string | undefined
  readonly bytes: Uint8Array
}

const NOT_FOUND: Chunk = { found: false, servedPath: '', size: 0, contentType: undefined, bytes: new Uint8Array(0) }

/** A read's answer: whole and in bounds, or a source fault. `asked` is what was asked, so a source cannot hand back more. */
export function chunkOf (value: unknown, asked: { readonly offset: number, readonly length: number }): Chunk {
  if (!isObject(value)) throw fault('it answered a read in a shape that is not one')
  if (value['found'] === false) return NOT_FOUND
  const { servedPath, size, contentType, bytes } = value
  if (value['found'] !== true || typeof servedPath !== 'string' || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || !(bytes instanceof Uint8Array)) throw fault('it answered a read in a shape that is not one')
  if (servedPath.length > MAX_GATHER_PATH || servedPath.endsWith('/') || canonicalAssetPath(`https://site.invalid${servedPath}`) !== servedPath) throw fault('it served a file under a path that is not one')
  if (contentType !== undefined && (typeof contentType !== 'string' || contentType.length > 128)) throw fault('it typed a file with text that is not a type')
  if (size > MAX_GATHER_FILE_BYTES) throw unavailable(`${servedPath} is larger than the ${String(MAX_GATHER_FILE_BYTES)} bytes read of one file`)
  if (bytes.length > asked.length || bytes.length > Math.max(0, size - asked.offset)) throw fault(`it sent more of ${servedPath} than was asked for or than the file holds`)
  return { found: true, servedPath, size, contentType, bytes }
}
