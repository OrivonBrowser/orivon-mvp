// What the check before publishing reads when a marked call's standard says where (`ConfirmEachCallSpec.scan` as `{ by, list, read }`): the two browser-only functions of the
// module that answers the call, asked of that one provider with the call's own parties. This file turns a function that asks a provider into the `ScanSource` the scan walks, and
// says every way a read can fail in the words of `ReadFailure`, so what could not be read is a finding of its own and never a pass. Plain TypeScript: the router hands the function in.
import { isOrivonErrorLike } from '../../../broker/errors.js'
import type { ConfirmedSource } from '../../../standards/registry.js'
import { MAX_FILE_BYTES } from '../../publish-scan/limits.js'
import type { FileAnswer, FolderAnswer, FolderListing, ReadFailure, ScanSource } from '../../publish-scan/types.js'

/** Asks the provider that answers the marked call one function of its scan group: `args` are in the order the function declares them. Rejects as a call does. */
export type AskScanFunction = (fn: string, args: readonly unknown[], signal: AbortSignal) => Promise<unknown>

/** What a provider's failure says of the read: a read the scan stopped, a bound the provider kept, a path it would not take, and anything else as a read that could not be made. */
export function failureOf (error: unknown, signal: AbortSignal): ReadFailure {
  if (signal.aborted) return 'cancelled'
  const code = isOrivonErrorLike(error) ? error.code : undefined
  if (code === 'limit') return 'limit'
  if (code === 'denied' || code === 'invalid') return 'refused'
  return 'unavailable'
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The entries of a folder as the scan reads them, or undefined for an answer that holds none of the shape: it is then no list at all. */
function listingsOf (value: unknown): readonly FolderListing[] | undefined {
  if (!Array.isArray(value)) return undefined
  const entries: FolderListing[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || typeof entry.size !== 'number' || !Number.isSafeInteger(entry.size) || entry.size < 0) return undefined
    if (entry.kind !== 'file' && entry.kind !== 'folder' && entry.kind !== 'other') return undefined
    entries.push({ name: entry.name, kind: entry.kind, size: entry.size })
  }
  return entries
}

/**
 * The source the scan reads: the folder at a path is the answer of `source.list`, a file the bytes `source.read` answers, both of what `source.by` names. An answer that does not have the
 * shape of a list, or of bytes no longer than a read returns, is a read that could not be made.
 */
export function scanSourceOf (source: ConfirmedSource, ask: AskScanFunction): ScanSource {
  return {
    async folder (path, signal): Promise<FolderAnswer> {
      let value: unknown
      try {
        value = await ask(source.list, [source.by, path], signal)
      } catch (error) {
        return { ok: false, failure: failureOf(error, signal) }
      }
      const entries = isRecord(value) ? listingsOf(value.entries) : undefined
      if (!isRecord(value) || entries === undefined || (value.kind !== 'file' && value.kind !== 'folder') || typeof value.more !== 'boolean') return { ok: false, failure: signal.aborted ? 'cancelled' : 'unavailable' }
      return { ok: true, kind: value.kind, entries, more: value.more }
    },
    async file (path, signal): Promise<FileAnswer> {
      let value: unknown
      try {
        value = await ask(source.read, [source.by, path], signal)
      } catch (error) {
        return { ok: false, failure: failureOf(error, signal) }
      }
      if (!(value instanceof Uint8Array)) return { ok: false, failure: signal.aborted ? 'cancelled' : 'unavailable' }
      if (value.byteLength > MAX_FILE_BYTES) return { ok: false, failure: 'limit' }
      return { ok: true, bytes: value }
    }
  }
}
