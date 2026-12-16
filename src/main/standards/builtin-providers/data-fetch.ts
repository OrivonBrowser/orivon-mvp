// DATA_GATHERING_0_1's fetch group answered by the browser itself, for the page that asked: one file of the content a record names (a content
// id, an Arweave transaction, a torrent), read through the person's own rows for the record's type and checked against the record before the page is told
// anything. The reply carries the bytes, a content type when the source gave one, and the identity the page supplied; never which source
// answered, since a page reading "built in" or not would learn whether the person installed a third-party source.

import { fail } from '../../../broker/errors.js'
import type { GatherRecordType } from '../../../protocols/verifier-host/protocol.js'
import type { CodeProvider } from '../standard-router.js'
import { MAX_READ_BYTES, codeFailureCode, failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'

export const DATA_FETCH_PROVIDER_ID = 'builtin-data-fetch'

/**
 * `readerCounts` says whether the word of the installed reader behind a row counts as the check of the bytes it served: the host names that row when the reader's word is the only check, and a
 * reader a provider rates Level 1 makes the read `unavailable`, as when no row's content was checked (`readerWordCounts`).
 */
export function createDataFetchProvider (verifier: BuiltinVerifier, env: BuiltinEnvironment, readerCounts: (row: string) => Promise<boolean>): CodeProvider {
  return {
    id: DATA_FETCH_PROVIDER_ID,
    name: "Orivon's content sources",
    where: 'this computer',
    codes: ['DATA_GATHERING_0_1'],
    async call (_code, fn, args, context) {
      if (fn !== 'fetch') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedForHost(env, context)
      const { caller } = parties
      const limit = typeof args[3] === 'number' ? Math.min(args[3], MAX_READ_BYTES) : MAX_READ_BYTES
      const reply = await verifier.verifierRecordFetch(caller, args[0] as GatherRecordType, args[1] as string, args[2] as string | undefined, limit, msLeft(env, context), routeOriginOf(parties), context.signal, parties.sender)
      if (!reply.ok) return failedWith(codeFailureCode(reply.failure))
      // The page is told the content was checked, so the reader whose word that rests on must be one the person's providers do not rate Level 1.
      if (reply.checkedBy !== undefined && !await readerCounts(reply.checkedBy)) return failedWith('unavailable')
      // The name goes to the person's Uses page and no further: the answer a page reads never says which source served it.
      if (reply.servedBy !== undefined) env.noteServed?.(caller, 'DATA_GATHERING_0_1', 'fetch', reply.servedBy)
      return { bytes: reply.bytes, ...(reply.contentType !== undefined && { contentType: reply.contentType }), identity: reply.identity }
    }
  }
}
