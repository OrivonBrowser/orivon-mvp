import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { PinRecord } from '../../../broker/policy/pin.js'
import type { LibraryRef } from '../../../integrations/library-ref.js'
import { removeIntegration } from '../remove-integration.js'
import { buildInstallPlan } from '../install-plan.js'
import type { InstallPlan } from '../install-plan.js'
import { ORIGIN, createRig, scoreDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { manifestRead, planDeps } from './plan-support.js'
import { installed, nodeDeclaration } from './support.js'

const WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
const HASH = createHash('sha256').update(WASM).digest('hex')
const library = (over: Record<string, unknown> = {}): Integration =>
  ({ type: 'library', id: 'add', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: HASH, ...over }) as Integration
const KEPT = {} as PinRecord

async function planOf (integrations: readonly Integration[], over: { kept?: boolean, entries?: ReturnType<typeof installed>[], ids?: readonly string[] } = {}): Promise<InstallPlan> {
  const spy = planDeps(manifestRead(integrations), {
    ...(over.kept === true ? { loader: { readManifest: async () => manifestRead(integrations), pinFor: async () => KEPT } } : {}),
    ...(over.entries === undefined ? {} : { integrations: { entries: () => over.entries!.map((entry) => ({ ...entry, id: `${entry.origin}#${entry.declaration.id}`, name: entry.declaration.name, type: entry.declaration.type, state: 'on', order: 0, principal: null }) as never), privateSession: false, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => 1024, roomForRecords: () => 1024, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: () => undefined } })
  })
  const result = await buildInstallPlan(spy.deps, { hintedUrl: ORIGIN, ids: over.ids })
  if (!result.ok) throw new Error(result.refusal.words)
  return result.plan
}

describe('the plan of a library', () => {
  it('asks nothing: no grant, no use, the module as its only file', async () => {
    const [item] = (await planOf([library()], { kept: true })).items
    expect(item?.refusals).toEqual([])
    expect(item?.asksNothing).toBe(true)
    expect(item?.grants).toEqual([])
    expect(item?.uses).toEqual([])
    expect(item?.files).toEqual(['lib/add.wasm'])
    expect(item?.entries.map((entry) => entry.key)).toEqual(['library'])
  })

  it('leaves every other type asking', async () => {
    const plan = await planOf([scoreDeclaration(), library()], { kept: true })
    expect(plan.items.map((item) => item.asksNothing)).toEqual([false, true])
  })

  it('is refused from a site the person does not keep offline and has added nothing from', async () => {
    const [item] = (await planOf([library()])).items
    expect(item?.refusals.map((refusal) => refusal.code)).toEqual(['library-source'])
  })

  const refusalsOfLibrary = async (declarations: readonly Integration[], over: Parameters<typeof planOf>[1] = {}): Promise<string[]> =>
    (await planOf(declarations, over)).items.find((item) => item.declaration.type === 'library')?.refusals.map((refusal) => refusal.code) ?? []

  it('is not refused when the site is kept offline', async () => {
    expect(await refusalsOfLibrary([library()], { kept: true })).not.toContain('library-source')
  })

  it('is not refused when an integration of the site is added in the same step', async () => {
    expect(await refusalsOfLibrary([library(), nodeDeclaration('n', ['BTC_NET_0_1'])])).not.toContain('library-source')
  })

  it('is not refused when an integration of the site is added already', async () => {
    expect(await refusalsOfLibrary([library()], { entries: [installed(scoreDeclaration(), 'web3-score')] })).not.toContain('library-source')
  })
})

describe('adding a library', () => {
  const rigs: Rig[] = []
  afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
  const keep = vi.fn(async (_ref: LibraryRef, _origin: string, _source: { byteLength: number, chunks: AsyncIterable<Uint8Array> }) => ({ ok: true as const, stored: true }))
  const rig = (integrations: readonly Integration[], files: Record<string, string | Uint8Array> = { 'lib/add.wasm': WASM }): Rig => {
    const made = createRig({ site: { integrations, files }, libraries: { keep } })
    rigs.push(made)
    return made
  }
  const bytesOf = async (call: number): Promise<Uint8Array> => {
    const source = keep.mock.calls[call]?.[2]
    const parts: Uint8Array[] = []
    for await (const part of source?.chunks ?? []) parts.push(part)
    return Buffer.concat(parts)
  }

  it('adds it with the integration beside it, asks only about that integration, and keeps the module among the shared copies', async () => {
    keep.mockClear()
    const made = rig([scoreDeclaration(), library()])
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('installed')
    expect(made.asked).toHaveLength(1)
    expect(JSON.stringify(made.asked[0])).not.toContain('Shared adder')
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.type).sort()).toEqual(['library', 'web3-score'])
    expect(made.integrations.grants.get(`integration:${ORIGIN}#add`)).toMatchObject({ type: 'library', grants: [], uses: [] })
    expect(keep).toHaveBeenCalledTimes(1)
    expect(keep.mock.calls[0]?.[0]).toEqual({ id: 'lib.add', version: '1.0.0', sha256: HASH })
    expect(keep.mock.calls[0]?.[1]).toBe(ORIGIN)
    expect(await bytesOf(0)).toEqual(Buffer.from(WASM))
  })

  it('still adds it when the store will not keep the copy, and says why in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const refusing = vi.fn(async (_ref: LibraryRef, _origin: string, _source: { byteLength: number, chunks: AsyncIterable<Uint8Array> }) => ({ ok: false as const, reason: 'blocked' as const }))
      const made = createRig({ site: { integrations: [scoreDeclaration(), library()], files: { 'lib/add.wasm': WASM } }, libraries: { keep: refusing } })
      rigs.push(made)
      expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
      expect(refusing).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith('[libraries] lib.add@1.0.0 was not kept: blocked')
    } finally {
      warn.mockRestore()
    }
  })

  it('adds it with no question at all once the site has an integration added, and pins no bundle for it', async () => {
    keep.mockClear()
    const made = rig([scoreDeclaration(), library()])
    await made.runner.install({ hintedUrl: ORIGIN, ids: ['score'] })
    expect(made.asked).toHaveLength(1)
    const result = await made.runner.install({ hintedUrl: ORIGIN, ids: ['add'] })
    expect(result).toEqual({ outcome: 'installed', ids: [`${ORIGIN}#add`], bundleHash: undefined })
    expect(made.asked).toHaveLength(1)
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('goes with the last other integration of its site when that one is removed, and the site\'s files are released', async () => {
    const made = rig([scoreDeclaration(), library()])
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const deps = { integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, broker: made.broker, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const }
    const score = made.integrations.entries().find((entry) => !entry.builtIn && entry.type === 'web3-score')
    expect(await removeIntegration(deps, score?.id ?? '')).toEqual({ ok: true, bundleReleased: true })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('refuses a module that is not the file its declaration names, and writes nothing', async () => {
    const made = rig([scoreDeclaration(), library({ hash: 'ab'.repeat(32) })])
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' && result.refusals.map((refusal) => refusal.code)).toEqual(['module-hash'])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('refuses a file that is not WebAssembly even when it is the declared one', async () => {
    const notWasm = new TextEncoder().encode('console.log(1)')
    const made = rig([scoreDeclaration(), library({ hash: createHash('sha256').update(notWasm).digest('hex') })], { 'lib/add.wasm': notWasm })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' && result.refusals.map((refusal) => refusal.code)).toEqual(['glue-refused'])
  })

  it('refuses a library from a site that is not kept and has nothing added', async () => {
    const made = rig([library()])
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' && result.refusals.map((refusal) => refusal.code)).toEqual(['library-source'])
    expect(made.asked).toHaveLength(0)
  })
})
