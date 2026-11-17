import { describe, expect, it } from 'vitest'
import { MAX_NAME_LIFETIME_SECONDS, NAME_LIFETIME_DEFAULT_SECONDS } from '../../../protocols/verifier-host/keep-protocol.js'
import { lifetimeAsked } from '../name-lifetime.js'
import { CID, callOf, rejection, setup } from './announcer-rig.test-helpers.js'

const YEAR = 365 * 24 * 60 * 60

describe('the lifetime a page asks a name for', () => {
  it('is a year at most, and the node\'s own two days when the page asks for nothing or for the two days', () => {
    expect(MAX_NAME_LIFETIME_SECONDS).toBe(YEAR)
    expect(NAME_LIFETIME_DEFAULT_SECONDS).toBe(2 * 24 * 60 * 60)
    expect(lifetimeAsked(undefined)).toBeUndefined()
    expect(lifetimeAsked(NAME_LIFETIME_DEFAULT_SECONDS)).toBeUndefined()
  })

  it('passes a whole number of seconds from one to the cap through as asked', () => {
    expect(lifetimeAsked(1)).toBe(1)
    expect(lifetimeAsked(30 * 24 * 60 * 60)).toBe(2_592_000)
    expect(lifetimeAsked(YEAR)).toBe(YEAR)
  })

  it.each([YEAR + 1, 0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 2])('refuses %s as invalid', (asked) => {
    expect(lifetimeAsked(asked)).toBe('invalid')
  })
})

describe('namePublish: the lifetime reaches the node', () => {
  const named = (sent: ReturnType<typeof setup>['sent']): unknown[] => sent.filter(({ op }) => op.op === 'name-publish').map(({ op }) => op)

  it('sends no lifetime when the page asks for none, so the node makes a record of its own default', async () => {
    const { announcer, sent } = setup()
    await announcer.namePublish(callOf(), 'site', CID)
    expect(named(sent)).toEqual([{ op: 'name-publish', label: 'site', cid: CID }])
  })

  it('sends the seconds the page asks for', async () => {
    const { announcer, sent } = setup()
    await announcer.namePublish(callOf(), 'site', CID, YEAR)
    expect(named(sent)).toEqual([{ op: 'name-publish', label: 'site', cid: CID, lifetimeSeconds: YEAR }])
  })

  it('refuses a lifetime over the cap as invalid before it reads, scans, asks or names anything', async () => {
    const { announcer, events, sent } = setup()
    expect((await rejection(announcer.namePublish(callOf(), 'site', CID, YEAR + 1))).code).toBe('invalid')
    expect(events).toEqual([])
    expect(sent).toEqual([])
  })
})
