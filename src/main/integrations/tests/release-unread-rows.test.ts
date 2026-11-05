import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { createIntegrationInstall } from '../integration-install.js'
import { releaseIfLast, releaseWithoutTurn } from '../remove-integration.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, createRig, sha256, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, cryptoDeclaration, installed as installedRow, profile } from './support.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

/** A row of the site that a build which does not know its type wrote. */
const UNREAD = `{ "id": "${ORIGIN}#future",  "origin": "${ORIGIN}", "type": "teleport", "big": 12345678901234567890 }`
const installedPath = (userData: string): string => join(userData, 'integrations', 'installed.json')

const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
const libraryRows = (made: Rig): string[] => made.integrations.entries().filter((entry) => entry.type === 'library').map((entry) => entry.id)
const addLibrary = (made: Rig, origin = ORIGIN): void => { expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', origin))).ok).toBe(true) }

describe('a site that holds a row this build cannot read', () => {
  const file = tradeFile()
  const site = { integrations: [standardDeclaration(file)], files: { 'trade.json': file } }
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site })
    rigs.push(made)
    return made
  }
  const serviceOf = (made: Rig, userData: string) => createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, owed: createReleasesOwed({ userData, log: () => {} }) })

  /** A profile whose site has left its files behind and is owed their release, and whose installed.json holds a row of the site this build cannot read. */
  async function leftover (): Promise<string> {
    const userData = profile()
    const made = open(userData)
    const service = serviceOf(made, userData)
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const row = made.integrations.entries().find((entry) => !entry.builtIn && entry.origin === ORIGIN)
    expect(made.integrations.uninstall(row?.id ?? '').ok).toBe(true)
    createReleasesOwed({ userData, log: () => {} }).add(ORIGIN)
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
    writeFileSync(installedPath(userData), `{"version":1,"entries":[${UNREAD}]}`)
    return userData
  }

  it('is not released by the next start after the first session of a build that cannot read the row has saved a change', async () => {
    const userData = await leftover()
    const session = open(userData)
    expect(session.integrations.loadedWhole).toBe(false)
    expect(session.integrations.change((rows) => add(rows, installedRow(cryptoDeclaration('monero'), 'XMR_0_1', OTHER_ORIGIN))).ok).toBe(true)
    expect(readFileSync(installedPath(userData), 'utf8')).toContain(UNREAD)
    const next = open(userData)
    expect(next.integrations.loadedWhole).toBe(false)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([ORIGIN])
  })

  it('is released once the row is gone from the file, by the start that reads the rows whole', async () => {
    const userData = await leftover()
    writeFileSync(installedPath(userData), '{"version":1,"entries":[]}')
    const next = open(userData)
    expect(next.integrations.loadedWhole).toBe(true)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([ORIGIN])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(false)
  })

  it('is answered as staying by a Delete, and nothing is removed, whatever else the registry says', async () => {
    const made = createRig()
    rigs.push(made)
    addLibrary(made)
    addLibrary(made, OTHER_ORIGIN)
    const release = vi.fn(async () => {})
    const integrations = { ...made.integrations, loadedWhole: true, holdsUnreadable: (origin: string) => origin === ORIGIN }
    const bundles = { release, holdsFiles: async () => true }
    const owed = createReleasesOwed({ userData: undefined })
    owed.add(ORIGIN)
    expect(await releaseWithoutTurn({ integrations, bundles, owed }, ORIGIN)).toBe('stays')
    expect(await releaseIfLast({ integrations, bundles, use: made.use, owed }, ORIGIN)).toBe('stays')
    expect(release).not.toHaveBeenCalled()
    expect(libraryRows(made)).toEqual([`${ORIGIN}#adder`, `${OTHER_ORIGIN}#adder`])
    expect(owed.list()).toEqual([ORIGIN])
    expect(await releaseIfLast({ integrations, bundles, use: made.use, owed }, OTHER_ORIGIN)).toBe('released')
    expect(release).toHaveBeenCalledExactlyOnceWith(OTHER_ORIGIN)
  })
})
