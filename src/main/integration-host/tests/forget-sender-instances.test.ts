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
/** A space as the browser stamps it: 43 characters, the only kind a ledger reads back. */
const ONE = 'o'.repeat(43)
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
    first.handed(SWARM, ONE, { keeping: true })
    const later = createForgetSender(fileLedger(path))
    later.retired([ONE])
    const last = createForgetSender(fileLedger(path))
    const instance = host()
    const own = host()
    last.attach(SWARM, instance.send, 'nym')
    last.attach(SWARM, own.send)
    expect(instance.told).toEqual([[ONE]])
    expect(own.told).toEqual([[ONE]])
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
