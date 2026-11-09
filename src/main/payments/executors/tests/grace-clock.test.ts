import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { createGraces, REFUSAL_GRACE_MS, sendRecorded, sentLately, stampSend } from '../executor.js'
import type { LegState } from '../executor.js'
import { PortError } from '../ports.js'
import type { Rig } from './rig.js'
import { ask, BTC_PAYEE, NOW, PAYEE, rig, waitsForAddress } from './rig.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const ETH = ethereumAsset('mainnet', 'ETH')
const ONE_TENTH = 10n ** 17n
const AMOUNT = 250_000n

const leg = (over: Partial<LegState> = {}): LegState => ({ txid: '0xaa', signedAt: NOW, ...over }) as LegState

/** The wall clock moves alone, as when a clock is set by hand or a time service corrects it; the monotonic clock does not. */
const stepWall = (r: Rig, ms: number): void => { r.clock.now += ms; r.clock.skew += ms }

describe('the grace after a send, on two clocks', () => {
  function clocks () {
    const time = { wall: NOW, mono: 5_000 }
    return { time, graces: createGraces(() => time.wall, () => time.mono) }
  }

  it('is over when the wall clock and the monotonic clock have both passed it, and not before either has', () => {
    const { time, graces } = clocks()
    const sent = stampSend(graces, leg())
    time.wall += REFUSAL_GRACE_MS
    time.mono += REFUSAL_GRACE_MS
    expect(sentLately(sent, graces)).toBe(true)
    time.wall += 1
    expect(sentLately(sent, graces)).toBe(true)
    time.mono += 1
    expect(sentLately(sent, graces)).toBe(false)
  })

  it('is not ended by a wall clock stepped forward past it', () => {
    const { time, graces } = clocks()
    const sent = stampSend(graces, leg())
    time.wall += 15 * MINUTE
    time.mono += 5_000
    expect(sentLately(sent, graces)).toBe(true)
  })

  it('is only made longer by a wall clock stepped back', () => {
    const { time, graces } = clocks()
    const sent = stampSend(graces, leg())
    time.wall -= HOUR
    time.mono += 2 * REFUSAL_GRACE_MS
    expect(sentLately(sent, graces)).toBe(true)
  })

  it('counts from the start of the executor on the monotonic clock whatever stamp the file holds', () => {
    const { time, graces } = clocks()
    const old = leg({ broadcastAt: NOW - 3 * HOUR, signedAt: NOW - 4 * HOUR })
    time.wall += 30 * MINUTE
    time.mono += 5_000
    expect(sentLately(old, graces)).toBe(true)
    time.mono += REFUSAL_GRACE_MS
    expect(sentLately(old, graces)).toBe(false)
  })

  it('counts a send tried in this process whose stamp never reached the state', () => {
    const { time, graces } = clocks()
    time.mono += 2 * REFUSAL_GRACE_MS
    time.wall += 2 * REFUSAL_GRACE_MS
    const unstamped = leg({ signedAt: NOW })
    stampSend(graces, unstamped)
    time.wall += 15 * MINUTE
    time.mono += 1_000
    expect(sentLately(unstamped, graces)).toBe(true)
    expect(sendRecorded(unstamped, graces)).toBe(true)
  })

  it('remembers a send for as long as the process runs, however many are recorded after it and however long ago it was', () => {
    const { time, graces } = clocks()
    const unstamped = leg({ txid: '0x01' })
    stampSend(graces, unstamped)
    for (let at = 2; at < 1_200; at += 1) {
      time.mono += 3 * REFUSAL_GRACE_MS
      time.wall += 3 * REFUSAL_GRACE_MS
      stampSend(graces, leg({ txid: `0x${at.toString(16)}` }))
    }
    expect(sendRecorded(unstamped, graces)).toBe(true)
    expect(sentLately(unstamped, graces)).toBe(false)
  })

  it('records a send only when the file or this process holds one', () => {
    const { graces } = clocks()
    expect(sendRecorded(leg(), graces)).toBe(false)
    expect(sendRecorded(leg({ broadcastAt: NOW }), graces)).toBe(true)
    expect(sendRecorded(leg({ seenAt: NOW }), graces)).toBe(true)
  })
})

describe('an Ether transfer whose send timed out, when the wall clock steps', () => {
  async function timedOut () {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    r.clock.now = NOW + 5_000
    r.eth.world.sendError = new PortError('unknown')
    const tried = await executor.advance(signed, r.signal)
    expect(tried).toMatchObject({ phase: 'signed', broadcastAt: NOW + 5_000 })
    return { r, executor, tried }
  }

  it('is not abandoned inside the grace by a clock stepped forward, keeps its nonce, and is abandoned once time has passed', async () => {
    const { r, executor, tried } = await timedOut()
    r.eth.world.sendError = null
    stepWall(r, 15 * MINUTE)
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    expect(await waitsForAddress(async (signal) => await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), signal), () => r.eth.world.signs)).toBe(true)
    r.clock.now += REFUSAL_GRACE_MS
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await executor.abandon?.(tried, r.signal)).toMatchObject({ phase: 'failed' })
  })

  it('is not called dropped by a refusal of the next send after the clock stepped forward', async () => {
    const { r, executor, tried } = await timedOut()
    r.eth.world.sendError = new PortError('rejected')
    stepWall(r, 15 * MINUTE)
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    expect(await waitsForAddress(async (signal) => await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), signal), () => r.eth.world.signs)).toBe(true)
  })

  it('keeps waiting after the clock stepped back', async () => {
    const { r, executor, tried } = await timedOut()
    stepWall(r, -HOUR)
    r.clock.now += 2 * REFUSAL_GRACE_MS
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
  })
})

describe('a Bitcoin transfer whose send timed out, when the wall clock steps', () => {
  it('is not called refused or dropped by a clock stepped forward past the grace', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + 5_000
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(signed, r.signal)
    r.btc.world.sendError = new PortError('rejected')
    stepWall(r, 15 * MINUTE)
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    r.btc.world.sendError = null
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.clock.now += REFUSAL_GRACE_MS + 1
    // A send that was tried is not given up unsent for a node's silence: it goes on to the steps that send it again.
    expect(await executor.abandon?.(tried, r.signal)).toEqual(tried)
  })
})

describe('a leg signed after the executor began and never stamped', () => {
  it('is waited on for a grace after its signature, and no longer', async () => {
    const r = rig()
    const executor = r.executor()
    r.clock.now = NOW + 20 * MINUTE
    const signed = await executor.start(await r.confirm(ask(ETH, ONE_TENTH), PAYEE), r.signal)
    expect(signed.broadcastAt).toBeUndefined()
    r.clock.now = NOW + 20 * MINUTE + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(signed, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await executor.abandon?.(signed, r.signal)).toMatchObject({ phase: 'failed' })
  })

  it('is waited on the same way for Bitcoin', async () => {
    const r = rig()
    const executor = r.executor()
    r.clock.now = NOW + 20 * MINUTE
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + 20 * MINUTE + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(signed, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await executor.abandon?.(signed, r.signal)).toMatchObject({ phase: 'failed' })
  })
})
