// An update of an Account whose declaration is the one accepted and whose files moved: a page declares no hash of its code, so the new code that holds the person's keys
// is asked about in the one row a changed declaration is, by the update check, by a reload and by an add that needs the new files; refusing keeps the copy whole; the
// apply pins only the files that were asked about. A type that holds no keys, and an Account whose files did not move, apply as they did.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { buildInstallPlan } from '../install-plan.js'
import { createKeyFiles } from '../key-files.js'
import type { NodeHosting, StartedNode } from '../node-hosting.js'
import { applyUpdate } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const signer: Integration = { type: 'account', id: 'ledger', name: 'Ledger', entry: 'account.html', descriptors: [descriptor] }
const node: Integration = { type: 'network-node', id: 'node', name: 'Site node', entry: 'node.html', codes: ['BTC_NET_0_1'] } as Integration
const principalOf = (id: string): Principal => integrationPrincipal(ORIGIN, id) ?? ''
const page = (file: string, words: string): Record<string, string> => ({ [file]: `<!doctype html><title>${words}</title>` })
const YES = 1
const KEEP = 0

/** The site with one page integration added, then serving the same declaration and the same files. */
async function installed (declaration: Integration, file: string) {
  const made = start({ site: { integrations: [declaration], files: page(file, 'one') } })
  const nodes: NodeHosting = {
    start: async (request): Promise<StartedNode> => ({ ok: true, invokeFor: (code) => conformanceStandIn(made.registry.view)(request.declaration, code) as ConformanceInvoke, end: async () => {} })
  }
  const up = updatesRig(made, { nodes, skipRunnableGate: true })
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  made.asked.length = 0
  return { made, up, nodes }
}

const bundleOf = (made: Rig, id: string): string | undefined => made.integrations.grants.get(principalOf(id))?.bundleHash
const words = (made: Rig): string => JSON.stringify(made.asked)

describe('an Account whose files moved and whose declaration did not', () => {
  it('asks in one row, and moves the files and the record on Update', async () => {
    const { made, up } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    made.serve({ version: '1.0.1', files: page('account.html', 'two') })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated', ids: [`${ORIGIN}#ledger`] })
    expect(made.asked).toHaveLength(1)
    expect(made.asked[0]?.title).toBe('Update Ledger?')
    expect(words(made)).toContain('Replaces the code that holds your keys')
    const moved = await made.bundles.pinnedHash(ORIGIN)
    expect(moved).not.toBe(first)
    expect(bundleOf(made, 'ledger')).toBe(moved)
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, 'account.html'))).toContain('two')
    expect(up.sleep).toHaveBeenCalledWith(principalOf('ledger'))
  })

  it('keeps the installed copy whole on Keep the old version, and does not ask again for the same files', async () => {
    const { made, up } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    const record = made.integrations.grants.get(principalOf('ledger'))
    made.serve({ version: '1.0.1', files: page('account.html', 'two') })
    made.script.press = KEEP
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(made.asked).toHaveLength(1)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(made.integrations.grants.get(principalOf('ledger'))).toEqual(record)
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#ledger`)?.declaration).toEqual(signer)
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, 'account.html'))).toContain('one')
    expect(up.sleep).not.toHaveBeenCalled()
  })

  it('asks nothing while the files are the ones accepted, for the check and for a reload', async () => {
    const { made, up } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    made.serve({})
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'none' })
    expect(made.asked).toHaveLength(0)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
  })

  it('asks a reload too, and moves nothing when the question is refused', async () => {
    const { made, up } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    made.serve({ version: '1.0.1', files: page('account.html', 'two') })
    made.script.press = KEEP
    expect(await up.updates.reload(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(made.asked).toHaveLength(1)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    made.script.press = YES
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(2)
    expect(await made.bundles.pinnedHash(ORIGIN)).not.toBe(first)
  })

  it('is asked about before an add that needs the new files, and the add goes on only after the answer', async () => {
    const { made, up } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    made.serve({ version: '1.0.1', integrations: [signer, node], files: { ...page('account.html', 'two'), ...page('node.html', 'node') } })
    made.script.press = KEEP
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'refused', refusals: [{ code: 'other-bundle' }] })
    expect(words(made)).toContain('Replaces the code that holds your keys')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(made.integrations.entries().some((entry) => entry.id === `${ORIGIN}#node`)).toBe(false)
  })

  it('does not look at a version whose files cannot be fetched: the check moves nothing and a reload says why', async () => {
    const { made, up } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    made.serve({ version: '1.0.1', files: page('account.html', 'two') })
    made.routes[`${ORIGIN}/account.html`] = { status: 404, body: new Uint8Array() }
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'refused', refusals: [{ code: 'bundle-unavailable' }] })
    expect(made.asked).toHaveLength(0)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
  })

  it('pins only the files that were asked about: files that moved again before the apply are refused', async () => {
    const { made, nodes } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    const deps = { ...made.deps, skipRunnableGate: true, nodes }
    made.serve({ version: '1.0.1', files: page('account.html', 'two') })
    const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
    if (!planned.ok) throw new Error(planned.refusal.words)
    const held = installedOf(made.integrations.entries(), ORIGIN)
    const read = await createKeyFiles(deps).read(held, planned.plan)
    if (!read.ok) throw new Error(read.refusal.words)
    const update = planUpdate(deps, held, planned.plan, undefined, read.files)
    expect(update.asks).toBe(true)
    made.serve({ files: page('account.html', 'three') })
    const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
    const relaunch = vi.fn(async () => {})
    const applied = await applyUpdate({ ...deps, hosts, relaunch }, update, new Map(), ORIGIN)
    expect(applied).toMatchObject({ ok: false, refusal: { code: 'files-changed' } })
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(bundleOf(made, 'ledger')).toBe(first)
    expect(hosts.sleep).not.toHaveBeenCalled()
  })
})

describe('an Account whose record holds no root of files, or whose declaration moved with its files', () => {
  it('asks when its record holds no root of files, though the files are the ones pinned', async () => {
    const { made, up } = await installed(signer, 'account.html')
    const record = made.integrations.grants.get(principalOf('ledger'))
    if (record === undefined) throw new Error('the account has no record')
    const { bundleHash: _recorded, ...unpinned } = record
    made.integrations.grants.putAll([unpinned])
    made.serve({ version: '1.0.1', files: page('account.html', 'one') })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(1)
    expect(made.asked[0]?.title).toBe('Update Ledger?')
  })

  it('pins a changed declaration to the files the person is asked about: files that moved again before the apply are refused', async () => {
    const { made, nodes } = await installed(signer, 'account.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    const deps = { ...made.deps, skipRunnableGate: true, nodes }
    made.serve({ version: '1.0.1', integrations: [{ ...signer, name: 'Ledger Live' }], files: page('account.html', 'two') })
    const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
    if (!planned.ok) throw new Error(planned.refusal.words)
    const held = installedOf(made.integrations.entries(), ORIGIN)
    const read = await createKeyFiles(deps).read(held, planned.plan)
    if (!read.ok) throw new Error(read.refusal.words)
    const update = planUpdate(deps, held, planned.plan, undefined, read.files)
    expect(update.asks).toBe(true)
    expect(update.files).toBeDefined()
    made.serve({ files: page('account.html', 'three') })
    const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
    const relaunch = vi.fn(async () => {})
    const applied = await applyUpdate({ ...deps, hosts, relaunch }, update, new Map(), ORIGIN)
    expect(applied).toMatchObject({ ok: false, refusal: { code: 'files-changed' } })
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(hosts.sleep).not.toHaveBeenCalled()
  })

  it('names a different version for a changed declaration when only its files moved, so a question about the earlier files is asked again', async () => {
    const { made, nodes } = await installed(signer, 'account.html')
    const deps = { ...made.deps, skipRunnableGate: true, nodes }
    const keyOf = async (words: string): Promise<string> => {
      made.serve({ version: '1.0.1', integrations: [{ ...signer, name: 'Ledger Live' }], files: page('account.html', words) })
      const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
      if (!planned.ok) throw new Error(planned.refusal.words)
      const held = installedOf(made.integrations.entries(), ORIGIN)
      const read = await createKeyFiles(deps).read(held, planned.plan)
      if (!read.ok) throw new Error(read.refusal.words)
      return planUpdate(deps, held, planned.plan, undefined, read.files).offeredKey
    }
    expect(await keyOf('two')).not.toBe(await keyOf('three'))
  })
})

describe('an integration that holds no keys, whose files moved and whose declaration did not', () => {
  it('is not asked about: the check moves it, and a reload then finds nothing to move', async () => {
    const { made, up } = await installed(node, 'node.html')
    const first = await made.bundles.pinnedHash(ORIGIN)
    made.serve({ version: '1.0.1', files: page('node.html', 'two') })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated', ids: [`${ORIGIN}#node`] })
    expect(made.asked).toHaveLength(0)
    expect(await made.bundles.pinnedHash(ORIGIN)).not.toBe(first)
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'none' })
  })
})
