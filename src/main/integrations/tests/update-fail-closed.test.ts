import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import { createIntegrationUpdates } from '../integration-updates.js'
import { createIntegrationsService } from '../integrations-service.js'
import { removeIntegration } from '../remove-integration.js'
import { createTurns } from '../turns.js'
import { createUpdateKept } from '../update-kept.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ALICE, BOB, ens, updatesRig } from './updates-rig.js'
import type { UpdatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const rowOf = (made: Rig, id: string) => made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)
const UNPROVEN: ReturnType<typeof ens> = { ok: false, reason: 'the node did not prove its answer' }
const UPDATE = 1

/** A site with a score provider and a search engine, added while its name was Alice's, then serving `next`. */
async function addedByAlice (next: Parameters<Rig['serve']>[0], over: Parameters<typeof updatesRig>[1] = {}): Promise<{ made: Rig, up: UpdatesRig }> {
  const made = start({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
  const up = updatesRig(made, over)
  up.publishes(ens(ALICE))
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  made.asked.length = 0
  made.script.press = UPDATE
  made.serve(next)
  return { made, up }
}

const WIDENED = { integrations: [scoreDeclaration(), searchDeclaration({ background: true })] }
const unmoved = (made: Rig): void => {
  expect(rowOf(made, 'search')?.declaration).not.toMatchObject({ background: true })
  expect(made.integrations.grants.get(principalOf('search'))?.grants).toHaveLength(1)
}

describe('an update when who publishes the site cannot be proven', () => {
  it('is not offered, and moves nothing, until a proven read comes back', async () => {
    const { made, up } = await addedByAlice(WIDENED)
    up.publishes(UNPROVEN)
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.asked).toHaveLength(0)
    expect(up.sleep).not.toHaveBeenCalled()
    unmoved(made)
    up.publishes(ens(ALICE))
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(1)
  })

  it('stops a name that changed hands even when it is read again unproven later, and pauses only while it is not read', async () => {
    const { made, up } = await addedByAlice(WIDENED)
    up.publishes(ens(BOB))
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    up.publishes(UNPROVEN)
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    expect(made.asked).toHaveLength(0)
  })

  it('moves nothing when the read stops being provable while the question is open, and says so', async () => {
    let flip = (): void => {}
    const made = start({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
    const up = updatesRig(made, { ask: async (caller, spec, signal) => { flip(); return await made.deps.ask(caller, spec, signal) } })
    up.publishes(ens(ALICE))
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.script.press = UPDATE
    made.serve(WIDENED)
    flip = () => { flip = () => {}; up.publishes(UNPROVEN) }
    const outcome = await up.updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'refused' })
    expect(made.asked.map((question) => question.title)).toEqual(['Update Site search?', 'Not updated'])
    expect(up.sleep).not.toHaveBeenCalled()
    unmoved(made)
  })

  it('is not asked first by an add that needs the new files', async () => {
    const trade = tradeFile()
    const swap = tradeFile('SWAP_0_1')
    const made = start({ site: { integrations: [standardDeclaration(trade)], files: { 'trade.json': trade } } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    const first = made.integrations.grants.get(principalOf('trade'))?.bundleHash
    made.asked.length = 0
    made.script.press = UPDATE
    const swapDeclaration = standardDeclaration(swap, { id: 'swap', name: 'Swap', code: (JSON.parse(swap) as { code: string }).code, module: 'swap.json' })
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(trade), swapDeclaration], files: { 'trade.json': trade, 'swap.json': swap } })
    up.publishes(UNPROVEN)
    const result = await up.runner.install({ hintedUrl: ORIGIN, ids: ['swap'] })
    expect(result).toMatchObject({ outcome: 'refused' })
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.words).join(' ') : '').toContain('could not be proven')
    expect(made.asked.map((question) => question.title)).not.toContain('Update Trade?')
    expect(made.integrations.grants.get(principalOf('trade'))?.bundleHash).toBe(first)
  })
})

describe('an update of a name whose pointers could not be proven', () => {
  const rootOf = (pointersVerified: boolean): ContentAddress => ({ identity: 'cid:bafyroot', type: 'ipfs', via: 'content', pointersVerified })

  function readAt (made: Rig, root: () => ContentAddress): void {
    const real = made.deps.loader.readManifest.bind(made.deps.loader)
    vi.spyOn(made.deps.loader, 'readManifest').mockImplementation(async (...args) => {
      const read = await real(...args)
      return read.kind === 'app' ? { ...read, content: root() } : read
    })
  }

  it('is not offered when the node that said where the name points did not prove it, and is once it does', async () => {
    const { made, up } = await addedByAlice(WIDENED)
    let root = rootOf(false)
    readAt(made, () => root)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(made.asked).toHaveLength(0)
    unmoved(made)
    root = rootOf(true)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
  })

  it('is not asked of a site whose address cannot change hands', async () => {
    const made = start({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes({ ok: true, publisher: { kind: 'fixed' } })
    await up.runner.install({ hintedUrl: ORIGIN })
    made.asked.length = 0
    made.script.press = UPDATE
    made.serve(WIDENED)
    readAt(made, () => rootOf(false))
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
  })
})

describe('an update of a site that no longer declares an integration', () => {
  const trade = tradeFile()
  const newer = `${trade} `

  async function installedWithTrade (): Promise<{ made: Rig, up: UpdatesRig, first: string | undefined }> {
    const made = start({ site: { integrations: [standardDeclaration(trade), searchDeclaration()], files: { 'trade.json': trade } } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.script.press = UPDATE
    return { made, up, first: made.integrations.grants.get(principalOf('trade'))?.bundleHash }
  }

  it('does not move an integration that runs from the files onto files nobody tested, or keep its badge', async () => {
    const { made, up, first } = await installedWithTrade()
    made.serve({ version: '2.0.0', integrations: [searchDeclaration({ background: true })], files: { 'trade.json': newer } })
    const outcome = await up.updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'refused' })
    expect(outcome.outcome === 'refused' ? outcome.words.join(' ') : '').toContain('Trade')
    expect(made.asked).toHaveLength(0)
    expect(made.integrations.grants.get(principalOf('trade'))?.bundleHash).toBe(first)
    expect(made.integrations.grants.get(principalOf('search'))?.bundleHash).toBe(first)
    unmoved(made)
  })

  it('moves the others once the person has removed it', async () => {
    const { made, up } = await installedWithTrade()
    made.serve({ version: '2.0.0', integrations: [searchDeclaration({ background: true })], files: { 'trade.json': newer } })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    expect(await removeIntegration({ integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, broker: made.broker, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const }, `${ORIGIN}#trade`)).toMatchObject({ ok: true })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
  })

  it('still updates the others when the one it dropped runs from no file', async () => {
    const made = start({ site: { integrations: [scoreDeclaration(), searchDeclaration(), { ...searchDeclaration(), id: 'gone', name: 'Gone' }] } })
    const up = updatesRig(made)
    await up.runner.install({ hintedUrl: ORIGIN })
    made.asked.length = 0
    made.script.press = UPDATE
    made.serve(WIDENED)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(rowOf(made, 'gone')).toBeDefined()
  })
})

describe('a private session', () => {
  async function peerOf (): Promise<{ made: Rig, up: UpdatesRig, session: ReturnType<typeof createIntegrationsService>, peer: ReturnType<typeof createIntegrationUpdates> }> {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.integrations.setPrivateWindows(`${ORIGIN}#search`, true)).toMatchObject({ ok: true })
    made.asked.length = 0
    const session = createIntegrationsService({ userData: made.userData, privateSession: true, log: () => {} })
    const peer = createIntegrationUpdates({
      ...made.deps,
      integrations: session,
      hosts: { sleep: up.sleep, end: up.end },
      relaunch: up.relaunch,
      publisher: up.publisher,
      kept: createUpdateKept({ userData: undefined, log: () => {} }),
      paused: () => false
    }, createTurns())
    return { made, up, session, peer }
  }

  it('stops an integration whose name changed hands after the window opened, in memory only', async () => {
    const { made, up, session, peer } = await peerOf()
    up.publishes(ens(BOB))
    expect(await peer.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    expect(session.grants.stopped().has(principalOf('search'))).toBe(true)
    expect(session.entries().find((entry) => entry.id === `${ORIGIN}#search`)?.state).toBe('off')
    expect(up.sleep).toHaveBeenCalledWith(principalOf('search'))
    const profile = createIntegrationsService({ userData: made.userData, privateSession: false, log: () => {} })
    expect(profile.grants.get(principalOf('search'))?.stopped).toBeUndefined()
  })

  it('still looks at nothing else: a new version is never offered there', async () => {
    const { made, up, peer } = await peerOf()
    made.serve({ integrations: [searchDeclaration({ background: true })] })
    expect(await peer.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.asked).toHaveLength(0)
    expect(up.sleep).not.toHaveBeenCalled()
  })
})
