import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { appRootDirectoryName } from '../../../loader/index.js'
import { createHostHandler } from '../../integration-host/host-handler.js'
import { ORIGIN, TRADE, createRig, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'
import type { UpdatesRig } from './updates-rig.js'

const rigs: Rig[] = []
const start = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => {
  vi.restoreAllMocks()
  for (const made of rigs.splice(0)) made.dispose()
})

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const trade = tradeFile()
const files = { 'trade.json': trade }
const site = { integrations: [standardDeclaration(trade), searchDeclaration()], files }
const next = { version: '2.0.0', integrations: [standardDeclaration(trade), searchDeclaration({ background: true })], files }

/** A site with a standard and a search engine, both added, then serving a version that asks for more. */
async function installedThenServing (): Promise<{ made: Rig, up: UpdatesRig, first: string }> {
  const made = start({ site })
  const up = updatesRig(made)
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  const first = made.integrations.grants.get(principalOf('trade'))?.bundleHash ?? ''
  expect(first).not.toBe('')
  made.asked.length = 0
  made.serve(next)
  return { made, up, first }
}

const namedBy = (made: Rig): (string | undefined)[] => made.integrations.grants.list().map((grant) => grant.bundleHash)

/** What a host of the integrations would be served: its handler is built over the store, for the hash the record names. */
async function hostServes (made: Rig, hash: string): Promise<{ readonly status: number, readonly body: string }> {
  const handler = await createHostHandler({ storage: made.bundles.bundleStorageFor(ORIGIN), bundleHash: hash }, ORIGIN)
  const response = await handler(new Request(`${ORIGIN}/index.html`))
  return { status: response.status, body: await response.text() }
}

describe('an update that fails after the new files are pinned', () => {
  it('leaves the old files pinned, every record naming them, and a host that starts', async () => {
    const { made, up, first } = await installedThenServing()
    vi.spyOn(made.integrations, 'change').mockReturnValue({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const outcome = await up.updates.check(ORIGIN)

    expect(outcome).toMatchObject({ outcome: 'refused', words: [expect.stringContaining('could not save the change')] })
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(namedBy(made)).toEqual([first, first])
    expect(await hostServes(made, first)).toMatchObject({ status: 200, body: expect.stringContaining('1.0.0') })
    expect(new TextDecoder().decode(await made.bundles.readFile(ORIGIN, 'trade.json'))).toBe(trade)
    expect(existsSync(join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN), 'kept'))).toBe(false)
  })

  it('stopped the hosts first and starts the ones that run in the background again', async () => {
    const { made, up } = await installedThenServing()
    vi.spyOn(made.integrations, 'change').mockReturnValue({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await up.updates.check(ORIGIN)

    expect(up.sleep.mock.calls.map(([principal]) => principal).sort()).toEqual([principalOf('search'), principalOf('trade')].sort())
    expect(up.relaunch).toHaveBeenCalled()
  })

  it('is the same when the disk refuses the records: nothing moved', async () => {
    const { made, up, first } = await installedThenServing()
    const before = made.integrations.grants.list()
    vi.spyOn(made.integrations.grants, 'putAll').mockImplementation(() => { throw new Error('disk full') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(made.integrations.grants.list()).toEqual(before)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(await hostServes(made, first)).toMatchObject({ status: 200 })
  })

  it('puts the records back as well when a step after they switched throws', async () => {
    const { made, up, first } = await installedThenServing()
    const before = made.integrations.grants.list()
    vi.spyOn(made.use, 'grantPrincipal').mockImplementation(() => { throw new Error('ledger refused') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(made.integrations.grants.list()).toEqual(before)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(first)
    expect(await hostServes(made, first)).toMatchObject({ status: 200, body: expect.stringContaining('1.0.0') })
  })

  it('is asked about again at the next look, and then goes through', async () => {
    const { made, up, first } = await installedThenServing()
    const change = vi.spyOn(made.integrations, 'change').mockReturnValueOnce({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    made.asked.length = 0

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(change).toHaveBeenCalledTimes(2)
    const moved = made.integrations.grants.get(principalOf('trade'))?.bundleHash
    expect(moved).toBeDefined()
    expect(moved).not.toBe(first)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(moved)
  })
})

describe('an update that completes', () => {
  it('moves the pin and the records together and leaves no earlier files behind', async () => {
    const { made, up, first } = await installedThenServing()

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })

    const moved = made.integrations.grants.get(principalOf('trade'))?.bundleHash ?? ''
    expect(moved).not.toBe(first)
    expect(namedBy(made)).toEqual([moved, moved])
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(moved)
    expect(await hostServes(made, moved)).toMatchObject({ status: 200, body: expect.stringContaining('2.0.0') })
    expect(existsSync(join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN), 'kept'))).toBe(false)
    expect(up.relaunch).toHaveBeenCalled()
  })
})

describe('an update that does not complete leaves the code grants and the standards as they were', () => {
  it('keeps the uses an integration held when the registry change fails', async () => {
    const { made, up } = await installedThenServing()
    const principal = principalOf('search') as Parameters<typeof made.ledger.granted>[0]
    made.ledger.grant(principal, TRADE, ['read'], { duration: 'remembered', askedAtInstall: true })
    const held = made.ledger.granted(principal)
    expect(held.length).toBeGreaterThan(0)
    vi.spyOn(made.integrations, 'change').mockReturnValue({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(made.ledger.granted(principal)).toEqual(held)
  })

  it('puts the uses its record lists back when the code grants cannot be written after the rows changed', async () => {
    const uses = [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }]
    const made = start({ site: { integrations: [standardDeclaration(trade), searchDeclaration({ uses })], files } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    const first = made.integrations.grants.get(principalOf('trade'))?.bundleHash ?? ''
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(trade), searchDeclaration({ background: true, uses })], files })
    const principal = principalOf('search') as Parameters<typeof made.ledger.granted>[0]
    const listed = made.integrations.grants.get(principal)?.uses ?? []
    expect(listed.length).toBeGreaterThan(0)
    const held = made.ledger.granted(principal).map((grant) => grant.code)
    expect(held.length).toBeGreaterThan(0)
    const rows = made.integrations.entries()
    vi.spyOn(made.use, 'grantPrincipal').mockImplementationOnce(() => { throw new Error('ledger refused') })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(made.integrations.entries()).toEqual(rows)
    expect(namedBy(made)).toEqual([first, first])
    expect(made.ledger.granted(principal).map((grant) => grant.code)).toEqual(held)
  })

  it('keeps the standard the registry held when the update that redefines it fails', async () => {
    const { made, up } = await installedThenServing()
    const old = made.registry.view.lookup(TRADE)
    expect(old).not.toBeNull()
    const changed = JSON.parse(trade) as { groups: { read: { words: string } } }
    changed.groups.read.words = 'Read something else entirely'
    const file = JSON.stringify(changed)
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(file), searchDeclaration()], files: { 'trade.json': file } })
    vi.spyOn(made.integrations, 'change').mockReturnValue({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })

    expect(made.registry.view.lookup(TRADE)).toEqual(old)
  })

  it('does not clear the grants of a redefined code before the change is saved', async () => {
    const { made, up } = await installedThenServing()
    const principal = principalOf('search') as Parameters<typeof made.ledger.granted>[0]
    made.ledger.grant(principal, TRADE, ['read'], { duration: 'remembered', askedAtInstall: true })
    const changed = JSON.parse(trade) as { groups: { read: { words: string } } }
    changed.groups.read.words = 'Read something else entirely'
    const file = JSON.stringify(changed)
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(file), searchDeclaration()], files: { 'trade.json': file } })
    vi.spyOn(made.integrations, 'change').mockReturnValue({ ok: false, reason: 'not-saved' })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await up.updates.check(ORIGIN)

    expect(made.ledger.has(principal, TRADE, 'read')).toBe(true)
  })
})
