import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { builtinEnv, seedBuiltins } from '../../integrations/seed-builtins.js'
import { cryptoDeclaration, installed, profile } from '../../integrations/tests/support.js'
import type { ChangeResult, IntegrationsService, RegistryChange } from '../../integrations/integrations-service.js'
import type { ExtensionFacts } from '../extensions-view.js'
import type { InstalledExtension } from '../registry.js'
import { createExtensionEntries, restoreExtensionEntries } from '../extension-entries.js'

const CARRIED_PACKAGE = 'orivon.carrier'
const CARRIER_ORIGIN = 'https://carrier.example'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const PRINCIPAL = `chrome-extension://${ID}`
const OTHER = 'ponmlkjihgfedcbaponmlkjihgfedcba'

function fakeService (options: { privateSession?: boolean, refuse?: boolean, revoked?: string } = {}): Pick<IntegrationsService, 'change' | 'privateSession' | 'revocationFor'> & { rows: () => readonly IntegrationEntry[] } {
  let rows: readonly IntegrationEntry[] = []
  return {
    privateSession: options.privateSession === true,
    revocationFor: () => options.revoked,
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

  it('keeps the site and the file of a copy a site carries, for the list that names it', () => {
    const service = fakeService()
    const carrier = { origin: 'https://site.example', hash: 'ab'.repeat(32) }
    createExtensionEntries(() => service).record({ ...ENTRY, carrier })
    expect(service.rows()[0]).toMatchObject({ id: PRINCIPAL, carrier, state: 'on' })
  })

  it('is added off when the list names the copy it carries, so a row that must not run is never on', () => {
    const service = fakeService({ revoked: 'It reads every page.' })
    createExtensionEntries(() => service).record({ ...ENTRY, carrier: { origin: 'https://site.example', hash: 'ab'.repeat(32) } })
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, state: 'off' }])
  })

  it('is on whatever the list names when no site carries the extension', () => {
    const service = fakeService({ revoked: 'It reads every page.' })
    createExtensionEntries(() => service).record(ENTRY)
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, state: 'on' }])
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
    const broken = { privateSession: false, revocationFor: () => undefined, change: () => { throw new Error('disk gone') } }
    const entries = createExtensionEntries(() => broken, (line) => { logged.push(line) })
    expect(() => { entries.record(ENTRY); entries.setEnabled(ID, false); entries.forget(ID) }).not.toThrow()
    expect(logged).toHaveLength(3)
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

  it('puts back the site and the file of a copy a site carries', async () => {
    const service = fakeService({ revoked: 'It reads every page.' })
    const hash = 'ab'.repeat(32)
    const carried: InstalledExtension = { ...installed(ID, false), source: { kind: 'site', origin: 'https://site.example', declarationId: 'blocker', crxPath: 'blocker.crx', hash } }
    await restoreExtensionEntries(createExtensionEntries(() => service), [carried], async () => facts('Blocker', []))
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, state: 'off', carrier: { origin: 'https://site.example', hash } }])
  })

  it('files the row of a copy a site carries under that site: its carrier is the site\'s origin and the file it was added from', async () => {
    const service = fakeService()
    const hash = 'cd'.repeat(32)
    const carried: InstalledExtension = { ...installed(ID, true), source: { kind: 'site', origin: CARRIER_ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash } }
    const older: InstalledExtension = { ...installed(OTHER, true), source: { kind: 'bundled', folder: 'older', package: CARRIED_PACKAGE, declaration: 'blocker', hash } }
    await restoreExtensionEntries(createExtensionEntries(() => service), [carried, older], async () => facts('Blocker', []))
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, state: 'on', carrier: { origin: CARRIER_ORIGIN, hash } }, { id: `chrome-extension://${OTHER}`, state: 'on' }])
    expect(service.rows()[1]?.carrier).toBeUndefined()
  })

  it('puts the same rows back at every start', async () => {
    const service = fakeService()
    const entries = createExtensionEntries(() => service)
    const present = [installed(ID, true), installed(OTHER, true)]
    const read = async (): Promise<ExtensionFacts> => facts('Blocker', [])
    await restoreExtensionEntries(entries, present, read)
    await restoreExtensionEntries(entries, present, read)
    expect(service.rows().map((row) => row.id)).toEqual([PRINCIPAL, `chrome-extension://${OTHER}`])
  })

  it('keeps its row, with no codes, for an extension whose manifest could not be read', async () => {
    const service = fakeService()
    await restoreExtensionEntries(createExtensionEntries(() => service), [installed(ID, true)], async () => ({ resolvedName: 'registry name', resolvedDescription: undefined, iconDataUrl: undefined, manifestFacts: undefined }))
    expect(service.rows()).toMatchObject([{ id: PRINCIPAL, name: 'registry name', uses: [] }])
  })
})

describe('the registry files and the rows of extensions', () => {
  it('are not written for the rows of the extensions a start puts back: neither file holds anything of them', () => {
    const userData = profile()
    const open = (): IntegrationsService => createIntegrationsService({ userData, privateSession: false, log: () => {} })
    const first = open()
    seedBuiltins(first, builtinEnv(first))
    expect(first.install(installed(cryptoDeclaration('x'), 'XMR_0_1')).ok).toBe(true)
    const second = open()
    seedBuiltins(second, builtinEnv(second))
    const files = ['builtins.json', 'installed.json'].map((name) => join(userData, 'integrations', name))
    for (const file of files) writeFileSync(file, 'marker')
    const entries = createExtensionEntries(() => second)
    entries.record({ id: ID, name: 'One', installedAt: 1, codes: [] })
    entries.record({ id: OTHER, name: 'Two', installedAt: 1, codes: [] })
    entries.setEnabled(OTHER, false)
    expect(second.entries().filter((row) => row.type === 'extension')).toHaveLength(2)
    expect(files.map((file) => readFileSync(file, 'utf8'))).toEqual(['marker', 'marker'])
  })
})
