// Builds the change of a name's record the process runs over the standards, the proven reads of the person's Ethereum nodes, the announcer and the wallet's book, and hands the
// report the reader of what it did.
import { setNameChangeReader, setNameJudgementReader } from '../diagnostics/name-change-hook.js'
import { exposeNameChangesForTests } from '../dev/dev-name-changes.js'
import type { Announcer } from '../announce/announcer.js'
import { publishedAddresses, spelledAsContenthash } from '../announce/published-addresses.js'
import { createRoutedProvenRead } from '../standards/routed-proven-read.js'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import type { StandardRouter } from '../standards/standard-router.js'
import type { FeedKeys } from '../swarm-publish/feed-keys.js'
import { seatedNameChanges } from '../wallet/name-change-seat.js'
import { seatPublishedAddresses } from '../wallet/published-seat.js'
import { readMs } from './chain-reader.js'
import { NameChangeStats } from './name-change-stats.js'
import { createNameRecords } from './name-records.js'
import type { NameRecords } from './name-records.js'

export interface NameRecordsInputs {
  readonly callInternal: StandardRouter['callInternal']
  readonly verifier: Pick<BuiltinVerifier, 'verifierNameForget'>
  readonly announcer: Pick<Announcer, 'addresses'>
  /** The feeds the browser made for a site on Swarm, when it publishes there. */
  readonly swarmFeeds?: Pick<FeedKeys, 'manifests'> | undefined
  readonly now: () => number
  readonly log?: (line: string) => void
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function wait (ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (signal.aborted) done()
    else signal.addEventListener('abort', done, { once: true })
  })
}

export function installNameRecords ({ callInternal, verifier, announcer, swarmFeeds, now, log = (line) => { console.log(line) } }: NameRecordsInputs): NameRecords {
  const stats = new NameChangeStats(log)
  setNameChangeReader(() => stats.reading())
  setNameJudgementReader(() => stats.judgements())
  exposeNameChangesForTests()
  const published = publishedAddresses({ announcer, swarmFeeds })
  // The signing sheet of a name system's call reads the same list for the site that asks.
  seatPublishedAddresses(async (call) => spelledAsContenthash(await published(call)))
  return createNameRecords({
    callInternal,
    provenRead: createRoutedProvenRead({ callInternal }),
    forget: async (host, deadlineMs) => await verifier.verifierNameForget(host, deadlineMs),
    book: seatedNameChanges,
    published: async (call) => await published({ caller: call.caller, origin: call.origin, sender: call.sender, ms: readMs(call.deadlineAt, now()), signal: call.signal }),
    stats,
    now,
    wait
  })
}
