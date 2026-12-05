import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { UpdateOffer } from '../../install/app-updates.js'
import { describeFailedUpdate, describeForceUpdate, describeUnverifiedUpdate, describeVerifiedUpdate } from '../update-available-render.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ORIGIN = 'https://thelounge.orivonstack.eth'

function offer (overrides: Partial<UpdateOffer> = {}): UpdateOffer {
  return { origin: ORIGIN, fromCid: 'a', toCid: 'b', fromVersion: '0.25.3', toVersion: '0.25.3.1', claimedName: 'The Lounge', level: 2, verified: true, reasons: [], newDomain: 'thelounge.orivonstack.eth', shownName: 'thelounge.orivonstack.eth', ...overrides }
}

describe('describeVerifiedUpdate', () => {
  it('asks whether to switch, and gives both versions and the level', () => {
    const content = describeVerifiedUpdate(offer())
    expect(content.message).toBe('thelounge.orivonstack.eth has updated the Web3site to a new version. Do you want to switch to the new version?')
    expect(content.detail).toContain('Version 0.25.3 to 0.25.3.1.')
    expect(content.detail).toContain('Level 2')
    expect(content.detail).toContain('Claims to be "The Lounge".')
    expect(content.warning).toBe(false)
  })

  it('keeps the manifest\'s home as information when it names another host', () => {
    expect(describeVerifiedUpdate(offer({ newDomain: 'lounge.example' })).detail).toContain('This Web3site names lounge.example as its home.')
    expect(describeVerifiedUpdate(offer()).detail).not.toContain('as its home')
  })

  it('calls the same version number a new build', () => {
    expect(describeVerifiedUpdate(offer({ fromVersion: '1.0.0', toVersion: '1.0.0' })).detail).toContain('A new build of version 1.0.0.')
    const notice = describeUnverifiedUpdate(offer({ fromVersion: '1.0.0', toVersion: '1.0.0', verified: false, reasons: ['not-newer'] }))
    expect(notice.message).toContain('now points at another build of this version of the Web3site')
    expect(notice.detail).toContain('A new build of version 1.0.0.')
    expect(notice.detail).toContain('Its version number is not higher than the one kept offline.')
  })

  it('names no version it does not know', () => {
    expect(describeVerifiedUpdate(offer({ fromVersion: undefined })).detail).toContain('Version 0.25.3.1.')
  })
})

describe('an update from a text record of the name', () => {
  const line = 'This version comes from its content.ipfs record.'

  it('names the record in every question about the offered version, after its versions', () => {
    const fromRecord = offer({ record: 'ipfs' })
    expect(describeVerifiedUpdate(fromRecord).detail).toContain(`Version 0.25.3 to 0.25.3.1.\n${line}`)
    expect(describeUnverifiedUpdate({ ...fromRecord, verified: false, reasons: ['no-score'] }).detail).toContain(line)
    expect(describeForceUpdate({ ...fromRecord, verified: false, reasons: ['no-score'] }, []).detail).toContain(line)
    expect(describeVerifiedUpdate(offer({ record: 'bzz' })).detail).toContain('This version comes from its content.bzz record.')
  })

  it('says nothing of a record for the owner\'s contenthash, and not in the failed question', () => {
    expect(describeVerifiedUpdate(offer()).detail).not.toContain('record')
    expect(describeFailedUpdate(offer({ record: 'ipfs' }), 'the gateway did not answer').detail).not.toContain(line)
  })
})

describe('describeUnverifiedUpdate', () => {
  it('says the score is not verified, points at the key icon and gives each reason', () => {
    const content = describeUnverifiedUpdate(offer({ verified: false, level: undefined, reasons: ['no-score', 'other-home'], newDomain: 'other.eth' }))
    expect(content.message).toMatch(/Its Web3 Score has not been verified yet\. To switch, open the key icon and choose Trust & Force update\./)
    expect(content.detail).toContain('no evaluation of this exact version')
    expect(content.detail).toContain('names other.eth as its home')
    expect(content.message).toContain('has updated the Web3site to a new version')
  })

  it('says which name the evaluation does not list, with the home line as information', () => {
    const content = describeUnverifiedUpdate(offer({ verified: false, reasons: ['not-listed'], newDomain: 'lounge.example' }))
    expect(content.detail).toContain('The Web3 Score provider\'s evaluation of this version does not list thelounge.orivonstack.eth.')
    expect(content.detail).toContain('This Web3site names lounge.example as its home.')
  })

  it('does not call an older or equal version a new one', () => {
    const content = describeUnverifiedUpdate(offer({ verified: false, reasons: ['not-newer'] }))
    expect(content.message).toContain('now points at another version of the Web3site')
    expect(content.message).not.toContain('a new version')
  })
})

describe('describeForceUpdate', () => {
  it('lists what carries over and warns', () => {
    const content = describeForceUpdate(offer({ verified: false, reasons: ['no-provider'] }), ['Connect to api.example.com', 'Store files'])
    expect(content.warning).toBe(true)
    expect(content.detail).toContain('- Connect to api.example.com')
    expect(content.detail).toContain('- Store files')
    expect(content.detail).toMatch(/its data/i)
  })

  it('says so when nothing was granted', () => {
    expect(describeForceUpdate(offer({ verified: false }), []).detail).toMatch(/no grants/i)
  })
})

describe('describeFailedUpdate', () => {
  it('says why, and that the version in use keeps running', () => {
    const content = describeFailedUpdate(offer(), 'the gateway did not answer')
    expect(content.message).toContain('the gateway did not answer')
    expect(content.message).toMatch(/keeps running/)
  })
})

describe('every sentence is plain ASCII', () => {
  it('has no character outside ASCII in any composed text', () => {
    const o = offer({ verified: false, reasons: ['no-provider', 'no-score', 'provider-unreachable', 'lower-level', 'not-newer', 'other-home', 'unproven-name'] })
    for (const content of [describeVerifiedUpdate(o), describeUnverifiedUpdate(o), describeForceUpdate(o, ['x']), describeFailedUpdate(o, 'y')]) {
      expect(`${content.title}${content.message}${content.detail}`).toMatch(/^[\x20-\x7e\n]*$/)
    }
  })
})
