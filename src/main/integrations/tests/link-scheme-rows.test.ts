import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeId, askEachTimeRow } from '../builtins/link-schemes.js'
import { chooseHandler, choicesSignature, chosenOrigin, declaredHandlers, declaresLinkScheme, forgetHandler, isChoiceRow, schemesChosenFor } from '../link-scheme-rows.js'
import { installed, seeded } from './support.js'

const APP = 'https://torrent.example'
const OTHER = 'https://wallet.example'
const MAGNET_ASK = askEachTimeRow('magnet')
const TORRENT: Integration = { type: 'link-scheme', id: 'torrent', name: 'Torrent', schemes: ['magnet', 'bitcoin'] }

const accepted = (edit: RegistryEdit | RegistryReplacement): readonly IntegrationEntry[] => {
  if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
  return edit.entries
}
const choose = (entries: readonly IntegrationEntry[], scheme: string, origin: string, name = 'name'): readonly IntegrationEntry[] => accepted(chooseHandler(entries, { scheme, origin, name, now: 5 }))
const states = (entries: readonly IntegrationEntry[], scheme: string): string[] => entriesOf(entries, 'link-scheme', scheme).map((row) => `${row.name}:${row.state}`)

describe('chooseHandler', () => {
  it('makes an app the active row and leaves Ask each time one click back', () => {
    const entries = choose(seeded(MAGNET_ASK), 'magnet', APP, 'torrent.example')
    expect(chosenOrigin(entries, 'magnet')).toBe(APP)
    expect(states(entries, 'magnet')).toEqual(['Ask each time:idle', 'torrent.example:on'])
    const row = entriesOf(entries, 'link-scheme', 'magnet')[1]
    expect(row).toMatchObject({ builtIn: false, origin: APP, id: `${APP}#links-magnet`, declaration: { type: 'link-scheme', schemes: ['magnet'] }, installedAt: 5 })
    expect(row !== undefined && isChoiceRow(row)).toBe(true)
  })

  it('gives a scheme with no built-in the row of asking each time first, so the app is not active by arriving', () => {
    const entries = choose([], 'mailto', APP)
    expect(entriesOf(entries, 'link-scheme', 'mailto').map((row) => [row.id, row.state])).toEqual([[askEachTimeId('mailto'), 'idle'], [`${APP}#links-mailto`, 'on']])
  })

  it('moves the choice between apps, keeping the first one idle', () => {
    const first = choose(seeded(MAGNET_ASK), 'magnet', APP)
    const second = choose(first, 'magnet', OTHER)
    expect(chosenOrigin(second, 'magnet')).toBe(OTHER)
    expect(entriesOf(second, 'link-scheme', 'magnet').filter((row) => row.state === 'on')).toHaveLength(1)
    expect(chosenOrigin(choose(second, 'magnet', APP), 'magnet')).toBe(APP)
    expect(entriesOf(choose(second, 'magnet', APP), 'link-scheme', 'magnet')).toHaveLength(2)
  })

  it('removes the idle choice row of an app the choice moved away from, and keeps an installed one', () => {
    const own = choose(choose(seeded(MAGNET_ASK), 'magnet', APP), 'magnet', OTHER)
    expect(entriesOf(own, 'link-scheme', 'magnet').map((row) => row.origin)).toEqual([undefined, OTHER])
    const kept = choose(seeded(MAGNET_ASK, installed(TORRENT, 'magnet', APP)), 'magnet', OTHER)
    expect(entriesOf(kept, 'link-scheme', 'magnet')).toHaveLength(3)
  })

  it('takes an installed integration that declares the scheme to the active place without a second row', () => {
    const entries = seeded(MAGNET_ASK, installed(TORRENT, 'magnet', APP))
    expect(states(entries, 'magnet')).toEqual(['Ask each time:on', 'Torrent:idle'])
    const chosen = choose(entries, 'magnet', APP)
    expect(chosenOrigin(chosen, 'magnet')).toBe(APP)
    expect(states(chosen, 'magnet')).toEqual(['Ask each time:idle', 'Torrent:on'])
  })

  it('refuses a name or an id the declaration reader would not take', () => {
    expect(chooseHandler(seeded(MAGNET_ASK), { scheme: 'magnet', origin: APP, name: '', now: 1 })).toEqual({ ok: false, reason: 'invalid-entry' })
    const tooLong = 'x'.repeat(33)
    expect(chooseHandler([], { scheme: tooLong, origin: APP, name: 'n', now: 1 })).toEqual({ ok: false, reason: 'invalid-entry' })
  })

  it('keeps two schemes that spell the same id apart by refusing the second', () => {
    const first = choose([], 'a.b', APP)
    expect(chooseHandler(first, { scheme: 'a-b', origin: APP, name: 'n', now: 1 })).toEqual({ ok: false, reason: 'duplicate' })
  })
})

describe('forgetHandler', () => {
  it('removes the row made for a choice, so the scheme asks again and no row of a forgotten app remains', () => {
    const entries = forget(choose(seeded(MAGNET_ASK), 'magnet', APP), 'magnet')
    expect(chosenOrigin(entries, 'magnet')).toBeUndefined()
    expect(states(entries, 'magnet')).toEqual(['Ask each time:on'])
  })

  it('leaves an installed integration installed and idle', () => {
    const entries = forget(choose(seeded(MAGNET_ASK, installed(TORRENT, 'magnet', APP)), 'magnet', APP), 'magnet')
    expect(chosenOrigin(entries, 'magnet')).toBeUndefined()
    expect(states(entries, 'magnet')).toEqual(['Ask each time:on', 'Torrent:idle'])
  })

  it('leaves a scheme with no built-in with nothing active', () => {
    const entries = forget(choose([], 'mailto', APP), 'mailto')
    expect(chosenOrigin(entries, 'mailto')).toBeUndefined()
    expect(states(entries, 'mailto')).toEqual(['Ask each time:on'])
  })

  it('changes nothing for a scheme nobody was chosen for', () => {
    const entries = seeded(MAGNET_ASK)
    expect(forget(entries, 'magnet')).toEqual(entries)
  })

  function forget (entries: readonly IntegrationEntry[], scheme: string): readonly IntegrationEntry[] {
    return accepted(forgetHandler(entries, scheme))
  }
})

describe('reading the rows', () => {
  const entries = choose(choose(seeded(MAGNET_ASK, askEachTimeRow('bitcoin')), 'magnet', APP), 'bitcoin', APP)

  it('lists the schemes an app was chosen for, and only the active ones', () => {
    expect(schemesChosenFor(entries, APP).sort()).toEqual(['bitcoin', 'magnet'])
    expect(schemesChosenFor(choose(entries, 'magnet', OTHER), APP)).toEqual(['bitcoin'])
    expect(schemesChosenFor(entries, OTHER)).toEqual([])
  })

  it('tells a changed choice from an unchanged registry', () => {
    expect(choicesSignature(entries)).toBe(`bitcoin=${APP}\nmagnet=${APP}`)
    const switched = accepted(setState(entries, { id: askEachTimeId('magnet'), key: 'magnet' }, 'on'))
    expect(choicesSignature(switched)).toBe(`bitcoin=${APP}`)
  })

  it('offers an installed integration as a handler, not a row made for a choice, and not one that is off', () => {
    const rows = seeded(MAGNET_ASK, installed(TORRENT, 'magnet', APP))
    expect(declaredHandlers(rows, 'magnet')).toEqual([{ origin: APP, name: 'Torrent' }])
    expect(declaredHandlers(choose(seeded(MAGNET_ASK), 'magnet', OTHER), 'magnet')).toEqual([])
    expect(declaredHandlers(accepted(setState(rows, { id: `${APP}#torrent`, key: 'magnet' }, 'off')), 'magnet')).toEqual([])
  })

  it('leaves out a handler Orivon revoked', () => {
    const rows = seeded(MAGNET_ASK, installed(TORRENT, 'magnet', APP))
    expect(declaredHandlers(rows, 'magnet', () => 'withdrawn')).toEqual([])
    expect(declaredHandlers(rows, 'magnet', (entry) => entry.origin === OTHER ? 'withdrawn' : undefined)).toEqual([{ origin: APP, name: 'Torrent' }])
  })

  it('says whether the site holds an installed row for a scheme, or for any, under the same rules', () => {
    const rows = seeded(MAGNET_ASK, installed(TORRENT, 'magnet', APP))
    expect([declaresLinkScheme(rows, APP, 'magnet'), declaresLinkScheme(rows, APP, 'bitcoin'), declaresLinkScheme(rows, APP, undefined), declaresLinkScheme(rows, OTHER, 'magnet'), declaresLinkScheme(rows, OTHER, undefined)]).toEqual([true, false, true, false, false])
    expect(declaresLinkScheme(rows, APP, 'magnet', () => 'withdrawn')).toBe(false)
    expect(declaresLinkScheme(rows, APP, undefined, () => 'withdrawn')).toBe(false)
    const off = accepted(setState(rows, { id: `${APP}#torrent`, key: 'magnet' }, 'off'))
    expect([declaresLinkScheme(off, APP, 'magnet'), declaresLinkScheme(off, APP, undefined)]).toEqual([false, false])
    expect(declaresLinkScheme(choose(seeded(MAGNET_ASK), 'magnet', OTHER), OTHER, 'magnet')).toBe(false)
  })
})
