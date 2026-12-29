// The one sender of what the browser retired: every integration that was handed a space hears it, in groups of at most 64, whatever the integration is; none is told a space it was not handed;
// a host that is asleep hears what it missed at its next start; both survive the browser being restarted, as one small file of the profile.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_FORGET_PARTITIONS } from '../../../integrations/host-protocol.js'
import { fileLedger } from '../forget-ledger.js'
import { createForgetSender } from '../forget-sender.js'
import { createRetiredSpaces } from '../../verifier/retired-spaces.js'
import type { Principal } from '../../../broker/policy/principal.js'

const IPFS = 'integration:orivon.ipfs' as Principal
const SWARM = 'integration:orivon.swarm' as Principal
const STRANGER = 'integration:somebody.else' as Principal

function heard (): { readonly sent: string[][], readonly send: (spaces: readonly string[]) => boolean } {
  const sent: string[][] = []
  return { sent, send: (spaces) => { sent.push([...spaces]); return true } }
}

describe('whether what the browser retired is written down', () => {
  const failing = { load: () => ({ handed: {}, owed: {} }), save: () => { throw new Error('the disk refused it') } }

  it('is said by `retired`: true when the ledger took the state or there is none, false when it refused it', () => {
    for (const [ledger, expected] of [[undefined, true], [failing, false], [{ ...failing, save: () => {} }, true]] as const) {
      const sender = createForgetSender(ledger)
      sender.handed(IPFS, 'one')
      expect(sender.retired(['one'])).toBe(expected)
    }
  })
})

describe('what the browser tells an integration of the spaces it retired', () => {
  it('reaches every provider that was handed the space, and only with the spaces it was handed', () => {
    const sender = createForgetSender()
    const ipfs = heard()
    const swarm = heard()
    const stranger = heard()
    for (const [principal, send] of [[IPFS, ipfs.send], [SWARM, swarm.send], [STRANGER, stranger.send]] as const) sender.attach(principal, send)
    sender.handed(IPFS, 'one')
    sender.handed(IPFS, 'two')
    sender.handed(SWARM, 'two')
    sender.retired(['two', 'three'])
    expect(ipfs.sent).toEqual([['two']])
    expect(swarm.sent).toEqual([['two']])
    expect(stranger.sent).toEqual([])
    sender.retired(['one'])
    expect(ipfs.sent).toEqual([['two'], ['one']])
    sender.retired(['two'])
    expect(ipfs.sent).toHaveLength(2)
  })

  it('sends at most 64 at a time, each one the integration was handed', () => {
    const sender = createForgetSender()
    const ipfs = heard()
    sender.attach(IPFS, ipfs.send)
    const spaces = Array.from({ length: MAX_FORGET_PARTITIONS * 2 + 5 }, (_, at) => `space-${String(at)}`)
    for (const space of spaces) sender.handed(IPFS, space)
    sender.retired(spaces)
    expect(ipfs.sent.map((group) => group.length)).toEqual([MAX_FORGET_PARTITIONS, MAX_FORGET_PARTITIONS, 5])
    expect(ipfs.sent.flat()).toEqual(spaces)
  })

  it('tells a host that was not running what it missed when it next starts, once', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, 'asleep')
    sender.retired(['asleep'])
    const woken = heard()
    sender.attach(IPFS, woken.send)
    expect(woken.sent).toEqual([['asleep']])
    const again = heard()
    sender.attach(IPFS, again.send)
    expect(again.sent).toEqual([])
  })

  it('keeps what a host that could not be reached missed, and stops sending to a host that exited', () => {
    const sender = createForgetSender()
    const gone = heard()
    const end = sender.attach(IPFS, () => false)
    sender.handed(IPFS, 'x')
    sender.retired(['x'])
    end()
    sender.attach(IPFS, gone.send)
    expect(gone.sent).toEqual([['x']])
    end()
    sender.handed(IPFS, 'y')
    sender.retired(['y'])
    expect(gone.sent).toEqual([['x'], ['y']])
  })

  it('hands the retirements the store of spaces tells to whoever listens, and keeps one told before anyone does until someone does', () => {
    const spaces = createRetiredSpaces()
    const told: Array<readonly string[]> = []
    spaces.tell(['early'])
    spaces.hand(IPFS, 'handed-early')
    const handed: Array<readonly [string, string]> = []
    spaces.listen((retired) => { told.push(retired) })
    spaces.listenHanded((principal, space) => { handed.push([principal, space]) })
    spaces.tell(['a', 'b'])
    spaces.tell([])
    expect(told).toEqual([['early'], ['a', 'b']])
    expect(handed).toEqual([[IPFS, 'handed-early']])
  })

  describe('across a restart of the browser', () => {
    // What the browser stamps a space as: the base64url of a SHA-256.
    const ONE = 'A'.repeat(43)
    const TWO = 'B'.repeat(43)
    const file = (): string => join(mkdtempSync(join(tmpdir(), 'orivon-forget-')), 'handed-spaces.json')

    it('still sends a space that was handed before the restart, when it is retired after it', () => {
      const path = file()
      const before = createForgetSender(fileLedger(path))
      before.handed(IPFS, ONE)
      before.handed(IPFS, TWO)
      const after = createForgetSender(fileLedger(path))
      const ipfs = heard()
      after.attach(IPFS, ipfs.send)
      after.retired([ONE])
      expect(ipfs.sent).toEqual([[ONE]])
      after.retired([ONE])
      expect(ipfs.sent).toHaveLength(1)
    })

    it('still tells a host of a space the browser retired before the host listened and quit before it did', () => {
      const path = file()
      const early = file()
      const before = createForgetSender(fileLedger(path))
      before.handed(IPFS, ONE)
      const quitEarly = createRetiredSpaces()
      quitEarly.writeAhead(early)
      quitEarly.tell([ONE])
      // The browser quits here: nothing listened, and the sender never heard of it.
      const spaces = createRetiredSpaces()
      spaces.writeAhead(early)
      const after = createForgetSender(fileLedger(path))
      spaces.listen((retired) => { after.retired(retired) })
      const woken = heard()
      after.attach(IPFS, woken.send)
      expect(woken.sent).toEqual([[ONE]])
      const next = createForgetSender(fileLedger(path))
      const again = heard()
      next.attach(IPFS, again.send)
      expect(again.sent).toEqual([])
    })

    it('keeps what a sleeping host missed, until it hears it', () => {
      const path = file()
      const before = createForgetSender(fileLedger(path))
      before.handed(IPFS, ONE)
      before.retired([ONE])
      const after = createForgetSender(fileLedger(path))
      const woken = heard()
      after.attach(IPFS, woken.send)
      expect(woken.sent).toEqual([[ONE]])
      const next = createForgetSender(fileLedger(path))
      const again = heard()
      next.attach(IPFS, again.send)
      expect(again.sent).toEqual([])
    })

    it('does not forget a space after a restart that it already told, and tells no integration a space it was not handed', () => {
      const path = file()
      const before = createForgetSender(fileLedger(path))
      before.handed(IPFS, ONE)
      before.handed(SWARM, TWO)
      const after = createForgetSender(fileLedger(path))
      const ipfs = heard()
      const swarm = heard()
      after.attach(IPFS, ipfs.send)
      after.attach(SWARM, swarm.send)
      after.retired([ONE, TWO])
      expect(ipfs.sent).toEqual([[ONE]])
      expect(swarm.sent).toEqual([[TWO]])
      const third = createForgetSender(fileLedger(path))
      const late = heard()
      third.attach(IPFS, late.send)
      third.retired([ONE])
      expect(late.sent).toEqual([])
    })

    it('runs on in memory when the file is missing, unreadable, from another version or holds something else', () => {
      for (const content of [undefined, '{ not json', '[]', JSON.stringify({ version: 99, handed: { [IPFS]: [ONE] } }), JSON.stringify({ version: 1, handed: { [IPFS]: ['', 7, 'x'.repeat(300), ONE] }, owed: 'no' })]) {
        const path = file()
        if (content !== undefined) writeFileSync(path, content)
        const sender = createForgetSender(fileLedger(path))
        const ipfs = heard()
        sender.attach(IPFS, ipfs.send)
        sender.handed(IPFS, TWO)
        sender.retired([TWO, ''])
        expect(ipfs.sent.flat().includes(TWO), String(content)).toBe(true)
        expect(ipfs.sent.flat().includes(''), String(content)).toBe(false)
      }
    })

    it('writes nothing for a call of a space it already holds, and names no site in the file', () => {
      const path = file()
      const sender = createForgetSender(fileLedger(path))
      sender.handed(IPFS, ONE)
      expect(fileLedger(path).load()).toEqual({ handed: { [IPFS]: [ONE] }, owed: {} })
      writeFileSync(path, 'changed under it')
      sender.handed(IPFS, ONE)
      expect(readFileSync(path, 'utf8')).toBe('changed under it')
    })
  })
})
