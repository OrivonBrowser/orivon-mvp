// A dashboard that is the page its package shows is a row of its own kind: under a key that is never the dashboard a new tab opens, so choosing a dashboard, giving it the list of
// integrations and every list of choices pass it by, and one whose `entry` is not the package's page is a dashboard as before.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { add, replaceActive, setState, updateDeclaration } from '../registry-edit.js'
import { activeFor, fitsDeclaration, groupOf, isDashboardChoice, isPackagePage, isPageKey, keysOf, pageKey, rowKeysOf } from '../registry-model.js'
import { ORIGIN, accepted, builtIn, installed, installedId, seeded } from './fixtures.js'

const PAGE: Integration = { type: 'dashboard', id: 'records', name: 'Records', entry: 'records.html' }
const OTHER: Integration = { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }
const NEW_TAB = builtIn('newtab', 'dashboard', 'dashboard')

describe('the page of a package among the rows', () => {
  it('is a dashboard whose entry is the file the manifest names as the package page, and nothing else', () => {
    expect(isPackagePage(PAGE, 'records.html')).toBe(true)
    expect(isPackagePage(PAGE, 'other.html')).toBe(false)
    expect(isPackagePage(PAGE, undefined)).toBe(false)
    expect(isPackagePage({ type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'records.html' }, 'records.html')).toBe(false)
  })

  it('has the key page:<id>, which is additive and never a choice of dashboard, where any other dashboard is exclusive and one', () => {
    expect(rowKeysOf(PAGE, 'records.html')).toEqual(['page:records'])
    expect(rowKeysOf(PAGE, 'other.html')).toEqual(['dashboard'])
    expect(rowKeysOf(PAGE, undefined)).toEqual(keysOf(PAGE))
    expect(isPageKey(pageKey('records'))).toBe(true)
    expect(groupOf('dashboard', 'page:records')).toBe('additive')
    expect(groupOf('dashboard', 'dashboard')).toBe('exclusive')
    expect(isDashboardChoice({ type: 'dashboard', key: 'page:records' })).toBe(false)
    expect(isDashboardChoice({ type: 'dashboard', key: 'widget:weather' })).toBe(false)
    expect(isDashboardChoice({ type: 'dashboard', key: 'dashboard' })).toBe(true)
  })

  it('fits only the declaration whose id it carries, and only a dashboard', () => {
    expect(fitsDeclaration(PAGE, 'page:records')).toBe(true)
    expect(fitsDeclaration(PAGE, 'dashboard')).toBe(true)
    expect(fitsDeclaration(PAGE, 'page:home')).toBe(false)
    expect(fitsDeclaration({ type: 'crypto', id: 'records', name: 'R', codes: ['XMR_0_1'] }, 'page:records')).toBe(false)
  })

  it('is added on and additive, so it is never the active dashboard, whatever else is or is not', () => {
    const rows = seeded(NEW_TAB, installed(PAGE, 'page:records'))
    expect(rows.map((row) => `${row.key}:${row.state}`)).toEqual(['dashboard:on', 'page:records:on'])
    expect(activeFor(rows, 'dashboard', 'dashboard')?.id).toBe('builtin:newtab')
    const noneActive = accepted(setState(rows, { id: 'builtin:newtab', key: 'dashboard' }, 'off'))
    expect(activeFor(noneActive, 'dashboard', 'dashboard')).toBeUndefined()
  })

  it('cannot be made the dashboard of a new tab by any edit that replaces the active one', () => {
    const rows = seeded(NEW_TAB, installed(PAGE, 'page:records'))
    const refused = replaceActive(rows, { id: installedId('records'), key: 'page:records' })
    expect(refused).toEqual({ ok: false, reason: 'not-switchable' })
  })

  it('is refused under a key that is not its own, so a row cannot claim the page of another declaration', () => {
    expect(add(seeded(NEW_TAB), installed(PAGE, 'page:home')).ok).toBe(false)
    expect(add(seeded(NEW_TAB), installed({ type: 'crypto', id: 'records', name: 'R', codes: ['XMR_0_1'] }, 'page:records')).ok).toBe(false)
  })

  it('leaves a dashboard whose entry is not the package page as it was: idle until the person chooses it', () => {
    const rows = seeded(NEW_TAB, installed(OTHER, 'dashboard'), installed(PAGE, 'page:records'))
    expect(rows.map((row) => `${row.id.split('#')[1] ?? row.id}:${row.key}:${row.state}`)).toEqual(['builtin:newtab:dashboard:on', 'home:dashboard:idle', 'records:page:records:on'])
    expect(isDashboardChoice(rows[1] as never)).toBe(true)
  })

  it('stays the page of its package through an update, and an update that says so changes what it is', () => {
    const rows = seeded(NEW_TAB, installed(PAGE, 'page:records'))
    const moved = { origin: ORIGIN, declaration: { ...PAGE, name: 'Records 2' }, declarationHash: 'b'.repeat(64), installedAt: 3 }
    const kept = accepted(updateDeclaration(rows, installedId('records'), moved))
    expect(kept.map((row) => `${row.key}:${row.state}:${row.name}`)).toEqual(['dashboard:on:NEWTAB', 'page:records:on:Records 2'])
    const plain = accepted(updateDeclaration(rows, installedId('records'), { ...moved, page: false }))
    expect(plain.map((row) => `${row.key}:${row.state}`)).toEqual(['dashboard:on', 'dashboard:idle'])
    const back = accepted(updateDeclaration(plain, installedId('records'), { ...moved, page: true }))
    expect(back.map((row) => `${row.key}:${row.state}`)).toEqual(['dashboard:on', 'page:records:on'])
    const untouched = accepted(updateDeclaration(seeded(NEW_TAB, installed(PAGE, 'dashboard')), installedId('records'), moved))
    expect(untouched.map((row) => `${row.key}:${row.state}`)).toEqual(['dashboard:on', 'dashboard:idle'])
  })
})
