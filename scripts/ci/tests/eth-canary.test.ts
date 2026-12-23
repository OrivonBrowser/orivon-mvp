import { describe, expect, it } from 'vitest'
import { SETTINGS, UTC, registryToolsOffCommands, registryToolsOnCommands, busyShare, changesSystem, chosenSettings, clockCommands, clockMoveCommands, clockHeld, languageSetup, leftoverBlob, proxyLeftoverCommands, profileParent, rowPassed, settingSeen, siteCell, table, waitForQuiet, wakesOnRestore, wakesOnSet, zoneCommands } from '../eth-canary.mjs'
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

  it('moves a Windows clock from its own reading', () => {
    expect(clockMoveCommands(18_000.4)[0]?.[1]?.at(-1)).toContain('Set-Date -Adjust ([TimeSpan]::FromMilliseconds(18000))')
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

  it('sets the registry policy on Windows and takes it away again by PowerShell, which the policy does not stop', () => {
    const rows = chosenSettings('registry-tools-off,registry-tools-off-silent') as Array<{ id: string, registryToolsOff: number }>
    expect(rows.map((row) => row.registryToolsOff)).toEqual([1, 2])
    for (const row of rows) expect(changesSystem(row)).toBe(true)
    expect(registryToolsOffCommands(2)[0]?.[0]).toBe('powershell')
    expect(registryToolsOffCommands(2)[0]?.[1]?.at(-1)).toContain('DisableRegistryTools -Type DWord -Value 2')
    expect(registryToolsOnCommands()[0]?.[0]).toBe('powershell')
  })

  it('leaves a proxy switched off with no server named, whose blob still says one', () => {
    const script = proxyLeftoverCommands()[0]?.[1]?.at(-1)
    expect(script).toContain('ProxyEnable -Type DWord -Value 0')
    expect(script).toContain('Remove-ItemProperty')
    expect(leftoverBlob().readUInt32LE(8)).toBe(3)
  })

  it('refuses a setting it does not have', () => {
    expect(() => chosenSettings('default,nope')).toThrow('nope')
    expect(chosenSettings('default').map((setting) => setting.id)).toEqual(['default'])
  })
})

describe('the wait for a quiet machine after the clock is set', () => {
  const limits = { busy: 0.15, sampleMs: 10, samples: 3, leastMs: 60, mostMs: 100 }
  const readings = (shares: number[]) => () => shares.shift() ?? 0

  it('waits the least time, then for quiet in a row', () => {
    expect(waitForQuiet(readings([]), limits)).toMatchObject({ waitedMs: 60, quiet: true })
    expect(waitForQuiet(readings([0, 0, 0, 1, 1, 0]), limits)).toMatchObject({ waitedMs: 80, quiet: true })
  })

  it('waits only for a jump of hours forward, on the way in or back, and runs those rows last', () => {
    expect(SETTINGS.filter(wakesOnSet).map((setting) => setting.id)).toEqual(['clock-2d-ahead'])
    expect(SETTINGS.filter(wakesOnRestore).map((setting) => setting.id)).toEqual(['clock-1h-behind', 'clock-2d-behind'])
    expect(SETTINGS.slice(-3).map((setting) => setting.id)).toEqual(['clock-1h-behind', 'clock-2d-ahead', 'clock-2d-behind'])
  })

  it('gives up at the limit and says so', () => {
    expect(waitForQuiet(() => 1, limits)).toMatchObject({ waitedMs: 100, quiet: false })
  })

  it('reads the busy share from the processors\' times', () => {
    const at = (user: number, idle: number) => [{ times: { user, nice: 0, sys: 0, idle, irq: 0 } }]
    expect(busyShare(at(0, 0), at(25, 75))).toBe(0.25)
    expect(busyShare(at(1, 1), at(1, 1))).toBe(0)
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
    expect(table('Linux', [row([failed, shown])])).toContain('First tries that did not open: 1 of 2.')
  })

  it('says how far the clock was from the one asked for, and that a clock put right again was not held', () => {
    const smallest = Math.min(...SETTINGS.flatMap((setting) => 'clockSeconds' in setting ? [Math.abs(Number(setting.clockSeconds))] : []))
    expect(clockHeld([0, smallest * 1000])).toBe(false)
    expect(table('Windows', [{ ...row([shown]), clockOffByMs: [800, 30_100] }])).toContain('the clock was 1 s, then 30 s from what was asked')
  })

  it('tells a page there to read from its last file', () => {
    expect(siteCell([{ ...shown, ms: 102_500, steps: { titleMs: 6_100 } }])).toBe('102.5 s (the page itself after 6.1 s)')
    expect(siteCell([{ ...shown, steps: { titleMs: 11_000 } }])).toBe('12.3 s')
  })

  it('passes a row only when every site showed with the clock as set', () => {
    expect(rowPassed(row([failed, shown]))).toBe(true)
    expect(rowPassed(row([failed]))).toBe(false)
    expect(rowPassed({ ...row([shown]), clockOffByMs: [900, 1200] })).toBe(true)
    expect(rowPassed({ ...row([shown]), clockOffByMs: [900, -30_000] })).toBe(false)
    expect(rowPassed({ id: 'x', skipped: 'not here' })).toBe(true)
  })

  it('finds the site\'s own page among the DevTools targets', () => {
    const targets = [{ type: 'page', url: 'orivon-shell://renderer/index.html' }, { type: 'page', url: 'https://vitalik.eth/' }]
    expect(siteTarget(targets, 'vitalik.eth')).toBe(targets[1])
    expect(siteTarget(targets, 'walletbeat.eth')).toBeUndefined()
  })
})
