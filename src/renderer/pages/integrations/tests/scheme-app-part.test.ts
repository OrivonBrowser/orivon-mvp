import { describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import { SchemeAppPart } from '../scheme-app-part.js'
import { BEFORE_THE_PRESS, pressLabel, schemeAppWords } from '../scheme-app-words.js'

const ROW = { id: 'https://site.example#fixture', key: 'fixproto' }

function over (answer: (command: { type: string }) => unknown): { part: SchemeAppPart, calls: Array<Record<string, unknown>>, changed: Mock<() => void> } {
  const calls: Array<Record<string, unknown>> = []
  const bridge = { request: async (domain: string, command: unknown) => { expect(domain).toBe('schemeApp'); calls.push(command as Record<string, unknown>); return answer(command as { type: string }) } } as unknown as OrivonInternal
  return { part: new SchemeAppPart(bridge), calls, changed: vi.fn<() => void>() }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

describe('what the page knows of the computer\'s app for a scheme', () => {
  it('asks once for a row it has no answer for, and says nothing meanwhile', async () => {
    const { part, calls, changed } = over(() => ({ state: 'can-set', holder: 'Telegram Desktop' }))
    expect(part.viewFor(ROW)).toBeUndefined()
    part.ensure(ROW, changed)
    part.ensure(ROW, changed)
    await settle()
    expect(calls).toEqual([{ type: 'read', ...ROW }])
    expect(part.viewFor(ROW)).toMatchObject({ state: 'can-set', holder: 'Telegram Desktop', busy: false, pressed: undefined })
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('reads an answer that is not one of main\'s as cannot be done here, never as a button that may do nothing', async () => {
    for (const answer of [undefined, null, 'can-set', { state: 'maybe' }, { state: 7 }]) {
      const { part, changed } = over(() => answer)
      part.ensure(ROW, changed)
      await settle()
      expect(part.viewFor(ROW), JSON.stringify(answer)).toMatchObject({ state: 'unavailable', reason: 'unread' })
    }
  })

  it('keeps the reason main gives for a scheme the computer keeps its own app for', async () => {
    const { part, changed } = over(() => ({ state: 'unavailable', reason: 'kept' }))
    part.ensure(ROW, changed)
    await settle()
    expect(part.viewFor(ROW)).toMatchObject({ state: 'unavailable', reason: 'kept' })
  })

  it('draws again only when what it says changed', async () => {
    let answer: unknown = { state: 'can-set' }
    const { part, changed } = over(() => answer)
    part.ensure(ROW, changed)
    await settle()
    part.refresh([ROW], changed)
    await settle()
    expect(changed).toHaveBeenCalledTimes(1)
    answer = { state: 'default' }
    part.refresh([ROW], changed)
    await settle()
    expect(changed).toHaveBeenCalledTimes(2)
    expect(part.viewFor(ROW)?.state).toBe('default')
  })

  it('sends nothing to register until a press, and a press asks main for the row, never for a scheme', async () => {
    let held = false
    const { part, calls, changed } = over((command) => command.type === 'make' ? (held = true, { state: 'default', ok: true }) : { state: held ? 'default' : 'can-set' })
    part.ensure(ROW, changed)
    await settle()
    part.refresh([ROW], changed)
    await settle()
    expect(calls.every((call) => call['type'] === 'read')).toBe(true)
    expect(await part.press(ROW, changed)).toBe('taken')
    expect(calls.at(-1)).toEqual({ type: 'make', ...ROW })
    expect(Object.keys(calls.at(-1) ?? {}).sort()).toEqual(['id', 'key', 'type'])
    expect(part.viewFor(ROW)).toMatchObject({ state: 'default', pressed: 'taken', busy: false })
  })

  it('does not press for a row it has no answer for, or one that cannot be set, and does not press twice at once', async () => {
    const asleep = over(() => ({ state: 'can-set' }))
    expect(await asleep.part.press(ROW, asleep.changed)).toBe('declined')
    expect(asleep.calls).toEqual([])
    const source = over(() => ({ state: 'unavailable', reason: 'source' }))
    source.part.ensure(ROW, source.changed)
    await settle()
    expect(await source.part.press(ROW, source.changed)).toBe('declined')
    expect(source.calls.every((call) => call['type'] === 'read')).toBe(true)

    let release: (value: unknown) => void = () => {}
    const slow = over((command) => command.type === 'make' ? new Promise((resolve) => { release = resolve }) : { state: 'can-set' })
    slow.part.ensure(ROW, slow.changed)
    await settle()
    const first = slow.part.press(ROW, slow.changed)
    expect(await slow.part.press(ROW, slow.changed)).toBe('declined')
    release({ state: 'can-set', ok: false })
    expect(await first).toBe('declined')
    expect(slow.calls.filter((call) => call['type'] === 'make')).toHaveLength(1)
  })

  it('says the system did not take it, with who still holds the scheme, and keeps what it knew when main does not answer', async () => {
    const declined = over((command) => command.type === 'make' ? { state: 'can-set', ok: false, holder: 'Telegram Desktop' } : { state: 'can-set' })
    declined.part.ensure(ROW, declined.changed)
    await settle()
    expect(await declined.part.press(ROW, declined.changed)).toBe('declined')
    expect(declined.part.viewFor(ROW)).toMatchObject({ state: 'can-set', pressed: 'declined', holder: 'Telegram Desktop' })

    const silent = over((command) => command.type === 'make' ? Promise.reject(new Error('gone')) : { state: 'can-set', holder: 'Telegram Desktop' })
    silent.part.ensure(ROW, silent.changed)
    await settle()
    expect(await silent.part.press(ROW, silent.changed)).toBe('declined')
    expect(silent.part.viewFor(ROW)).toMatchObject({ state: 'can-set', pressed: 'declined', busy: false, holder: 'Telegram Desktop' })
  })

  it('keeps a holder\'s words to a bounded length', async () => {
    const { part, changed } = over(() => ({ state: 'can-set', holder: 'x'.repeat(101) }))
    part.ensure(ROW, changed)
    await settle()
    expect(part.viewFor(ROW)?.holder).toBeUndefined()
  })
})

describe('the words', () => {
  const view = (over: Partial<NonNullable<ReturnType<SchemeAppPart['viewFor']>>>): NonNullable<ReturnType<SchemeAppPart['viewFor']>> => ({ state: 'can-set', reason: undefined, holder: undefined, busy: false, pressed: undefined, ...over })

  it('says who opens the links now, and what a press leaves alone, before the press', () => {
    expect(schemeAppWords('fixproto', view({ holder: 'Telegram Desktop' }))).toBe('Your computer opens fixproto: links in Telegram Desktop.')
    expect(schemeAppWords('fixproto', view({}))).toBe('Your computer does not open fixproto: links in Orivon.')
    expect(BEFORE_THE_PRESS).toContain('leaves what your computer opens as it is')
    expect(BEFORE_THE_PRESS, 'what the press replaces, and where to change it back').toContain('replaces the app your computer opens these links with now')
    expect(BEFORE_THE_PRESS).toContain('choose another app for them in your computer\'s settings')
    expect(pressLabel('fixproto')).toBe('Make Orivon the app for fixproto: links')
  })

  it('says what happened after the press, in plain words', () => {
    expect(schemeAppWords('fixproto', view({ state: 'default', pressed: 'taken' }))).toBe('Links from other apps now open here.')
    expect(schemeAppWords('fixproto', view({ state: 'default' }))).toBe('Links from other apps open here.')
    expect(schemeAppWords('fixproto', view({ pressed: 'declined', holder: 'Telegram Desktop' }))).toBe('Your computer did not take it. Your computer opens fixproto: links in Telegram Desktop.')
  })

  it('says why nothing can be done where that is worth saying, and nothing where it is not', () => {
    expect(schemeAppWords('fixproto', view({ state: 'unavailable', reason: 'source' }))).toContain('run from source')
    expect(schemeAppWords('fixproto', view({ state: 'unavailable', reason: 'appimage' }))).toContain('AppImage')
    expect(schemeAppWords('fixproto', view({ state: 'unavailable', reason: 'platform' }))).toContain('cannot be asked')
    expect(schemeAppWords('fixproto', view({ state: 'unavailable', reason: 'unread' }))).toContain('could not be asked')
    expect(schemeAppWords('fixproto', view({ state: 'unavailable', reason: 'kept' }))).toBe('Your computer keeps its own app for these links.')
    for (const reason of ['private', 'not-served', 'not-offered'] as const) expect(schemeAppWords('fixproto', view({ state: 'unavailable', reason }))).toBeUndefined()
  })
})
