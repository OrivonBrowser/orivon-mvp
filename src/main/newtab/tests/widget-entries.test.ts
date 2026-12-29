import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { add } from '../../../integrations/registry-edit.js'
import type { Manifest } from '../../../contracts/index.js'
import { activeFor } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { FirstManifest } from '../../../loader/first-visit.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { RegistryChange } from '../../integrations/integrations-service.js'
import { RegistryStore } from '../../integrations/registry-store.js'
import { OTHER_ORIGIN, cryptoDeclaration, installed as installedFrom, profile, widgetRows } from '../../integrations/tests/support.js'
import { blockedWords } from '../../integrations/blocked-lists.js'
import { addedWidgets, createWidgetAdder, widgetQuestion, widgetUrl } from '../widget-entries.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { builtinRow, installedRow } from './dashboard-fixtures.js'
import { CLOCK, WEATHER, WIDGET_SITE, widgetRow } from './widget-fixtures.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const manifest = (widgets: Manifest['widgets']): FirstManifest => ({
  kind: 'app',
  canonicalOrigin: WIDGET_SITE,
  manifest: { orivonApiVersion: 0, id: 'weather.example', name: 'Weather', version: '1.0.0', entry: 'index.html', capabilities: {}, ...(widgets === undefined ? {} : { widgets }) },
  bytes: new Uint8Array(),
  content: undefined
})

function rig (read: FirstManifest, answer = 1, privateSession = false, unreadable: (id: string) => boolean = () => false, room = 1024, filledWhenAsked = false, refusal: 'list-unreadable' | undefined = undefined, turnedOff: string | undefined = undefined) {
  let rows: readonly IntegrationEntry[] = [builtinRow(), installedRow({ state: 'idle' })]
  const asked: unknown[] = []
  const adder = createWidgetAdder({
    loader: { readManifest: async () => read },
    integrations: {
      privateSession,
      holdsUnreadableId: unreadable,
      holdsPastCapId: () => false,
      revocationFor: () => turnedOff,
      blockedFiles: () => refusal === undefined ? [] : ['installed.json'] as const,
      wouldRefuse: () => refusal,
      roomForRows: () => room,
      entries: () => rows,
      change: (edit: RegistryChange) => {
        if (refusal !== undefined) return { ok: false, reason: refusal }
        if (filledWhenAsked) return { ok: false, reason: 'full' }
        const result = edit(rows)
        if (!result.ok) return { ok: false, reason: result.reason }
        rows = result.entries
        return { ok: true, entries: rows }
      }
    },
    ask: async (_caller, spec) => { asked.push(spec); return { response: answer, checkboxChecked: false } },
    now: () => 42
  })
  return { adder, asked, rows: () => rows }
}

afterEach(() => { setProblemNoter(() => undefined) })

describe('the widgets of a site, read from its manifest', () => {
  it('are added as rows of the dashboard type after one low-risk question that names the widget and the site', async () => {
    const { adder, asked, rows } = rig(manifest([WEATHER, CLOCK]))
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'installed' })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ title: 'Show Weather from weather.eth on your new tab?', risk: 'low', buttons: ['Not now', 'Add'], origin: WIDGET_SITE })
    expect(rows().find((entry) => entry.key === 'widget:weather')).toMatchObject({ id: `${WIDGET_SITE}#widget:weather`, type: 'dashboard', state: 'on', widget: WEATHER, installedAt: 42 })
  })

  it('are refused before anything is asked when a row this build cannot read holds the id, and are not added', async () => {
    const { adder, asked, rows } = rig(manifest([WEATHER]), 1, false, (id) => id === `${WIDGET_SITE}#widget:weather`)
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: expect.stringContaining('This version of Orivon cannot read the entry it holds for Weather') })
    expect(asked).toEqual([])
    expect(rows().some((entry) => entry.widget !== undefined)).toBe(false)
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toMatchObject({ outcome: 'refused' })
  })

  it('are refused before anything is asked when the registry holds as many rows as Orivon keeps, with words that say so', async () => {
    const { adder, asked, rows } = rig(manifest([WEATHER]), 1, false, () => false, 0)
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: 'This browser holds as many integrations as Orivon keeps, so it does not add Weather.' })
    expect(asked).toEqual([])
    expect(rows().some((entry) => entry.widget !== undefined)).toBe(false)
  })

  it('note a refusal for a row this build cannot read, and one for a registry that is full, for the report', async () => {
    const codes: Array<string | undefined> = []
    setProblemNoter((problem) => { codes.push(problem.code); return 'note' })
    await rig(manifest([WEATHER]), 1, false, () => true).adder.add(WIDGET_SITE, 'widget:weather')
    await rig(manifest([WEATHER]), 1, false, () => false, 0).adder.add(WIDGET_SITE, 'widget:weather')
    expect(codes).toEqual(['unreadable-entry', 'too-many-rows'])
  })

  it('note a registry that fills up while the question waits once, since the registry that refused has noted it', async () => {
    const codes: Array<string | undefined> = []
    setProblemNoter((problem) => { codes.push(problem.code); return 'note' })
    const userData = profile()
    new RegistryStore(userData, { writable: true, log: () => {} }).save([], widgetRows(1023, OTHER_ORIGIN))
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    const adder = createWidgetAdder({
      loader: { readManifest: async () => manifest([WEATHER]) },
      integrations: service,
      ask: async () => {
        expect(service.change((rows) => add(rows, installedFrom(cryptoDeclaration('monero'), 'XMR_0_1', OTHER_ORIGIN))).ok).toBe(true)
        return { response: 1, checkboxChecked: false }
      },
      now: () => 42
    })
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: 'This browser holds as many integrations as Orivon keeps, so it does not add Weather.' })
    expect(codes).toEqual(['too-many-rows'])
  })

  it('are refused with the same words when the registry fills up while the question waits for its answer', async () => {
    const { adder, asked } = rig(manifest([WEATHER]), 1, false, () => false, 1, true)
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: 'This browser holds as many integrations as Orivon keeps, so it does not add Weather.' })
    expect(asked).toHaveLength(1)
  })

  it('never become the active dashboard: the one that was active still is', async () => {
    const { adder, rows } = rig(manifest([WEATHER]))
    await adder.add(WIDGET_SITE, 'widget:weather')
    expect(activeFor(rows(), 'dashboard', 'dashboard')?.id).toBe('builtin:newtab')
    expect(rows().filter((entry) => entry.key === 'dashboard').map((entry) => `${entry.id}:${entry.state}`)).toEqual(['builtin:newtab:on', `${installedRow().id}:idle`])
  })

  it('add nothing when the person says Not now, and ask nothing of a widget the site does not offer', async () => {
    const declined = rig(manifest([WEATHER]), 0)
    expect(await declined.adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'cancelled' })
    expect(declined.rows().some((entry) => entry.widget !== undefined)).toBe(false)
    const unknown = rig(manifest([WEATHER]))
    expect(await unknown.adder.add(WIDGET_SITE, 'widget:clock')).toMatchObject({ outcome: 'refused' })
    expect(await unknown.adder.add(WIDGET_SITE, 'home')).toMatchObject({ outcome: 'refused' })
    expect(unknown.asked).toEqual([])
  })

  it('refuse a site that cannot be read, a site with no manifest and a widget that is added already', async () => {
    expect(await rig({ kind: 'unread', reason: 'offline' }).adder.add(WIDGET_SITE, 'widget:weather')).toMatchObject({ outcome: 'refused' })
    expect(await rig({ kind: 'website' }).adder.add(WIDGET_SITE, 'widget:weather')).toMatchObject({ outcome: 'refused' })
    const twice = rig(manifest([WEATHER]))
    await twice.adder.add(WIDGET_SITE, 'widget:weather')
    expect(await twice.adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: 'Weather is already added.' })
    expect(twice.asked).toHaveLength(1)
  })

  it('are not added in a private window, and the site is not even read', async () => {
    const read = vi.fn()
    const adder = createWidgetAdder({ loader: { readManifest: read }, integrations: { privateSession: true, entries: () => [], holdsUnreadableId: () => false, holdsPastCapId: () => false, revocationFor: () => undefined, roomForRows: () => 1024, blockedFiles: () => [], wouldRefuse: () => undefined, change: vi.fn() as never }, ask: vi.fn() as never, now: () => 1 })
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toMatchObject({ outcome: 'refused' })
    expect(read).not.toHaveBeenCalled()
  })
})

describe('a widget of a site Orivon turned off', () => {
  it('is refused with the reason before any question', async () => {
    const { adder, asked } = rig(manifest([WEATHER]), 1, false, () => false, 1024, false, undefined, 'A fake site.')
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: 'Turned off by Orivon: A fake site.' })
    expect(asked).toEqual([])
  })
})

describe('addedWidgets', () => {
  it('lists the widget rows that are on, and in a private window only those the person let in', () => {
    const rows = [builtinRow(), installedRow(), widgetRow(WEATHER), widgetRow(CLOCK, { state: 'off' }), widgetRow({ ...CLOCK, id: 'clock2' }, { privateWindows: true })]
    expect(addedWidgets(rows, false).map((each) => each.widget.id)).toEqual(['weather', 'clock2'])
    expect(addedWidgets(rows, true).map((each) => each.widget.id)).toEqual(['clock2'])
  })
})

describe('the address of a widget', () => {
  it('is the origin and the canonical path of its entry, and never another site\'s page', () => {
    expect(widgetUrl({ origin: WIDGET_SITE, widget: WEATHER })).toBe('https://weather.eth/widgets/weather.html')
    expect(widgetUrl({ origin: WIDGET_SITE, widget: { ...CLOCK, entry: 'https://elsewhere.example/up.html' } })).toBe('https://weather.eth/up.html')
  })

  it('is asked about without granting the site anything', () => {
    expect(widgetQuestion(WEATHER, WIDGET_SITE).message).toMatch(/Your new tab shows it\. It runs as that site/)
  })
})

describe('a widget added while a file of the registry cannot be used', () => {
  it('is refused before the question, with the words of the way out, and is not added', async () => {
    const { adder, asked, rows } = rig(manifest([WEATHER]), 1, false, () => false, 1024, false, 'list-unreadable')
    expect(await adder.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: blockedWords(['installed.json']) })
    expect(asked).toEqual([])
    expect(rows().some((entry) => entry.widget !== undefined)).toBe(false)
  })

  it('says the same, never "could not add it", when the registry refuses after the question', async () => {
    let calls = 0
    const flaky = createWidgetAdder({
      loader: { readManifest: async () => manifest([WEATHER]) },
      integrations: { privateSession: false, holdsUnreadableId: () => false, holdsPastCapId: () => false, revocationFor: () => undefined, roomForRows: () => 1024, blockedFiles: () => ['installed.json'], wouldRefuse: () => { calls += 1; return undefined }, entries: () => [], change: () => ({ ok: false, reason: 'list-unreadable' }) },
      ask: async () => ({ response: 1, checkboxChecked: false }),
      now: () => 42
    })
    expect(await flaky.add(WIDGET_SITE, 'widget:weather')).toEqual({ outcome: 'refused', words: blockedWords(['installed.json']) })
    expect(calls).toBe(1)
  })
})
