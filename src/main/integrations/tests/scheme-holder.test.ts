import { describe, expect, it, vi } from 'vitest'
import { replaceActive } from '../../../integrations/registry-edit.js'
import type { Integration } from '../../../contracts/index.js'
import { askEachTimeRow } from '../builtins/link-schemes.js'
import { setLinkChoice } from '../link-scheme-rows.js'
import { AN_APP_ON_THIS_COMPUTER, heldSchemes, heldSchemesOfRow, holderWords, readSystemApps, schemeHolder } from '../scheme-holder.js'
import type { SystemApps } from '../scheme-holder.js'
import { OTHER_ORIGIN, installed, seeded } from './support.js'

const chat: Integration = { type: 'link-scheme', id: 'chat', name: 'Chat app', schemes: ['tg'] }
const withChosenApp = (): ReturnType<typeof seeded> => {
  const chosen = replaceActive(seeded(askEachTimeRow('tg'), installed(chat, 'tg', OTHER_ORIGIN)), { id: `${OTHER_ORIGIN}#chat`, key: 'tg' })
  if (!chosen.ok) throw new Error('the app was not chosen')
  return chosen.entries
}
const nobody: SystemApps = new Map()
const telegram: SystemApps = new Map([['tg', 'Telegram Desktop']])

describe('who opens the links of a scheme', () => {
  it('is the app the person chose, named with the site it came from, before the program of the system', () => {
    const holder = schemeHolder(withChosenApp(), 'tg', telegram)
    expect(holder).toEqual({ kind: 'chosen', name: 'Chat app', site: 'https://other.example' })
    expect(holder === undefined ? '' : holderWords(holder)).toBe('Chat app (from https://other.example)')
  })

  it('is the program the system hands them to, by the name it gives', () => {
    expect(schemeHolder([], 'tg', new Map([['tg', '  Telegram Desktop ']]))).toEqual({ kind: 'system', name: 'Telegram Desktop' })
    expect(holderWords({ kind: 'system', name: 'Telegram Desktop' })).toBe('Telegram Desktop')
  })

  it('is nobody when no row asks for the scheme and the system names no program', () => {
    expect(schemeHolder([], 'tg', undefined)).toBeUndefined()
    expect(schemeHolder([], 'tg', nobody)).toBeUndefined()
    expect(schemeHolder([], 'tg', new Map([['tg', '  ']]))).toBeUndefined()
  })

  it('is the browser asking each time when that is what the person has for the scheme: a row that takes the links must not start in use over it', () => {
    const asking = seeded(askEachTimeRow('tg'))
    const holder = schemeHolder(asking, 'tg', nobody)
    expect(holder).toEqual({ kind: 'asks', name: 'the app you choose each time' })
    expect(holder === undefined ? '' : holderWords(holder)).toBe('the app you choose each time')
    expect(schemeHolder(asking, 'steam', nobody)).toBeUndefined()
  })

  it('names the program of the system before the browser asking, as it says more', () => {
    expect(schemeHolder(seeded(askEachTimeRow('tg')), 'tg', telegram)).toEqual({ kind: 'system', name: 'Telegram Desktop' })
  })

  it('keeps the schemes of a list that someone holds, in their order', () => {
    const apps: SystemApps = new Map([['otpauth', 'App'], ['tg', 'App']])
    expect(heldSchemes(seeded(askEachTimeRow('tg')), ['hidden', 'tg', 'otpauth'], apps)).toEqual(['tg', 'otpauth'])
    expect(heldSchemes(seeded(askEachTimeRow('zoommtg')), ['hidden', 'zoommtg', 'tg'], nobody)).toEqual(['zoommtg'])
  })
})

describe('the schemes a protocol row waits to take, by who adds the row', () => {
  const apps: SystemApps = new Map([['tg', 'Telegram Desktop'], ['otpauth', 'Authenticator']])

  it('are every scheme someone opens the links of, for a row anyone adds', () => {
    expect(heldSchemesOfRow([], ['hidden', 'tg', 'otpauth'], apps, false)).toEqual(['tg', 'otpauth'])
    expect(heldSchemesOfRow(seeded(askEachTimeRow('zoommtg')), ['zoommtg', 'tg'], apps, false)).toEqual(['zoommtg', 'tg'])
  })

  it('leave out what the program of the system opens, for a row the build adds itself, so the row serves its scheme whatever the system does', () => {
    expect(heldSchemesOfRow([], ['hidden', 'tg', 'otpauth'], apps, true)).toEqual([])
    expect(heldSchemesOfRow([], ['tg'], new Map([['tg', AN_APP_ON_THIS_COMPUTER]]), true)).toEqual([])
  })

  it('still hold what the person chose in the browser, for a row the build adds itself: asking each time, an app, and the system\'s app', () => {
    expect(heldSchemesOfRow(seeded(askEachTimeRow('tg')), ['tg', 'otpauth'], apps, true)).toEqual(['tg'])
    expect(heldSchemesOfRow(withChosenApp(), ['tg', 'otpauth'], apps, true)).toEqual(['tg'])
    const toSystem = setLinkChoice(seeded(askEachTimeRow('tg')), { scheme: 'tg', choice: 'system' })
    expect(toSystem.ok).toBe(true)
    expect(heldSchemesOfRow(toSystem.ok ? toSystem.entries : [], ['tg', 'otpauth'], nobody, true)).toEqual(['tg'])
  })
})

describe('reading the program of the system for each scheme before a change is made', () => {
  it('asks each scheme once and keeps the names it was given', async () => {
    const read = vi.fn(async (scheme: string) => scheme === 'tg' ? 'Telegram Desktop' : undefined)
    const apps = await readSystemApps(read, ['tg', 'tg', 'steam'])
    expect([...apps]).toEqual([['tg', 'Telegram Desktop']])
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads a reader that answers at once, as a test hands one', async () => {
    expect([...await readSystemApps((scheme) => scheme === 'tg' ? 'Telegram Desktop' : undefined, ['tg', 'steam'])]).toEqual([['tg', 'Telegram Desktop']])
  })

  it('counts a scheme as held by an app on this computer when the system cannot answer, in a throw or a rejection', async () => {
    const apps = await readSystemApps(async (scheme) => { if (scheme === 'tg') throw new Error('xdg-mime: not found'); return undefined }, ['tg', 'steam'])
    expect([...apps]).toEqual([['tg', AN_APP_ON_THIS_COMPUTER]])
    expect([...await readSystemApps(() => { throw new Error('sync throw') }, ['tg'])]).toEqual([['tg', AN_APP_ON_THIS_COMPUTER]])
    expect(heldSchemes([], ['tg', 'steam'], apps)).toEqual(['tg'])
    expect(schemeHolder([], 'tg', apps)).toEqual({ kind: 'system', name: 'an app on this computer' })
  })

  it('counts a scheme as held when the system does not answer in time, and goes on', async () => {
    vi.useFakeTimers()
    try {
      const reading = readSystemApps(async () => await new Promise<string>(() => {}), ['tg'], 1000)
      await vi.advanceTimersByTimeAsync(1001)
      expect([...await reading]).toEqual([['tg', AN_APP_ON_THIS_COMPUTER]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads nothing without a reader, so only an app the person chose or a row that asks counts', async () => {
    expect((await readSystemApps(undefined, ['tg'])).size).toBe(0)
  })
})
