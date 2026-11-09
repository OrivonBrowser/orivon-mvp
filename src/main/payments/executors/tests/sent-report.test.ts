// What the executors that send a transaction ahead of the one they hold tell the runner, and when: before each such send, so a quit inside a send whose outcome
// is not known leaves the record; again, with what went out before it, when the network refused the send; and a record that cannot be kept sends nothing.
import { describe, expect, it } from 'vitest'
import { confirmedLeg, LegError } from '../executor.js'
import type { ConfirmedLeg, PendingStep, SentStep } from '../executor.js'
import { PortError } from '../ports.js'
import { ethereumAsset } from '../../../../payments/assets.js'
import { channelRig } from './channel-rig.js'
import { PAYEE } from './rig.js'
import { swapRig } from './uniswap-rig.js'

const USDC = ethereumAsset('mainnet', 'USDC')
const DAI = ethereumAsset('mainnet', 'DAI')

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

describe('a swap on Uniswap that sends its allowances ahead of the swap', () => {
  async function tokenSwap () {
    const r = swapRig()
    const leg = await r.confirm({ from: DAI, to: USDC, amount: 1_500_000_000n }, PAYEE)
    r.eth.world.token = leg.leg.input
    return { r, leg }
  }

  it('tells the runner of each allowance before it is sent', async () => {
    const { r, leg } = await tokenSwap()
    const told = noted(leg, hooked(r.eth.port))
    await r.executor().start(told.leg, r.signal)
    expect(told.events).toEqual(['allowance', 'send', 'allowance kept', 'allowance', 'send', 'allowance kept'])
  })

  it('tells the runner of an allowance whose send timed out, which the network may still take, and leaves the record as it is', async () => {
    const { r, leg } = await tokenSwap()
    r.eth.world.sendError = new PortError('unknown')
    r.world.mine = false
    const told = noted(leg, hooked(r.eth.port))
    await r.executor().start(told.leg, r.signal).catch(() => undefined)
    expect(told.events[0]).toBe('allowance')
    expect(told.events).not.toContain('nothing')
  })

  it('takes the record back to what went out before when the network refused an allowance, and gives its nonce back', async () => {
    const { r, leg } = await tokenSwap()
    r.eth.world.sendError = new PortError('rejected')
    const told = noted(leg, hooked(r.eth.port))
    const error = await r.executor().start(told.leg, r.signal).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ kind: 'unavailable' })
    expect(told.events).toEqual(['allowance', 'send', 'nothing'])
  })

  it('takes the record back to the allowance that did go out when the next one is refused', async () => {
    const { r, leg } = await tokenSwap()
    const send = r.eth.port.send
    let sends = 0
    r.eth.port.send = async (raw, signal) => {
      sends += 1
      if (sends === 2) throw new PortError('rejected')
      return await send(raw, signal)
    }
    const told = noted(leg, hooked(r.eth.port))
    expect(await r.executor().start(told.leg, r.signal).catch((caught: unknown) => caught)).toMatchObject({ kind: 'unavailable' })
    expect(told.events).toEqual(['allowance', 'send', 'allowance kept', 'allowance', 'send', 'allowance kept'])
  })

  it('sends nothing when the record cannot be kept, and tells the runner the record is as it was', async () => {
    const { r, leg } = await tokenSwap()
    const told = noted(leg, hooked(r.eth.port), false)
    const error = await r.executor().start(told.leg, r.signal).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(LegError)
    expect(error).toMatchObject({ kind: 'refused' })
    expect(r.eth.world.attempts).toEqual([])
    expect(told.events).toEqual(['allowance', 'nothing'])
  })
})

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
