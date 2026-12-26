import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { ORIGIN, TRADE, createRig, refusingNodes, scoreDeclaration, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ALICE, BOB, dnslink, ens, updatesRig } from './updates-rig.js'
import type { UpdatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); setProblemNoter(() => undefined) })

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const rowOf = (made: Rig, id: string) => made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)

/** A site with a score provider and a search engine, both added, then the site serving `next`. */
async function installedThenServing (next: Parameters<Rig['serve']>[0], over: Parameters<typeof updatesRig>[1] = {}): Promise<{ made: Rig, up: UpdatesRig }> {
  const made = start({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
  const up = updatesRig(made, over)
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  made.asked.length = 0
  made.serve(next)
  return { made, up }
}

describe('a new version of what a site offered', () => {
  it('asks once for the site, listing only what is new, and moves every integration on Update', async () => {
    const { made, up } = await installedThenServing({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] })
    const outcome = await up.updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'updated', ids: [`${ORIGIN}#score`, `${ORIGIN}#search`] })
    expect(made.asked).toHaveLength(1)
    const question = made.asked[0]
    expect(question?.title).toBe('Update Site search?')
    expect(question?.message).toBe(`Site search from ${ORIGIN} has a new version that asks for more.`)
    expect(question?.buttons).toEqual(['Keep the old version', 'Update'])
    expect(question?.choices?.map((choice) => choice.message)).toEqual(['Runs while the browser runs'])
  })

  it('records what was accepted: the new declaration and the new answer, beside the old', async () => {
    const { made } = await installedThenServing({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] })
    const up = updatesRig(made)
    await up.updates.check(ORIGIN)
    const record = made.integrations.grants.get(principalOf('search'))
    expect(record?.grants.map((grant) => `${grant.id}:${String(grant.on)}`)).toEqual(['search:true', 'background:true'])
    expect(rowOf(made, 'search')?.declaration).toMatchObject({ background: true })
    expect(record?.declarationHash).toBe(rowOf(made, 'search')?.declarationHash)
    expect(made.integrations.grants.get(principalOf('score'))?.declarationHash).toBe(rowOf(made, 'score')?.declarationHash)
  })

  it('stops the hosts of the site while it moves, and starts the background ones again after', async () => {
    const { made, up } = await installedThenServing({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] })
    await up.updates.check(ORIGIN)
    expect(up.sleep.mock.calls.map(([principal]) => principal).sort()).toEqual([principalOf('score'), principalOf('search')].sort())
    expect(up.end).not.toHaveBeenCalled()
    expect(up.relaunch).toHaveBeenCalled()
    expect(made.asked).toHaveLength(1)
  })

  it.each([['goes on', { outcome: 'updated' }], ['cannot be saved', { outcome: 'refused' }]])('holds the starts of what it moves from before the first stop until it %s, and starts the background hosts after', async (kind, expected) => {
    const held = new Set<string>()
    const seen: string[] = []
    const sleep = vi.fn(async (principal: string) => { seen.push(held.has(principal) ? 'held' : 'free') })
    const relaunch = vi.fn(async () => { seen.push(held.size === 0 ? 'relaunch' : 'relaunch while held') })
    const hold = (principal: string): (() => void) => { held.add(principal); return () => { held.delete(principal) } }
    const made = start({ site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
    const up = updatesRig(made, { extras: { hosts: { sleep, end: sleep, hold }, relaunch } })
    await up.runner.install({ hintedUrl: ORIGIN })
    made.serve({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] })
    seen.length = 0
    if (kind === 'cannot be saved') vi.spyOn(made.integrations, 'change').mockReturnValue({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await up.updates.check(ORIGIN)).toMatchObject(expected)
    expect(seen).toEqual(['held', 'held', 'relaunch'])
    expect(held.size).toBe(0)
  })

  it('asks nothing when the site declares what was accepted', async () => {
    const { made, up } = await installedThenServing({ version: '1.1.0' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.asked).toHaveLength(0)
  })

  it('shows what changed when a declaration differs and asks for no more, and moves it once the person says so', async () => {
    const { made, up } = await installedThenServing({ integrations: [scoreDeclaration({ name: 'Renamed score' }), searchDeclaration()] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(1)
    expect(JSON.stringify(made.asked)).toContain('Its name changes from Site score to Renamed score')
    expect(rowOf(made, 'score')?.declaration).toMatchObject({ name: 'Renamed score' })
  })

  it('leaves everything as it was on Keep the old version, and asks again only when the name moves again', async () => {
    const { made, up } = await installedThenServing({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] })
    made.script.press = 0
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(made.integrations.grants.get(principalOf('search'))?.grants).toHaveLength(1)
    expect(up.sleep).not.toHaveBeenCalled()
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(made.asked).toHaveLength(1)
    made.serve({ integrations: [scoreDeclaration({ name: 'Site score 1.2' }), searchDeclaration({ background: true })] })
    made.script.press = 1
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(2)
  })

  it('is not told Keep when the panel is closed: nothing changes and the next look asks again', async () => {
    const { made, up } = await installedThenServing({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] })
    const closed = updatesRig(made, { ask: async () => ({ response: 0, checkboxChecked: false }) })
    expect(await closed.updates.check(ORIGIN)).toEqual({ outcome: 'cancelled' })
    expect(closed.kept.has(ORIGIN, 'anything')).toBe(false)
    expect(made.integrations.grants.get(principalOf('search'))?.grants).toHaveLength(1)
    expect(up.sleep).not.toHaveBeenCalled()
  })

  it('asks again about an integration that is another type under the same id, under its own name', async () => {
    const { made, up } = await installedThenServing({ integrations: [{ ...searchDeclaration(), id: 'score', name: 'Now a search' }, searchDeclaration()] })
    const outcome = await up.updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'updated' })
    expect(made.asked[0]?.title).toBe('Update Now a search?')
    expect(made.asked[0]?.detail).toContain('Its type changes from Web3 Score to search')
    expect(up.end).toHaveBeenCalledWith(principalOf('score'))
    expect(rowOf(made, 'score')?.type).toBe('search')
    expect(made.integrations.grants.get(principalOf('score'))).toMatchObject({ type: 'search' })
  })

  it('never installs an id the site added: it is offered, not updated', async () => {
    const { made, up } = await installedThenServing({ integrations: [scoreDeclaration(), searchDeclaration(), { ...searchDeclaration(), id: 'second', name: 'Second' }] })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(rowOf(made, 'second')).toBeUndefined()
    expect(made.asked).toHaveLength(0)
  })

  it('never offers a version that fails an install check', async () => {
    const trade = tradeFile()
    const made = start({ site: { integrations: [standardDeclaration(trade)], files: { 'trade.json': trade } } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    const official = JSON.stringify({ ...JSON.parse(trade) as object, code: 'IPFS_0_1' })
    made.serve({ integrations: [standardDeclaration(official, { code: 'IPFS_0_1' })], files: { 'trade.json': official } })
    const outcome = await up.updates.check(ORIGIN)
    expect(outcome.outcome).toBe('refused')
    expect(made.asked).toHaveLength(0)
    expect(rowOf(made, 'trade')?.declaration).toMatchObject({ code: TRADE })
  })

  it('does not look at an origin that is never looked at', async () => {
    const { made, up } = await installedThenServing({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] }, { extras: { paused: () => true } })
    const reads = up.publisher.mock.calls.length
    const manifest = vi.spyOn(made.deps.loader, 'readManifest')
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'paused' })
    expect(up.publisher).toHaveBeenCalledTimes(reads)
    expect(manifest).not.toHaveBeenCalled()
    expect(made.asked).toHaveLength(0)
  })

  it('looks at each origin an integration was installed from', async () => {
    const { up } = await installedThenServing({})
    expect(up.updates.origins()).toEqual([ORIGIN])
  })
})

describe('a new version of a name resolver that serves another namespace', () => {
  const resolver = (...namespaces: string[]): Integration => ({ type: 'name-resolution', id: 'sol', name: 'Sol names', namespaces, entry: 'resolver.html' }) as Integration
  const files = { 'resolver.html': '<!doctype html><title>resolver</title>' }

  it('moves on Update and asks nothing after it: the namespace it added is served at once', async () => {
    const made = start({ site: { integrations: [resolver('.sol')], files } })
    const over = { skipRunnableGate: true, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) }
    expect(await updatesRig(made, over).runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [resolver('.sol', '.bonk')], files })
    expect(await updatesRig(made, over).updates.check(ORIGIN)).toEqual({ outcome: 'updated', ids: [`${ORIGIN}#sol`], bundleHash: expect.any(String) })
    expect(made.asked.map((question) => question.buttons)).toEqual([['Keep the old version', 'Update']])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.key)).toContain('.bonk')
  })
})

describe('a new version of the files', () => {
  const trade = tradeFile()
  const swap = tradeFile('SWAP_0_1')
  const swapDeclaration = standardDeclaration(swap, { id: 'swap', name: 'Swap', code: (JSON.parse(swap) as { code: string }).code, module: 'swap.json' })
  const site = { integrations: [standardDeclaration(trade)], files: { 'trade.json': trade } }
  const next = { version: '2.0.0', integrations: [standardDeclaration(trade), swapDeclaration], files: { 'trade.json': trade, 'swap.json': swap } }

  it('is asked first when a new integration needs files the installed ones run another version of', async () => {
    const made = start({ site })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const first = made.integrations.grants.get(principalOf('trade'))?.bundleHash
    expect(first).toBeDefined()
    made.asked.length = 0
    made.serve(next)
    const result = await up.runner.install({ hintedUrl: ORIGIN, ids: ['swap'] })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#swap`] })
    expect(made.asked.map((question) => question.title)).toEqual(['Update Trade?', 'Add Swap to your browser?'])
    expect(made.asked[0]?.message).toBe(`Trade from ${ORIGIN} has a new version.`)
    const moved = made.integrations.grants.get(principalOf('trade'))?.bundleHash
    expect(moved).not.toBe(first)
    expect(made.integrations.grants.get(principalOf('swap'))?.bundleHash).toBe(moved)
  })

  it('refuses the install as before when the old version is kept', async () => {
    const made = start({ site })
    const up = updatesRig(made)
    await up.runner.install({ hintedUrl: ORIGIN })
    const first = made.integrations.grants.get(principalOf('trade'))?.bundleHash
    made.serve(next)
    made.script.press = 0
    const result = await up.runner.install({ hintedUrl: ORIGIN, ids: ['swap'] })
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ code: 'other-bundle' }] })
    expect(made.integrations.grants.get(principalOf('trade'))?.bundleHash).toBe(first)
  })
})

describe('who publishes the site, when the add asks for the update first', () => {
  const trade = tradeFile()
  const swap = tradeFile('SWAP_0_1')
  const swapDeclaration = standardDeclaration(swap, { id: 'swap', name: 'Swap', code: (JSON.parse(swap) as { code: string }).code, module: 'swap.json' })

  it('moves nothing when the name changed hands before an add: it is stopped and the bundle stays', async () => {
    const made = start({ site: { integrations: [standardDeclaration(trade)], files: { 'trade.json': trade } } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    const first = made.integrations.grants.get(principalOf('trade'))?.bundleHash
    made.asked.length = 0
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(trade), swapDeclaration], files: { 'trade.json': trade, 'swap.json': swap } })
    up.publishes(ens(BOB))
    const result = await up.runner.install({ hintedUrl: ORIGIN, ids: ['swap'] })
    expect(result).toMatchObject({ outcome: 'refused' })
    expect(made.asked.map((question) => question.title)).not.toContain('Update Trade?')
    expect(made.integrations.grants.get(principalOf('trade'))?.stopped).toMatchObject({ reason: 'new-publisher' })
    expect(made.integrations.grants.get(principalOf('trade'))?.bundleHash).toBe(first)
  })

  it('reads a stopped integration as stopped even when the disk refuses the record', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes(ens(BOB))
    const put = vi.spyOn(made.integrations.grants, 'put').mockImplementation(() => { throw new Error('disk full') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    put.mockRestore()
    expect(up.sleep).toHaveBeenCalledWith(principalOf('search'))
    expect(made.integrations.grants.stopped().has(principalOf('search'))).toBe(true)
    expect(rowOf(made, 'search')?.state).toBe('off')
  })
})

describe('who publishes the site', () => {
  it('records the publisher it read when the integrations are added', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE, 'k51abc'))
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(made.integrations.grants.get(principalOf('search'))?.publisher).toEqual({ kind: 'owner', owner: ALICE, key: 'k51abc' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeUndefined()
  })

  it('stops an integration whose name changed hands, ends its host, and asks nothing else', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    made.asked.length = 0
    up.publishes(ens(BOB))
    made.serve({ integrations: [searchDeclaration({ background: true })] })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toMatchObject({ reason: 'new-publisher', seen: { kind: 'owner', owner: BOB } })
    expect(rowOf(made, 'search')?.state).toBe('off')
    expect(up.sleep).toHaveBeenCalledWith(principalOf('search'))
    expect(made.asked).toHaveLength(0)
    expect(made.integrations.grants.get(principalOf('search'))?.publisher).toEqual({ kind: 'owner', owner: ALICE })
  })

  it('writes no stop for an integration that was removed while the site was looked at', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes(ens(BOB))
    up.sleep.mockImplementationOnce(async () => {
      made.integrations.change((rows) => ({ ok: true, entries: rows.filter((row) => row.origin !== ORIGIN) }))
      made.integrations.grants.delete(principalOf('search'))
    })
    await up.updates.check(ORIGIN)
    expect(made.integrations.grants.get(principalOf('search'))).toBeUndefined()
  })

  it('adds the stop to the record as it is once the host has stopped', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes(ens(BOB))
    up.sleep.mockImplementationOnce(async () => {
      const record = made.integrations.grants.get(principalOf('search'))
      if (record !== undefined) made.integrations.grants.put({ ...record, grants: record.grants.map((grant) => ({ ...grant, on: false })) })
    })
    await up.updates.check(ORIGIN)
    const after = made.integrations.grants.get(principalOf('search'))
    expect(after?.stopped).toMatchObject({ reason: 'new-publisher' })
    expect(after?.grants.every((grant) => !grant.on)).toBe(true)
  })

  it('stops an integration whose name keeps its owner but names another key', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE, 'k51one'))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes(ens(ALICE, 'k51two'))
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
  })

  it('changes nothing when the publisher could not be proven', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes({ ok: false, reason: 'the node did not prove its answer' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeUndefined()
    expect(up.sleep).not.toHaveBeenCalled()
  })

  it('stops an integration that was added with no publisher recorded', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made, { publisher: false })
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(made.integrations.grants.get(principalOf('search'))?.publisher).toBeUndefined()
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped?.reason).toBe('not-recorded')
  })

  it('is stopped as soon as it is added when the publisher could not be proven then', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes({ ok: false, reason: 'no node answered' })
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped?.reason).toBe('not-recorded')
    expect(rowOf(made, 'search')?.state).toBe('off')
  })

  it('does not compare an address that cannot change hands, or one whose publisher cannot be read', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes({ ok: true, publisher: { kind: 'fixed' } })
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
  })

  it('runs again only after Review: a proven read is recorded and the stop is cleared', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes(ens(BOB))
    await up.updates.check(ORIGIN)
    made.asked.length = 0
    expect(await up.updates.review(`${ORIGIN}#search`)).toEqual({ outcome: 'accepted' })
    expect(made.asked[0]?.title).toBe('Accept the new publisher of Site search?')
    expect(made.asked[0]?.facts?.[0]).toMatch(/^Was: the account 0xa1a1/)
    expect(made.asked[0]?.facts?.[1]).toMatch(/^Now: the account 0xb2b2/)
    const record = made.integrations.grants.get(principalOf('search'))
    expect(record?.stopped).toBeUndefined()
    expect(record?.publisher).toEqual({ kind: 'owner', owner: BOB })
    expect(rowOf(made, 'search')?.state).toBe('on')
  })

  it('stays stopped when the person keeps it off, and when no proven read can be taken', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made, { publisher: false })
    await up.runner.install({ hintedUrl: ORIGIN })
    await up.updates.check(ORIGIN)
    up.publishes({ ok: false, reason: 'no node answered' })
    expect(await up.updates.review(`${ORIGIN}#search`)).toEqual({ outcome: 'unproven', reason: 'no node answered' })
    up.publishes(ens(BOB))
    made.script.press = 0
    expect(await up.updates.review(`${ORIGIN}#search`)).toEqual({ outcome: 'kept-off' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeDefined()
  })

  it('records nothing when the publisher changed again while the question was open', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const answer = made.deps.ask
    const up = updatesRig(made, {
      publisher: false,
      ask: async (caller, spec, signal) => {
        if (spec.title?.startsWith('Accept the new publisher') === true) up.publishes(ens(BOB))
        return await answer(caller, spec, signal)
      }
    })
    await up.runner.install({ hintedUrl: ORIGIN })
    await up.updates.check(ORIGIN)
    up.publishes(ens(ALICE))
    expect(await up.updates.review(`${ORIGIN}#search`)).toEqual({ outcome: 'changed' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeDefined()
  })

  it('knows no integration that is not stopped', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(await up.updates.review(`${ORIGIN}#search`)).toEqual({ outcome: 'unknown' })
  })
})

describe('who publishes a site that a DNS name leads to', () => {
  const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
  const OTHER = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'

  it('records the key its DNSLink named when the integrations are added', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(dnslink(KEY))
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(made.integrations.grants.get(principalOf('search'))?.publisher).toEqual({ kind: 'dnslink', key: KEY })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeUndefined()
  })

  it('looks at nothing while the key is the same, even when the content behind it moves', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(dnslink(KEY))
    await up.runner.install({ hintedUrl: ORIGIN })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeUndefined()
  })

  it('stops an integration whose DNSLink names another key, as it stops a name that changed hands, and asks nothing else', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(dnslink(KEY))
    await up.runner.install({ hintedUrl: ORIGIN })
    made.asked.length = 0
    up.publishes(dnslink(OTHER))
    made.serve({ integrations: [searchDeclaration({ background: true })] })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toMatchObject({ reason: 'new-publisher', seen: { kind: 'dnslink', key: OTHER } })
    expect(rowOf(made, 'search')?.state).toBe('off')
    expect(up.sleep).toHaveBeenCalledWith(principalOf('search'))
    expect(made.asked).toHaveLength(0)
  })

  it('stops an integration whose DNSLink began to name a key, or stopped naming one', async () => {
    const began = start({ site: { integrations: [searchDeclaration()] } })
    const beganUp = updatesRig(began)
    await beganUp.runner.install({ hintedUrl: ORIGIN })
    beganUp.publishes(dnslink(KEY))
    expect(await beganUp.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
    const ended = start({ site: { integrations: [searchDeclaration()] } })
    const endedUp = updatesRig(ended)
    endedUp.publishes(dnslink(KEY))
    await endedUp.runner.install({ hintedUrl: ORIGIN })
    endedUp.publishes({ ok: true, publisher: { kind: 'unobservable' } })
    expect(await endedUp.updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
  })

  it('changes nothing when DNS cannot be read at a later look', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(dnslink(KEY))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes({ ok: false, reason: 'no resolver answered' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeUndefined()
  })

  it('shows the person the key that was recorded and the one DNS names now, and never says either was proven', async () => {
    const made = start({ site: { integrations: [searchDeclaration()] } })
    const up = updatesRig(made)
    up.publishes(dnslink(KEY))
    await up.runner.install({ hintedUrl: ORIGIN })
    up.publishes(dnslink(OTHER))
    await up.updates.check(ORIGIN)
    made.asked.length = 0
    expect(await up.updates.review(`${ORIGIN}#search`)).toEqual({ outcome: 'accepted' })
    const question = made.asked[0]
    expect(question?.facts?.[0]).toMatch(/^Was: the key k51qzi5u…y834 that its DNS record names/)
    expect(question?.facts?.[0]).toContain('DNS does not prove')
    expect(question?.facts?.[1]).toContain('Now: the key k51qzi5u')
    expect(question?.facts?.[1]).toContain('DNS does not prove')
    expect(JSON.stringify(question)).not.toMatch(/proven|verified/i)
    expect(made.integrations.grants.get(principalOf('search'))?.publisher).toEqual({ kind: 'dnslink', key: OTHER })
  })
})

describe('a packet whose name leads to no site', () => {
  const paired = (name: string, origin: string): boolean => name === 'orivon.fixture' && origin === ORIGIN

  it.each([
    ['the name still reads as the account that published it', ens(ALICE)],
    ['no record of the name can be read', { ok: false, reason: 'the name has no record' } as const]
  ])('keeps the copy it was added with and notes nothing at any look, when %s', async (_words, read) => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const made = start({ site: { integrations: [searchDeclaration()], manifest: { id: 'orivon.fixture', name: 'Fixture' } }, paired })
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.packageNames.of(ORIGIN)?.name).toBe('orivon.fixture')
    const held = JSON.stringify([made.integrations.entries().filter((entry) => !entry.builtIn), made.integrations.grants.get(principalOf('search')), await made.bundles.pinnedHash(ORIGIN)])
    for (const key of Object.keys(made.routes)) delete made.routes[key]
    up.publishes(read)
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(JSON.stringify([made.integrations.entries().filter((entry) => !entry.builtIn), made.integrations.grants.get(principalOf('search')), await made.bundles.pinnedHash(ORIGIN)])).toBe(held)
    expect(made.integrations.grants.get(principalOf('search'))?.stopped).toBeUndefined()
    expect(up.sleep).not.toHaveBeenCalled()
    expect(noted).toEqual([])
  })
})
