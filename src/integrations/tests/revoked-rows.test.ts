import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import { addExtension, addWidget, replaceActive, setState } from '../registry-edit.js'
import type { IntegrationEntry } from '../registry-model.js'
import { indexRevocations } from '../revocations.js'
import type { RevocationEntry } from '../revocations.js'
import { leavesRevokedRowRunning, revocationReasonOf, turnOffRevoked, turnedOffWords } from '../revoked-rows.js'
import { ORIGIN, accepted, builtIn, installed, seeded } from './fixtures.js'

const search = (id: string): Integration => ({ type: 'search', id, name: id.toUpperCase(), url: 'https://s.example/?q=%s' })
const agent = (id: string): Integration => ({ type: 'ai-agent', id, name: id.toUpperCase() } as unknown as Integration)
const listing = (...entries: RevocationEntry[]) => indexRevocations({ issued: 1, entries })
const byHash = (declaration: Integration, reason = 'It leaks.'): RevocationEntry => ({ kind: 'hash', value: declarationHashOf(declaration), reason })
const withHash = (declaration: Integration, key: string): ReturnType<typeof installed> => installed(declaration, key, { declarationHash: declarationHashOf(declaration) })
const stateOf = (entries: readonly IntegrationEntry[], id: string): string | undefined => entries.find((entry) => entry.id.endsWith(id))?.state

describe('turning off what a list names', () => {
  const bad = search('bad')
  const fine = search('fine')
  const rows = seeded(withHash(bad, 'search'), withHash(fine, 'search'), builtIn('home', 'dashboard', 'dashboard'))

  it('turns a revoked installed row off and leaves the others alone', () => {
    const after = turnOffRevoked(rows, listing(byHash(bad)))
    expect(stateOf(after, '#bad')).toBe('off')
    expect(stateOf(after, '#fine')).toBe('on')
    expect(stateOf(after, 'builtin:home')).toBe('on')
  })

  it('answers the same array when nothing is named, and when a named row is off already', () => {
    expect(turnOffRevoked(rows, listing())).toBe(rows)
    const off = accepted(setState(rows, rows[0] ?? ({} as never), 'off'))
    expect(turnOffRevoked(off, listing(byHash(bad)))).toBe(off)
  })

  it('turns a revoked search engine off even when it is the last one on in its mode, which the person could not do', () => {
    const only = seeded(builtIn('search-duckduckgo', 'search', 'search'), withHash(bad, 'search'))
    const last = accepted(setState(only, { id: 'builtin:search-duckduckgo', key: 'search' }, 'off'))
    expect(setState(last, last.find((entry) => entry.id.endsWith('#bad')) ?? ({} as never), 'off')).toEqual({ ok: false, reason: 'last-web2-engine' })
    expect(stateOf(turnOffRevoked(last, listing(byHash(bad))), '#bad')).toBe('off')
  })

  it('turns off every row of an integration that lists several keys', () => {
    const two: Integration = { type: 'network-node', id: 'node', name: 'NODE', codes: ['BTC_NET_0_1', 'BTC_PRICE_0_1'] }
    const after = turnOffRevoked(seeded(withHash(two, 'BTC_NET_0_1'), withHash(two, 'BTC_PRICE_0_1')), listing(byHash(two)))
    expect(after.map((entry) => entry.state)).toEqual(['off', 'off'])
  })

  it('names a site, whatever it offers', () => {
    const after = turnOffRevoked(rows, listing({ kind: 'origin', value: ORIGIN, reason: 'A fake site.' }))
    expect(after.filter((entry) => !entry.builtIn).map((entry) => entry.state)).toEqual(['off', 'off'])
    expect(stateOf(after, 'builtin:home')).toBe('on')
  })

  it('names the module a standard defines, by its code and by its hash', () => {
    const standard: Integration = { type: 'standard', id: 'std', name: 'STD', code: 'PAY_0_1@site.example', module: 'std.json', hash: 'ee'.repeat(32) }
    const own = seeded(installed(standard, 'standard'))
    expect(turnOffRevoked(own, listing({ kind: 'code', value: 'PAY_0_1@site.example', reason: 'No.' }))[0]?.state).toBe('off')
    expect(turnOffRevoked(own, listing({ kind: 'hash', value: 'ee'.repeat(32), reason: 'No.' }))[0]?.state).toBe('off')
    expect(turnOffRevoked(own, listing({ kind: 'code', value: 'PAY_0_2@site.example', reason: 'No.' }))[0]?.state).toBe('on')
  })

  it('hands the place of a revoked active row in an exclusive group to the built-in beside it', () => {
    const base = seeded(builtIn('own', 'ai-agent', 'ai-agent'), withHash(agent('mine'), 'ai-agent'))
    const switched = accepted(replaceActive(base, base[1] ?? ({} as never)))
    expect(switched.map((entry) => entry.state)).toEqual(['idle', 'on'])
    const after = turnOffRevoked(switched, listing(byHash(agent('mine'))))
    expect(after.map((entry) => entry.state)).toEqual(['on', 'off'])
  })

  it('turns an idle revoked row off without moving the active one', () => {
    const base = seeded(builtIn('own', 'ai-agent', 'ai-agent'), withHash(agent('mine'), 'ai-agent'))
    expect(base.map((entry) => entry.state)).toEqual(['on', 'idle'])
    expect(turnOffRevoked(base, listing(byHash(agent('mine')))).map((entry) => entry.state)).toEqual(['on', 'off'])
  })
})

describe('what the registry must refuse', () => {
  const bad = search('bad')
  const rows = seeded(withHash(bad, 'search'))
  const index = listing(byHash(bad))

  it('sees a revoked row that is not off, and not one that is', () => {
    expect(leavesRevokedRowRunning(rows, index)).toBe(true)
    expect(leavesRevokedRowRunning(turnOffRevoked(rows, index), index)).toBe(false)
    expect(leavesRevokedRowRunning(rows, listing())).toBe(false)
  })

  it('gives the reason of a row, never of a built-in', () => {
    const [row] = rows
    expect(row === undefined ? undefined : revocationReasonOf(index, row)).toBe('It leaks.')
    const home = seeded(builtIn('home', 'dashboard', 'dashboard'))[0]
    expect(home === undefined ? 'no row' : revocationReasonOf(listing({ kind: 'hash', value: 'aa'.repeat(32), reason: 'x' }), home)).toBeUndefined()
  })

  it('words the health of a revoked row', () => {
    expect(turnedOffWords('It leaks.')).toBe('Turned off by Orivon: It leaks.')
  })
})

describe('an extension a site carries', () => {
  const ID = 'abcdefghijklmnopabcdefghijklmnop'
  const HASH = 'cd'.repeat(32)
  const carried = (): readonly IntegrationEntry[] => accepted(addExtension(seeded(builtIn('home', 'dashboard', 'dashboard')), { id: ID, name: 'Blocker', uses: [], installedAt: 1, carrier: { origin: ORIGIN, hash: HASH } }))

  it('is turned off when the list names the file, with the reason a health card shows', () => {
    const index = listing({ kind: 'hash', value: HASH, reason: 'It reads every page.' })
    const rows = carried()
    expect(leavesRevokedRowRunning(rows, index)).toBe(true)
    const after = turnOffRevoked(rows, index)
    expect(stateOf(after, ID)).toBe('off')
    expect(stateOf(after, 'builtin:home')).toBe('on')
    expect(leavesRevokedRowRunning(after, index)).toBe(false)
    const row = rows.find((entry) => entry.id.endsWith(ID))
    expect(row === undefined ? undefined : revocationReasonOf(index, row)).toBe('It reads every page.')
  })

  it('is turned off when the list names the site that carries it', () => {
    expect(stateOf(turnOffRevoked(carried(), listing({ kind: 'origin', value: ORIGIN, reason: 'A fake site.' })), ID)).toBe('off')
  })

  it('is left on when the list names another file or site', () => {
    const rows = carried()
    expect(turnOffRevoked(rows, listing({ kind: 'hash', value: 'ee'.repeat(32), reason: 'No.' }, { kind: 'origin', value: 'https://other.example', reason: 'No.' }))).toBe(rows)
  })
})

describe('a widget, which has no declaration', () => {
  const widget = accepted(addWidget([], { origin: ORIGIN, widget: { id: 'weather', name: 'Weather', entry: 'weather.html' } as never, installedAt: 1 }))
  const site = listing({ kind: 'origin', value: ORIGIN, reason: 'A fake site.' })

  it('is named by an entry for its site, turned off, and never left running', () => {
    expect(revocationReasonOf(site, widget[0] as IntegrationEntry)).toBe('A fake site.')
    expect(leavesRevokedRowRunning(widget, site)).toBe(true)
    expect(turnOffRevoked(widget, site)[0]?.state).toBe('off')
  })

  it('is left alone by an entry for another site', () => {
    expect(turnOffRevoked(widget, listing({ kind: 'origin', value: 'https://other.example', reason: 'No.' }))).toBe(widget)
  })
})
