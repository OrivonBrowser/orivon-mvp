// A removal forgets what the integration's principal holds: its grants in the broker's ledger and its wallet records (with the code grants, in the step that
// runs before anything is unlisted), its files folder (after the row is unlisted), and nothing of the site that offers it or of another declaration of the site.
// Adding it again finds none of it and asks again.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appDataRoot } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { grantChangedCapabilities } from '../../consent/grant-changed-capabilities.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { ConnectionsNotRead, createConnections } from '../../wallet/connections.js'
import { createTriageStore } from '../../wallet/triage-store.js'
import { ADD_TO_BROWSER, CANCEL } from '../install-prompt.js'
import { createInstallRunner } from '../install-runner.js'
import { createForgetSender } from '../../integration-host/forget-sender.js'
import { forgetPrincipalFiles } from '../principal-files.js'
import { principalManifest } from '../principal-manifest.js'
import { forgetWalletOf, walletOwing } from '../principal-wallet.js'
import { FOLDER_REMAINS_NOTE, releaseIfLast, removeIntegration } from '../remove-integration.js'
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
  forgetWallet: () => 'forgotten',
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

  it('puts the folder that remains in a report, by the error code and without the path', async () => {
    const { made } = await installedTwo()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const busy = Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${join(made.userData, 'app-data', 'abc')}'`), { code: 'EBUSY' })
    try {
      expect(await removeIntegration(depsOf(made, { forgetFiles: async () => { throw busy } }), `${ORIGIN}#sol`)).toMatchObject({ ok: true, folderRemains: true })
    } finally {
      setProblemNoter(() => undefined)
      warn.mockRestore()
    }
    expect(noted).toEqual([{ area: 'integration', summary: FOLDER_REMAINS_NOTE, code: 'integration-folder-remains', detail: `${SOL}: EBUSY` }])
    expect(JSON.stringify(noted)).not.toContain(made.userData)
  })

  it('notes nothing when the folder is deleted, or when a removal is refused', async () => {
    const { made } = await installedTwo()
    const noted: Array<string | undefined> = []
    setProblemNoter((problem) => { noted.push(problem.code); return 'note' })
    try {
      expect(await removeIntegration(depsOf(made, { endHost: async () => { throw new Error('still running') }, forgetFiles: async () => { throw new Error('EBUSY') } }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'host-running' })
      expect(await removeIntegration(depsOf(made), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false })
    } finally {
      setProblemNoter(() => undefined)
    }
    expect(noted).toEqual([])
  })

  it('deletes the folder all the same when the node cannot let go of what it kept', async () => {
    const { made } = await installedTwo()
    writeFolder(made, SOL)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetKept: async () => { throw new Error('a partition could not be named anew') } }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false, keptFilesRemain: true })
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

describe('what a removal leaves owed to the integration it removes', () => {
  it('is cleared once the integration\'s data is deleted, and not before', async () => {
    const { made } = await installedTwo()
    const events: string[] = []
    const result = await removeIntegration(depsOf(made, {
      forgetKept: async () => { events.push('kept') },
      forgetFiles: async () => { events.push('files') },
      forgetOwed: (principal) => { events.push(`owed ${principal === SOL ? 'of sol' : 'of another'}`) }
    }), `${ORIGIN}#sol`)
    expect(result).toEqual({ ok: true, bundleReleased: false })
    expect(events).toEqual(['kept', 'files', 'owed of sol'])
  })

  it('is kept by a removal that is refused, or that could not delete what the integration kept or its folder', async () => {
    const { made } = await installedTwo()
    const forgetOwed = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetOwed, endHost: async () => { throw new Error('still running') } }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'host-running' })
    expect(await removeIntegration(depsOf(made, { forgetOwed, broker: { forgetOrigin: async () => { throw new Error('EACCES') } } }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'not-saved' })
    expect(await removeIntegration(depsOf(made, { forgetOwed }), `${ORIGIN}#nothing`)).toEqual({ ok: false, reason: 'unknown' })
    expect(forgetOwed).not.toHaveBeenCalled()
    expect(await removeIntegration(depsOf(made, { forgetOwed, forgetFiles: async () => { throw new Error('EBUSY') } }), `${ORIGIN}#sol`)).toMatchObject({ ok: true, folderRemains: true })
    expect(forgetOwed).not.toHaveBeenCalled()
    expect(await removeIntegration(depsOf(made, { forgetOwed, forgetKept: async () => { throw new Error('a partition could not be named anew') } }), `${ORIGIN}#moon`)).toMatchObject({ ok: true, keptFilesRemain: true })
    expect(forgetOwed).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('leaves a reinstall told nothing from before, and the integration beside it owed what it was', async () => {
    const { made, install } = await installedTwo()
    const sender = createForgetSender()
    for (const principal of [SOL, MOON] as Principal[]) {
      sender.attach(principal, () => true)()
      sender.handed(principal, 'one', { keeping: true })
    }
    sender.retired(['one'])
    expect(sender.owes('one')).toBe(true)
    expect(await removeIntegration(depsOf(made, { forgetOwed: (principal) => { sender.released(principal) } }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false })
    expect(await install()).toMatchObject({ outcome: 'installed' })
    const reinstalled: string[][] = []
    sender.attach(SOL as Principal, (spaces) => { reinstalled.push([...spaces]); return true })
    expect(reinstalled).toEqual([])
    const beside: string[][] = []
    sender.attach(MOON as Principal, (spaces) => { beside.push([...spaces]); return true })
    expect(beside).toEqual([['one']])
  })
})

describe('the id the integration\'s own calls were handed', () => {
  it('ends once the row is unlisted and the files were let go of, for the integration removed only', async () => {
    const { made } = await installedTwo()
    const events: string[] = []
    const result = await removeIntegration(depsOf(made, {
      forgetKept: async () => { events.push('kept') },
      forgetFiles: async () => { events.push('files') },
      forgetIds: (principal) => { events.push(`ids ${principal === SOL ? 'of sol' : 'of another'}`) }
    }), `${ORIGIN}#sol`)
    expect(result).toEqual({ ok: true, bundleReleased: false })
    expect(made.integrations.entries().some((entry) => entry.id === `${ORIGIN}#sol`)).toBe(false)
    expect(events).toEqual(['kept', 'files', 'ids of sol'])
  })

  it('ends also when the node could not let go of what the integration kept or its folder could not be deleted, since no call is made as it any more', async () => {
    const { made } = await installedTwo()
    const forgetIds = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetIds, forgetFiles: async () => { throw new Error('EBUSY') } }), `${ORIGIN}#sol`)).toMatchObject({ ok: true, folderRemains: true })
    expect(await removeIntegration(depsOf(made, { forgetIds, forgetKept: async () => { throw new Error('a partition could not be named anew') } }), `${ORIGIN}#moon`)).toMatchObject({ ok: true, keptFilesRemain: true })
    expect(forgetIds).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('is left alone by a removal that is refused, and by one of an integration the registry does not hold', async () => {
    const { made } = await installedTwo()
    const forgetIds = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetIds, endHost: async () => { throw new Error('still running') } }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'host-running' })
    expect(await removeIntegration(depsOf(made, { forgetIds, broker: { forgetOrigin: async () => { throw new Error('EACCES') } } }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'not-saved' })
    expect(await removeIntegration(depsOf(made, { forgetIds }), `${ORIGIN}#nothing`)).toEqual({ ok: false, reason: 'unknown' })
    expect(forgetIds).not.toHaveBeenCalled()
    warn.mockRestore()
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

describe('what a removal forgets in the wallet', () => {
  const ETH = 'ETH_0_1'
  const OTHER_SITE_SOL = integrationPrincipal('https://other.example', 'sol') ?? ''
  const account = { entryId: 'builtin:account', accountId: 'a1', label: 'Main' }
  const grantOf = (principal: string, origin: string) => ({ principal, origin, declarationHash: 'a'.repeat(64), account, duration: 'remembered' as const })

  /** The wallet's two stores, in memory (or over the connections file in `dir`), holding one connection and one Account grant for each caller. */
  function wallet (dir?: string) {
    const connections = createConnections({ triage: createTriageStore({ log: () => {} }), log: () => {}, ...(dir === undefined ? {} : { dir }) })
    const accountSpecific = createAccountSpecificGrants(null)
    for (const principal of [SOL, MOON, ORIGIN, OTHER_SITE_SOL]) connections.connected(principal, [ETH], 'asked')
    for (const principal of [SOL, MOON, OTHER_SITE_SOL]) expect(accountSpecific.grant(grantOf(principal, principal === OTHER_SITE_SOL ? 'https://other.example' : ORIGIN))).toBe(true)
    connections.switchOff(SOL, ETH, 'main')
    const services = (): { connections: typeof connections, accountSpecific: typeof accountSpecific } => ({ connections, accountSpecific })
    const holders = (): string[] => connections.list().map((record) => record.principal).sort()
    const granted = (): string[] => accountSpecific.all().map((grant) => grant.principal).sort()
    return { connections, accountSpecific, services, holders, granted }
  }

  it('forgets the connections and the Account grants of the principal, after its ledger grants and before its row is unlisted; the site\'s own and every other declaration\'s stay', async () => {
    const { made } = await installedTwo()
    const stores = wallet()
    const seen: string[] = []
    const forgetWallet = (principal: string) => {
      seen.push(`rows ${String(rowsOf(made).length)}, registered ${String(made.broker.app.isRegisteredSync(SOL))}`)
      return forgetWalletOf(principal, stores.services)
    }
    expect(await removeIntegration(depsOf(made, { forgetWallet }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false })
    expect(seen).toEqual(['rows 2, registered false'])
    expect(stores.holders()).toEqual([ORIGIN, OTHER_SITE_SOL, MOON].sort())
    expect(stores.granted()).toEqual([MOON, OTHER_SITE_SOL].sort())
    expect(stores.connections.isSwitchedOff(SOL, ETH, 'main')).toBe(false)
  })

  it('leaves the integration in place when the wallet could neither forget its connections nor write the forget down, and a retry finishes', async () => {
    const { made } = await installedTwo()
    const stores = wallet()
    let refusing = true
    const services = () => ({
      connections: { forgetPrincipals: (principals: readonly string[]) => { if (refusing) throw new ConnectionsNotRead('the file cannot be read and the forget cannot be written down'); stores.connections.forgetPrincipals(principals) } },
      accountSpecific: stores.accountSpecific
    })
    const forgetFiles = vi.fn(async () => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetFiles, forgetWallet: (principal) => forgetWalletOf(principal, services) }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'not-saved' })
    expect(rowsOf(made)).toEqual([`${ORIGIN}#sol`, `${ORIGIN}#moon`])
    expect(forgetFiles).not.toHaveBeenCalled()
    expect(stores.granted()).toContain(SOL)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the forget cannot be written down'))
    refusing = false
    expect(await removeIntegration(depsOf(made, { forgetFiles, forgetWallet: (principal) => forgetWalletOf(principal, services) }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false })
    expect(stores.holders()).not.toContain(SOL)
    expect(stores.granted()).not.toContain(SOL)
    expect(forgetFiles).toHaveBeenCalledExactlyOnceWith(SOL)
  })

  it('removes it and says the forget is owed when the wallet could not read its file but wrote the forget down; the Account grants go all the same', async () => {
    const { made } = await installedTwo()
    const dir = join(made.userData, 'wallet')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'connections.json'), '{"version":2,"records":[]}')
    const stores = wallet(dir)
    expect(await removeIntegration(depsOf(made, { forgetWallet: (principal) => forgetWalletOf(principal, stores.services) }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false, walletOwed: true })
    expect(readdirSync(dir)).toContain('connections-owed.json')
    expect(stores.granted()).toEqual([MOON, OTHER_SITE_SOL].sort())
    expect(rowsOf(made)).toEqual([`${ORIGIN}#moon`])
  })

  it('removes it and says the forget is owed when the wallet is not running: the forget is written down for the wallet\'s next start, and the row, the folder and the grants go', async () => {
    const { made } = await installedTwo()
    writeFolder(made, SOL)
    const owing = walletOwing(made.userData)
    expect(await removeIntegration(depsOf(made, { forgetWallet: (principal, oweIfDown) => forgetWalletOf(principal, () => undefined, oweIfDown ? owing : undefined) }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false, walletOwed: true })
    expect(existsSync(join(made.userData, 'wallet', 'connections-owed.json'))).toBe(true)
    expect(existsSync(join(made.userData, 'integrations', 'account-specific-owed.json'))).toBe(true)
    expect(rowsOf(made)).toEqual([`${ORIGIN}#moon`])
    expect(existsSync(folderOf(made, SOL))).toBe(false)
    expect(await heldKinds(made, SOL)).toEqual([])
  })

  it('leaves the integration in place when the wallet is not running and the forget cannot be written down, and a retry finishes', async () => {
    const { made } = await installedTwo()
    // The list's temporary file is a folder, so nothing can be written beside the connections until it is taken away.
    const stuck = join(made.userData, 'wallet', `connections-owed.json.${String(process.pid)}.tmp`)
    mkdirSync(stuck, { recursive: true })
    const forgetFiles = vi.fn(async () => {})
    const owing = walletOwing(made.userData)
    const forgetWallet = (principal: string, oweIfDown: boolean) => forgetWalletOf(principal, () => undefined, oweIfDown ? owing : undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetFiles, forgetWallet }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'not-saved' })
    expect(rowsOf(made)).toEqual([`${ORIGIN}#sol`, `${ORIGIN}#moon`])
    expect(forgetFiles).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the forget of its connections could not be written down'))
    rmSync(stuck, { recursive: true })
    expect(await removeIntegration(depsOf(made, { forgetFiles, forgetWallet }), `${ORIGIN}#sol`)).toEqual({ ok: true, bundleReleased: false, walletOwed: true })
    expect(forgetFiles).toHaveBeenCalledExactlyOnceWith(SOL)
  })

  it('keeps the integration when nothing says the forget was made or written down', async () => {
    const { made } = await installedTwo()
    expect(forgetWalletOf(SOL, () => undefined)).toBe('not-running')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await removeIntegration(depsOf(made, { forgetWallet: (principal) => forgetWalletOf(principal, () => undefined) }), `${ORIGIN}#sol`)).toEqual({ ok: false, reason: 'not-saved' })
    expect(rowsOf(made)).toEqual([`${ORIGIN}#sol`, `${ORIGIN}#moon`])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the wallet is not running'))
  })

  it('takes a library\'s wallet records with its row, and keeps its row when they cannot be forgotten', async () => {
    const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
    const ADDER = principalOf('adder')
    const made = createRig()
    rigs.push(made)
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    const stores = wallet()
    stores.connections.connected(ADDER, [ETH], 'asked')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const owed = createReleasesOwed({ userData: made.userData, log: () => {} })
    const refusing = (): never => { throw new ConnectionsNotRead('the file cannot be read') }
    expect(await releaseIfLast(depsOf(made, { owed, forgetWallet: () => refusing() }), ORIGIN)).toBe('stuck')
    expect(rowsOf(made)).toEqual([`${ORIGIN}#adder`])
    expect(await releaseIfLast(depsOf(made, { owed, forgetWallet: (principal) => forgetWalletOf(principal, stores.services) }), ORIGIN)).toBe('released')
    expect(stores.holders()).toEqual([ORIGIN, OTHER_SITE_SOL, MOON, SOL].sort())
    expect(rowsOf(made)).toEqual([])
    warn.mockRestore()
  })

  it('removes a library whose wallet has not started: a library calls nothing, and the release owed at a start runs before the wallet does', async () => {
    const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration
    const made = createRig()
    rigs.push(made)
    expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
    const owing = vi.fn()
    expect(await releaseIfLast(depsOf(made, { forgetWallet: (principal, oweIfDown) => forgetWalletOf(principal, () => undefined, oweIfDown ? owing : undefined) }), ORIGIN)).toBe('released')
    expect(rowsOf(made)).toEqual([])
    // A library calls nothing, so nothing is written down for it.
    expect(owing).not.toHaveBeenCalled()
  })
})
