import { describe, expect, it, vi } from 'vitest'
import { exampleText, problemFor } from '../settings/own-names-form.js'
import { OwnNamesPart } from '../settings/own-names-part.js'
import { searchRows } from '../settings/search.js'
import { sectionsFor } from '../settings/sections/index.js'
import { SettingsState } from '../settings/state.js'
import type { OrivonInternal } from '../shared/bridge.js'

const reply = { names: [{ id: 'n-1', name: 'My GitHub', written: '~{name}', opens: 'https://github.com/{name}' }], kinds: [{ sample: 'name@place', by: 'Places', row: 'pkg:one' }], isPrivate: false }

const partWith = (answer: (command: { type: string }) => unknown) => {
  const request = vi.fn(async (_domain: string, command: { type: string }) => answer(command))
  const changed = vi.fn()
  const show = vi.fn()
  return { part: new OwnNamesPart({ request, onEvent: () => () => {} } as unknown as OrivonInternal, changed, show), request, changed, show }
}

describe('OwnNamesPart', () => {
  it('loads the list and leaves the first drawing to the page', async () => {
    const { part, request, changed } = partWith(() => reply)
    await part.load()
    expect(request).toHaveBeenCalledWith('own-names', { type: 'list' })
    expect(part.names).toEqual(reply.names)
    expect(part.kinds).toEqual(reply.kinds)
    expect(changed).not.toHaveBeenCalled()
  })

  it('redraws for a list that differs, and for no other event', async () => {
    let kinds = reply.kinds
    const { part, request, changed } = partWith(() => ({ ...reply, kinds: [...kinds] }))
    await part.load()
    const settled = async (asked: number): Promise<void> => { await vi.waitFor(() => { expect(request).toHaveBeenCalledTimes(asked) }); await new Promise((resolve) => { setTimeout(resolve, 0) }) }
    for (let burst = 0; burst < 5; burst += 1) part.handle('integrations.changed')
    await settled(6)
    expect(changed).not.toHaveBeenCalled()
    kinds = []
    part.handle('integrations.changed')
    await settled(7)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('reads again when the list or the integrations change, taking only its own event', () => {
    const { part, request } = partWith(() => reply)
    expect(part.handle('ownNames.changed')).toBe(true)
    expect(part.handle('integrations.changed')).toBe(false)
    expect(part.handle('settings.changed')).toBe(false)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('answers why main refused, and null when it took the draft', async () => {
    const { part } = partWith((command) => command.type === 'add' ? { ok: true } : { ok: false, field: 'written', reason: 'sign' })
    expect(await part.add({ name: 'a', written: '~{a}', opens: 'x' })).toBeNull()
    expect(await part.update('n-1', { name: 'a', written: 'a', opens: 'x' })).toMatchObject({ reason: 'sign' })
  })

  it('opens the page of the integration that brings a kind', () => {
    const { part, show } = partWith(() => reply)
    part.manage('pkg:one')
    expect(show).toHaveBeenCalledWith('integrations', '/entry/pkg%3Aone')
  })
})

describe('the words of the form', () => {
  it('puts a refusal under its field, in one sentence', () => {
    expect(problemFor({ field: 'written', reason: 'sign' })).toEqual({ field: 'written', text: 'Add a sign such as ~ or : so this is not read as an ordinary word.' })
    expect(problemFor({ field: 'opens', reason: 'address' })).toEqual({ field: 'opens', text: 'That does not make an address Orivon can open.' })
    expect(problemFor({ reason: 'limit' })).toEqual({ field: null, text: 'There are as many as can be kept. Remove one first.' })
  })

  it('shows what the draft opens, or an example', () => {
    expect(exampleText({ written: '~bob', opens: 'https://github.com/bob' })).toBe('~bob opens https://github.com/bob')
    expect(exampleText(null)).toContain('~bob opens https://github.com/bob')
  })
})

describe('the row in Search', () => {
  const state = new SettingsState({ request: async () => undefined, onEvent: () => () => {} } as unknown as OrivonInternal)
  const sections = sectionsFor(state)

  it('stands in the Address bar group after full addresses', () => {
    const rows = sections.find((section) => section.id === 'search')?.rows ?? []
    const at = rows.findIndex((row) => row.id === 'address-bar-full-urls')
    expect(rows[at + 1]).toMatchObject({ id: 'own-names', label: 'Other kinds of names', group: 'Address bar' })
  })

  it('is found by its words and by the names it lists', () => {
    const found = (text: string): boolean => searchRows(sections, text, () => true, state).some((hit) => hit.row.id === 'own-names')
    expect(found('names')).toBe(true)
    state.part<OwnNamesPart>('ownNames').kinds = reply.kinds
    expect(found('places')).toBe(true)
  })
})
