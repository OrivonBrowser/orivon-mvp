// What a Delete is told of an integration that held data under a stamp and was not running when the stamp was retired: `owesAsleep` is true for it until the host hears the stamp, and for no other.
import { describe, expect, it } from 'vitest'
import { createForgetSender } from '../forget-sender.js'
import type { Principal } from '../../../broker/policy/principal.js'

const IPFS = 'integration:orivon.ipfs' as Principal
const SWARM = 'integration:orivon.swarm' as Principal

describe('whether an integration that held data under a retired space was reached', () => {
  it('is true for a host that does not run, from the retirement until it starts and hears it', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, 'kept', { keeping: true })
    sender.retired(['kept'])
    expect(sender.owesAsleep(['kept'])).toBe(true)
    expect(sender.owesAsleep(['another'])).toBe(false)
    sender.attach(IPFS, () => true)
    expect(sender.owesAsleep(['kept'])).toBe(false)
  })

  it('is false for a host that runs and takes the stamps, and for a stamp it only read', () => {
    const sender = createForgetSender()
    sender.attach(IPFS, () => true)
    sender.handed(IPFS, 'kept', { keeping: true })
    sender.retired(['kept'])
    expect(sender.owesAsleep(['kept'])).toBe(false)
    sender.handed(SWARM, 'read')
    sender.retired(['read'])
    expect(sender.owes('read')).toBe(true)
    expect(sender.owesAsleep(['read'])).toBe(false)
  })

  it('is true for a host that runs but whose page took no handler, and false once it does', () => {
    const sender = createForgetSender()
    let handler = false
    sender.attach(IPFS, () => handler)
    sender.handed(IPFS, 'kept', { keeping: true })
    sender.retired(['kept'])
    expect(sender.owesAsleep(['kept'])).toBe(true)
    handler = true
    sender.attach(IPFS, () => true)
    expect(sender.owesAsleep(['kept'])).toBe(false)
  })

  it('is asked of the spaces named, never of a host the spaces were not handed to', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, 'kept', { keeping: true })
    sender.handed(SWARM, 'swarm-kept', { keeping: true })
    sender.attach(SWARM, () => true)
    sender.retired(['kept', 'swarm-kept'])
    expect(sender.owesAsleep(['swarm-kept'])).toBe(false)
    expect(sender.owesAsleep(['kept', 'swarm-kept'])).toBe(true)
  })

  it('ends with the removal of the integration, which is owed nothing', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, 'kept', { keeping: true })
    sender.retired(['kept'])
    sender.released(IPFS)
    expect(sender.owesAsleep(['kept'])).toBe(false)
  })

  it('ends with the clear a host that did not run is then told', () => {
    const sender = createForgetSender()
    sender.handed(IPFS, 'kept', { keeping: true })
    sender.retiredAll()
    expect(sender.owesAsleep(['kept'])).toBe(true)
    sender.attach(IPFS, () => true)
    expect(sender.owesAsleep(['kept'])).toBe(false)
  })
})
