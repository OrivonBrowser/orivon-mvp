// Builds the change of a name's record the process runs over the standards, the light client's reads, the announcer and the wallet's book, and hands the
// report the reader of what it did.
import { setNameChangeReader, setNameJudgementReader } from '../diagnostics/name-change-hook.js'
import { exposeNameChangesForTests } from '../dev/dev-name-changes.js'
import type { Announcer } from '../announce/announcer.js'
import { createEthProvenRead } from '../standards/builtin-providers/eth-net.js'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import type { StandardRouter } from '../standards/standard-router.js'
import type { FeedKeys } from '../swarm-publish/feed-keys.js'
import { seatedNameChanges } from '../wallet/name-change-seat.js'
import { readMs } from './chain-reader.js'
import { NameChangeStats } from './name-change-stats.js'
import { createNameRecords } from './name-records.js'
import type { NameRecords } from './name-records.js'

export interface NameRecordsInputs {
  readonly callInternal: StandardRouter['callInternal']
  readonly verifier: Pick<BuiltinVerifier, 'verifierEthRpc' | 'verifierNameForget'>
  readonly announcer: Pick<Announcer, 'publishedAddresses'>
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
  return createNameRecords({
    callInternal,
    provenRead: createEthProvenRead(verifier),
    forget: async (host, deadlineMs) => await verifier.verifierNameForget(host, deadlineMs),
    book: seatedNameChanges,
    published: async (call) => {
      const here = await announcer.publishedAddresses({ caller: call.caller, origin: call.origin, sender: call.sender, ms: readMs(call.deadlineAt, now()), signal: call.signal })
      // A feed manifest is an address too: the name keeps pointing at it as the site publishes again.
      const feeds = await swarmFeeds?.manifests(call.caller).catch(() => []) ?? []
      return [...here, ...feeds.map((reference) => `bzz://${reference}`)]
    },
    stats,
    now,
    wait
  })
}
