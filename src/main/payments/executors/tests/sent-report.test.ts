// What the executors that send a transaction ahead of the one they hold tell the runner, and when: before each such send, so a quit inside a send whose outcome
// is not known leaves the record; again, with what went out before it, when the network refused the send; and a record that cannot be kept sends nothing.
import { describe, expect, it } from 'vitest'
import { confirmedLeg, LegError } from '../executor.js'
import type { ConfirmedLeg, PendingStep, SentStep } from '../executor.js'
import { PortError } from '../ports.js'
import { channelRig } from './channel-rig.js'
import { PAYEE } from './rig.js'

interface Told {
  /** What the runner was told, in order, with the sends the network was asked to take between: a step with its transaction is `step`, a step with none (a block has it, or the send was refused) is `step kept`. */
  readonly events: string[]
  /** What the leg is asked to carry: the runner's answer to each report is `keep`. */
  readonly leg: ConfirmedLeg
}

/** The leg with a record that notes each report and each send in one list; with `keep` false the record cannot be kept. */
function noted (leg: ConfirmedLeg, onSend: (listener: () => void) => void, keep = true): Told {
  const events: string[] = []
  onSend(() => { events.push('send') })
  return {
    events,
    leg: confirmedLeg({ leg: leg.leg, prepared: leg.prepared, destination: leg.destination, payer: leg.payer, sent: (step: SentStep | undefined, pending?: PendingStep) => { events.push(step === undefined ? 'nothing' : pending === undefined ? `${step} kept` : step); return step === undefined || keep } })
  }
}

const hooked = (port: { send: (raw: Uint8Array, signal: AbortSignal) => Promise<string> }) => (listener: () => void): void => {
  const send = port.send
  port.send = async (raw, signal) => { listener(); return await send(raw, signal) }
}

describe('a leg of an installed facilitator that sends its first steps ahead of the last', () => {
  async function tokenLeg () {
    const r = channelRig()
    r.world.from = 'DAI'
    return { r, leg: await r.confirm() }
  }

  it('tells the runner of each step before it is sent', async () => {
    const { r, leg } = await tokenLeg()
    const told = noted(leg, hooked(r.eth.port))
    await r.executor().start(told.leg, r.signal)
    expect(told.events).toEqual(['step', 'send', 'step kept'])
  })

  it('tells the runner of a step whose send timed out, which the network may still take', async () => {
    const { r, leg } = await tokenLeg()
    r.eth.world.sendError = new PortError('unknown')
    r.world.mine = false
    const told = noted(leg, hooked(r.eth.port))
    await r.executor().start(told.leg, r.signal).catch(() => undefined)
    expect(told.events.slice(0, 2)).toEqual(['step', 'send'])
    expect(told.events).not.toContain('nothing')
  })

  it('takes the record back when the network refused the step', async () => {
    const { r, leg } = await tokenLeg()
    r.eth.world.sendError = new PortError('rejected')
    const told = noted(leg, hooked(r.eth.port))
    expect(await r.executor().start(told.leg, r.signal).catch((caught: unknown) => caught)).toMatchObject({ kind: 'unavailable' })
    expect(told.events).toEqual(['step', 'send', 'nothing'])
  })

  it('sends nothing when the record cannot be kept', async () => {
    const { r, leg } = await tokenLeg()
    const told = noted(leg, hooked(r.eth.port), false)
    expect(await r.executor().start(told.leg, r.signal).catch((caught: unknown) => caught)).toMatchObject({ kind: 'refused' })
    expect(r.eth.world.attempts).toEqual([])
    expect(told.events).toEqual(['step', 'nothing'])
  })
})
