import { describe, expect, it, vi } from 'vitest'
import { NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { loadEntryId } from '../../../../protocols/resolution/load-order.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { LoadingSettings, registryTable } from '../views/loading.js'
import type { IntegrationRow, PageContext, Snapshot } from '../types.js'

function setup (reply: unknown = { values: { 'web3.ipfsLookupService': true, 'appearance.theme': 'dark' } }): {
  settings: LoadingSettings
  changed: ReturnType<typeof vi.fn>
  request: ReturnType<typeof vi.fn>
  push: (topic: string, payload: unknown) => void
} {
  let listener: (topic: string, payload: unknown) => void = () => {}
  const request = vi.fn(async () => await Promise.resolve(reply))
  const bridge = { request, onEvent: (each: typeof listener) => { listener = each; return () => {} } } as unknown as OrivonInternal
  const changed = vi.fn()
  return { settings: new LoadingSettings(bridge, changed), changed, request, push: (topic, payload) => { listener(topic, payload) } }
}

describe('the settings the load order table reads in the Integrations page', () => {
  it('reads the two settings it shows once, leaves every other alone, and says it is ready', async () => {
    const { settings, changed, request } = setup()
    expect(settings.loaded).toBe(false)
    await settings.load()
    await settings.load()
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'get')).toHaveLength(1)
    expect(settings.loaded).toBe(true)
    expect(settings.value('web3.ipfsLookupService')).toBe(true)
    expect(settings.value('appearance.theme')).toBeUndefined()
    expect(changed).toHaveBeenCalledOnce()
  })

  it('never writes a setting: the order is the registry\'s, not a setting', async () => {
    const { settings, request } = setup()
    await settings.load()
    expect(request.mock.calls.every(([domain, command]) => domain === 'settings' && (command as { type: string }).type === 'get')).toBe(true)
    expect('set' in settings).toBe(false)
  })

  it('follows a change made elsewhere to a setting it shows, and ignores one it does not', async () => {
    const { settings, changed, push } = setup()
    await settings.load()
    changed.mockClear()
    push('settings.changed', { key: 'web3.ipfsLookupService', value: false })
    expect(settings.value('web3.ipfsLookupService')).toBe(false)
    expect(changed).toHaveBeenCalledOnce()
    push('settings.changed', { key: 'appearance.theme', value: 'light' })
    push('settings.changed', { key: 'web3.loadOrder', value: 'owner:off' })
    push('integrations.changed', undefined)
    push('settings.changed', null)
    expect(changed).toHaveBeenCalledOnce()
  })

  it('stays not loaded, and tries again, when main sends nothing', async () => {
    const { settings } = setup(null)
    await expect(settings.load()).rejects.toThrow()
    expect(settings.value('web3.ipfsLookupService')).toBeUndefined()
    expect(settings.loaded).toBe(false)
  })
})

const row = (id: string, key: string, order: number, state: IntegrationRow['state'], builtIn = true): IntegrationRow => ({
  id, key, type: 'data-gathering', name: id, builtIn, state, order, isDefault: false, privateWindows: false, health: { status: 'working' }
})

function tableOver (rows: readonly IntegrationRow[], reply: unknown = { ok: true }, gaps: Snapshot['gaps'] = []): { table: ReturnType<typeof registryTable>, request: ReturnType<typeof vi.fn>, say: ReturnType<typeof vi.fn>, refresh: ReturnType<typeof vi.fn> } {
  const request = vi.fn(async () => await Promise.resolve(reply))
  const say = vi.fn()
  const refresh = vi.fn()
  const snapshot: Snapshot = { rows, groups: [], gaps }
  const ctx = { snapshot, request, say, refresh } as unknown as PageContext
  return { table: registryTable(ctx, { value: () => undefined }), request, say, refresh }
}

describe('the table the Loading view draws from the registry', () => {
  const rows = [
    row(loadEntryId('owner'), 'contenthash', 0, 'on'),
    row(NODE_ROW_ID, 'ipfs', 1, 'ask', false),
    row('https://site.example#mine', 'arw', 2, 'on', false)
  ]

  it('lists the rows of the registry in its order, each in the row ids the walk follows', () => {
    const { table } = tableOver(rows)
    expect(table.rows().map(({ id, mode }) => `${id}:${mode}`)).toEqual(['owner:on', `${NODE_ROW_ID}:ask`, 'https://site.example#mine:on'])
  })

  it('sends a mode to the registry under the entry id and key of its row, then reads the registry again', async () => {
    const { table, request, say, refresh } = tableOver(rows)
    await expect(table.setMode(NODE_ROW_ID, 'off')).resolves.toBeNull()
    expect(request).toHaveBeenCalledWith('setState', { id: NODE_ROW_ID, key: 'ipfs', state: 'off' })
    expect(say).toHaveBeenCalledWith(null)
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('sends a move as a place among all the rows', async () => {
    const { table, request } = tableOver(rows)
    await table.move('https://site.example#mine', 0)
    expect(request).toHaveBeenCalledWith('moveInList', { id: 'https://site.example#mine', key: 'arw', toIndex: 0 })
  })

  it('sends a whole arrangement in one request', async () => {
    const { table, request } = tableOver(rows)
    const arranged = [{ id: 'owner', mode: 'on' as const }, { id: NODE_ROW_ID, mode: 'on' as const }]
    await table.arrange(arranged)
    expect(request).toHaveBeenCalledWith('arrangeLoading', { rows: arranged })
  })

  it('returns the words for a refusal and says them above the table', async () => {
    const { table, say } = tableOver(rows, { ok: false, reason: 'wrong-state' })
    const refusal = await table.setMode('owner', 'ask')
    expect(refusal).not.toBeNull()
    expect(say).toHaveBeenCalledWith(refusal)
  })

  it('refuses a row the registry no longer holds without asking main', async () => {
    const { table, request } = tableOver(rows)
    await expect(table.setMode('http', 'on')).resolves.toBe('That integration is no longer here.')
    await expect(table.move('http', 0)).resolves.toBe('That integration is no longer here.')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('the table with the places of record types no source gathers', () => {
  // The registry's list: owner, node, the Arweave place (a source of it is installed, so it is not drawn), that source, https, the Torrent place.
  const rows = [
    row(loadEntryId('owner'), 'contenthash', 0, 'on'),
    row(NODE_ROW_ID, 'ipfs', 1, 'on', false),
    row('https://site.example#mine', 'arw', 3, 'on', false),
    row(loadEntryId('https'), 'https', 4, 'on')
  ]
  const arweave = { id: 'builtin:no-source-arw', key: 'arw', order: 2 }
  const torrent = { id: 'builtin:no-source-magnet', key: 'magnet', order: 5 }

  it('draws a place for a type with no source as an Off row that names the type, and none for a type a source gathers', () => {
    const { table } = tableOver(rows, { ok: true }, [arweave, torrent])
    expect(table.rows().map(({ id, mode, gap }) => `${id}:${mode}${gap === undefined ? '' : `:${gap}`}`)).toEqual([
      'owner:on', `${NODE_ROW_ID}:on`, 'https://site.example#mine:on', 'https:on', 'builtin:no-source-magnet:off:magnet'
    ])
    expect(table.rows().at(-1)).toMatchObject({ name: 'Torrent', builtIn: false })
  })

  it('moves a place of a type with no source like a row, to a place counted among the rows drawn', async () => {
    const { table, request } = tableOver(rows.slice(0, 2), { ok: true }, [arweave, torrent])
    await table.move('builtin:no-source-magnet', 1)
    expect(request).toHaveBeenCalledWith('moveInList', { id: 'builtin:no-source-magnet', key: 'magnet', toIndex: 1 })
  })

  it('counts a move past the places that are not drawn, so a row lands where it was dropped', async () => {
    const { table, request } = tableOver(rows, { ok: true }, [arweave, torrent])
    // Drawn without the Torrent place: owner, node, mine, https. Dropped before `mine`, which the registry has two places later than the node.
    await table.move('builtin:no-source-magnet', 2)
    expect(request).toHaveBeenLastCalledWith('moveInList', { id: 'builtin:no-source-magnet', key: 'magnet', toIndex: 3 })
    await table.move('https', 2)
    expect(request).toHaveBeenLastCalledWith('moveInList', { id: loadEntryId('https'), key: 'https', toIndex: 3 })
  })

  it('does not switch a place of a type with no source', async () => {
    const { table, request } = tableOver(rows, { ok: true }, [arweave, torrent])
    await expect(table.setMode('builtin:no-source-magnet', 'on')).resolves.toBe('That integration is no longer here.')
    expect(request).not.toHaveBeenCalled()
  })
})

