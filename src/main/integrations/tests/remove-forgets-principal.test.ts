// A removal forgets what the integration's principal holds: its grants in the broker's ledger (with the code grants, in the step that runs before anything
// is unlisted), its files folder (after the row is unlisted), and nothing of the site that offers it or of another declaration of the site. Adding it again
// finds none of it and asks again.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appDataRoot } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { grantChangedCapabilities } from '../../consent/grant-changed-capabilities.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { ADD_TO_BROWSER, CANCEL } from '../install-prompt.js'
import { createInstallRunner } from '../install-runner.js'
import { forgetPrincipalFiles } from '../principal-files.js'
import { principalManifest } from '../principal-manifest.js'
import { releaseIfLast, removeIntegration } from '../remove-integration.js'
import type { RemoveDeps } from '../remove-integration.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, createRig, refusingNodes, sha256 } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { installed as installedRow } from './support.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); vi.restoreAllMocks() })

const CAPABILITIES = { net: { tcp: { connect: ['api.example:443'] } }, secrets: {} }
const resolver = (id: string, namespace: string): Integration => ({ type: 'name-resolution', id, name: `${id} names`, namespaces: [namespace], entry: 'resolver.html', capabilities: CAPABILITIES }) as Integration
const FILES = { 'resolver.html': '<!doctype html><title>resolver</title>' }
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const SOL = principalOf('sol')
const MOON = principalOf('moon')

/** A site that offers two resolvers, both installed with the capabilities they declare, and the runner that installs them. */
async function installedTwo (): Promise<{ made: Rig, install: (press?: number) => ReturnType<ReturnType<typeof createInstallRunner>['install']> }> {
  const made = createRig({ site: { integrations: [resolver('sol', '.sol'), resolver('moon', '.moon')], files: FILES } })
  rigs.push(made)
  const runner = createInstallRunner({ ...made.deps, skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
  const install = async (press = ADD_TO_BROWSER) => { made.script.press = press; return await runner.install({ hintedUrl: ORIGIN }) }
  expect(await install()).toMatchObject({ outcome: 'installed' })
  return { made, install }
}

const heldKinds = async (made: Rig, principal: string): Promise<string[]> => (await made.broker.app.grants(principal)).map((grant) => grant.capability).sort()
const rowsOf = (made: Rig): string[] => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)
const folderOf = (made: Rig, key: string): string => join(appDataRoot(made.userData, key), 'files', 'note.txt')
function writeFolder (made: Rig, key: string): void {
  mkdirSync(join(appDataRoot(made.userData, key), 'files'), { recursive: true })
  writeFileSync(folderOf(made, key), key)
}

const depsOf = (made: Rig, over: Partial<RemoveDeps> = {}): RemoveDeps => ({
  integrations: made.integrations,
  bundles: made.bundles,
  registry: made.registry,
  use: made.use,
  broker: made.broker,
  endHost: async () => {},
  refuseStarts: () => {},
  allowStarts: () => {},
  forgetKept: async () => {},
  forgetFiles: async (principal) => { await forgetPrincipalFiles(made.userData, principal) },
  ...over
})

describe('what a removal forgets in the ledger', () => {
  it('is forgotten after the host has ended and before the row is unlisted, and adding the integration again asks again and holds nothing until it answers', async () => {
    const { made, install } = await installedTwo()
    expect(await heldKinds(made, SOL)).toEqual(['secrets', 'tcp.connect'])
    const events: string[] = []
    const broker = { forgetOrigin: async (principal: string) => { events.push(`ledger forgotten, rows ${String(rowsOf(made).length)}`); await made.broker.forgetOrigin(principal) } }
    const endHost = async (): Promise<void> => { events.push('host ended') }
    expect(await removeIntegration(depsOf(made, { broker, endHost }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false })
    expect(events).toEqual(['host ended', 'ledger forgotten, rows 2'])
    expect(await heldKinds(made, SOL)).toEqual([])
    expect(made.broker.app.isRegisteredSync(SOL)).toBe(false)

    const asked = made.asked.length
    expect(await install(CANCEL)).toEqual({ outcome: 'cancelled' })
    expect(made.asked).toHaveLength(asked + 1)
    expect(await heldKinds(made, SOL)).toEqual([])
    expect(await install()).toMatchObject({ outcome: 'installed' })
    expect(made.asked).toHaveLength(asked + 2)
    expect(await heldKinds(made, SOL)).toEqual(['secrets', 'tcp.connect'])
  })

  it('removes nothing when the ledger cannot be forgotten, and a retry finishes', async () => {
    const { made } = await installedTwo()
    let refusing = true
    const broker = { forgetOrigin: async (principal: string) => { if (refusing) throw new Error('EACCES'); await made.broker.forgetOrigin(principal) } }
    const forgetPrincipal = vi.spyOn(made.use, 'forgetPrincipal')
    const forgetFiles = vi.fn(async () => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { broker, forgetFiles }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'not-saved' })
    expect(rowsOf(made)).toEqual([`${ORIGIN}#sol`, `${ORIGIN}#moon`])
    expect(made.integrations.grants.get(SOL)).toBeDefined()
    expect(await heldKinds(made, SOL)).toEqual(['secrets', 'tcp.connect'])
    expect(forgetPrincipal).not.toHaveBeenCalled()
    expect(forgetFiles).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EACCES'))
    refusing = false
    expect(await removeIntegration(depsOf(made, { broker, forgetFiles }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false })
    expect(await heldKinds(made, SOL)).toEqual([])
    expect(forgetFiles).toHaveBeenCalledExactlyOnceWith(SOL)
  })

  it('leaves the grants of another declaration of the site and of the site itself as they were', async () => {
    const { made } = await installedTwo()
    const manifest = { ...principalManifest(resolver('sol', '.sol'), '1.0.0'), id: 'the-site' }
    await made.broker.registerApp(ORIGIN, manifest)
    await grantChangedCapabilities(made.broker, ORIGIN, manifest, ['secrets'])
    expect(await removeIntegration(depsOf(made), `${ORIGIN}#sol`)).toMatchObject({ ok: true })
    expect(await heldKinds(made, MOON)).toEqual(['secrets', 'tcp.connect'])
    expect(made.broker.app.isRegisteredSync(MOON)).toBe(true)
    expect(await heldKinds(made, ORIGIN)).toEqual(['secrets'])
  })
})

describe('what a removal forgets on disk', () => {
  it('deletes the folder of the principal once the row is unlisted, and the folders of the site and of another declaration stay', async () => {
    const { made } = await installedTwo()
    for (const key of [SOL, MOON, ORIGIN]) writeFolder(made, key)
    const seen: string[] = []
    const forgetFiles = async (principal: string): Promise<void> => {
      seen.push(`rows ${String(rowsOf(made).length)}, grants ${String((await heldKinds(made, SOL)).length)}`)
      await forgetPrincipalFiles(made.userData, principal)
    }
    expect(await removeIntegration(depsOf(made, { forgetFiles }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false })
    expect(seen).toEqual(['rows 1, grants 0'])
    expect(existsSync(folderOf(made, SOL))).toBe(false)
    expect(existsSync(folderOf(made, MOON))).toBe(true)
    expect(existsSync(folderOf(made, ORIGIN))).toBe(true)
  })

  it('removes the integration anyway, and says its folder remains, when the folder cannot be deleted; what the node kept is let go of all the same', async () => {
    const { made } = await installedTwo()
    const forgetKept = vi.fn(async () => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await removeIntegration(depsOf(made, { forgetKept, forgetFiles: async () => { throw new Error('EBUSY') } }), `${ORIGIN}#sol`)
    expect(result).toEqual({ ok: true, bundleReleased: false, folderRemains: true })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EBUSY'))
    expect(forgetKept).toHaveBeenCalledExactlyOnceWith(SOL)
    expect(rowsOf(made)).toEqual([`${ORIGIN}#moon`])
    expect(await heldKinds(made, SOL)).toEqual([])
  })

  it('deletes the folder all the same when the node cannot let go of what it kept', async () => {
    const { made } = await installedTwo()
    writeFolder(made, SOL)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetKept: async () => { throw new Error('the IPFS node is off') } }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false, keptFilesRemain: true })
    warn.mockRestore()
    expect(existsSync(folderOf(made, SOL))).toBe(false)
  })

  it('touches no folder for an integration it does not remove', async () => {
    const { made } = await installedTwo()
    const forgetFiles = vi.fn(async () => {})
    expect(await removeIntegration(depsOf(made, { forgetFiles, endHost: async () => { throw new Error('still running') } }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'host-running' })
    expect(await removeIntegration(depsOf(made, { forgetFiles }), `${ORIGIN}#nothing`)).toEqual({ ok: false, reason: 'unknown' })
    expect(forgetFiles).not.toHaveBeenCalled()
  })
})

describe('a library', () => {
  const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
  const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
  const ADDER = principalOf('adder')

  async function withLibrary (): Promise<Rig> {
    const made = createRig()
    rigs.push(made)
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    const manifest = principalManifest(resolver('adder', '.adder'), '1.0.0')
    await made.broker.registerApp(ADDER, manifest)
    await grantChangedCapabilities(made.broker, ADDER, manifest, ['secrets'])
    writeFolder(made, ADDER)
    return made
  }

  it('is forgotten with the last row of its site: its grants in the ledger and its folder go, and then its row', async () => {
    const made = await withLibrary()
    expect(await heldKinds(made, ADDER)).toEqual(['secrets'])
    expect(await releaseIfLast(depsOf(made), ORIGIN)).toBe('released')
    expect(await heldKinds(made, ADDER)).toEqual([])
    expect(made.broker.app.isRegisteredSync(ADDER)).toBe(false)
    expect(existsSync(folderOf(made, ADDER))).toBe(false)
    expect(rowsOf(made)).toEqual([])
  })

  it('keeps its row, and says stuck so that a start tries again, when its folder cannot be deleted', async () => {
    const made = await withLibrary()
    const owed = createReleasesOwed({ userData: made.userData, log: () => {} })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await releaseIfLast(depsOf(made, { owed, forgetFiles: async () => { throw new Error('EBUSY') } }), ORIGIN)).toBe('stuck')
    expect(rowsOf(made)).toEqual([`${ORIGIN}#adder`])
    expect(owed.holds(ORIGIN)).toBe(true)
    expect(await releaseIfLast(depsOf(made, { owed }), ORIGIN)).toBe('released')
    expect(existsSync(folderOf(made, ADDER))).toBe(false)
    expect(rowsOf(made)).toEqual([])
    warn.mockRestore()
  })
})
