import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ChangeResult, IntegrationsService, RegistryChange } from '../../integrations/integrations-service.js'
import { UBLOCK_EXTENSION_ID } from '../../integrations/builtins/extensions.js'
import type { ExtensionFacts } from '../extensions-view.js'
import type { InstalledExtension } from '../registry.js'
import { createExtensionEntries, restoreExtensionEntries } from '../extension-entries.js'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const PRINCIPAL = `chrome-extension://${ID}`

function fakeService (options: { privateSession?: boolean, refuse?: boolean } = {}): Pick<IntegrationsService, 'change' | 'privateSession'> & { rows: () => readonly IntegrationEntry[] } {
  let rows: readonly IntegrationEntry[] = []
  return {
    privateSession: options.privateSession === true,
    rows: () => rows,
    change: (edit: RegistryChange): ChangeResult => {
      if (options.refuse === true) return { ok: false, reason: 'not-saved' }
      const result = edit(rows)
      if (!result.ok) return { ok: false, reason: result.reason }
      rows = result.entries
      return { ok: true, entries: rows }
    }
  }
}

const ENTRY = { id: ID, name: 'Blocker', installedAt: 5, codes: ['ETH_NET_0_1_READONLY'] }

describe('the row of an installed extension', () => {
  it('is added as the extension\'s own principal, on, with the codes it asks for', () => {
    const service = fakeService()
    createExtensionEntries(() => service).record(ENTRY)
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, principal: PRINCIPAL, type: 'extension', key: 'extension', name: 'Blocker', state: 'on', builtIn: false, uses: [{ code: 'ETH_NET_0_1_READONLY' }] }])
  })

  it('is the same row after an update, with its new name and codes, and keeps the person\'s switch', () => {
    const service = fakeService()
    const entries = createExtensionEntries(() => service)
    entries.record(ENTRY)
    entries.setEnabled(ID, false)
    entries.record({ ...ENTRY, name: 'Blocker 2', codes: [] })
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, name: 'Blocker 2', state: 'off', uses: [] }])
  })

  it('follows the extension\'s switch both ways, and goes with the extension', () => {
    const service = fakeService()
    const entries = createExtensionEntries(() => service)
    entries.record(ENTRY)
    entries.setEnabled(ID, false)
    expect(service.rows()[0]?.state).toBe('off')
    entries.setEnabled(ID, true)
    expect(service.rows()[0]?.state).toBe('on')
    entries.forget(ID)
    expect(service.rows()).toEqual([])
  })

  it('is for the registry as it is at the time: none yet is no row and no complaint, and a private window keeps none', () => {
    const logged: string[] = []
    let service: ReturnType<typeof fakeService> | undefined
    const entries = createExtensionEntries(() => service, (line) => { logged.push(line) })
    entries.record(ENTRY)
    service = fakeService({ privateSession: true })
    entries.record(ENTRY)
    expect(service.rows()).toEqual([])
    service = fakeService()
    entries.record(ENTRY)
    expect(service.rows()).toHaveLength(1)
    expect(logged).toEqual([])
  })

  it('says nothing of an extension that has no row, and logs a change the registry refuses', () => {
    const logged: string[] = []
    const service = fakeService()
    const quiet = createExtensionEntries(() => service, (line) => { logged.push(line) })
    quiet.setEnabled(ID, false)
    quiet.forget(ID)
    expect(logged).toEqual([])
    createExtensionEntries(() => fakeService({ refuse: true }), (line) => { logged.push(line) }).record(ENTRY)
    expect(logged).toEqual([`[extensions] the row of ${ID} was not kept in the registry of integrations: not-saved`])
  })

  it('never throws, whatever the registry does', () => {
    const logged: string[] = []
    const broken = { privateSession: false, change: () => { throw new Error('disk gone') } }
    const entries = createExtensionEntries(() => broken, (line) => { logged.push(line) })
    expect(() => { entries.record(ENTRY); entries.setEnabled(ID, false); entries.forget(ID) }).not.toThrow()
    expect(logged).toHaveLength(3)
  })

  it('leaves uBlock Origin to its built-in row, which already stands for it', () => {
    const service = fakeService()
    createExtensionEntries(() => service).record({ ...ENTRY, id: UBLOCK_EXTENSION_ID })
    expect(service.rows()).toEqual([])
  })

  it('refuses nothing it should have: an id that is not an extension\'s is logged and adds no row', () => {
    const logged: string[] = []
    const service = fakeService()
    createExtensionEntries(() => service, (line) => { logged.push(line) }).record({ ...ENTRY, id: 'not an id' })
    expect(service.rows()).toEqual([])
    expect(logged).toEqual(['[extensions] the row of not an id was not kept in the registry of integrations: invalid-entry'])
  })
})

describe('the rows put back after a start', () => {
  const installed = (id: string, enabled: boolean, name = 'registry name'): InstalledExtension => ({
    id, name, version: '1', enabled, installedAt: 7, updatedAt: 7, source: { kind: 'file', fileName: 'x.crx' }, updater: { kind: 'none', reason: 'file' }, stripped: { permissions: [], optionalPermissions: [], declarativeNetRequest: undefined }, path: `/extensions/${id}/1`
  })
  const facts = (resolvedName: string, requestedCodes: readonly string[]): ExtensionFacts => ({
    resolvedName, resolvedDescription: undefined, iconDataUrl: undefined, manifestFacts: { requestedCodes } as ExtensionFacts['manifestFacts']
  })

  it('has one row for each installed extension, named as the person reads it, with its codes and its switch', async () => {
    const service = fakeService()
    const other = 'ponmlkjihgfedcbaponmlkjihgfedcba'
    await restoreExtensionEntries(createExtensionEntries(() => service), [installed(ID, true), installed(other, false)], async (entry) => entry.path.includes(ID) ? facts('Blocker', ['ETH_NET_0_1_READONLY']) : facts('', []))
    expect(service.rows()).toMatchObject([
      { id: PRINCIPAL, name: 'Blocker', state: 'on', uses: [{ code: 'ETH_NET_0_1_READONLY' }] },
      { id: `chrome-extension://${other}`, name: 'registry name', state: 'off', uses: [] }
    ])
  })

  it('puts the same rows back at every start, and gives uBlock Origin none of its own, since its built-in row stands for it', async () => {
    const service = fakeService()
    const entries = createExtensionEntries(() => service)
    const present = [installed(ID, true), installed(UBLOCK_EXTENSION_ID, true)]
    const read = async (): Promise<ExtensionFacts> => facts('Blocker', [])
    await restoreExtensionEntries(entries, present, read)
    await restoreExtensionEntries(entries, present, read)
    expect(service.rows().map((row) => row.id)).toEqual([PRINCIPAL])
  })

  it('keeps its row, with no codes, for an extension whose manifest could not be read', async () => {
    const service = fakeService()
    await restoreExtensionEntries(createExtensionEntries(() => service), [installed(ID, true)], async () => ({ resolvedName: 'registry name', resolvedDescription: undefined, iconDataUrl: undefined, manifestFacts: undefined }))
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, name: 'registry name', uses: [] }])
  })
})
