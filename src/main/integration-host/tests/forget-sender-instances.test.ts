// A retirement is owed to each host of an integration, not to the integration: an instance on a tunnel's route has a page and storage of its own (a `persist:` partition), so the one that heard
// is not the one that was asleep. What each was told is its own, in this run and after a restart.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { fileLedger } from '../forget-ledger.js'
import { createForgetSender } from '../forget-sender.js'
import type { ForgetSend } from '../forget-sender.js'

const SWARM = 'integration:orivon.swarm' as Principal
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
    sender.handed(SWARM, 'one')
    sender.retired(['one'])
    expect(own.told).toEqual([['one']])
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
    sender.handed(SWARM, 'one')
    sender.retired(['one'])
    expect(nym.told).toEqual([['one']])
    const woken = host()
    sender.attach(SWARM, woken.send, 'socks5')
    expect(woken.told).toEqual([['one']])
  })

  it('is told to an instance that slept through a restart of the browser, from the ledger', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.attach(SWARM, host().send)()
    first.attach(SWARM, host().send, 'nym')()
    first.handed(SWARM, 'one', true)
    const later = createForgetSender(fileLedger(path))
    later.retired(['one'])
    const last = createForgetSender(fileLedger(path))
    const instance = host()
    const own = host()
    last.attach(SWARM, instance.send, 'nym')
    last.attach(SWARM, own.send)
    expect(instance.told).toEqual([['one']])
    expect(own.told).toEqual([['one']])
  })

  it('owes a clear to each instance, and tells it at its own next start', () => {
    const sender = createForgetSender()
    const own = host()
    sender.attach(SWARM, own.send)
    sender.attach(SWARM, host().send, 'nym')()
    sender.handed(SWARM, 'one')
    sender.retiredAll()
    expect(own.told).toEqual([['one'], 'all'])
    const woken = host()
    sender.attach(SWARM, woken.send, 'nym')
    expect(woken.told).toEqual([['one'], 'all'])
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

  /** Two integrations asleep that were each handed `one`, with an instance of SWARM on a route, a retirement and a clear owed to every host, and a stamp each was handed since. */
  function owing (path?: string): ReturnType<typeof createForgetSender> {
    const sender = createForgetSender(path === undefined ? undefined : fileLedger(path))
    sender.attach(SWARM, host().send)()
    sender.attach(SWARM, host().send, 'nym')()
    sender.attach(IPFS, host().send)()
    sender.handed(SWARM, 'one', true)
    sender.handed(IPFS, 'one', true)
    sender.retired(['one'])
    sender.handed(SWARM, 'two', true)
    sender.retiredAll()
    sender.handed(SWARM, 'four', true)
    sender.handed(IPFS, 'five', true)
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
