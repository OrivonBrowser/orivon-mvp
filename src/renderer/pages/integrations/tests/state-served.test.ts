import { describe, expect, it } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import { servedRowsOf } from '../model.js'
import { PageState } from '../state.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from '../types.js'

const row = (id: string, key: string, order: number, state: IntegrationRow['state'] = 'on'): IntegrationRow => ({
  id, key, type: 'network-node', name: id, builtIn: true, state, order, isDefault: false, health: { status: state === 'off' ? 'off' : 'working' }, privateWindows: true
})
const group = (key: string, servedBy: IntegrationGroup['servedBy'] = []): IntegrationGroup =>
  ({ type: 'network-node', key, kind: 'ordered', keepsDefault: false, heading: key, empty: false, servedBy, canGoBack: false, backWords: 'Back to built-in' })

/** What main sends for a node stored under HOME that serves READ too: it lists the node under READ only while it is on. */
const sent = (state: IntegrationRow['state']): Snapshot => ({
  rows: [row('node', 'HOME', 0, state)],
  groups: [group('HOME'), group('READ', state === 'on' ? [{ id: 'node', key: 'HOME' }] : [])],
  gaps: []
})

function stateOver (...lists: Snapshot[]): PageState {
  const answers = [...lists]
  const bridge: OrivonInternal = { page: 'settings', platform: 'linux', request: async () => answers.shift(), onEvent: () => () => {} }
  return new PageState(bridge)
}

const listedUnderRead = (state: PageState): string[] => servedRowsOf(state.snapshot, state.snapshot.groups[1] as IntegrationGroup).map((each) => `${each.id}:${each.state}`)

describe('a change main announces while the page is still reading', () => {
  it('reaches a listener, though the first read has not answered yet', async () => {
    let announce: (topic: string) => void = () => {}
    const bridge: OrivonInternal = { page: 'settings', platform: 'linux', request: async () => { announce('integrations.changed'); return undefined }, onEvent: (listener) => { announce = listener as (topic: string) => void; return () => {} } }
    const state = new PageState(bridge)
    let heard = 0
    state.onChange(() => { heard += 1 })
    await state.load()
    expect(heard).toBeGreaterThan(0)
  })
})

describe('the copies a group lists as serving it, across the page\'s reads', () => {
  it('keeps a copy listed after it is switched off, however many reads follow, and lists it as on once it is switched on again', async () => {
    const state = stateOver(sent('on'), sent('off'), sent('off'), sent('on'))
    await state.fetch()
    expect(listedUnderRead(state)).toEqual(['node:on'])
    await state.fetch()
    expect(listedUnderRead(state)).toEqual(['node:off'])
    await state.fetch()
    expect(listedUnderRead(state)).toEqual(['node:off'])
    await state.fetch()
    expect(listedUnderRead(state)).toEqual(['node:on'])
  })

  it('stops listing it when the page is drawn from scratch, and lists it again only once it serves', async () => {
    const state = stateOver(sent('on'), sent('off'), sent('off'), sent('on'))
    await state.fetch()
    await state.fetch()
    expect(listedUnderRead(state)).toEqual(['node:off'])
    state.forgetServed()
    expect(listedUnderRead(state)).toEqual([])
    await state.fetch()
    expect(listedUnderRead(state)).toEqual([])
    await state.fetch()
    expect(listedUnderRead(state)).toEqual(['node:on'])
  })

  it('leaves what the page holds when a reply is not a list', async () => {
    const bridge: OrivonInternal = { page: 'settings', platform: 'linux', request: async () => ({ ok: false }), onEvent: () => () => {} }
    const state = new PageState(bridge)
    await state.fetch()
    expect(state.snapshot.rows).toEqual([])
    state.forgetServed()
    expect(state.snapshot.groups).toEqual([])
  })
})
