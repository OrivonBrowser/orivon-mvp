import { describe, expect, it } from 'vitest'
import { SETTINGS, UTC, changesSystem, chosenSettings, clockCommands, languageSetup, profileParent, rowPassed, settingSeen, siteCell, table, zoneCommands } from '../eth-canary.mjs'
import { siteTarget } from '../eth-canary-packaged.mjs'

const AT = Date.UTC(2027, 0, 2, 3, 4, 5)

describe('the eth canary\'s settings', () => {
  it('changes the computer only for the clock, time zone and language rows', () => {
    expect(SETTINGS.filter((setting) => !changesSystem(setting)).map((setting) => setting.id)).toEqual(['default', 'profile-non-ascii', 'profile-long'])
  })

  it('sets an absolute time on each system, in UTC', () => {
    expect(clockCommands('linux', AT).at(-1)).toEqual(['sudo', ['date', '-u', '-s', `@${String(AT / 1000)}.000`]])
    expect(clockCommands('darwin', AT).at(-1)).toEqual(['sudo', ['date', '-u', '010203042027.05']])
    expect(clockCommands('win32', AT).at(-1)?.[1]?.at(-1)).toContain(`FromUnixTimeMilliseconds(${String(AT)})`)
  })

  it('names the zone each system knows', () => {
    expect(zoneCommands('win32', UTC)[0]?.[1]?.at(-1)).toContain("Set-TimeZone -Id 'UTC'")
    expect(zoneCommands('darwin', { iana: 'Etc/GMT+12', windows: '' })[0]?.[1]).toContain('/var/db/timezone/zoneinfo/Etc/GMT+12')
  })

  it('gives macOS the calendar and Linux the variables', () => {
    expect(languageSetup('darwin', { tag: 'th-TH', calendar: 'buddhist' }).commands[1]?.[1]).toContain('th_TH@calendar=buddhist')
    expect(languageSetup('linux', { tag: 'ar-SA' }).env).toEqual({ LANG: 'ar_SA.UTF-8', LC_ALL: 'ar_SA.UTF-8', LANGUAGE: 'ar' })
  })

  it('makes a profile folder 120 characters long and one with letters outside ASCII', () => {
    expect(profileParent('long', '/tmp')).toHaveLength(120)
    expect(profileParent('non-ascii', '/tmp')).toMatch(/Użytkownik Ünï 用户$/)
  })

  it('says a time zone or language Orivon did not see was not set', () => {
    const zone = { id: 'z', zone: { iana: 'Etc/GMT+12', windows: '' } }
    expect(settingSeen(zone, { timeZone: 'Etc/GMT+12' })).toBe(true)
    expect(settingSeen(zone, { timeZone: 'UTC' })).toBe(false)
    const language = { id: 'l', language: { tag: 'th-TH' } }
    expect(settingSeen(language, { appLocale: 'th', systemLocale: 'en-US' })).toBe(true)
    expect(settingSeen(language, { appLocale: 'en-US', systemLocale: 'en-US' })).toBe(false)
  })

  it('refuses a setting it does not have', () => {
    expect(() => chosenSettings('default,nope')).toThrow('nope')
    expect(chosenSettings('default').map((setting) => setting.id)).toEqual(['default'])
  })
})

describe('the eth canary\'s table', () => {
  const shown = { ok: true, ms: 12_300, title: 'x', words: '' }
  const failed = { ok: false, ms: 120_000, title: 'Cannot verify this name yet', words: 'a | b' }
  const row = (attempts: object[]) => ({ id: 'default', status: 0, result: { sites: [{ name: 'vitalik.eth', attempts }, { name: 'walletbeat.eth', attempts: [shown] }] } })

  it('says the seconds, or the page\'s words, and that it took a second try', () => {
    expect(siteCell([failed, shown])).toBe('12.3 s (try 2)')
    expect(siteCell([failed])).toContain('Cannot verify this name yet')
    expect(table('Linux', [row([failed])])).toContain('a \\| b')
  })

  it('passes a row only when every site showed with the clock as set', () => {
    expect(rowPassed(row([failed, shown]))).toBe(true)
    expect(rowPassed(row([failed]))).toBe(false)
    expect(rowPassed({ ...row([shown]), clockHeld: false })).toBe(false)
    expect(rowPassed({ id: 'x', skipped: 'not here' })).toBe(true)
  })

  it('finds the site\'s own page among the DevTools targets', () => {
    const targets = [{ type: 'page', url: 'orivon-shell://renderer/index.html' }, { type: 'page', url: 'https://vitalik.eth/' }]
    expect(siteTarget(targets, 'vitalik.eth')).toBe(targets[1])
    expect(siteTarget(targets, 'walletbeat.eth')).toBeUndefined()
  })
})
