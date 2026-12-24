// A network read that goes unanswered between the steps of a facilitator's leg: once a transaction was sent the leg cannot be begun again, so the read is asked again
// before the next signature, and nothing is signed twice. A signature that fails is not asked for again.
import { describe, expect, it } from 'vitest'
import { LegError } from '../executor.js'
import { LATER_STEP_TRIES } from '../planned-steps.js'
import { channelRig } from './channel-rig.js'

/** A leg of two steps, an allowance and the swap, whose count of transactions cannot be read `failures` times once the allowance was sent. */
function unread (failures: number) {
  const r = channelRig()
  r.world.from = 'DAI'
  let left = 0
  const count = r.eth.port.transactionCount
  r.eth.port.transactionCount = async (address, signal) => {
    if (left > 0) { left -= 1; throw new Error('no node answered') }
    return await count(address, signal)
  }
  const send = r.eth.port.send
  r.eth.port.send = async (raw, signal) => { const id = await send(raw, signal); left = failures; return id }
  const sleeps: number[] = []
  const executor = r.executor({ sleep: async (ms) => { sleeps.push(ms); r.world.now += ms } })
  return { r, sleeps, start: async () => await executor.start({ ...await r.confirm(), sent: () => true }, r.signal) }
}

describe('a read that goes unanswered after a step was sent', () => {
  it('is asked again, and the next step is signed with the one allowance', async () => {
    const w = unread(1)
    expect(await w.start()).toMatchObject({ phase: 'signed', nonce: 6 })
    expect(w.r.eth.world.signs).toBe(2)
    expect(w.r.eth.world.sent).toHaveLength(1)
    expect(w.sleeps).toHaveLength(1)
  })

  it('ends the leg after five more tries with nothing signed again', async () => {
    const w = unread(100)
    await expect(w.start()).rejects.toMatchObject({ kind: 'unavailable' })
    expect(w.sleeps).toHaveLength(LATER_STEP_TRIES)
    expect(w.r.eth.world.signs).toBe(1)
    expect(w.r.eth.world.sent).toHaveLength(1)
  })

  it('does not ask for a signature again when the signature itself went unanswered', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const sign = r.ports.sign.ethereum
    let asked = 0
    r.ports.sign.ethereum = async (...given) => { asked += 1; if (asked > 1) throw new LegError('unavailable', 'the wallet did not answer'); return await sign(...given) }
    await expect(r.executor().start({ ...await r.confirm(), sent: () => true }, r.signal)).rejects.toMatchObject({ kind: 'unavailable' })
    expect(asked).toBe(2)
  })
})
