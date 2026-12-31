import { describe, expect, it } from 'vitest'
import {
  NOTICE_CHANGES, NOTICE_VERSION, NO_REASK_MS, REPORTS_NOTICE_VERSION, SITES_NOTICE_VERSION, UNDECIDED, acceptedNotice, changesSince, refuseUpdate, effectiveConsent, mayAskAgain, parseConsentRecord, recordChoice, renewalDue, serializeConsentRecord, shouldOfferAtWelcome
} from '../consent.js'

const NOW = Date.UTC(2026, 9, 6)

describe('parseConsentRecord', () => {
  it('round-trips a recorded choice', () => {
    const record = recordChoice('accepted', NOW, 'settings')
    expect(parseConsentRecord(serializeConsentRecord(record))).toEqual(record)
    expect(record.noticeVersion).toBe(NOTICE_VERSION)
  })

  it('reads a missing, corrupt or malformed file as no choice', () => {
    for (const raw of [undefined, '', '{', 'null', '[]', '{"state":"yes","atMs":1,"noticeVersion":2}', '{"state":"accepted"}', '{"state":"accepted","atMs":"x","noticeVersion":2}']) {
      expect(parseConsentRecord(raw)).toEqual(UNDECIDED)
    }
  })
})

describe('whether an acceptance ever happened', () => {
  it('is false until the person accepts, stays true through a later refusal, and is false for a refusal alone', () => {
    expect(UNDECIDED.everAccepted).toBe(false)
    expect(recordChoice('declined', NOW, 'welcome').everAccepted).toBe(false)
    const accepted = recordChoice('accepted', NOW, 'welcome')
    expect(accepted.everAccepted).toBe(true)
    expect(recordChoice('declined', NOW + 1, 'settings', NOTICE_VERSION, accepted).everAccepted).toBe(true)
    expect(recordChoice('accepted', NOW + 2, 'settings', NOTICE_VERSION, UNDECIDED).everAccepted).toBe(true)
  })

  it('reads a file without the field as false, unless it records an acceptance', () => {
    expect(parseConsentRecord('{"state":"declined","atMs":1,"noticeVersion":2}').everAccepted).toBe(false)
    expect(parseConsentRecord('{"state":"accepted","atMs":1,"noticeVersion":2}').everAccepted).toBe(true)
    expect(parseConsentRecord('{"state":"declined","atMs":1,"noticeVersion":2,"everAccepted":true}').everAccepted).toBe(true)
    expect(parseConsentRecord('{"state":"declined","atMs":1,"noticeVersion":2,"everAccepted":"yes"}').everAccepted).toBe(false)
  })
})

describe('effectiveConsent', () => {
  it('voids an acceptance given under a notice that does not cover the reports, or one this build does not know, and only an acceptance', () => {
    expect(effectiveConsent(recordChoice('accepted', NOW, 'welcome', REPORTS_NOTICE_VERSION - 1))).toBe('undecided')
    expect(effectiveConsent(recordChoice('accepted', NOW, 'welcome', NOTICE_VERSION + 1))).toBe('undecided')
    expect(effectiveConsent(recordChoice('accepted', NOW, 'welcome', REPORTS_NOTICE_VERSION))).toBe('accepted')
    expect(effectiveConsent(recordChoice('accepted', NOW, 'welcome'))).toBe('accepted')
    expect(effectiveConsent(recordChoice('declined', NOW, 'welcome', NOTICE_VERSION - 1))).toBe('declined')
    expect(effectiveConsent(UNDECIDED)).toBe('undecided')
  })
})

describe('a No to a changed notice', () => {
  const earlier = recordChoice('accepted', NOW, 'welcome', REPORTS_NOTICE_VERSION)

  it('leaves the earlier acceptance counting, without what the notice added, and is not asked about again until the notice changes again', () => {
    const refused = parseConsentRecord(serializeConsentRecord(refuseUpdate(earlier) ?? UNDECIDED))
    expect(refused).toEqual({ ...earlier, refusedNotice: NOTICE_VERSION })
    expect(effectiveConsent(refused)).toBe('accepted')
    expect(acceptedNotice(refused, SITES_NOTICE_VERSION)).toBe(false)
    expect(renewalDue(refused)).toBe(false)
    expect(renewalDue(refused, NOTICE_VERSION + 1)).toBe(true)
    expect(shouldOfferAtWelcome(refused, NOW)).toBe(false)
  })

  it('is one to everything when no acceptance covers the reports', () => {
    for (const record of [UNDECIDED, recordChoice('declined', NOW, 'welcome', REPORTS_NOTICE_VERSION), recordChoice('accepted', NOW, 'welcome', REPORTS_NOTICE_VERSION - 1), recordChoice('accepted', NOW, 'welcome')]) {
      expect(refuseUpdate(record)).toBeUndefined()
    }
  })

  it('is over once the person accepts, or turns everything off', () => {
    const refused = refuseUpdate(earlier) ?? UNDECIDED
    expect(recordChoice('accepted', NOW, 'settings', NOTICE_VERSION, refused).refusedNotice).toBeUndefined()
    expect(recordChoice('declined', NOW, 'settings', NOTICE_VERSION, refused).refusedNotice).toBeUndefined()
  })
})

describe('acceptedNotice', () => {
  it('is an acceptance, live, of that notice or a later one', () => {
    expect(acceptedNotice(recordChoice('accepted', NOW, 'welcome'), SITES_NOTICE_VERSION)).toBe(true)
    expect(acceptedNotice(recordChoice('accepted', NOW, 'welcome', REPORTS_NOTICE_VERSION), SITES_NOTICE_VERSION)).toBe(false)
    expect(acceptedNotice(recordChoice('accepted', NOW, 'welcome', REPORTS_NOTICE_VERSION), 0)).toBe(true)
    expect(acceptedNotice(recordChoice('accepted', NOW, 'welcome', NOTICE_VERSION + 1), 0)).toBe(false)
    expect(acceptedNotice(recordChoice('declined', NOW, 'welcome'), 0)).toBe(false)
  })
})

describe('asking again', () => {
  it('never asks again within six months of a refusal, then may', () => {
    const declined = recordChoice('declined', NOW, 'welcome')
    expect(mayAskAgain(declined, NOW + 1)).toBe(false)
    expect(mayAskAgain(declined, NOW + NO_REASK_MS - 1)).toBe(false)
    expect(mayAskAgain(declined, NOW + NO_REASK_MS)).toBe(true)
  })

  it('has no question for a person who accepted, and one for a person who has not chosen or whose acceptance is void', () => {
    expect(mayAskAgain(recordChoice('accepted', NOW, 'welcome'), NOW)).toBe(false)
    expect(mayAskAgain(UNDECIDED, NOW)).toBe(true)
    expect(mayAskAgain(recordChoice('accepted', NOW, 'welcome', 1), NOW)).toBe(true)
  })

  it('offers the welcome box only while the system consent is open', () => {
    expect(shouldOfferAtWelcome(UNDECIDED, NOW)).toBe(true)
    expect(shouldOfferAtWelcome(recordChoice('accepted', NOW, 'welcome', 1), NOW)).toBe(true)
    expect(shouldOfferAtWelcome(recordChoice('accepted', NOW, 'welcome'), NOW)).toBe(false)
    expect(shouldOfferAtWelcome(recordChoice('declined', NOW, 'settings'), NOW)).toBe(false)
    expect(shouldOfferAtWelcome(recordChoice('declined', NOW, 'settings'), NOW + 10 * NO_REASK_MS)).toBe(false)
  })
})

describe('asking again after the notice changed', () => {
  it('has a plain sentence for the current notice version, so a bump cannot ship without one', () => {
    expect(NOTICE_CHANGES[NOTICE_VERSION]).toBeTypeOf('string')
    expect(NOTICE_CHANGES[NOTICE_VERSION]).not.toBe('')
  })

  it('is due only for an acceptance given under an older version', () => {
    expect(renewalDue(recordChoice('accepted', NOW, 'welcome', NOTICE_VERSION - 1))).toBe(true)
    expect(renewalDue(recordChoice('accepted', NOW, 'welcome'))).toBe(false)
    expect(renewalDue(recordChoice('declined', NOW, 'welcome', NOTICE_VERSION - 1))).toBe(false)
    expect(renewalDue(UNDECIDED)).toBe(false)
    // An older build sharing the consent file with a newer one sends nothing under the newer acceptance, and asks nothing either.
    expect(renewalDue(recordChoice('accepted', NOW, 'welcome', NOTICE_VERSION + 1))).toBe(false)
  })

  it('lists what changed since the version the person agreed to, skipping versions with no sentence', () => {
    const lines = { 3: 'three', 4: 'four', 6: 'six' }
    expect(changesSince(recordChoice('accepted', NOW, 'welcome', 3), 4, lines)).toEqual(['four'])
    expect(changesSince(recordChoice('accepted', NOW, 'welcome', 2), 4, lines)).toEqual(['three', 'four'])
    expect(changesSince(recordChoice('accepted', NOW, 'welcome', 2), 6, lines)).toEqual(['three', 'four', 'six'])
    expect(changesSince(recordChoice('accepted', NOW, 'welcome', 4), 4, lines)).toEqual([])
    expect(changesSince(recordChoice('accepted', NOW, 'welcome', 4), 5, lines)).toEqual([])
  })

  it('adding the first-run app to the usage report asks an acceptance given under notice 4 again, and a refusal is left alone', () => {
    expect(NOTICE_VERSION).toBeGreaterThanOrEqual(5)
    const accepted = recordChoice('accepted', NOW, 'welcome', 4)
    expect(effectiveConsent(accepted)).toBe('undecided')
    expect(renewalDue(accepted)).toBe(true)
    expect(changesSince(accepted)[0]).toBe(NOTICE_CHANGES[5])
    expect(NOTICE_CHANGES[5]).toContain('installer')
    const declined = recordChoice('declined', NOW, 'welcome', 4)
    expect(renewalDue(declined)).toBe(false)
    expect(mayAskAgain(declined, NOW + 1)).toBe(false)
  })

  it('adding the packages report asks an acceptance given under notice 5 again, and a refusal is left alone', () => {
    const accepted = recordChoice('accepted', NOW, 'welcome', 5)
    expect(effectiveConsent(accepted)).toBe('undecided')
    expect(renewalDue(accepted)).toBe(true)
    expect(changesSince(accepted)[0]).toBe(NOTICE_CHANGES[6])
    expect(NOTICE_CHANGES[6]).toContain('packages report')
    expect(renewalDue(recordChoice('declined', NOW, 'welcome', 5))).toBe(false)
  })

  it('reads the real table: an acceptance under the previous version gets the current sentence', () => {
    expect(changesSince(recordChoice('accepted', NOW, 'welcome', NOTICE_VERSION - 1))).toEqual([NOTICE_CHANGES[NOTICE_VERSION]])
  })
})
