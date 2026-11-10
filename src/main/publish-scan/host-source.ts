// How a scan reads a CID kept by one caller: the verifier host's folder and file reads, in the caller's own partition, every block checked.
// A reply the host gave as a failure, and a host that did not answer, both become a failure the scan names; a read the scan stopped says so.

import type { VerifierRequests } from '../verifier/verifier-requests.js'
import { MAX_FILE_BYTES, MAX_SCAN_MS } from './limits.js'
import type { FileAnswer, FolderAnswer, ReadFailure, ScanSource } from './types.js'

export type ScanVerifier = Pick<VerifierRequests, 'verifierIpfsGet' | 'verifierIpfsFolder'>

export interface ReadContext {
  /** The page the call came from, whose tunnel the read follows. */
  readonly origin?: string | undefined
  /** The tab the call came from. */
  readonly sender?: number | undefined
}

const failureOf = (reply: string, signal: AbortSignal): ReadFailure => signal.aborted ? 'cancelled' : reply === 'refused' || reply === 'limit' || reply === 'unverifiable' || reply === 'not-found' ? reply : 'unavailable'

/** The paths a scan names have no leading slash; the host takes the content's root as no path. */
const hostPath = (path: string): string | undefined => path === '' ? undefined : path

export function hostScanSource (verifier: ScanVerifier, caller: string, cid: string, context: ReadContext = {}): ScanSource {
  return {
    async folder (path, signal): Promise<FolderAnswer> {
      try {
        const reply = await verifier.verifierIpfsFolder(caller, cid, hostPath(path), MAX_SCAN_MS, context.origin, signal, context.sender)
        return reply.ok ? { ok: true, kind: reply.kind, entries: reply.entries, more: reply.more } : { ok: false, failure: failureOf(reply.failure, signal) }
      } catch {
        return { ok: false, failure: signal.aborted ? 'cancelled' : 'unavailable' }
      }
    },
    async file (path, signal): Promise<FileAnswer> {
      try {
        const reply = await verifier.verifierIpfsGet(caller, cid, hostPath(path), MAX_FILE_BYTES, MAX_SCAN_MS, context.origin, signal, context.sender)
        return reply.ok ? { ok: true, bytes: reply.bytes } : { ok: false, failure: failureOf(reply.failure, signal) }
      } catch {
        return { ok: false, failure: signal.aborted ? 'cancelled' : 'unavailable' }
      }
    }
  }
}
