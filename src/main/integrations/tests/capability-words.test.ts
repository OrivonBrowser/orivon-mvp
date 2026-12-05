import { describe, expect, it } from 'vitest'
import { BROAD_RISK, capabilityRisk, isBroadRisk } from '../../../standards/risk-table.js'
import { CAMERA_WORDS, accountKindWords, hidWords } from '../capability-words.js'

describe('the words of an Account\'s USB row', () => {
  it('name the vendors a person can look up, once each, in the order the filters list them', () => {
    expect(hidWords(['vendor=2c97'])).toBe('Use USB devices that match: Ledger (vendor 2c97)')
    expect(hidWords(['vendor=2c97,product=4011', 'vendor=2c97'])).toBe('Use USB devices that match: Ledger (vendor 2c97)')
    expect(hidWords(['vendor=1209', 'vendor=2c97'])).toBe('Use USB devices that match: vendor 1209, Ledger (vendor 2c97)')
  })

  it('say how many more vendors there are than they name, and do not name an empty list', () => {
    const many = Array.from({ length: 9 }, (_, index) => `vendor=${(0x1200 + index).toString(16).padStart(4, '0')}`)
    expect(hidWords(many)).toMatch(/ and 5 more$/)
    expect(hidWords([])).toBe('Use USB devices')
  })

  it('read the ledger\'s patterns and skip one that is no filter', () => {
    expect(hidWords(['not-a-filter', 'vendor=2c97'])).toBe('Use USB devices that match: Ledger (vendor 2c97)')
  })
})

describe('the words and the risk of an Account\'s device and camera rows', () => {
  it('give the USB kind the broad risk of the one table and a line about asking for each device', () => {
    expect(capabilityRisk('devices.hid', ['vendor=2c97'])).toBe(BROAD_RISK)
    expect(accountKindWords('devices.hid', ['vendor=2c97'])).toMatchObject({ words: 'Use USB devices that match: Ledger (vendor 2c97)', detail: expect.stringContaining('You pick the device') })
  })

  it('give the camera the risk an app\'s camera row has, words that say where it may be used and a line that says nothing it shows can leave', () => {
    expect(capabilityRisk('media.camera', [])).toBe(5)
    expect(isBroadRisk(capabilityRisk('media.camera', []))).toBe(false)
    expect(accountKindWords('media.camera', [])).toMatchObject({ words: CAMERA_WORDS, detail: expect.stringContaining('reaches no network') })
  })

  it('leave every other kind to the site\'s words, and write plain ASCII as every row of the prompt does', () => {
    expect(accountKindWords('secrets', [])).toBeUndefined()
    expect(CAMERA_WORDS).toMatch(/^[\x20-\x7e]+$/)
    expect(hidWords(['vendor=2c97'])).toMatch(/^[\x20-\x7e]+$/)
  })
})
