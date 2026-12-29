import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyPackagePreferences } from '../../../main/launch/package-preferences.js'
import { carryEarlierNym, EARLIER_SWITCH } from '../main/carry.js'
import type { CarryDeps, CarryRow } from '../main/carry.js'
import { createPreference } from '../main/preference-file.js'
import { carryNym } from '../main/index.js'
import type { NymInputs } from '../main/index.js'
import { NYM_PACKET } from '../listing.js'
import { NYM_ID } from '../declaration.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-nym-main-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const file = (root: string): string => join(root, 'package-preferences', 'nym-privacy.json')

describe('the preference file', () => {
  it('keeps the level the page tells, and only a level', () => {
    const preference = createPreference({ folder: dir, isPrivate: false })
    preference.keep('loud')
    expect(existsSync(file(dir))).toBe(false)
    preference.keep('strongest')
    expect(JSON.parse(readFileSync(file(dir), 'utf8'))).toEqual({ privacy: 'strongest' })
    expect(createPreference({ folder: dir, isPrivate: false }).read()).toBe('strongest')
  })

  it('is copied into a private session, which reads it and never writes the profile\'s', () => {
    createPreference({ folder: dir, isPrivate: false }).keep('strongest')
    const session = mkdtempSync(join(tmpdir(), 'orivon-private-'))
    try {
      copyPackagePreferences(dir, session, ['nym-privacy.json'])
      const held = createPreference({ folder: session, isPrivate: true })
      expect(held.read()).toBe('strongest')
      held.keep('balanced')
      expect(createPreference({ folder: dir, isPrivate: false }).read()).toBe('strongest')
    } finally {
      rmSync(session, { recursive: true, force: true })
    }
  })

  it('writes nothing in a private session handed a folder that was not made for one', () => {
    mkdirSync(join(dir, 'package-preferences'))
    writeFileSync(file(dir), JSON.stringify({ privacy: 'strongest' }))
    const held = createPreference({ folder: dir, isPrivate: true, tmp: join(dir, 'elsewhere') })
    held.keep('balanced')
    expect(held.read()).toBe('balanced')
    expect(JSON.parse(readFileSync(file(dir), 'utf8'))).toEqual({ privacy: 'strongest' })
  })

  it('reads the level an earlier version kept while the page has told none, so a private window opened before Nym has run is on it', () => {
    const session = mkdtempSync(join(tmpdir(), 'orivon-private-'))
    try {
      const held = createPreference({ folder: session, isPrivate: true, earlier: () => 'strongest' })
      expect(held.read()).toBe('strongest')
      expect(createPreference({ folder: session, isPrivate: true, earlier: () => 'loud' }).read()).toBeUndefined()
      held.keep('balanced')
      expect(held.read(), 'what the person chose since is the later word').toBe('balanced')
      expect(createPreference({ folder: session, isPrivate: true, earlier: () => 'strongest' }).read()).toBe('balanced')
    } finally {
      rmSync(session, { recursive: true, force: true })
    }
  })

  it('reads nothing from a file that is not one', () => {
    mkdirSync(join(dir, 'package-preferences'))
    writeFileSync(file(dir), '{')
    expect(createPreference({ folder: dir, isPrivate: false }).read()).toBeUndefined()
  })
})

function carried (values: Record<string, unknown>, rows: CarryRow[] = [{ id: 'installed:nym' }], change: Partial<CarryDeps> = {}) {
  const held = { ...values }
  const done: string[] = []
  const deps: CarryDeps = {
    settings: { loaded: () => true, retiredValue: (key) => held[key], dropRetired: (key) => { delete held[key]; done.push(`drop ${key}`) } },
    rows: () => rows,
    switchOff: (row) => { done.push(`off ${row.id}`); return true },
    earlierPrivateWindows: () => undefined,
    keepOutOfPrivate: (row) => { done.push(`private ${row.id}`) },
    say: () => {},
    ...change
  }
  carryEarlierNym(deps)
  return { done, held }
}

describe('what an earlier version kept of Nym', () => {
  it('switches the row off once where Nym was switched off, and then lets the setting go', () => {
    expect(carried({ [EARLIER_SWITCH]: false }).done).toEqual(['off installed:nym', `drop ${EARLIER_SWITCH}`])
  })

  it('leaves the row alone where it was on, and lets the setting go', () => {
    expect(carried({ [EARLIER_SWITCH]: true }).done).toEqual([`drop ${EARLIER_SWITCH}`])
    expect(carried({}).done).toEqual([])
  })

  it('tries again while the row is not there, the file is not read, or the registry refuses', () => {
    expect(carried({ [EARLIER_SWITCH]: false }, []).done).toEqual([])
    expect(carried({ [EARLIER_SWITCH]: false }, [{ id: 'r' }], { settings: { loaded: () => false, retiredValue: () => false, dropRetired: () => { throw new Error('dropped') } } }).done).toEqual([])
    expect(carried({ [EARLIER_SWITCH]: false }, [{ id: 'r' }], { switchOff: () => false }).held).toEqual({ [EARLIER_SWITCH]: false })
  })

  it('keeps the row out of private windows where the earlier answer was no, unless the person has answered for the new row', () => {
    const answered = { earlierPrivateWindows: () => false }
    expect(carried({}, [{ id: 'new' }], answered).done).toEqual(['private new'])
    expect(carried({}, [{ id: 'new', privateWindows: true }], answered).done).toEqual([])
    expect(carried({}, [{ id: 'new' }], { earlierPrivateWindows: () => true }).done).toEqual([])
  })
})

describe('the carry as the start of the browser runs it', () => {
  const principal = integrationPrincipal(originOf(NYM_PACKET), NYM_ID)

  function started (isPrivate: boolean) {
    mkdirSync(join(dir, 'integrations'), { recursive: true })
    writeFileSync(join(dir, 'integrations', 'builtins.json'), JSON.stringify({ version: 1, entries: [{ id: 'builtin:nym', key: 'browser', order: 0, state: 'on', privateWindows: false }] }))
    let rows = [{ id: 'installed:nym', principal, type: 'tunnel', key: 'browser', builtIn: false, state: 'on', order: 0 }, { id: 'installed:other', principal: 'integration:https://other.example#tor', type: 'tunnel', key: 'browser', builtIn: false, state: 'on', order: 1 }]
    let dropped = false
    const inputs = {
      isPrivate, folder: dir, say: () => {},
      settings: { loaded: () => true, retiredValue: () => dropped ? undefined : false, dropRetired: () => { dropped = true } },
      registry: () => ({ entries: () => rows, change: (edit: (entries: typeof rows) => { ok: boolean, entries?: typeof rows }) => { const next = edit(rows); if (next.entries !== undefined) rows = next.entries; return next } })
    } as unknown as NymInputs
    return { inputs, state: () => rows.map((row) => [row.id, row.state, (row as { privateWindows?: boolean }).privateWindows]), dropped: () => dropped }
  }

  it('turns the package\'s own row off and keeps it out of private windows, and touches no other tunnel\'s', () => {
    const world = started(false)
    carryNym(world.inputs)
    expect(world.state()).toEqual([['installed:nym', 'off', false], ['installed:other', 'on', undefined]])
    expect(world.dropped()).toBe(true)
  })

  it('does nothing in a private session', () => {
    const world = started(true)
    carryNym(world.inputs)
    expect(world.state()).toEqual([['installed:nym', 'on', undefined], ['installed:other', 'on', undefined]])
    expect(world.dropped()).toBe(false)
  })
})
