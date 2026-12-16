// The ids of the sites a Delete ended reach a host in the same message as the stamps the Delete retired, at most 64 of each, are owed until the host's page received them, and come alone only when no stamp is there
// to carry them. A host asleep at the Delete hears both at its next start in one message; a clear names no id.
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../../integrations/host-protocol.js'
import type { EndedIds } from '../forget-ids.js'
import { createForgetSender } from '../forget-sender.js'

const IPFS = 'integration:orivon.ipfs' as Principal
const SWARM = 'integration:orivon.swarm' as Principal

type Message = readonly [spaces: readonly string[], cleared: true | undefined, ids: readonly string[]]

/** The ids a Delete ended, held as the verifier's store holds them: owed to a host until the sender says they were received. */
function ended () {
  const owed = new Map<string, string[]>()
  let listener: ((hosts: readonly string[]) => void) | undefined
  const ids: EndedIds = {
    owed: (host) => owed.get(host) ?? [],
    hosts: () => [...owed].filter(([, held]) => held.length > 0).map(([host]) => host),
    settled: (host, received) => { owed.set(host, (owed.get(host) ?? []).filter((id) => !received.includes(id))) },
    onEnded: (next) => { listener = next }
  }
  return {
    ids,
    owed,
    end: (host: string, newIds: readonly string[]) => { owed.set(host, [...(owed.get(host) ?? []), ...newIds]) },
    announce: (hosts: readonly string[]) => { listener?.(hosts) }
  }
}

/** A page that says it received every message at once. */
function page (answer: boolean | Promise<boolean> = true) {
  const sent: Message[] = []
  return { sent, send: (spaces: readonly string[], cleared?: true, ids?: readonly string[]) => { sent.push([[...spaces], cleared, [...(ids ?? [])]]); return answer } }
}

describe('the ids a Delete ended, with the stamps it retired', () => {
  it('arrive in the same message as the stamps, and are owed no more once the page received it', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    const host = page()
    sender.attach(IPFS, host.send)
    sender.handed(IPFS, 'stamp-a')
    store.end(IPFS, ['id-a'])
    sender.retired(['stamp-a'])
    expect(host.sent).toEqual([[['stamp-a'], undefined, ['id-a']]])
    expect(store.owed.get(IPFS)).toEqual([])
  })

  it('come alone, in the turn after the Delete, to a host that holds no stamp the Delete retired', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    const host = page()
    sender.attach(IPFS, host.send)
    store.end(IPFS, ['id-a'])
    store.announce([IPFS])
    expect(host.sent).toEqual([[[], undefined, ['id-a']]])
    expect(store.owed.get(IPFS)).toEqual([])
  })

  it('are not sent twice when the message that carries them is still waiting for the page, whoever asks again', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    const host = page(new Promise<boolean>(() => {}))
    sender.attach(IPFS, host.send)
    sender.handed(IPFS, 'stamp-a')
    store.end(IPFS, ['id-a'])
    sender.retired(['stamp-a'])
    store.announce([IPFS])
    expect(host.sent).toEqual([[['stamp-a'], undefined, ['id-a']]])
  })

  it('are owed again when the page did not receive them, and told at the next start with the stamps that were missed, in one message', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    const refusing = page(false)
    const detach = sender.attach(IPFS, refusing.send)
    sender.handed(IPFS, 'stamp-a')
    store.end(IPFS, ['id-a'])
    sender.retired(['stamp-a'])
    expect(store.owed.get(IPFS)).toEqual(['id-a'])
    detach()
    store.end(IPFS, ['id-b'])
    const next = page()
    sender.attach(IPFS, next.send)
    expect(next.sent).toEqual([[['stamp-a'], undefined, ['id-a', 'id-b']]])
    expect(store.owed.get(IPFS)).toEqual([])
  })

  it('wait, for a host that sleeps, until it next runs, and then come alone when it was owed no stamp', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    store.end(SWARM, ['id-a'])
    store.announce([SWARM])
    const next = page()
    sender.attach(SWARM, next.send)
    expect(next.sent).toEqual([[[], undefined, ['id-a']]])
  })

  it('are counted as a host owed, by the count a report states, and no more once the page received them', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    // A host asleep that is owed an id and no stamp, and a second that is owed the same id and a stamp.
    sender.handed(IPFS, 'stamp-a')
    store.end(SWARM, ['id-a', 'id-b'])
    expect(sender.owing()).toEqual({ hosts: 1, spaces: 0 })
    store.end(IPFS, ['id-a'])
    sender.retired(['stamp-a'])
    expect(sender.owing()).toEqual({ hosts: 2, spaces: 1 })
    const swarm = page()
    sender.attach(SWARM, swarm.send)
    expect(sender.owing()).toEqual({ hosts: 1, spaces: 1 })
    expect(Object.keys(sender.owing())).toEqual(['hosts', 'spaces'])
    sender.attach(IPFS, page().send)
    expect(sender.owing()).toEqual({ hosts: 0, spaces: 0 })
  })

  it('are told only to the host that was owed them', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    const ipfs = page()
    const swarm = page()
    sender.attach(IPFS, ipfs.send)
    sender.attach(SWARM, swarm.send)
    store.end(IPFS, ['id-a'])
    store.announce([IPFS])
    expect(ipfs.sent).toHaveLength(1)
    expect(swarm.sent).toEqual([])
  })

  it('are at most 64 to a message, beside at most 64 stamps', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    const host = page()
    sender.attach(IPFS, host.send)
    const stamps = Array.from({ length: MAX_FORGET_PARTITIONS + 6 }, (_, at) => `stamp-${String(at)}`)
    const ids = Array.from({ length: MAX_FORGET_PARTITIONS + 6 }, (_, at) => `id-${String(at)}`)
    for (const stamp of stamps) sender.handed(IPFS, stamp)
    store.end(IPFS, ids)
    sender.retired(stamps)
    expect(host.sent.map(([spaces, , named]) => [spaces.length, named.length])).toEqual([[MAX_FORGET_PARTITIONS, MAX_FORGET_PARTITIONS], [6, 6]])
    expect(store.owed.get(IPFS)).toEqual([])
  })

  it('are never in the message that says a clear retired every stamp, which every id outlasts; one a Delete owes rides with the stamps the clear retires one by one', () => {
    const store = ended()
    const sender = createForgetSender(undefined, undefined, undefined, store.ids)
    const host = page()
    sender.attach(IPFS, host.send)
    sender.handed(IPFS, 'stamp-a')
    store.end(IPFS, ['id-a'])
    sender.markClear()
    sender.retiredAll()
    expect(host.sent.filter(([, cleared]) => cleared === true)).toEqual([[[], true, []]])
    expect(host.sent.filter(([, cleared]) => cleared !== true)).toEqual([[['stamp-a'], undefined, ['id-a']]])
  })

  it('leave a sender with no store of ids as it was: a message names no id', () => {
    const sender = createForgetSender()
    const host = page()
    sender.attach(IPFS, host.send)
    sender.handed(IPFS, 'stamp-a')
    sender.retired(['stamp-a'])
    expect(host.sent).toEqual([[['stamp-a'], undefined, []]])
  })
})
