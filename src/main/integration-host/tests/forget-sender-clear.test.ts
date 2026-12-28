// Clearing cached data replaces what every stamp is made with, so every stamp is dead for every site: each integration that was ever handed one, or whose host runs, is told so apart from the stamps the
// sender holds a record of, and is owed that until its host's page received it, asleep or not.
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { clearMarkOf, fileLedger } from '../forget-ledger.js'
import { MAX_HANDED, MAX_OWED, createForgetSender } from '../forget-sender.js'
import type { ForgetSend } from '../forget-sender.js'

const IPFS = 'integration:orivon.ipfs' as Principal
const SWARM = 'integration:orivon.swarm' as Principal
const dirs: string[] = []
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-forget-clear-')); dirs.push(dir); return join(dir, 'handed-spaces.json') }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const stamp = (at: number): string => at.toString(36).padStart(43, '0')

/** What a live host was sent, in order: a list of stamps, or `'all'` for the clear. `answer` is what its page says to each message. */
function host (answer: () => boolean | Promise<boolean> = () => true): { readonly told: Array<string[] | 'all'>, readonly send: ForgetSend } {
  const told: Array<string[] | 'all'> = []
  return { told, send: (spaces, cleared) => { told.push(cleared === true ? 'all' : [...spaces]); return answer() } }
}

/** The salt a start that finds a mark replaces: how many times it was asked to, and whether it fails. */
function salt (fails = false): { readonly replaced: { count: number }, readonly replace: () => void } {
  const replaced = { count: 0 }
  return { replaced, replace: () => { replaced.count++; if (fails) throw new Error('the disk refused it') } }
}

describe('a clear of cached data', () => {
  it('is told to a host that runs and was handed nothing the sender holds, so a stamp the sender never recorded is dropped too', () => {
    const sender = createForgetSender()
    const running = host()
    sender.attach(IPFS, running.send)
    sender.retiredAll()
    expect(running.told).toEqual(['all'])
  })

  it('is told after the stamps the sender holds, to an integration whose record the cap trimmed', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_HANDED + 50; at++) sender.handed(SWARM, stamp(at))
    const running = host()
    sender.attach(SWARM, running.send)
    sender.retiredAll()
    expect(running.told.at(-1)).toBe('all')
    // The first 50 were let go of by the cap: only the clear can reach what was kept under them.
    expect(running.told.flat().filter((each) => each !== 'all')).toHaveLength(MAX_HANDED)
    expect(running.told.flat()).not.toContain(stamp(0))
  })

  it('is owed to an integration that was asleep, and told at its next start before any call, then not again', () => {
    const sender = createForgetSender()
    sender.handed(SWARM, stamp(1))
    sender.retiredAll()
    const waking = host()
    const end = sender.attach(SWARM, waking.send)
    expect(waking.told).toEqual([[stamp(1)], 'all'])
    end()
    const again = host()
    sender.attach(SWARM, again.send)
    expect(again.told).toEqual([])
  })

  it('is owed to an integration whose host held no handler yet, until the page says it received it', async () => {
    const sender = createForgetSender()
    sender.handed(SWARM, stamp(1))
    let answered = false
    const starting = host(() => (answered ? true : false))
    const end = sender.attach(SWARM, starting.send)
    sender.retiredAll()
    end()
    answered = true
    const next = host()
    sender.attach(SWARM, next.send)
    expect(next.told).toEqual([[stamp(1)], 'all'])
  })

  it('is kept across a restart of the browser, for an integration that did not run when it was cleared', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(IPFS, stamp(1))
    first.handed(SWARM, stamp(2), { keeping: true })
    first.retiredAll()
    expect(fileLedger(path).load().owedAll?.slice().sort()).toEqual([IPFS, SWARM])
    const later = createForgetSender(fileLedger(path))
    const ipfs = host()
    later.attach(IPFS, ipfs.send)
    expect(ipfs.told).toEqual([[stamp(1)], 'all'])
    // What was told is no longer owed, and what was not is still.
    expect(fileLedger(path).load().owedAll).toEqual([SWARM])
    const last = createForgetSender(fileLedger(path))
    const swarm = host()
    last.attach(SWARM, swarm.send)
    expect(swarm.told).toEqual([[stamp(2)], 'all'])
    expect(fileLedger(path).load().owedAll).toBeUndefined()
  })

  it('is held while a host is asked, and settled only when every live host of the integration answered', async () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(SWARM, stamp(1))
    let release: (heard: boolean) => void = () => {}
    const slow = host(() => new Promise<boolean>((resolve) => { release = resolve }))
    sender.attach(SWARM, slow.send)
    sender.retiredAll()
    expect(fileLedger(path).load().owedAll).toEqual([SWARM])
    release(true)
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(fileLedger(path).load().owedAll).toBeUndefined()
  })

  it('is not settled by the late answer to an earlier clear when a later one is owed', async () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(SWARM, stamp(1))
    const clears: Array<(heard: boolean) => void> = []
    sender.attach(SWARM, (_spaces, cleared) => cleared === true ? new Promise<boolean>((resolve) => { clears.push(resolve) }) : true)
    sender.retiredAll()
    const first = clears.splice(0)
    expect(first.length).toBeGreaterThan(0)
    // Another clear is owed while the first is not yet answered, and it is sent too.
    sender.handed(SWARM, stamp(2))
    sender.retiredAll()
    expect(clears.length).toBeGreaterThan(0)
    const turns = async (): Promise<void> => { for (let turn = 0; turn < 5; turn++) await Promise.resolve() }
    // The first is answered late: it settles nothing, since the host was owed a clear after it was sent.
    for (const answer of first) answer(true)
    await turns()
    expect(fileLedger(path).load().owedAll).toEqual([SWARM])
    const next = host()
    sender.attach(SWARM, next.send)
    expect(next.told).toContain('all')
    // The answer to the last one sent settles it.
    for (const answer of clears) answer(true)
    await turns()
    expect(fileLedger(path).load().owedAll).toBeUndefined()
  })

  it('is told again to an integration whose host left before its page received it', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1))
    const leaving = host(() => false)
    const end = sender.attach(IPFS, leaving.send)
    sender.retiredAll()
    end()
    const next = host()
    sender.attach(IPFS, next.send)
    expect(next.told).toEqual([[stamp(1)], 'all'])
  })
})

describe('more stamps retired than a host can be told one by one', () => {
  it('are owed as the one clear and never dropped unsaid, so a host asleep through them is told that all are retired', () => {
    const sender = createForgetSender()
    // Each round is handed and retired while the host sleeps, so what it is owed grows past what a host can be told one by one (`MAX_OWED`).
    const stamps = Array.from({ length: MAX_OWED + 100 }, (_, at) => stamp(at))
    for (let from = 0; from < stamps.length; from += MAX_HANDED) {
      const round = stamps.slice(from, from + MAX_HANDED)
      round.forEach((each) => { sender.handed(IPFS, each) })
      sender.retired(round)
    }
    const waking = host()
    sender.attach(IPFS, waking.send)
    expect(waking.told).toEqual(['all'])
    const again = host()
    sender.attach(IPFS, again.send)
    expect(again.told).toEqual([])
  })
})

describe('a host whose page ends after its handler returned and before the delete commits', () => {
  it('is told again at its next start: the stamps stay owed because the page never acknowledged them', async () => {
    const sender = createForgetSender()
    sender.handed(SWARM, stamp(1), { keeping: true })
    // The page's handler returned a promise that never fulfils: no acknowledgement reaches the browser.
    const dying = host(() => new Promise<boolean>(() => {}))
    const end = sender.attach(SWARM, dying.send)
    sender.retired([stamp(1)])
    expect(sender.owes(stamp(1))).toBe(true)
    end()
    const next = host()
    sender.attach(SWARM, next.send)
    expect(next.told).toEqual([[stamp(1)]])
  })
})

describe('a clear whose whole write of the ledger failed', () => {
  /** The ledger of `path`, whose whole write throws while `failing` is set. */
  function breaking (path: string): { readonly ledger: ReturnType<typeof fileLedger>, failing: boolean } {
    const real = fileLedger(path)
    const state = { failing: true, ledger: { ...real, save: (next: Parameters<typeof real.save>[0]) => { if (state.failing) throw new Error('the disk refused it'); real.save(next) } } }
    return state
  }

  it('is owed at the next start to a host that was asleep, which is told it and then owed nothing', () => {
    const path = fresh()
    const failing = breaking(path)
    const sender = createForgetSender(failing.ledger)
    sender.handed(SWARM, stamp(1), { keeping: true })
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(true)
    // The browser quit: what it knows of is the state from before the clear, which holds the stamp as handed and nothing as owed.
    expect(fileLedger(path).load().owedAll).toBeUndefined()
    const restarted = createForgetSender(fileLedger(path), undefined, salt().replace)
    const woken = host()
    restarted.attach(SWARM, woken.send)
    // The clear covers the stamp the state held as handed, so none is owed one by one.
    expect(woken.told).toEqual(['all'])
    expect(existsSync(clearMarkOf(path))).toBe(false)
    const later = host()
    createForgetSender(fileLedger(path)).attach(SWARM, later.send)
    expect(later.told).toEqual([])
  })

  it('keeps the mark while the whole write still fails, so every start owes the clear until one is written', () => {
    const path = fresh()
    const failing = breaking(path)
    const sender = createForgetSender(failing.ledger)
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.handed(SWARM, stamp(2), { keeping: true })
    sender.retiredAll()
    const stillFailing = breaking(path)
    const second = createForgetSender(stillFailing.ledger, undefined, salt().replace)
    expect(existsSync(clearMarkOf(path))).toBe(true)
    const ipfs = host()
    second.attach(IPFS, ipfs.send)
    expect(ipfs.told).toEqual(['all'])
    const third = createForgetSender(fileLedger(path), undefined, salt().replace)
    const swarm = host()
    third.attach(SWARM, swarm.send)
    expect(swarm.told).toEqual(['all'])
  })

  it('is owed to every host at the next start when the browser quit after the clear began and before it ended, though no clear was ever told to the sender', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.handed(SWARM, stamp(2), { keeping: true })
    // The salt was replaced, and the browser quit before the clear reached the sender: `retiredAll` never ran.
    sender.markClear()
    expect(existsSync(clearMarkOf(path))).toBe(true)
    const restarted = createForgetSender(fileLedger(path), undefined, salt().replace)
    const ipfs = host()
    const swarm = host()
    restarted.attach(IPFS, ipfs.send)
    restarted.attach(SWARM, swarm.send)
    expect(ipfs.told).toEqual(['all'])
    expect(swarm.told).toEqual(['all'])
  })

  it('writes no mark for a clear whose whole write was made, and none stays after one', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(SWARM, stamp(1), { keeping: true })
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(false)
    expect(fileLedger(path).load().owedAll).toEqual([SWARM])
  })
})

describe('a clear that has begun and not ended', () => {
  /** A sender over `path` with a stamp each of two integrations, a clear marked, and nothing yet owed for it. */
  function marked (path: string): ReturnType<typeof createForgetSender> {
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.handed(SWARM, stamp(2), { keeping: true })
    sender.markClear()
    return sender
  }

  /** What a start after the browser quit tells each of the two integrations. */
  function restarted (path: string): { readonly ipfs: Array<string[] | 'all'>, readonly swarm: Array<string[] | 'all'> } {
    const later = createForgetSender(fileLedger(path), undefined, salt().replace)
    const ipfs = host()
    const swarm = host()
    later.attach(IPFS, ipfs.send)
    later.attach(SWARM, swarm.send)
    return { ipfs: ipfs.told, swarm: swarm.told }
  }

  it('is still owed to every host when a Delete of another site wrote the whole ledger before the clear ended', () => {
    const path = fresh()
    const sender = marked(path)
    sender.handed(IPFS, stamp(3))
    expect(sender.retired([stamp(3)])).toBe(true)
    expect(existsSync(clearMarkOf(path))).toBe(true)
    const told = restarted(path)
    expect(told.ipfs).toContain('all')
    expect(told.swarm).toContain('all')
  })

  it('is still owed to every host when a host that starts is told what it missed and the ledger is written again', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.handed(SWARM, stamp(2), { keeping: true })
    sender.retired([stamp(1)])
    sender.markClear()
    sender.attach(IPFS, host().send)
    expect(existsSync(clearMarkOf(path))).toBe(true)
    const told = restarted(path)
    expect(told.ipfs).toContain('all')
    expect(told.swarm).toContain('all')
  })

  it('is still owed to every host when a late answer to an earlier tell wrote the ledger before the clear ended', async () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.handed(SWARM, stamp(2), { keeping: true })
    let answer: (heard: boolean) => void = () => {}
    sender.attach(IPFS, () => new Promise<boolean>((resolve) => { answer = resolve }))
    sender.retired([stamp(1)])
    sender.markClear()
    answer(true)
    for (let turn = 0; turn < 5; turn++) await Promise.resolve()
    expect(existsSync(clearMarkOf(path))).toBe(true)
    const told = restarted(path)
    expect(told.ipfs).toContain('all')
    expect(told.swarm).toContain('all')
  })

  it('is not marked once it ended and its owed clears were written, and a later write leaves no mark', () => {
    const path = fresh()
    const sender = marked(path)
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(false)
    sender.handed(IPFS, stamp(3))
    sender.retired([stamp(3)])
    expect(existsSync(clearMarkOf(path))).toBe(false)
    expect(fileLedger(path).load().owedAll?.slice().sort()).toEqual([IPFS, SWARM])
  })

  it('keeps its mark while a second clear that began during it is not over: the end of the first never ends it, and a quit then still replaces the salt and owes every host the clear', () => {
    const path = fresh()
    const sender = marked(path)
    sender.markClear()
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(true)
    // Writes for other reasons between the two ends carry the mark too.
    sender.handed(IPFS, stamp(3))
    sender.retired([stamp(3)])
    expect(existsSync(clearMarkOf(path))).toBe(true)
    const replacing = salt()
    const later = createForgetSender(fileLedger(path), undefined, replacing.replace)
    expect(replacing.replaced.count).toBe(1)
    const ipfs = host()
    const swarm = host()
    later.attach(IPFS, ipfs.send)
    later.attach(SWARM, swarm.send)
    // The first clear's end owed each host the stamps it retired one by one and the clear that covers them, as a clear that ended alone does, so a host is told its stamps and then `'all'`.
    expect(ipfs.told).toEqual([[stamp(1), stamp(3)], 'all'])
    expect(swarm.told).toEqual([[stamp(2)], 'all'])
  })

  it('ends its mark only when the last of several clears has ended', () => {
    const path = fresh()
    const sender = marked(path)
    sender.markClear()
    sender.markClear()
    sender.retiredAll()
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(true)
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(false)
    sender.handed(IPFS, stamp(3))
    sender.retired([stamp(3)])
    expect(existsSync(clearMarkOf(path))).toBe(false)
  })

  it('keeps no count of a clear that was never announced: one that ends alone is the one clear, so the mark it wrote ends with it', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(false)
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(false)
  })

  it('keeps its mark when the write that ends it fails, and a write that then succeeds does not end it', () => {
    const path = fresh()
    const real = fileLedger(path)
    let failing = false
    const sender = createForgetSender({ ...real, save: (state) => { if (failing) throw new Error('the disk refused it'); real.save(state) } })
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.markClear()
    failing = true
    sender.retiredAll()
    expect(existsSync(clearMarkOf(path))).toBe(true)
    failing = false
    sender.handed(IPFS, stamp(3))
    sender.retired([stamp(3)])
    expect(existsSync(clearMarkOf(path))).toBe(true)
  })
})

describe('a start that finds the mark of a clear', () => {
  it('replaces the salt every stamp is made with before anything else, once, and drops the stamps the state of before the clear held without owing them one by one: the clear owed to each host covers them', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.markClear()
    const replacing = salt()
    const restarted = createForgetSender(fileLedger(path), undefined, replacing.replace)
    expect(replacing.replaced.count).toBe(1)
    expect(restarted.owes(stamp(1))).toBe(false)
    expect(fileLedger(path).load().handed).toEqual({})
    expect(fileLedger(path).load().owed).toEqual({})
    expect(fileLedger(path).load().owedAll).toEqual([IPFS])
    expect(existsSync(clearMarkOf(path))).toBe(false)
    const woken = host()
    restarted.attach(IPFS, woken.send)
    expect(woken.told).toEqual(['all'])
  })

  it('replaces no salt at a start that finds no mark', () => {
    const path = fresh()
    createForgetSender(fileLedger(path)).handed(IPFS, stamp(1), { keeping: true })
    const replacing = salt()
    const restarted = createForgetSender(fileLedger(path), undefined, replacing.replace)
    expect(replacing.replaced.count).toBe(0)
    const woken = host()
    restarted.attach(IPFS, woken.send)
    expect(woken.told).toEqual([])
  })

  it('keeps every stamp owed and the mark when the salt cannot be replaced, so a site the unchanged salt still names is refused until its hosts have heard it, and the next start tries again', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(IPFS, stamp(1), { keeping: true })
    first.markClear()
    const lines: string[] = []
    const failing = salt(true)
    const restarted = createForgetSender(fileLedger(path), (line) => { lines.push(line) }, failing.replace)
    expect(restarted.owes(stamp(1))).toBe(true)
    expect(existsSync(clearMarkOf(path))).toBe(true)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/1 host/)
    expect(lines[0]).not.toContain('orivon')
    // A write for another reason keeps the mark, and a start that can replace it finishes the clear.
    restarted.handed(SWARM, stamp(2))
    restarted.retired([stamp(2)])
    expect(existsSync(clearMarkOf(path))).toBe(true)
    const working = salt()
    createForgetSender(fileLedger(path), undefined, working.replace)
    expect(working.replaced.count).toBe(1)
    expect(existsSync(clearMarkOf(path))).toBe(false)
  })

  it('owes every stamp one by one when nothing can replace the salt, as when it cannot be replaced', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(IPFS, stamp(1), { keeping: true })
    first.markClear()
    const restarted = createForgetSender(fileLedger(path))
    expect(restarted.owes(stamp(1))).toBe(true)
    expect(existsSync(clearMarkOf(path))).toBe(true)
  })

  it('owes the clear to a host that ran only at the clear, which the state of before it holds no record of', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.attach(IPFS, host().send)
    sender.markClear()
    const restarted = createForgetSender(fileLedger(path))
    const woken = host()
    restarted.attach(IPFS, woken.send)
    expect(woken.told).toEqual(['all'])
  })

  it('says in one line of counts that the mark could not be written, without naming a host', () => {
    const lines: string[] = []
    const sender = createForgetSender({ ...fileLedger(fresh()), markClear: () => { throw new Error('read-only') } }, (line) => { lines.push(line) })
    sender.attach(IPFS, host().send)
    sender.attach(SWARM, host().send)
    sender.markClear()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/2 hosts/)
    expect(lines[0]).not.toContain('orivon')
  })

  it('says in one line of counts that a mark could not be deleted, which owes the clear at every start until it can be', () => {
    const path = fresh()
    const lines: string[] = []
    mkdirSync(clearMarkOf(path))
    fileLedger(path, (line) => { lines.push(line) }).save({ handed: { [IPFS]: [stamp(1)] }, owed: {}, owedAll: [IPFS] })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/1 host/)
    expect(lines[0]).not.toContain('orivon')
  })
})

describe('a clear whose salt was replaced before it ended', () => {
  it('retires the stamps named before the salt was replaced and no stamp named after it: the site\'s next naming is served, and a Delete of it still reaches the host', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.markClear()
    sender.handed(IPFS, stamp(2), { keeping: true })
    sender.saltReplaced()
    // Named while the host that held the old salt was still exiting, under the new salt.
    sender.handed(IPFS, stamp(3), { keeping: true })
    sender.retiredAll()
    expect(sender.owes(stamp(1))).toBe(true)
    expect(sender.owes(stamp(2))).toBe(true)
    expect(sender.owes(stamp(3))).toBe(false)
    const running = host()
    sender.attach(IPFS, running.send)
    expect(running.told).toEqual([[stamp(1), stamp(2)], 'all'])
    sender.retired([stamp(3)])
    expect(running.told.at(-1)).toEqual([stamp(3)])
  })

  it('keeps the stamp named after it handed in the ledger, owed nothing one by one, and leaves no mark', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.markClear()
    sender.saltReplaced()
    sender.handed(IPFS, stamp(3), { keeping: true })
    sender.retiredAll()
    expect(fileLedger(path).load().handed[IPFS]).toEqual([stamp(3)])
    expect(fileLedger(path).load().owed[IPFS]).toEqual([stamp(1)])
    expect(fileLedger(path).load().owedAll).toEqual([IPFS])
    expect(existsSync(clearMarkOf(path))).toBe(false)
  })

  it('retires every stamp when the salt was not replaced, since each is still the one its site is named with', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.markClear()
    sender.handed(IPFS, stamp(2))
    sender.retiredAll()
    expect(sender.owes(stamp(1))).toBe(true)
    expect(sender.owes(stamp(2))).toBe(true)
  })

  it('names, for the first of two clears, what its own salt replaced, and for the second the stamps named in the first one\'s wait as well', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.markClear()
    sender.markClear()
    sender.saltReplaced()
    sender.handed(IPFS, stamp(2), { keeping: true })
    sender.retiredAll()
    expect(sender.owes(stamp(1))).toBe(true)
    expect(sender.owes(stamp(2))).toBe(false)
    sender.saltReplaced()
    sender.handed(IPFS, stamp(3), { keeping: true })
    sender.retiredAll()
    expect(sender.owes(stamp(2))).toBe(true)
    expect(sender.owes(stamp(3))).toBe(false)
  })

  it('holds the next clear to nothing of it: a clear whose salt was not replaced retires every stamp, those named in the earlier one\'s wait included', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.markClear()
    sender.saltReplaced()
    sender.handed(IPFS, stamp(2), { keeping: true })
    sender.retiredAll()
    expect(sender.owes(stamp(2))).toBe(false)
    sender.markClear()
    sender.retiredAll()
    expect(sender.owes(stamp(2))).toBe(true)
  })
})
