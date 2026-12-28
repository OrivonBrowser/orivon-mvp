// The sender never loses a retirement and never counts one delivered before a host's handler received it; a site's own reads cannot push another site's stamp out of what the sender remembers;
// a stamp handed is one appended line, never a rewrite of the ledger; Clearing cached data reaches every integration that was handed a stamp.
import { afterEach, describe, expect, it } from 'vitest'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { fileLedger } from '../forget-ledger.js'
import { COMPACT_AFTER, MAX_HANDED, createForgetSender } from '../forget-sender.js'
import type { ForgetLedger, ForgetSend, LedgerState } from '../forget-sender.js'

const IPFS = 'integration:orivon.ipfs' as Principal
const SWARM = 'integration:orivon.swarm' as Principal
const dirs: string[] = []
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-forget-reliable-')); dirs.push(dir); return join(dir, 'handed-spaces.json') }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const stamp = (at: number): string => at.toString(36).padStart(43, '0')

/** A host whose page registers its handler only when `register` is called: until then it holds what it is sent, as the preload does, and answers once the handler has them. */
function startingHost (): { readonly send: ForgetSend, readonly register: () => void, readonly heard: string[][], readonly exit: () => void } {
  const heard: string[][] = []
  const held: Array<{ spaces: readonly string[], answer: (ok: boolean) => void }> = []
  let registered = false
  return {
    heard,
    send: (spaces) => {
      if (registered) { heard.push([...spaces]); return true }
      return new Promise<boolean>((answer) => { held.push({ spaces, answer }) })
    },
    register: () => { registered = true; for (const each of held.splice(0)) { heard.push([...each.spaces]); each.answer(true) } },
    exit: () => { for (const each of held.splice(0)) each.answer(false) }
  }
}

describe('a retirement sent while a host starts', () => {
  it('is owed until the host\'s handler received it, and is told again at the next start when the host exits first', async () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1))
    const first = startingHost()
    const end = sender.attach(IPFS, first.send)
    sender.retired([stamp(1)])
    expect(sender.owes(stamp(1))).toBe(true)
    // The host exits before its page registered the handler: the retirement is not counted delivered.
    first.exit()
    end()
    await Promise.resolve()
    expect(sender.owes(stamp(1))).toBe(true)
    const second = startingHost()
    sender.attach(IPFS, second.send)
    second.register()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(second.heard).toEqual([[stamp(1)]])
    expect(sender.owes(stamp(1))).toBe(false)
  })

  it('is told again, with every stamp still owed, when the host is next told of a later retirement', async () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1))
    sender.handed(IPFS, stamp(2))
    const sent: string[][] = []
    let answer: boolean | Promise<boolean> = false
    sender.attach(IPFS, (spaces) => { sent.push([...spaces]); return answer })
    sender.retired([stamp(1)])
    expect(sent).toEqual([[stamp(1)]])
    // The page did not receive it (a rejected answer, a handler that threw), so it is owed, and the next retirement carries it again.
    sender.retired([stamp(2)])
    expect(sent).toEqual([[stamp(1)], [stamp(1), stamp(2)]])
    answer = Promise.resolve(true)
    sender.handed(IPFS, stamp(3))
    sender.retired([stamp(3)])
    expect(sent[2]).toEqual([stamp(1), stamp(2), stamp(3)])
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    sender.handed(IPFS, stamp(4))
    sender.retired([stamp(4)])
    expect(sent[3]).toEqual([stamp(4)])
  })

  it('stops being owed when the handler registers and receives it', async () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1))
    const host = startingHost()
    sender.attach(IPFS, host.send)
    sender.retired([stamp(1)])
    expect(host.heard).toEqual([])
    expect(sender.owes(stamp(1))).toBe(true)
    host.register()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(host.heard).toEqual([[stamp(1)]])
    expect(sender.owes(stamp(1))).toBe(false)
  })

  it('is owed in the ledger before it is sent, so a quit while the host starts loses nothing', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1))
    sender.attach(IPFS, startingHost().send)
    sender.retired([stamp(1)])
    const restarted = createForgetSender(fileLedger(path))
    const host = startingHost()
    host.register()
    restarted.attach(IPFS, host.send)
    expect(host.heard).toEqual([[stamp(1)]])
  })

  it('is not handed back to a site while an integration has still to be told it is retired', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, stamp(1))
    sender.retired([stamp(1)])
    expect(sender.owes(stamp(1))).toBe(true)
    expect(sender.owes(stamp(2))).toBe(false)
  })
})

describe('what the sender remembers of the stamps handed', () => {
  it('keeps the stamp of an earlier site through 4,096 more of a page\'s own, each only read, and its Delete reaches both integrations', () => {
    const sender = createForgetSender()
    // The earlier site kept files through one integration and had a page loaded through the other.
    sender.handed(IPFS, stamp(0), { keeping: true })
    sender.handed(SWARM, stamp(0), { keeping: true })
    // A page that frames 4,096 of its own subdomains, each reading through both.
    for (let at = 1; at <= MAX_HANDED + 1; at++) { sender.handed(IPFS, stamp(at)); sender.handed(SWARM, stamp(at)) }
    const ipfs: string[][] = []
    const swarm: string[][] = []
    sender.attach(IPFS, (spaces) => { ipfs.push([...spaces]); return true })
    sender.attach(SWARM, (spaces) => { swarm.push([...spaces]); return true })
    sender.retired([stamp(0)])
    expect(ipfs).toEqual([[stamp(0)]])
    expect(swarm).toEqual([[stamp(0)]])
    // What only read is let go of past the bound, oldest first: the first of the page's own is no longer told.
    sender.retired([stamp(1)])
    expect(ipfs).toHaveLength(1)
    sender.retired([stamp(MAX_HANDED + 1)])
    expect(ipfs.at(-1)).toEqual([stamp(MAX_HANDED + 1)])
  })

  it('holds no more integrations than the bound, the one handed to least recently going first', () => {
    const sender = createForgetSender()
    for (let at = 0; at < 1100; at++) sender.handed(`integration:p${String(at)}` as Principal, stamp(at))
    const heard: string[][] = []
    sender.attach('integration:p0' as Principal, (spaces) => { heard.push([...spaces]); return true })
    sender.attach('integration:p1099' as Principal, (spaces) => { heard.push([...spaces]); return true })
    sender.retired([stamp(0), stamp(1099)])
    expect(heard).toEqual([[stamp(1099)]])
  })
})

describe('writing the stamps down', () => {
  it('appends one line for each new stamp and never rewrites the ledger, and the stamp is on disk before the call returns', () => {
    const path = fresh()
    const inner = fileLedger(path)
    let wholes = 0
    let lines = 0
    const counting: ForgetLedger = { load: inner.load, save: (state: LedgerState) => { wholes++; inner.save(state) }, note: (note) => { lines++; inner.note?.(note) } }
    const sender = createForgetSender(counting)
    for (let at = 0; at < 50; at++) {
      sender.handed(IPFS, stamp(at), { keeping: at % 2 === 0 })
      // A quit here has the stamp: a fresh sender over the same file is told of it.
      const quit = createForgetSender(fileLedger(path))
      const heard: string[][] = []
      quit.attach(IPFS, (spaces) => { heard.push([...spaces]); return true })
      quit.retired([stamp(at)])
      expect(heard).toEqual([[stamp(at)]])
    }
    sender.handed(IPFS, stamp(0), { keeping: true })
    expect(wholes).toBe(0)
    expect(lines).toBe(50)
  })

  it('folds the lines into the first one after COMPACT_AFTER stamps, so the file does not grow with the sites visited', () => {
    const path = fresh()
    const inner = fileLedger(path)
    let wholes = 0
    const sender = createForgetSender({ load: inner.load, save: (state) => { wholes++; inner.save(state) }, ...(inner.note === undefined ? {} : { note: inner.note }) })
    for (let at = 0; at <= COMPACT_AFTER; at++) sender.handed(IPFS, stamp(at))
    expect(wholes).toBe(1)
    expect(readFileSync(path, 'utf8').split('\n').filter((line) => line.length > 0).length).toBeLessThan(COMPACT_AFTER)
  })

  it('does not read a line the quit cut short, nor one that is not a stamp', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1))
    appendFileSync(path, '["integration:orivon.ipfs","' + stamp(2).slice(0, 10))
    appendFileSync(path, '\n["","x",0]\n[1,2,3]\nnot json\n')
    expect(fileLedger(path).load().handed).toEqual({ [IPFS]: [stamp(1)] })
  })
})

describe('clearing cached data', () => {
  it('tells every integration all the stamps it was handed, then holds none', () => {
    const path = fresh()
    const sender = createForgetSender(fileLedger(path))
    sender.handed(IPFS, stamp(1), { keeping: true })
    sender.handed(IPFS, stamp(2))
    sender.handed(SWARM, stamp(3), { keeping: true })
    const ipfs: string[][] = []
    const swarm: string[][] = []
    sender.attach(IPFS, (spaces, cleared) => { if (cleared !== true) ipfs.push([...spaces]); return true })
    sender.attach(SWARM, (spaces, cleared) => { if (cleared !== true) swarm.push([...spaces]); return true })
    sender.retiredAll()
    expect(ipfs.flat().sort()).toEqual([stamp(1), stamp(2)])
    expect(swarm).toEqual([[stamp(3)]])
    expect(fileLedger(path).load()).toEqual({ handed: {}, owed: {} })
    sender.retiredAll()
    expect(ipfs).toHaveLength(1)
  })
})
