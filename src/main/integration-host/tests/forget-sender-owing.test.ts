// What the sender says it owes its hosts, for the bug report: counts of the hosts that have not heard a retirement and of the spaces owed to them one by one, never a host, a stamp or a site.
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { createForgetSender } from '../forget-sender.js'
import type { ForgetSend } from '../forget-sender.js'

const ONE_HOST = 'integration:https://one.example#node' as Principal
const OTHER_HOST = 'integration:https://other.example#node' as Principal
/** Spaces as the browser stamps them: 43 characters. */
const A = 'a'.repeat(43)
const B = 'b'.repeat(43)
const C = 'c'.repeat(43)

describe('what the sender owes its hosts', () => {
  it('is nothing at the start, and nothing for a space that was only handed', () => {
    const sender = createForgetSender()
    expect(sender.owing()).toEqual({ hosts: 0, spaces: 0 })
    sender.handed(ONE_HOST, A, { keeping: true })
    expect(sender.owing()).toEqual({ hosts: 0, spaces: 0 })
  })

  it('counts the hosts that were not reached and the spaces owed to them, and each only once', () => {
    const sender = createForgetSender()
    sender.handed(ONE_HOST, A, { keeping: true })
    sender.handed(ONE_HOST, B, { keeping: true })
    sender.handed(OTHER_HOST, C, { keeping: true })
    // No host runs: every retirement is owed.
    sender.retired([A, B])
    expect(sender.owing()).toEqual({ hosts: 1, spaces: 2 })
    sender.retired([C])
    expect(sender.owing()).toEqual({ hosts: 2, spaces: 3 })
    // The same space told again is no more owed.
    sender.retired([A])
    expect(sender.owing()).toEqual({ hosts: 2, spaces: 3 })
  })

  it('falls as a host is told, and is nothing once every host that was owed heard', async () => {
    const sender = createForgetSender()
    sender.handed(ONE_HOST, A, { keeping: true })
    sender.handed(OTHER_HOST, C, { keeping: true })
    sender.retired([A, C])
    expect(sender.owing()).toEqual({ hosts: 2, spaces: 2 })
    const told: string[][] = []
    const heard: ForgetSend = (spaces) => { told.push([...spaces]); return true }
    sender.attach(ONE_HOST, heard)
    expect(told).toEqual([[A]])
    expect(sender.owing()).toEqual({ hosts: 1, spaces: 1 })
    sender.attach(OTHER_HOST, heard)
    expect(sender.owing()).toEqual({ hosts: 0, spaces: 0 })
  })

  it('counts a host owed the one clear as a host, with the spaces owed it one by one as well, and states no host, stamp or site', () => {
    const sender = createForgetSender()
    sender.handed(ONE_HOST, A, { keeping: true, site: 'https://private.example' })
    sender.retiredAll()
    // The clear is owed, and so is the space the clear retired: both are told when the host runs.
    const owing = sender.owing()
    expect(owing).toEqual({ hosts: 1, spaces: 1 })
    expect(Object.keys(owing)).toEqual(['hosts', 'spaces'])
    expect(JSON.stringify(owing)).not.toMatch(/private|one\.example|aaaa/)
  })

  it('is what a host that was released owes no more', () => {
    const sender = createForgetSender()
    sender.handed(ONE_HOST, A, { keeping: true })
    sender.retired([A])
    expect(sender.owing()).toEqual({ hosts: 1, spaces: 1 })
    sender.released(ONE_HOST)
    expect(sender.owing()).toEqual({ hosts: 0, spaces: 0 })
  })
})
