import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { SchemeAppPart } from '../scheme-app-part.js'
import { ENTRY_SECTIONS } from '../registry.js'
import type { EntryDetail, IntegrationRow, PageContext } from '../types.js'
import { systemAppSectionOver } from '../views/sections/system-app.js'

beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const ID = 'https://site.example#fixture'
const row = (key: string, extra: Partial<IntegrationRow> = {}): IntegrationRow =>
  ({ id: ID, key, type: 'protocol', name: 'Fixture protocol', builtIn: false, site: 'site.example', state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: false, ...extra })

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

function over (reply: (command: { type: string, key: string }) => unknown, isPrivate = false): { render: (rows: IntegrationRow[]) => FakeNode | null, remark: (rows: IntegrationRow[]) => void, calls: Array<{ type: string, key: string }>, repaint: ReturnType<typeof vi.fn>, announce: ReturnType<typeof vi.fn> } {
  const calls: Array<{ type: string, key: string }> = []
  const bridge = { request: async (_domain: string, command: unknown) => { calls.push(command as { type: string, key: string }); return reply(command as { type: string, key: string }) } } as unknown as OrivonInternal
  const section = systemAppSectionOver(() => part)
  const part = new SchemeAppPart(bridge)
  const repaint = vi.fn()
  const announce = vi.fn()
  const ctx = { isPrivate, repaint, announce } as unknown as PageContext
  return { render: (rows) => section.render(rows, ctx, {} as EntryDetail) as unknown as FakeNode | null, remark: (rows) => { section.remark?.(rows, ctx) }, calls, repaint, announce }
}

describe('the Links from other apps card of a protocol integration\'s page', () => {
  it('is on the side of the page, after the private-windows card and before the actions', () => {
    const section = ENTRY_SECTIONS.find((each) => each.id === 'system-app')
    expect(section).toMatchObject({ title: 'Links from other apps', column: 'side', order: 85 })
  })

  it('never makes its part, so never reaches for the bridge, on a page that has no protocol row in use', () => {
    const made = vi.fn(() => { throw new Error('the bridge is not there') })
    const section = systemAppSectionOver(made)
    const ctx = { isPrivate: false, repaint: vi.fn(), announce: vi.fn() } as unknown as PageContext
    for (const rows of [[], [row('BTC_PRICE_0_1', { type: 'network-node' })], [row('fixproto', { state: 'idle' })], [row('fixproto', { state: 'off' })]]) {
      expect(section.render(rows, ctx, {} as EntryDetail)).toBeNull()
      section.remark?.(rows, ctx)
    }
    expect(made).not.toHaveBeenCalled()
  })

  it('draws nothing until main answered, then the words and the control for the row in use', async () => {
    const page = over(() => ({ state: 'can-set', holder: 'Telegram Desktop' }))
    expect(page.render([row('fixproto')])).toBeNull()
    await settle()
    expect(page.repaint).toHaveBeenCalledTimes(1)
    const card = page.render([row('fixproto')])
    expect(card?.querySelector('.entry-section-title')?.textContent).toBe('Links from other apps')
    expect(card?.querySelector('.scheme-app-words')?.textContent).toBe('Your computer opens fixproto: links in Telegram Desktop.')
    expect(card?.querySelector('.scheme-app-press')?.textContent).toBe('Make Orivon the app for fixproto: links')
    expect(card?.querySelector('.scheme-app-before')?.textContent).toContain('Nothing changes until you press.')
    expect(page.calls).toEqual([{ type: 'read', id: ID, key: 'fixproto' }])
  })

  it('registers nothing by being drawn, and asks main only to read', async () => {
    const page = over(() => ({ state: 'can-set' }))
    page.render([row('fixproto')])
    await settle()
    page.render([row('fixproto')])
    page.remark([row('fixproto')])
    await settle()
    expect(page.calls.every((call) => call.type === 'read')).toBe(true)
  })

  it('has a control for each scheme the integration serves now, and none for a row that is idle or off, or for another type', async () => {
    const page = over(() => ({ state: 'can-set' }))
    const rows = [row('fixproto'), row('fixdocs'), row('fixwiki', { state: 'idle' }), row('fixoff', { state: 'off' }), row('fixlink', { type: 'link-scheme' })]
    page.render(rows)
    await settle()
    const card = page.render(rows)
    expect(card?.querySelectorAll('.scheme-app-press').map((button) => button.textContent)).toEqual(['Make Orivon the app for fixproto: links', 'Make Orivon the app for fixdocs: links'])
    expect(page.calls.map((call) => call.key).sort()).toEqual(['fixdocs', 'fixproto'])
  })

  it('shows nothing in a private window, and asks main nothing', async () => {
    const page = over(() => ({ state: 'can-set' }), true)
    expect(page.render([row('fixproto')])).toBeNull()
    page.remark([row('fixproto')])
    await settle()
    expect(page.calls).toEqual([])
  })

  it('shows nothing for a row main says nothing may be done for, and the reason where it is worth saying', async () => {
    for (const reason of ['not-served', 'not-offered', 'private']) {
      const page = over(() => ({ state: 'unavailable', reason }))
      page.render([row('fixproto')])
      await settle()
      expect(page.render([row('fixproto')]), reason).toBeNull()
    }
    const kept = over(() => ({ state: 'unavailable', reason: 'kept' }))
    kept.render([row('fixproto')])
    await settle()
    const keptCard = kept.render([row('fixproto')])
    expect(keptCard?.querySelector('.scheme-app-words')?.textContent).toBe('Your computer keeps its own app for these links.')
    expect(keptCard?.querySelector('.scheme-app-press')).toBeNull()
    const source = over(() => ({ state: 'unavailable', reason: 'source' }))
    source.render([row('fixproto')])
    await settle()
    const card = source.render([row('fixproto')])
    expect(card?.querySelector('.scheme-app-words')?.textContent).toContain('run from source')
    expect(card?.querySelector('.scheme-app-press')).toBeNull()
  })

  it('sends the press for the row, says what happened and tells a screen reader', async () => {
    let held = false
    const page = over((command) => command.type === 'make' ? (held = true, { state: 'default', ok: true }) : { state: held ? 'default' : 'can-set' })
    page.render([row('fixproto')])
    await settle()
    const button = page.render([row('fixproto')])?.querySelector('.scheme-app-press') as unknown as { onclick: () => void }
    button.onclick()
    await settle()
    expect(page.calls.filter((call) => call.type === 'make')).toEqual([{ type: 'make', id: ID, key: 'fixproto' }])
    expect(page.announce).toHaveBeenCalledWith('Links from other apps now open here.')
    const after = page.render([row('fixproto')])
    expect(after?.querySelector('.scheme-app-words')?.textContent).toBe('Links from other apps now open here.')
    expect(after?.querySelector('.scheme-app-press')).toBeNull()
  })

  it('says the system did not take it, and keeps the control for another try', async () => {
    const page = over((command) => command.type === 'make' ? { state: 'can-set', ok: false, holder: 'Telegram Desktop' } : { state: 'can-set', holder: 'Telegram Desktop' })
    page.render([row('fixproto')])
    await settle()
    ;(page.render([row('fixproto')])?.querySelector('.scheme-app-press') as unknown as { onclick: () => void }).onclick()
    await settle()
    expect(page.announce).toHaveBeenCalledWith('Your computer did not take it.')
    const after = page.render([row('fixproto')])
    expect(after?.querySelector('.scheme-app-words')?.textContent).toBe('Your computer did not take it. Your computer opens fixproto: links in Telegram Desktop.')
    expect(after?.querySelector('.scheme-app-press')).not.toBeNull()
  })
})
