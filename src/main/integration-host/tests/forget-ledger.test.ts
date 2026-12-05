// What a forget sender writes down so the browser quitting loses nothing: a space handed in one run is told of when it is retired in a later one, a clear of cached data retires every space ever handed
// (a host that is asleep hears at its next start), and a ledger that cannot be read or written costs the sender nothing it had without one.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { fileLedger } from '../forget-ledger.js'
import { MAX_OWED_CLEARS, createForgetSender } from '../forget-sender.js'
import type { ForgetLedger } from '../forget-sender.js'

const SWARM = 'integration:orivon.swarm' as Principal
const IPFS = 'integration:orivon.ipfs' as Principal
// What the browser stamps a space as: the base64url of a SHA-256.
const ONE = 'A'.repeat(43)
const TWO = 'B'.repeat(43)
const dirs: string[] = []
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-forget-ledger-')); dirs.push(dir); return join(dir, 'spaces.json') }
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A live host: `sent` is the stamps it was told, one list for each message, and `clears` how many times it was told every stamp is retired. */
const hears = (): { readonly sent: string[][], readonly clears: { count: number }, readonly send: (spaces: readonly string[], cleared?: true) => boolean } => {
  const sent: string[][] = []
  const clears = { count: 0 }
  return { sent, clears, send: (spaces, cleared) => { if (cleared === true) clears.count++; else sent.push([...spaces]); return true } }
}

describe('a clear of cached data', () => {
  it('retires every space ever handed, to each integration that was handed it', () => {
    const sender = createForgetSender()
    const swarm = hears()
    const ipfs = hears()
    sender.attach(SWARM, swarm.send)
    sender.attach(IPFS, ipfs.send)
    sender.handed(SWARM, ONE)
    sender.handed(SWARM, TWO)
    sender.handed(IPFS, TWO)
    sender.retiredAll()
    expect(swarm.sent).toEqual([[ONE, TWO]])
    expect(ipfs.sent).toEqual([[TWO]])
    sender.retiredAll()
    expect(swarm.sent).toHaveLength(1)
  })

  it('is told to a host that was asleep, at its next start', () => {
    const sender = createForgetSender()
    sender.handed(SWARM, ONE)
    sender.retiredAll()
    const swarm = hears()
    sender.attach(SWARM, swarm.send)
    expect(swarm.sent).toEqual([[ONE]])
  })
})

describe('what is handed to a host, kept between runs', () => {
  it('is told of when it is retired in a later run, and not again after', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(SWARM, ONE)
    first.handed(SWARM, TWO)
    // The browser quits at once: what was handed is on disk by then.
    expect(fileLedger(path).load()).toMatchObject({ handed: { [SWARM]: [ONE, TWO] } })

    const later = createForgetSender(fileLedger(path))
    const swarm = hears()
    later.attach(SWARM, swarm.send)
    later.retired([TWO, 'never-handed'])
    expect(swarm.sent).toEqual([[TWO]])
    expect(fileLedger(path).load()).toMatchObject({ handed: { [SWARM]: [ONE] } })
  })

  it('reaches every space of an earlier run when the cached data is cleared in a later one', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(SWARM, ONE)
    first.handed(SWARM, TWO)
    const later = createForgetSender(fileLedger(path))
    later.retiredAll()
    // The host is not running: what it is owed is written down too, and told at its start in a run after that.
    const after = createForgetSender(fileLedger(path))
    const swarm = hears()
    after.attach(SWARM, swarm.send)
    expect(swarm.sent).toEqual([[ONE, TWO]])
    const once = createForgetSender(fileLedger(path))
    const again = hears()
    once.attach(SWARM, again.send)
    expect(again.sent).toEqual([])
  })

  it('has a space on disk before the integration can see it, so a quit at once and a Delete after the restart still reach it', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    // Each is on disk inside the call that handed it, before it returned: nothing waits for a timer the quit would lose, and a space already held writes nothing.
    sender.handed(SWARM, ONE)
    expect(fileLedger(path).load().handed).toEqual({ [SWARM]: [ONE] })
    const size = readFileSync(path, 'utf8').length
    sender.handed(SWARM, ONE)
    expect(readFileSync(path, 'utf8')).toHaveLength(size)
    sender.handed(SWARM, TWO)
    expect(fileLedger(path).load().handed).toEqual({ [SWARM]: [ONE, TWO] })

    // The browser quits with no other call, and starts again; the Delete of the site that held `two` reaches the host.
    const restarted = createForgetSender(fileLedger(path))
    const swarm = hears()
    restarted.attach(SWARM, swarm.send)
    restarted.retired([TWO])
    expect(swarm.sent).toEqual([[TWO]])
  })

  it('holds nothing from a file that is damaged, of another version, or names things no space is', () => {
    const path = fresh()
    writeFileSync(path, '{ not json')
    expect(fileLedger(path).load()).toEqual({ handed: {}, owed: {} })
    writeFileSync(path, JSON.stringify({ version: 2, handed: { [SWARM]: [ONE] } }))
    expect(fileLedger(path).load()).toEqual({ handed: {}, owed: {} })
    writeFileSync(path, JSON.stringify({ version: 1, handed: { [SWARM]: [ONE, 7, '', 'x'.repeat(300), 'one'], '': ['a'], [IPFS]: 'not a list' }, owed: [] }))
    expect(fileLedger(path).load()).toEqual({ handed: { [SWARM]: [ONE] }, owed: {} })
  })

  it('still tells every host it can when the file cannot be written', () => {
    const broken: ForgetLedger = { load: () => ({ handed: {}, owed: {} }), save: () => { throw new Error('read-only disk') } }
    const sender = createForgetSender(broken)
    const swarm = hears()
    sender.attach(SWARM, swarm.send)
    sender.handed(SWARM, ONE)
    expect(() => { sender.retired([ONE]) }).not.toThrow()
    expect(swarm.sent).toEqual([[ONE]])
  })
})

describe('the hosts owed a clear that a ledger holds', () => {
  it('are the newest when there are more than it holds, and the cap is sized for the hosts of an integration, its own and one on each tunnel', () => {
    const path = fresh()
    const names = Array.from({ length: 5000 }, (_, at) => `integration:h${String(at)}`)
    writeFileSync(path, `${JSON.stringify({ version: 1, handed: {}, owed: {}, owedAll: names })}\n`)
    const loaded = fileLedger(path).load().owedAll
    expect(loaded).toHaveLength(MAX_OWED_CLEARS)
    expect(MAX_OWED_CLEARS).toBeGreaterThan(1024)
    expect(loaded?.at(0)).toBe(`integration:h${String(5000 - MAX_OWED_CLEARS)}`)
    expect(loaded?.at(-1)).toBe('integration:h4999')
  })

  it('are the hosts a mark names, newest last, until a whole write has been made', () => {
    const path = fresh()
    const ledger = fileLedger(path)
    ledger.markClear?.(['integration:a', 'integration:b via nym'])
    expect(fileLedger(path).load().clearMarked).toEqual(['integration:a', 'integration:b via nym'])
    ledger.save({ handed: {}, owed: {} })
    expect(fileLedger(path).load().clearMarked).toBeUndefined()
  })

  it('are kept by a whole write that says the clear is not over, with the hosts that write names, and forgotten by the first one that does not', () => {
    const path = fresh()
    const ledger = fileLedger(path)
    ledger.markClear?.(['integration:a'])
    ledger.save({ handed: {}, owed: {}, clearMarked: ['integration:a', 'integration:b'] })
    expect(fileLedger(path).load().clearMarked).toEqual(['integration:a', 'integration:b'])
    ledger.save({ handed: {}, owed: {} })
    expect(fileLedger(path).load().clearMarked).toBeUndefined()
  })
})
