// What a report reads of the wallet's send form: one count for each way a lookup, a typed address, a recheck or a send ended, and nothing a count could be made to carry.
import { afterEach, describe, expect, it } from 'vitest'
import { SEND_ENDINGS, sendReading, sendsStated, setSendReader } from '../send-lookup-hook.js'
import type { SendCounts } from '../send-lookup-hook.js'

const NOTHING = Object.fromEntries(SEND_ENDINGS.map((ending) => [ending, 0])) as SendCounts

afterEach(() => { setSendReader(() => NOTHING) })

describe('the send form counts of a report', () => {
  it('know exactly the endings the report states, each a flat count', () => {
    expect([...SEND_ENDINGS]).toEqual([
      'lookupAnswered', 'lookupProven', 'lookupNoAccount', 'lookupInvalid', 'lookupUnavailable', 'lookupTimeout', 'lookupLimit', 'lookupClosed',
      'typedTaken', 'typedRefused', 'begun', 'recheckSame', 'recheckChanged', 'recheckUnread',
      'sendStale', 'sendInvalid', 'sendBusy', 'sendUnavailable', 'sendRefused', 'sendClosed',
      'sendPaid', 'sendDeclined', 'sendNavigated', 'sendPageGone', 'sendFailed', 'sendUnknown', 'sendExpired', 'sendChanged', 'sendUnread'
    ])
  })

  it('read nothing before anything fills the reader, and what the reader holds after', () => {
    expect(sendReading()).toEqual(NOTHING)
    setSendReader(() => ({ ...NOTHING, lookupAnswered: 3, recheckChanged: 1 }))
    expect(sendReading()).toMatchObject({ lookupAnswered: 3, recheckChanged: 1, typedTaken: 0 })
  })

  it('never throw: a reader that fails reads as nothing, so a report is still a report', () => {
    setSendReader(() => { throw new Error('the wallet is gone') })
    expect(() => sendReading()).not.toThrow()
    expect(sendReading()).toEqual(NOTHING)
  })

  it('state the reading ending by ending, carrying exactly the known keys, so a reader that knows more cannot put a name or an account in a report', () => {
    const wider = { ...NOTHING, lookupAnswered: 2, name: 'shop.alt', account: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045', answeredBy: 'a resolver' }
    const stated = sendsStated(wider)
    expect(Object.keys(stated)).toEqual([...SEND_ENDINGS])
    expect(stated.lookupAnswered).toBe(2)
    expect(JSON.stringify(stated)).not.toMatch(/shop\.alt|0xd8da|resolver/)
  })
})
