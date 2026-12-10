// Keeping findable the IPNS names the node holds for others: the record a page's read proved. The node puts each to the network again every few hours while it runs, so a
// name does not vanish a day or two after its publisher's computer went off. The record is the key holder's own, checked before it got here, and the node never makes a new
// one: the next record is the publisher's to sign. What is kept is bounded by `kept-names.ts`, and a node that does not advertise `ipns-put` is asked for nothing. The names
// sites keep put again are the node's page's own book. See DESIGN.md for what this does and does not promise.

import { unmarshalIPNSRecord } from 'ipns'
import { INTERNAL_PARTITION } from './keep-protocol.js'
import { isFailure, prepare } from './ipfs-keep.js'
import type { KeepDeps } from './ipfs-keep.js'
import { KEPT_PUT_EVERY_SECONDS, KeptNames } from './kept-names.js'
import type { KeptLimits, RecentRecords } from './kept-names.js'
import type { TunnelRoute } from './protocol.js'

/** How long the node is given to take or let go of one record. */
const NODE_DEADLINE_MS = 20_000
/** How long after a node that could not be asked (it is off, or keeps no records) none is asked again: the next read does not make the host ask the node at once. */
const PAUSE_MS = 60_000

export interface NameKeeper {
  /** A read for `principal` proved `name` at `sequence`: keeps it findable, unless the switch is off or the bounds say no. Never waits, and never fails the read. */
  read: (principal: string, route: TunnelRoute | undefined, name: string, sequence: bigint) => void
  /** How many names are kept now. */
  count: () => number
  /** The person's switch for the names pages read. Off lets go of every name a read keeps. */
  switchTo: (on: boolean) => void
  /** The site `principal` is deleted: what its reads alone kept is let go. */
  forgetPrincipal: (principal: string) => void
  /** Resolves when the work started so far has ended: for a test. */
  settled: () => Promise<void>
}

export interface KeeperOptions {
  readonly on: boolean
  readonly limits?: KeptLimits
  readonly now?: () => number
  /** Called with the count of kept names whenever it changes. */
  readonly changed?: (count: number) => void
  readonly log?: (line: string) => void
}

export function createNameKeeper (deps: KeepDeps, recent: RecentRecords, options: KeeperOptions): NameKeeper {
  const now = options.now ?? Date.now
  const books = new KeptNames(options.limits, now)
  const log = options.log ?? ((line: string): void => { console.error(`[verifier] ${line}`) })
  let on = options.on
  let pausedUntil = 0
  let said = 0
  let queue: Promise<void> = Promise.resolve()

  const tell = (): void => {
    const count = books.count()
    if (count === said) return
    said = count
    options.changed?.(count)
  }

  const enqueue = (work: () => Promise<void>): void => {
    queue = queue.then(work).catch((error: unknown) => { log(`keeping a name findable failed: ${error instanceof Error ? error.message : String(error)}`) }).then(tell)
  }

  /** The node taking `name`'s record, or the reason it did not (`false`: it was not asked, or it said no). */
  async function put (route: TunnelRoute | undefined, name: string, bytes: Uint8Array): Promise<boolean> {
    if (now() < pausedUntil) return false
    const ready = await prepare(deps, INTERNAL_PARTITION, route, 'ipns-put', undefined, NODE_DEADLINE_MS)
    if (isFailure(ready)) {
      pausedUntil = now() + PAUSE_MS
      return false
    }
    const body = { name, record: Buffer.from(bytes).toString('base64'), republishSeconds: KEPT_PUT_EVERY_SECONDS }
    const response = await ready.write(`${ready.endpoint}/orivon/ipns/put`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ready.signal })
    await response.body?.cancel()
    // A 409 is the node holding a newer record of the name already: it is kept, only not by this one.
    if (response.ok || response.status === 409) return true
    log(`the node did not keep a record that was handed to it: it answered ${String(response.status)}`)
    return false
  }

  async function letGo (name: string): Promise<void> {
    const ready = await prepare(deps, INTERNAL_PARTITION, undefined, 'ipns-put', undefined, NODE_DEADLINE_MS)
    if (isFailure(ready)) return
    const response = await ready.write(`${ready.endpoint}/orivon/ipns/kept/${encodeURIComponent(name)}`, { method: 'DELETE', signal: ready.signal })
    await response.body?.cancel()
  }

  const letGoOf = (names: readonly string[]): void => {
    if (names.length > 0) enqueue(async () => { for (const name of names) await letGo(name) })
  }

  return {
    read (principal, route, name, sequence) {
      if (!on) return
      const record = recent.take(name, sequence)
      if (record === undefined) return
      const admission = books.admit(principal, name, sequence, record.validUntil)
      if (!admission.put && admission.release.length === 0) return
      enqueue(async () => {
        for (const gone of admission.release) await letGo(gone)
        if (!admission.put) return
        if (await put(route, name, record.bytes)) books.taken(name, sequence)
        else books.failed(name)
      })
    },
    count: () => books.count(),
    switchTo (next) {
      if (next === on) return
      on = next
      if (!next) {
        letGoOf(books.clear())
        tell()
      }
    },
    forgetPrincipal (principal) {
      letGoOf(books.forgetPrincipal(principal))
      tell()
    },
    settled: async () => { await queue }
  }
}
