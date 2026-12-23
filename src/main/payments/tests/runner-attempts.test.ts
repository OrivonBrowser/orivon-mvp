// What becomes of a leg whose beginning failed: a leg that sent a transaction of its own is never begun again, whichever way it failed.
import { describe, expect, it } from 'vitest'
import { AddressHeldError, LegError, UnreadPaymentError } from '../executors/executor.js'
import { afterFailedStart, repeatsOf, tellsThePerson } from '../runner-attempts.js'
import { heldOf, legOf, paymentOf, storedLeg } from './payments-fixture.js'

const later = { first: false, tries: 0, maxTries: 3 }
const firstLeg = { first: true, tries: 0, maxTries: 3 }
const unavailable = new LegError('unavailable', 'the network did not answer')

describe('what becomes of a leg whose beginning failed', () => {
  it('asks a leg that sent nothing again when the network did not answer, until the tries are spent', () => {
    expect(afterFailedStart(unavailable, { ...firstLeg, sent: undefined })).toEqual({ kind: 'retry' })
    expect(afterFailedStart(unavailable, { ...later, sent: undefined })).toEqual({ kind: 'retry' })
    expect(afterFailedStart(unavailable, { ...firstLeg, tries: 3, sent: undefined })).toEqual({ kind: 'end', reason: 'network-failed', event: 'broke' })
    expect(afterFailedStart(unavailable, { ...later, tries: 3, sent: undefined })).toEqual({ kind: 'park', reason: 'waiting-signature' })
  })

  it('never asks again for a payment its Crypto could not read: a first leg ends and a later one waits', () => {
    const unread = new UnreadPaymentError('Acme Crypto')
    expect(afterFailedStart(unread, { ...firstLeg, sent: undefined })).toEqual({ kind: 'end', reason: 'not-read', event: 'broke' })
    expect(afterFailedStart(unread, { ...later, sent: undefined })).toEqual({ kind: 'park', reason: 'not-read' })
  })

  it.each(['allowance', 'step'] as const)('ends a leg that sent %s when the network did not answer, never asking it again, whatever its place or its tries', (sent) => {
    expect(afterFailedStart(unavailable, { ...firstLeg, sent })).toEqual({ kind: 'end', reason: 'network-failed', event: 'broke' })
    expect(afterFailedStart(unavailable, { ...later, sent })).toEqual({ kind: 'end', reason: 'network-failed', event: 'broke' })
  })

  it.each(['allowance', 'step'] as const)('ends a later leg that sent %s when its sheet closed, instead of waiting for the person to ask again', (sent) => {
    const closed = new LegError('cancelled', 'the page left')
    expect(afterFailedStart(closed, { ...later, sent })).toEqual({ kind: 'end', reason: 'interrupted', event: 'broke' })
    expect(afterFailedStart(closed, { ...later, sent: undefined })).toEqual({ kind: 'park', reason: 'waiting-signature' })
  })

  it('ends a leg that sent a transaction for want of its address, and parks a later leg that sent none', () => {
    expect(afterFailedStart(new AddressHeldError(), { ...later, sent: 'step' })).toEqual({ kind: 'end', reason: 'address-held', event: 'broke' })
    expect(afterFailedStart(new AddressHeldError(), { ...later, sent: undefined })).toEqual({ kind: 'park', reason: 'address-held' })
    expect(afterFailedStart(new AddressHeldError(), { ...firstLeg, sent: undefined })).toEqual({ kind: 'end', reason: 'address-held', event: 'broke' })
  })
})

describe('which ended payments leave a record', () => {
  const ended = (over: Parameters<typeof storedLeg>[0]) => paymentOf({ legs: [storedLeg({ leg: legOf(true), state: 'failed', ...over })] })

  it('keeps one that sent a transaction, held a transaction or ended for want of its address, and none that moved nothing', () => {
    expect(tellsThePerson(ended({ sent: 'allowance' }))).toBe(true)
    expect(tellsThePerson(ended({ held: heldOf() }))).toBe(true)
    expect(tellsThePerson(ended({ stop: 'address-held' }))).toBe(true)
    expect(tellsThePerson(ended({ stop: 'check-failed' }))).toBe(false)
  })
})

describe('an earlier record of the same payment', () => {
  const held = (payer: string) => paymentOf({ payer, id: payer.length > 20 ? 'b1b2c3d4e5f60718' : 'a1b2c3d4e5f60718', legs: [storedLeg({ leg: legOf(true), state: 'failed', stop: 'address-held' })] })

  it('is one of the same site, and one of the same send, of the wallet page, whichever of its sends made it', () => {
    expect(repeatsOf(held('https://shop.eth'), held('https://shop.eth'))).toBe(true)
    expect(repeatsOf(held('https://shop.eth'), held('https://other.eth'))).toBe(false)
    expect(repeatsOf(held('orivon://wallet#send-two'), held('orivon://wallet#send-one'))).toBe(true)
    expect(repeatsOf(held('orivon://wallet#send-two'), held('https://wallet'))).toBe(false)
  })
})
