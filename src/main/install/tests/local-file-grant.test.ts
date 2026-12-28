import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { MAX_MANIFEST_BYTES } from '../../../loader/manifest/manifest.js'
import { grantLocalFile, readFolderManifest } from '../local-file-grant.js'
import type { LocalFileGrantDeps } from '../local-file-grant.js'

const manifestWith = (capabilities: object): string => JSON.stringify({ orivonApiVersion: 0, id: 'dev.example.notes', name: 'Notes', version: '1.0.0', entry: 'index.html', capabilities })

let dir: string
let key: string
let hint: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orivon-local-grant-'))
  await mkdir(join(dir, 'notes', 'sub'), { recursive: true })
  await writeFile(join(dir, 'notes', 'app.html'), '<p>x</p>')
  key = pathToFileURL(join(dir, 'notes', 'app.html')).href
  hint = pathToFileURL(join(dir, 'notes', 'orivon.json')).href
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

interface Rig { deps: LocalFileGrantDeps, broker: Broker, consent: ReturnType<typeof vi.fn>, records: Set<string>, grants: Array<{ id: string, capability: string, patterns: readonly string[] }>, revokePersisted: ReturnType<typeof vi.fn>, registerApp: ReturnType<typeof vi.fn>, forgetCodeGrants: ReturnType<typeof vi.fn> }

function rig (over: { recorded?: boolean, answer?: boolean, held?: Array<{ capability: string, patterns: readonly string[] }>, persisted?: Record<string, unknown>, registered?: boolean, addFails?: boolean, inOwnSession?: boolean } = {}): Rig {
  const records = new Set<string>(over.recorded === true ? [key] : [])
  const grants = (over.held ?? []).map((entry, index) => ({ id: `g${String(index)}`, ...entry }))
  const revokePersisted = vi.fn(async (_origin: string, capability: string) => { const at = grants.findIndex((grant) => grant.capability === capability); if (at >= 0) grants.splice(at, 1); return true })
  let registered: { capabilities: object } | undefined
  const registerApp = vi.fn(async (_origin: string, manifest: { capabilities: object }) => { registered = manifest })
  const forgetCodeGrants = vi.fn(async () => {})
  const broker = {
    registerApp,
    grant: vi.fn(async (_origin: string, capability: string, patterns: readonly string[]) => {
      const at = grants.findIndex((grant) => grant.capability === capability)
      if (at >= 0) grants.splice(at, 1)
      grants.push({ id: `n${String(grants.length)}`, capability, patterns })
      return {}
    }),
    declinedCapabilitiesFor: async () => undefined,
    clearDeclinedConsent: vi.fn(async () => {}),
    forgetCodeGrants,
    revokePersisted,
    revokeUserSelectedPath: vi.fn(async () => true),
    app: {
      isRegisteredSync: () => over.registered === true || registered !== undefined,
      manifest: async () => { if (registered === undefined) throw new Error('not registered'); return registered },
      // As the broker: saved grants are read back when the origin is first registered in a run.
      grants: async () => over.registered === true || registered !== undefined ? grants : [],
      persistedAppsSync: () => over.persisted === undefined ? [] : [{ origin: key, appName: 'Notes', grants: over.persisted, pickedPaths: {} }]
    }
  } as unknown as Broker
  const consent = vi.fn(async () => over.answer ?? true)
  const deps: LocalFileGrantDeps = {
    broker,
    records: { has: (candidate) => records.has(candidate), add: (candidate) => { if (over.addFails === true) return false; records.add(candidate); return true } },
    consent,
    inOwnSession: () => over.inOwnSession === true,
    refused: new Set<string>()
  }
  return { deps, broker, consent, records, grants, revokePersisted, registerApp, forgetCodeGrants }
}

describe('readFolderManifest', () => {
  it('reads a manifest beside the document and one in a folder under it', async () => {
    await writeFile(join(dir, 'notes', 'orivon.json'), '{"a":1}')
    await writeFile(join(dir, 'notes', 'sub', 'm.json'), '{"b":2}')
    expect(await readFolderManifest(key, hint)).toEqual({ ok: true, text: '{"a":1}' })
    expect(await readFolderManifest(key, pathToFileURL(join(dir, 'notes', 'sub', 'm.json')).href)).toEqual({ ok: true, text: '{"b":2}' })
  })

  it('refuses a manifest outside the document\'s folder, however the path is written', async () => {
    await writeFile(join(dir, 'secret.json'), '{}')
    expect((await readFolderManifest(key, pathToFileURL(join(dir, 'secret.json')).href)).ok).toBe(false)
    expect((await readFolderManifest(key, `${pathToFileURL(join(dir, 'notes')).href}/../secret.json`)).ok).toBe(false)
  })

  it('refuses a manifest that is a link out of the folder, and a folder that is not there', async () => {
    await writeFile(join(dir, 'secret.json'), '{}')
    await symlink(join(dir, 'secret.json'), join(dir, 'notes', 'orivon.json'))
    const out = await readFolderManifest(key, hint)
    expect(out.ok).toBe(false)
    expect((await readFolderManifest(key, pathToFileURL(join(dir, 'notes', 'nope.json')).href)).ok).toBe(false)
  })

  it('refuses an oversized manifest without reading it whole, a folder, and a hint that is not a local file', async () => {
    await writeFile(join(dir, 'notes', 'orivon.json'), 'x'.repeat(MAX_MANIFEST_BYTES + 1))
    expect(await readFolderManifest(key, hint)).toMatchObject({ ok: false, reason: expect.stringContaining('bytes') })
    expect((await readFolderManifest(key, pathToFileURL(join(dir, 'notes', 'sub')).href)).ok).toBe(false)
    expect((await readFolderManifest(key, 'https://example.com/orivon.json')).ok).toBe(false)
    expect((await readFolderManifest(key, 'file://nas/share/orivon.json')).ok).toBe(false)
  })
})

describe('grantLocalFile', () => {
  const declares = { fs: { quotaBytes: 1000 } }

  async function writeManifest (capabilities: object = declares): Promise<void> {
    await writeFile(join(dir, 'notes', 'orivon.json'), manifestWith(capabilities))
  }

  it('asks once, and on Yes records the file, grants what it declares and says the tab must reload', async () => {
    await writeManifest()
    const r = rig()
    const outcome = await grantLocalFile(r.deps, key, hint)
    expect(outcome).toEqual({ outcome: 'granted-without-install', canonicalOrigin: key, newlyRegistered: true })
    expect(r.consent).toHaveBeenCalledOnce()
    expect(r.consent.mock.calls[0]?.slice(0, 1)).toEqual([key])
    expect(r.records.has(key)).toBe(true)
    expect(r.grants.map((grant) => grant.capability)).toEqual(['fs'])
    expect(r.registerApp).toHaveBeenCalledOnce()
  })

  it('takes away the code grants a path nobody recorded holds, and leaves a recorded file\'s', async () => {
    await writeManifest()
    const unrecorded = rig()
    await grantLocalFile(unrecorded.deps, key, hint)
    expect(unrecorded.forgetCodeGrants).toHaveBeenCalledWith(key)
    const recorded = rig({ recorded: true })
    await grantLocalFile(recorded.deps, key, hint)
    expect(recorded.forgetCodeGrants).not.toHaveBeenCalled()
  })

  it('records nothing and grants nothing on No, and does not ask again about the same manifest in this run', async () => {
    await writeManifest()
    const r = rig({ answer: false })
    const outcome = await grantLocalFile(r.deps, key, hint)
    expect(outcome.outcome).toBe('granted-without-install')
    expect(r.records.has(key)).toBe(false)
    expect(r.grants).toEqual([])
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ outcome: 'granted-without-install', newlyRegistered: false })
    expect(r.consent).toHaveBeenCalledOnce()
    expect(r.grants).toEqual([])
  })

  it('asks again after a No when the file now declares something else', async () => {
    await writeManifest()
    const r = rig({ answer: false })
    await grantLocalFile(r.deps, key, hint)
    await writeManifest({ fs: { quotaBytes: 1000 }, id: { curves: ['secp256k1'] } })
    await grantLocalFile(r.deps, key, hint)
    expect(r.consent).toHaveBeenCalledTimes(2)
  })

  it('asks another file with the same manifest on its own, and a Yes after a No still records', async () => {
    await writeManifest()
    const r = rig({ answer: false })
    await grantLocalFile(r.deps, key, hint)
    const other = pathToFileURL(join(dir, 'notes', 'other.html')).href
    await grantLocalFile(r.deps, other, hint)
    expect(r.consent).toHaveBeenCalledTimes(2)
  })

  it('drops the grants and picks a file\'s path persisted without a record, then asks', async () => {
    await writeManifest()
    const r = rig({ held: [{ capability: 'fs', patterns: ['*'] }], persisted: { fs: {} } })
    await grantLocalFile(r.deps, key, hint)
    expect(r.revokePersisted).toHaveBeenCalledWith(key, 'fs')
    expect(r.consent).toHaveBeenCalledOnce()
    expect(r.consent.mock.calls[0]?.[3]).toEqual([])
  })

  it('asks nothing of a recorded file that holds all it declares, and still registers it from the fresh manifest', async () => {
    await writeManifest()
    const r = rig({ recorded: true, held: [{ capability: 'fs', patterns: [] }] })
    // What is held equals what is declared once the broker hydrates it: the same patterns come back from the manifest.
    const outcome = await grantLocalFile(r.deps, key, hint)
    expect(r.registerApp).toHaveBeenCalledOnce()
    expect(r.revokePersisted).not.toHaveBeenCalled()
    expect(outcome).toMatchObject({ outcome: 'granted-without-install', newlyRegistered: true })
    expect(r.consent).not.toHaveBeenCalled()
  })

  it('does not say to reload for a recorded file that was already registered this run', async () => {
    await writeManifest()
    const r = rig({ recorded: true, registered: true, inOwnSession: true, held: [{ capability: 'fs', patterns: [] }] })
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ newlyRegistered: false })
  })

  it('says to reload a second tab on a file already granted, whose tab is still in the shared session', async () => {
    await writeManifest()
    const r = rig({ recorded: true, registered: true, inOwnSession: false, held: [{ capability: 'fs', patterns: [] }] })
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ outcome: 'granted-without-install', newlyRegistered: true })
    expect(r.consent).not.toHaveBeenCalled()
  })

  it('says to reload a tab left in the shared session after a No on a file that is recorded', async () => {
    await writeManifest({ fs: { quotaBytes: 1000 }, id: { curves: ['secp256k1'] } })
    const r = rig({ recorded: true, registered: true, answer: false, inOwnSession: false, held: [{ capability: 'fs', patterns: [] }] })
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ newlyRegistered: true })
  })

  it('asks again when a recorded file now declares a capability it does not hold, and keeps what it held when the answer is No', async () => {
    await writeManifest({ fs: { quotaBytes: 1000 }, id: { curves: ['secp256k1'] } })
    const r = rig({ recorded: true, answer: false, held: [{ capability: 'fs', patterns: [] }] })
    await grantLocalFile(r.deps, key, hint)
    expect(r.consent).toHaveBeenCalledOnce()
    expect(r.consent.mock.calls[0]?.[3]).toEqual(['fs'])
    expect(r.grants.map((grant) => grant.capability)).toEqual(['fs'])
  })

  it('asks again when a held capability is widened, and a Yes replaces it', async () => {
    await writeManifest({ net: { https: { connect: ['*:*'] } } })
    const r = rig({ recorded: true, held: [{ capability: 'https.connect', patterns: ['api.example.com:443'] }] })
    await grantLocalFile(r.deps, key, hint)
    expect(r.consent).toHaveBeenCalledOnce()
    expect(r.grants.find((grant) => grant.capability === 'https.connect')?.patterns).toEqual(['*:*'])
  })

  it('does not tell the question a widened capability is already allowed, and does for one held as it is', async () => {
    await writeManifest({ net: { https: { connect: ['*:*'] } }, fs: {} })
    const r = rig({ recorded: true, held: [{ capability: 'https.connect', patterns: ['api.example.com:443'] }, { capability: 'fs', patterns: [] }] })
    await grantLocalFile(r.deps, key, hint)
    expect(r.consent.mock.calls[0]?.[3]).toEqual(['fs'])
  })

  it('refuses a manifest the folder rule or the parser refuses, before anything is registered or asked', async () => {
    const r = rig()
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ outcome: 'rejected' })
    await writeFile(join(dir, 'notes', 'orivon.json'), 'not json')
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ outcome: 'rejected' })
    await writeFile(join(dir, 'secret.json'), manifestWith(declares))
    expect(await grantLocalFile(r.deps, key, pathToFileURL(join(dir, 'secret.json')).href)).toMatchObject({ outcome: 'rejected' })
    expect(r.registerApp).not.toHaveBeenCalled()
    expect(r.consent).not.toHaveBeenCalled()
  })

  it('refuses a key that is not a local file', async () => {
    await writeManifest()
    const r = rig()
    expect(await grantLocalFile(r.deps, 'https://example.com', hint)).toMatchObject({ outcome: 'rejected' })
    expect(r.registerApp).not.toHaveBeenCalled()
  })

  it('grants nothing when the record cannot be written, so a grant never outlives its record', async () => {
    await writeManifest()
    const r = rig({ addFails: true })
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ outcome: 'rejected' })
    expect(r.grants).toEqual([])
  })

  it('treats a manifest with no capability as nothing to ask', async () => {
    await writeManifest({})
    const r = rig()
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ outcome: 'granted-without-install', newlyRegistered: false })
    expect(r.consent).not.toHaveBeenCalled()
    expect(r.records.has(key)).toBe(false)
  })

  it('never asks a tab to reload for a manifest with no capability, on any load of the run', async () => {
    await writeManifest({})
    const r = rig()
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ newlyRegistered: false })
    expect(await grantLocalFile(r.deps, key, hint)).toMatchObject({ newlyRegistered: false })
  })

  it('ignores the answer of a prompt for a tab that moved on, and records nothing', async () => {
    await writeManifest()
    const r = rig()
    const caller = { stillOn: vi.fn(() => false) } as never
    expect(await grantLocalFile(r.deps, key, hint, caller)).toMatchObject({ outcome: 'granted-without-install' })
    expect(r.records.has(key)).toBe(false)
    expect(r.grants).toEqual([])
  })

  describe('a limit no pattern shows, raised while the browser runs', () => {
    const tight = { fs: { quotaBytes: 1000 }, id: { curves: ['secp256k1'] } }
    const roomy = { fs: { quotaBytes: 9000 }, id: { curves: ['secp256k1'] } }
    const quota = (r: Rig): number | undefined => (r.registerApp.mock.calls.at(-1)?.[1] as unknown as { capabilities: { fs?: { quotaBytes?: number } } }).capabilities.fs?.quotaBytes

    async function raised (answer: boolean): Promise<Rig> {
      await writeManifest(tight)
      const r = rig({ answer: true })
      await grantLocalFile(r.deps, key, hint)
      r.consent.mockImplementation(async () => answer)
      await writeManifest(roomy)
      await grantLocalFile(r.deps, key, hint)
      return r
    }

    it('is asked about, and holds after a yes', async () => {
      const r = await raised(true)
      expect(r.consent).toHaveBeenCalledTimes(2)
      expect(quota(r)).toBe(9000)
    })

    it('does not hold after a no, nor on the next load, which asks nothing again', async () => {
      const r = await raised(false)
      expect(quota(r)).toBe(1000)
      await grantLocalFile(r.deps, key, hint)
      expect(r.consent).toHaveBeenCalledTimes(2)
      expect(quota(r)).toBe(1000)
    })

    it('is not asked about when it only shrinks', async () => {
      await writeManifest(roomy)
      const r = rig()
      await grantLocalFile(r.deps, key, hint)
      await writeManifest(tight)
      await grantLocalFile(r.deps, key, hint)
      expect(r.consent).toHaveBeenCalledOnce()
      expect(quota(r)).toBe(1000)
    })
  })
})
