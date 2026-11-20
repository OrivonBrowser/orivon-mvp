// trust.websiteScore's control-channel wiring: the payload check, the grant check that comes before any
// lookup, and what the lookup's answer and refusals look like across the channel. The lookup itself is
// src/main/browsing/tests/page-score-lookup.test.ts's job; the grant against a real broker is
// ../../tests/trust-capability.test.ts's.

import { describe, expect, it } from 'vitest'
import { fail } from '../../errors.js'
import { handleControlRequest } from '../ipc.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { APP, envelope, frameFor, stubBroker } from './ipc.test-helpers.js'

/** The person's switch on Web3 Score is on: the broker's read of it never refuses. */
const SWITCH_ON = { standardOff: () => false, requireStandardOn: () => {} }
const GRANTED = { trustRequireScoreGrant: () => {}, use: SWITCH_ON }
const REFUSED = { trustRequireScoreGrant: () => { throw fail('denied', 'trust.score is not granted to this origin') }, use: SWITCH_ON }
/** The same broker once `trust.score` is held, so the grant check passes and the switch is the one that refuses. */
const SWITCHED_OFF = { trustRequireScoreGrant: () => {}, use: { standardOff: () => true, requireStandardOn: () => { throw fail('unavailable', 'this standard is turned off') } } }
const SCORE = 'WEB3_SCORE_0_1'

describe('trust.websiteScore', () => {
  it('asks the lookup with the sender-frame origin and the address, once the grant holds', async () => {
    const calls: BrokerCall[] = []
    const asked: Array<[string, string]> = []
    const ctx = {
      requestGrant: undefined,
      websiteScore: async (origin: string, address: string) => { asked.push([origin, address]); return { provider: 'P', level: 3 as const } }
    }
    const response = await handleControlRequest(stubBroker(calls, GRANTED), frameFor(APP), envelope('trust.websiteScore', { address: 'ipfs://bafy' }), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: true, result: { provider: 'P', level: 3 } })
    expect(asked).toEqual([[APP, 'ipfs://bafy']])
    // The grant is read first, then the switch, and the switch once more when the lookup is back, so an answer is not given after the person turned it off.
    expect(calls).toEqual([
      { method: 'trust.requireScoreGrant', origin: APP, args: undefined },
      { method: 'use.requireStandardOn', origin: SCORE, args: [] },
      { method: 'use.standardOff', origin: SCORE, args: [] }
    ])
  })

  it('refuses denied without a grant, and never reaches the lookup', async () => {
    const asked: string[] = []
    const ctx = { requestGrant: undefined, websiteScore: async (_origin: string, address: string) => { asked.push(address); return { provider: null, level: null } } }
    const response = await handleControlRequest(stubBroker([], REFUSED), frameFor(APP), envelope('trust.websiteScore', { address: 'scored.eth' }), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
    expect(asked).toEqual([])
  })

  it('refuses a holder with the switch\'s words while Web3 Score is off, and never reaches the lookup', async () => {
    const asked: string[] = []
    const ctx = { requestGrant: undefined, websiteScore: async (_origin: string, address: string) => { asked.push(address); return { provider: 'P', level: 3 as const } } }
    const response = await handleControlRequest(stubBroker([], SWITCHED_OFF), frameFor(APP), envelope('trust.websiteScore', { address: 'scored.eth' }), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'unavailable', message: expect.any(String) })
    expect(asked).toEqual([])
  })

  it('withholds the answer of a lookup that was running when the person switched Web3 Score off, as a denial', async () => {
    const state = { off: false }
    const broker = stubBroker([], { trustRequireScoreGrant: () => {}, use: { standardOff: () => state.off, requireStandardOn: () => {} } })
    const ctx = { requestGrant: undefined, websiteScore: async () => { state.off = true; return { provider: 'P', level: 3 as const } } }
    const response = await handleControlRequest(broker, frameFor(APP), envelope('trust.websiteScore', { address: 'scored.eth' }), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
  })

  it('rejects a payload whose address is not a string as invalid, before the grant is read', async () => {
    const calls: BrokerCall[] = []
    for (const payload of [{}, { address: 42 }, { address: null }, null, 'ipfs://x']) {
      const response = await handleControlRequest(stubBroker(calls, GRANTED), frameFor(APP), envelope('trust.websiteScore', payload))
      expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    }
    expect(calls).toEqual([])
  })

  it('fails internal when the lookup was never wired, instead of answering for it', async () => {
    const response = await handleControlRequest(stubBroker([], GRANTED), frameFor(APP), envelope('trust.websiteScore', { address: 'scored.eth' }), undefined, undefined, { requestGrant: undefined })
    expect(response).toMatchObject({ ok: false, code: 'internal' })
  })

  it('crosses the lookup\'s limit refusal as the closed code', async () => {
    const ctx = { requestGrant: undefined, websiteScore: async () => { throw fail('limit', 'too frequent') } }
    const response = await handleControlRequest(stubBroker([], GRANTED), frameFor(APP), envelope('trust.websiteScore', { address: 'scored.eth' }), undefined, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: false, code: 'limit', message: 'too frequent' })
  })

  it('is not an unknown method: the exhaustive switch routes it', async () => {
    const response = await handleControlRequest(stubBroker([], GRANTED), frameFor(APP), envelope('trust.nope', { address: 'a' }))
    expect(response).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('trust.mark', () => {
  it('asks the lookup with the sender-frame origin and the subject, once the grant holds', async () => {
    const calls: BrokerCall[] = []
    const asked: Array<[string, string]> = []
    const ctx = { requestGrant: undefined, websiteMark: async (origin: string, of: string) => { asked.push([origin, of]); return { graded: 'web25' as const, level: 3 as const, provider: 'P' } } }
    const response = await handleControlRequest(stubBroker(calls, GRANTED), frameFor(APP), envelope('trust.mark', { of: 'cid:bafy' }), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: true, result: { graded: 'web25', level: 3, provider: 'P' } })
    expect(asked).toEqual([[APP, 'cid:bafy']])
    expect(calls).toEqual([
      { method: 'trust.requireScoreGrant', origin: APP, args: undefined },
      { method: 'use.requireStandardOn', origin: SCORE, args: [] },
      { method: 'use.standardOff', origin: SCORE, args: [] }
    ])
  })

  it('refuses denied without a grant, and never reaches the lookup', async () => {
    const asked: string[] = []
    const ctx = { requestGrant: undefined, websiteMark: async (_origin: string, of: string) => { asked.push(of); return { graded: 'unscored' as const } } }
    const response = await handleControlRequest(stubBroker([], REFUSED), frameFor(APP), envelope('trust.mark', { of: 'scored.eth' }), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
    expect(asked).toEqual([])
  })

  it('refuses a holder with the switch\'s words while Web3 Score is off, and never reaches the lookup', async () => {
    const asked: string[] = []
    const ctx = { requestGrant: undefined, websiteMark: async (_origin: string, of: string) => { asked.push(of); return { graded: 'web25' as const, level: 3 as const, provider: 'P' } } }
    const response = await handleControlRequest(stubBroker([], SWITCHED_OFF), frameFor(APP), envelope('trust.mark', { of: 'scored.eth' }), undefined, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'unavailable', message: expect.any(String) })
    expect(asked).toEqual([])
  })

  it('rejects a payload whose subject is not a string as invalid, before the grant is read', async () => {
    const calls: BrokerCall[] = []
    for (const payload of [{}, { of: 42 }, { address: 'scored.eth' }, null, 'ipfs://x']) {
      const response = await handleControlRequest(stubBroker(calls, GRANTED), frameFor(APP), envelope('trust.mark', payload))
      expect(response).toEqual({ id: 'req-1', ok: false, code: 'invalid', message: expect.any(String) })
    }
    expect(calls).toEqual([])
  })

  it('fails internal when the lookup was never wired, and crosses its limit refusal as the closed code', async () => {
    expect(await handleControlRequest(stubBroker([], GRANTED), frameFor(APP), envelope('trust.mark', { of: 'a.eth' }), undefined, undefined, { requestGrant: undefined })).toMatchObject({ ok: false, code: 'internal' })
    const ctx = { requestGrant: undefined, websiteMark: async () => { throw fail('limit', 'too frequent') } }
    expect(await handleControlRequest(stubBroker([], GRANTED), frameFor(APP), envelope('trust.mark', { of: 'a.eth' }), undefined, undefined, ctx)).toEqual({ id: 'req-1', ok: false, code: 'limit', message: 'too frequent' })
  })
})

