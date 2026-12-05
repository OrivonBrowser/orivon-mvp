// What a forget sender writes down so the browser quitting loses nothing: a space handed in one run is told of when it is retired in a later one, a clear of cached data retires every space ever handed
// (a host that is asleep hears at its next start), and a ledger that cannot be read or written costs the sender nothing it had without one.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { fileLedger } from '../forget-ledger.js'
import { createForgetSender } from '../forget-sender.js'
import type { ForgetLedger } from '../forget-sender.js'

const SWARM = 'integration:orivon.swarm' as Principal
const IPFS = 'integration:orivon.ipfs' as Principal
const dirs: string[] = []
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-forget-ledger-')); dirs.push(dir); return join(dir, 'spaces.json') }
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const hears = (): { readonly sent: string[][], readonly send: (spaces: readonly string[]) => boolean } => {
  const sent: string[][] = []
  return { sent, send: (spaces) => { sent.push([...spaces]); return true } }
}

describe('a clear of cached data', () => {
  it('retires every space ever handed, to each integration that was handed it', () => {
    const sender = createForgetSender()
    const swarm = hears()
    const ipfs = hears()
    sender.attach(SWARM, swarm.send)
    sender.attach(IPFS, ipfs.send)
    sender.handed(SWARM, 'one')
    sender.handed(SWARM, 'two')
    sender.handed(IPFS, 'two')
    sender.retiredAll()
    expect(swarm.sent).toEqual([['one', 'two']])
    expect(ipfs.sent).toEqual([['two']])
    sender.retiredAll()
    expect(swarm.sent).toHaveLength(1)
  })

  it('is told to a host that was asleep, at its next start', () => {
    const sender = createForgetSender()
    sender.handed(SWARM, 'one')
    sender.retiredAll()
    const swarm = hears()
    sender.attach(SWARM, swarm.send)
    expect(swarm.sent).toEqual([['one']])
  })
})

describe('what is handed to a host, kept between runs', () => {
  it('is told of when it is retired in a later run, and not again after', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(SWARM, 'one')
    first.handed(SWARM, 'two')
    // The browser quits at once: what was handed is on disk by then.
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ version: 1, handed: { [SWARM]: ['one', 'two'] } })

    const later = createForgetSender(fileLedger(path))
    const swarm = hears()
    later.attach(SWARM, swarm.send)
    later.retired(['two', 'never-handed'])
    expect(swarm.sent).toEqual([['two']])
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ handed: { [SWARM]: ['one'] } })
  })

  it('reaches every space of an earlier run when the cached data is cleared in a later one', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(SWARM, 'one')
    first.handed(SWARM, 'two')
    const later = createForgetSender(fileLedger(path))
    later.retiredAll()
    // The host is not running: what it is owed is written down too, and told at its start in a run after that.
    const after = createForgetSender(fileLedger(path))
    const swarm = hears()
    after.attach(SWARM, swarm.send)
    expect(swarm.sent).toEqual([['one', 'two']])
    const once = createForgetSender(fileLedger(path))
    const again = hears()
    once.attach(SWARM, again.send)
    expect(again.sent).toEqual([])
  })

  it('has a space on disk before the integration can see it, so a quit at once and a Delete after the restart still reach it', () => {
    const path = fresh()
    const writes: string[][] = []
    const watching: ForgetLedger = { ...fileLedger(path), save: (state) => { writes.push([...(state.handed[SWARM] ?? [])]); fileLedger(path).save(state) } }
    const sender = createForgetSender(watching)
    sender.handed(SWARM, 'one')
    // The write was made inside the call that handed the space, before it returned: nothing waits for a timer the quit would lose.
    expect(writes).toEqual([['one']])
    sender.handed(SWARM, 'one')
    expect(writes).toHaveLength(1)
    sender.handed(SWARM, 'two')
    expect(writes).toEqual([['one'], ['one', 'two']])

    // The browser quits with no other call, and starts again; the Delete of the site that held `two` reaches the host.
    const restarted = createForgetSender(fileLedger(path))
    const swarm = hears()
    restarted.attach(SWARM, swarm.send)
    restarted.retired(['two'])
    expect(swarm.sent).toEqual([['two']])
  })

  it('holds nothing from a file that is damaged, of another version, or names things no space is', () => {
    const path = fresh()
    writeFileSync(path, '{ not json')
    expect(fileLedger(path).load()).toEqual({ handed: {}, owed: {} })
    writeFileSync(path, JSON.stringify({ version: 2, handed: { [SWARM]: ['one'] } }))
    expect(fileLedger(path).load()).toEqual({ handed: {}, owed: {} })
    writeFileSync(path, JSON.stringify({ version: 1, handed: { [SWARM]: ['one', 7, '', 'x'.repeat(300)], '': ['a'], [IPFS]: 'not a list' }, owed: [] }))
    expect(fileLedger(path).load()).toEqual({ handed: { [SWARM]: ['one'] }, owed: {} })
  })

  it('still tells every host it can when the file cannot be written', () => {
    const broken: ForgetLedger = { load: () => ({ handed: {}, owed: {} }), save: () => { throw new Error('read-only disk') } }
    const sender = createForgetSender(broken)
    const swarm = hears()
    sender.attach(SWARM, swarm.send)
    sender.handed(SWARM, 'one')
    expect(() => { sender.retired(['one']) }).not.toThrow()
    expect(swarm.sent).toEqual([['one']])
  })
})
