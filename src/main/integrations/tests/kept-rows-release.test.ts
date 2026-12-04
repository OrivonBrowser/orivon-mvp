import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { keptRecordsStep, releasedStep } from '../../web3site-data/delete-site-data.js'
import { deleteSiteData } from '../../web3site-data/delete-site-data.js'
import { createIntegrationInstall } from '../integration-install.js'
import type { IntegrationInstall } from '../integration-install.js'
import { setAsideKept } from '../kept-set-aside.js'
import type { KeptSetAsideDeps } from '../kept-set-aside.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { profile } from './support.js'

// A site whose last trace in the browser is a row of installed.json this build cannot read, beside a library it added and the files it ran from: what leaves the browser
// with the row once the person sets it aside, and what the release still owes if it is cut short.
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
const library = { type: 'library', id: 'add', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: createHash('sha256').update(WASM).digest('hex') } as unknown as Integration
const file = tradeFile()
const site = { integrations: [standardDeclaration(file), library], files: { 'trade.json': file, 'lib/add.wasm': WASM } }
const KEPT = `integration:${ORIGIN}#kept`
const installedPath = (userData: string): string => join(userData, 'integrations', 'installed.json')
const copiesOf = (userData: string): string[] => readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('installed.set-aside-'))

const open = (userData: string): Rig => {
  const made = createRig({ userData, site, libraries: { keep: vi.fn(async () => ({ ok: true as const, stored: true })) } })
  rigs.push(made)
  return made
}

const installOf = (made: Rig, userData: string, over: Partial<Parameters<typeof createIntegrationInstall>[0]> = {}): IntegrationInstall =>
  createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, owed: createReleasesOwed({ userData, log: () => {} }), ...over })

/** A profile whose site keeps a library and its pinned files, and a row of installed.json that a newer build wrote. Returns it as a restarted build finds it. */
async function leftover (): Promise<{ userData: string, made: Rig, before: string }> {
  const userData = profile()
  const first = open(userData)
  expect((await first.runner.install({ hintedUrl: ORIGIN, ids: ['trade', 'add'] })).outcome).toBe('installed')
  expect(first.integrations.uninstall(`${ORIGIN}#trade`).ok).toBe(true)
  const list = JSON.parse(readFileSync(installedPath(userData), 'utf8')) as { entries: unknown[] }
  list.entries.push({ id: `${ORIGIN}#kept`, origin: ORIGIN, type: 'teleport' })
  writeFileSync(installedPath(userData), JSON.stringify(list))
  return { userData, made: open(userData), before: readFileSync(installedPath(userData), 'utf8') }
}

function depsOf (made: Rig, install: IntegrationInstall, seen: string[] = []): KeptSetAsideDeps {
  return {
    integrations: () => made.integrations,
    forgetGrants: (principal) => { seen.push(`grants ${principal}`) },
    forgetHeld: async () => {},
    dropAccountUse: (principal) => { seen.push(`account ${principal}`) },
    forgetChoice: (principal) => { seen.push(`choice ${principal}`) },
    principalsOf: () => [],
    owe: (origin) => install.oweBeforeSetAside(origin),
    release: async (origin) => await install.releaseIfLast(origin)
  }
}

describe('a site held only by a kept row of installed.json, once the row is set aside', () => {
  it('has its library and its files released and the grants of the row forgotten, after a copy of the file that holds the row', async () => {
    const { userData, made, before } = await leftover()
    const install = installOf(made, userData)
    expect(await install.releaseIfLast(ORIGIN)).toBe('stays')
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
    const seen: string[] = []
    const done = await setAsideKept(depsOf(made, install, seen), ORIGIN, { release: true })
    expect(done).toMatchObject({ ok: true, records: 1, release: 'released' })
    expect(seen).toEqual([`grants ${KEPT}`, `account ${KEPT}`, `choice ${KEPT}`])
    const copies = copiesOf(userData)
    expect(copies).toHaveLength(1)
    expect(readFileSync(join(userData, 'integrations', copies[0] ?? ''), 'utf8')).toBe(before)
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(made.integrations.grants.list()).toEqual([])
    expect(readFileSync(installedPath(userData), 'utf8')).toBe('{"version":1,"entries":[]}')
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([])
  })

  it('is written down as owed its release before the file is written, and taken off again when nothing was set aside', async () => {
    const { userData, made } = await leftover()
    const install = installOf(made, userData)
    const owedNow = (): readonly string[] => createReleasesOwed({ userData, log: () => {} }).list()
    const during: Array<readonly string[]> = []
    const watching = depsOf(made, install)
    const refusing = { ...watching, forgetGrants: () => { during.push(owedNow()); throw new Error('the disk refused') } }
    expect(await setAsideKept(refusing, ORIGIN, { release: false })).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(during).toEqual([[ORIGIN]])
    expect(owedNow()).toEqual([])
    expect(copiesOf(userData)).toEqual([])
    const seen: Array<readonly string[]> = []
    expect(await setAsideKept({ ...watching, forgetGrants: () => { seen.push(owedNow()) } }, ORIGIN, { release: false })).toMatchObject({ ok: true })
    expect(seen).toEqual([[ORIGIN]])
    expect(owedNow()).toEqual([ORIGIN])
  })
})

describe('a Delete of the site with the kept row ticked', () => {
  const stepsOf = (made: Rig, install: IntegrationInstall, ticked: boolean) => ({
    refusals: [],
    steps: [
      keptRecordsStep(ticked, async (origin) => await setAsideKept(depsOf(made, install), origin, { release: false })),
      releasedStep(async (origin) => await install.releaseIfLast(origin))
    ]
  })

  it('leaves nothing of the site, and the release it owed survives a restart when it was cut short', async () => {
    const { userData, made } = await leftover()
    const release = vi.fn(async (origin: string) => { if (release.mock.calls.length === 1) throw new Error('EBUSY'); await made.bundles.release(origin) })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const install = installOf(made, userData, { bundles: { ...made.bundles, release } })
    const report = await deleteSiteData(stepsOf(made, install, true), ORIGIN)
    expect(report.ok).toBe(false)
    expect(copiesOf(userData)).toHaveLength(1)
    expect(readFileSync(installedPath(userData), 'utf8')).not.toContain('kept')
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([ORIGIN])

    const restarted = open(userData)
    expect(await installOf(restarted, userData).releaseLeftovers()).toEqual([ORIGIN])
    expect(restarted.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(await restarted.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([])
  })

  it('finds the debt of a Delete that was cut short between the set-aside and the release, with no second Delete', async () => {
    const { userData, made } = await leftover()
    const install = installOf(made, userData)
    expect(await setAsideKept(depsOf(made, install), ORIGIN, { release: false })).toMatchObject({ ok: true })
    const restarted = open(userData)
    expect(await installOf(restarted, userData).releaseLeftovers()).toEqual([ORIGIN])
    expect(await restarted.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(restarted.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('leaves the row, the library and the files alone when the person unticked the row, and owes nothing', async () => {
    const { userData, made, before } = await leftover()
    const install = installOf(made, userData)
    expect(await deleteSiteData(stepsOf(made, install, false), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(readFileSync(installedPath(userData), 'utf8')).toBe(before)
    expect(copiesOf(userData)).toEqual([])
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([])
  })
})
