// A retirement is owed to each host of an integration, not to the integration: an instance on a tunnel's route has a page and storage of its own (a `persist:` partition), so the one that heard
// is not the one that was asleep. What each was told is its own, in this run and after a restart, and it is told only the stamps it was handed: the stamp of a site served through a tunnel's
// instance is never told to the integration's direct host, since two copies that hold one token let their servers tie the tunnel's session to the person's address.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { fileLedger } from '../forget-ledger.js'
import { createForgetSender } from '../forget-sender.js'
import type { ForgetSend } from '../forget-sender.js'

const SWARM = 'integration:orivon.swarm' as Principal
/** A space as the browser stamps it: 43 characters, the only kind a ledger reads back. */
const ONE = 'o'.repeat(43)
const TWO = 't'.repeat(43)
const dirs: string[] = []
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-forget-instances-')); dirs.push(dir); return join(dir, 'handed-spaces.json') }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function host (): { readonly told: Array<string[] | 'all'>, readonly send: ForgetSend } {
  const told: Array<string[] | 'all'> = []
  return { told, send: (spaces, cleared) => { told.push(cleared === true ? 'all' : [...spaces]); return true } }
}

describe('a retirement owed to the hosts of one integration', () => {
  it('reaches the instance that was asleep when it next runs, though the integration\'s own host heard it', () => {
    const sender = createForgetSender()
    const own = host()
    const instance = host()
    sender.attach(SWARM, own.send)
    const asleep = sender.attach(SWARM, instance.send, 'nym')
    asleep()
    sender.handed(SWARM, 'own')
    sender.handed(SWARM, 'one', { route: 'nym' })
    sender.retired(['own', 'one'])
    expect(own.told).toEqual([['own']])
    expect(instance.told).toEqual([])
    const woken = host()
    sender.attach(SWARM, woken.send, 'nym')
    expect(woken.told).toEqual([['one']])
    const again = host()
    sender.attach(SWARM, again.send, 'nym')
    expect(again.told).toEqual([])
  })

  it('is not settled for an instance by what another instance of the same integration heard', () => {
    const sender = createForgetSender()
    const nym = host()
    const socks = host()
    const endSocks = sender.attach(SWARM, socks.send, 'socks5')
    sender.attach(SWARM, nym.send, 'nym')
    endSocks()
    sender.handed(SWARM, 'one', { route: 'nym' })
    sender.handed(SWARM, 'two', { route: 'socks5' })
    sender.retired(['one', 'two'])
    expect(nym.told).toEqual([['one']])
    const woken = host()
    sender.attach(SWARM, woken.send, 'socks5')
    expect(woken.told).toEqual([['two']])
  })

  it('is told to an instance that slept through a restart of the browser, from the ledger', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.attach(SWARM, host().send)()
    first.attach(SWARM, host().send, 'nym')()
    first.handed(SWARM, ONE, { keeping: true })
    first.handed(SWARM, TWO, { keeping: true, route: 'nym' })
    const later = createForgetSender(fileLedger(path))
    later.retired([ONE, TWO])
    const last = createForgetSender(fileLedger(path))
    const instance = host()
    const own = host()
    last.attach(SWARM, instance.send, 'nym')
    last.attach(SWARM, own.send)
    expect(instance.told).toEqual([[TWO]])
    expect(own.told).toEqual([[ONE]])
  })

  it('owes a clear to each instance, and tells it at its own next start', () => {
    const sender = createForgetSender()
    const own = host()
    sender.attach(SWARM, own.send)
    sender.attach(SWARM, host().send, 'nym')()
    sender.handed(SWARM, 'one')
    sender.handed(SWARM, 'two', { route: 'nym' })
    sender.retiredAll()
    expect(own.told).toEqual([['one'], 'all'])
    const woken = host()
    sender.attach(SWARM, woken.send, 'nym')
    expect(woken.told).toEqual([['two'], 'all'])
  })

  it('never tells the direct host a stamp only a tunnel\'s instance was handed, nor an instance the direct host\'s, while both run', () => {
    const sender = createForgetSender()
    const own = host()
    const nym = host()
    const socks = host()
    sender.attach(SWARM, own.send)
    sender.attach(SWARM, nym.send, 'nym')
    sender.attach(SWARM, socks.send, 'socks5')
    sender.handed(SWARM, 'direct')
    sender.handed(SWARM, 'tunnel', { keeping: true, route: 'nym' })
    sender.retired(['direct', 'tunnel', 'unknown'])
    expect(own.told).toEqual([['direct']])
    expect(nym.told).toEqual([['tunnel']])
    expect(socks.told).toEqual([])
  })

  it('tells the clear, which names no stamp, to every host, whichever stamps each was handed', () => {
    const sender = createForgetSender()
    const own = host()
    const nym = host()
    const socks = host()
    sender.attach(SWARM, own.send)
    sender.attach(SWARM, nym.send, 'nym')
    sender.attach(SWARM, socks.send, 'socks5')
    sender.handed(SWARM, 'tunnel', { keeping: true, route: 'nym' })
    sender.retiredAll()
    expect(own.told).toEqual(['all'])
    expect(nym.told).toEqual([['tunnel'], 'all'])
    expect(socks.told).toEqual(['all'])
  })

  it('keeps the stamps of each host apart in the ledger, so a restart tells each host only its own', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(SWARM, ONE)
    first.handed(SWARM, TWO, { route: 'nym' })
    const ledger = fileLedger(path).load()
    expect(ledger.handed[SWARM]).toEqual([ONE])
    expect(ledger.handed[`${SWARM} via nym`]).toEqual([TWO])
    const second = createForgetSender(fileLedger(path))
    const own = host()
    const nym = host()
    second.attach(SWARM, own.send)
    second.attach(SWARM, nym.send, 'nym')
    second.retired([ONE, TWO])
    expect(own.told).toEqual([[ONE]])
    expect(nym.told).toEqual([[TWO]])
  })

  it('owes a clear to an instance of an integration the sender holds no stamp of any more, so what that instance kept under a stamp the sender lost is dropped when it next runs', () => {
    const sender = createForgetSender()
    const own = host()
    const instance = host()
    const endOwn = sender.attach(SWARM, own.send)
    const endInstance = sender.attach(SWARM, instance.send, 'nym')
    sender.handed(SWARM, 'one')
    sender.retired(['one'])
    endOwn()
    endInstance()
    // Nothing is handed to the integration and nothing is owed to either host: the record of the instance is the only thing left of it.
    sender.retiredAll()
    const wokenInstance = host()
    const wokenOwn = host()
    sender.attach(SWARM, wokenInstance.send, 'nym')
    sender.attach(SWARM, wokenOwn.send)
    expect(wokenInstance.told).toEqual(['all'])
    expect(wokenOwn.told).toEqual(['all'])
  })

  it('keeps the instances of an integration to a bound, so a tunnel changing never makes it grow', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    for (const route of ['nym', 'socks5', 'integration'] as const) sender.attach(SWARM, host().send, route)()
    expect(fileLedger(path).load().instances?.[SWARM]).toHaveLength(3)
  })
})

describe('an integration that was removed', () => {
  const IPFS = 'integration:orivon.ipfs' as Principal

  /**
   * Two integrations asleep that were each handed `one`, with an instance of SWARM on a route, a retirement and a clear owed to every host, and a stamp each was handed since. With a ledger file the stamps
   * are made 43 characters long, the only kind a ledger reads back; the sender's own are the words.
   */
  function owing (path?: string): ReturnType<typeof createForgetSender> {
    const sender = createForgetSender(path === undefined ? undefined : fileLedger(path))
    const stamp = (word: string): string => path === undefined ? word : word.padEnd(43, '_')
    sender.attach(SWARM, host().send)()
    sender.attach(SWARM, host().send, 'nym')()
    sender.attach(IPFS, host().send)()
    sender.handed(SWARM, stamp('one'), { keeping: true })
    sender.handed(SWARM, stamp('one'), { keeping: true, route: 'nym' })
    sender.handed(IPFS, stamp('one'), { keeping: true })
    sender.retired([stamp('one')])
    sender.handed(SWARM, stamp('two'), { keeping: true })
    sender.retiredAll()
    sender.handed(SWARM, stamp('four'), { keeping: true })
    sender.handed(IPFS, stamp('five'), { keeping: true })
    return sender
  }

  it('is owed nothing on its own host or on an instance, and a reinstall is told nothing from before', () => {
    const sender = owing()
    expect(sender.owes('one')).toBe(true)
    sender.released(SWARM)
    const reinstalled = host()
    const instance = host()
    sender.attach(SWARM, reinstalled.send)
    sender.attach(SWARM, instance.send, 'nym')
    expect(reinstalled.told).toEqual([])
    expect(instance.told).toEqual([])
  })

  it('keeps no stamp it was handed, so a stamp that may hold data under it is not held for an integration that is gone', () => {
    const sender = owing()
    sender.released(SWARM)
    const reinstalled = host()
    sender.attach(SWARM, reinstalled.send)
    // Retiring what it was handed before tells it nothing: it holds no record of the stamp.
    sender.retired(['four'])
    expect(reinstalled.told).toEqual([])
    const other = host()
    sender.attach(IPFS, other.send)
    sender.retired(['five'])
    expect(other.told).toEqual([['one'], 'all', ['five']])
  })

  it('leaves what another integration is owed', () => {
    const sender = owing()
    sender.released(SWARM)
    expect(sender.owes('one')).toBe(true)
    const other = host()
    sender.attach(IPFS, other.send)
    expect(other.told).toEqual([['one'], 'all'])
  })

  it('is owed nothing after a restart of the browser, and the ledger holds no record of it', () => {
    const path = fresh()
    owing(path).released(SWARM)
    const ledger = fileLedger(path).load()
    expect(Object.keys(ledger.handed)).toEqual([IPFS])
    expect(Object.keys(ledger.kept ?? {})).toEqual([IPFS])
    expect(Object.keys(ledger.owed)).toEqual([IPFS])
    expect(ledger.owedAll).toEqual([IPFS])
    expect(ledger.instances).toBeUndefined()
    const restarted = createForgetSender(fileLedger(path))
    const own = host()
    const instance = host()
    restarted.attach(SWARM, own.send)
    restarted.attach(SWARM, instance.send, 'nym')
    expect(own.told).toEqual([])
    expect(instance.told).toEqual([])
  })

  it('is told only what is retired after it was removed, as an integration that never ran is', () => {
    const sender = owing()
    sender.released(SWARM)
    const reinstalled = host()
    sender.attach(SWARM, reinstalled.send)
    sender.handed(SWARM, 'three')
    sender.retired(['one', 'three'])
    expect(reinstalled.told).toEqual([['three']])
  })
})
