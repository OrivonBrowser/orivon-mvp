import { NAMES_CODES } from '../../../protocols/verifier-host/name-resolver-protocol.js'
// The functions whose call is answered by one provider alone: the first resolver of the namespace decides where a name is paid and who controls it, and its failure
// is the answer, never a reason to ask the next one.

import { describe, expect, it } from 'vitest'
import { answersAlone, hasAloneFunction, startLookupCount } from '../call-rules.js'

describe('the functions answered by one provider alone', () => {
  it('are where a name is paid and who controls a name', () => {
    expect(answersAlone('NAMES_PAY_0_1', 'payTo')).toBe(true)
    expect(answersAlone('NAMES_OWNER_0_1', 'owner')).toBe(true)
  })

  it('are where a swap\'s deposit is sent and what it is priced at', () => {
    expect(answersAlone('THORNODE_NET_0_1', 'inboundAddresses')).toBe(true)
    expect(answersAlone('THORNODE_NET_0_1', 'quote')).toBe(true)
    expect(answersAlone('THORNODE_NET_0_1', 'depositStatus')).toBe(false)
  })

  it('are no other function, of these modules or any other', () => {
    expect(answersAlone('NAMES_0_1', 'resolve')).toBe(false)
    expect(answersAlone('NAMES_OWNER_0_1', 'resolve')).toBe(false)
    expect(answersAlone('ETH_NET_0_1', 'call')).toBe(false)
  })

  it('make a module that has one keep a row that cannot answer in its place in the order', () => {
    expect(hasAloneFunction('NAMES_OWNER_0_1')).toBe(true)
    expect(hasAloneFunction('NAMES_PAY_0_1')).toBe(true)
    expect(hasAloneFunction('NAMES_0_1')).toBe(false)
  })
})

describe('the count of lookups for the report', () => {
  it.each(NAMES_CODES)('counts a lookup asked over %s', (code) => {
    const noted: string[] = []
    const count = startLookupCount(code, 'resolve', false, (ending) => { noted.push(ending) })
    count.reached(0)
    count.answered()
    expect(noted).toEqual(['answered'])
  })
})
