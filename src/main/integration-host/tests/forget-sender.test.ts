// The one sender of what the browser retired: every integration that was handed a space hears it, in groups of at most 64, whatever the integration is; none is told a space it was not handed;
// a host that is asleep hears what it missed at its next start.
import { describe, expect, it } from 'vitest'
import { MAX_FORGET_PARTITIONS } from '../../../integrations/host-protocol.js'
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

  it('hands the retirements the store of spaces tells to whoever listens, and drops one told before anyone does', () => {
    const spaces = createRetiredSpaces()
    const told: Array<readonly string[]> = []
    spaces.tell(['early'])
    spaces.listen((retired) => { told.push(retired) })
    spaces.tell(['a', 'b'])
    spaces.tell([])
    expect(told).toEqual([['a', 'b']])
  })
})
