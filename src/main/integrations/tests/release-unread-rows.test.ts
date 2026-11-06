import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { add } from '../../../integrations/registry-edit.js'
import { createIntegrationInstall } from '../integration-install.js'
import { releaseIfLast, releaseWithoutTurn } from '../remove-integration.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, cryptoDeclaration, installed as installedRow, profile } from './support.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

/** A row of the site that a build which does not know its type wrote. */
const UNREAD = `{ "id": "${ORIGIN}#future",  "origin": "${ORIGIN}", "type": "teleport", "big": 12345678901234567890 }`
const installedPath = (userData: string): string => join(userData, 'integrations', 'installed.json')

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
  async function leftover (kept = UNREAD): Promise<string> {
    const userData = profile()
    const made = open(userData)
    const service = serviceOf(made, userData)
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const row = made.integrations.entries().find((entry) => !entry.builtIn && entry.origin === ORIGIN)
    expect(made.integrations.uninstall(row?.id ?? '').ok).toBe(true)
    createReleasesOwed({ userData, log: () => {} }).add(ORIGIN)
    expect(await made.bundles.holdsFiles(ORIGIN)).toBe(true)
    writeFileSync(installedPath(userData), `{"version":1,"entries":[${kept}]}`)
    return userData
  }

  it('is not released by the next start after the first session of a build that cannot read the row has saved a change', async () => {
    const userData = await leftover()
    const session = open(userData)
    expect(session.integrations.loadedWholeFor(ORIGIN)).toBe(false)
    expect(session.integrations.change((rows) => add(rows, installedRow(cryptoDeclaration('monero'), 'XMR_0_1', OTHER_ORIGIN))).ok).toBe(true)
    expect(readFileSync(installedPath(userData), 'utf8')).toContain(UNREAD)
    const next = open(userData)
    expect(next.integrations.loadedWholeFor(ORIGIN)).toBe(false)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([ORIGIN])
  })

  it('is released once the row is gone from the file, by the start that reads the rows whole', async () => {
    const userData = await leftover()
    writeFileSync(installedPath(userData), '{"version":1,"entries":[]}')
    const next = open(userData)
    expect(next.integrations.loadedWholeFor(ORIGIN)).toBe(true)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([ORIGIN])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(false)
  })

  it('is released by the start beside an entry of the releases owed that this build cannot read, which is neither released nor held back', async () => {
    const userData = await leftover('')
    const future = '{ "origin": "https://future.example",  "since": 1.0 }'
    const owedPath = join(userData, 'integrations', 'releases-owed.json')
    writeFileSync(owedPath, `{"version":1,"origins":[${future},"${ORIGIN}"]}`)
    const next = open(userData)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([ORIGIN])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(readFileSync(owedPath, 'utf8')).toBe(`{"version":1,"origins":[${future}]}`)
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([])
  })

  it('is answered as staying, not as stuck, by a Delete, and is not written down as owed', async () => {
    const userData = await leftover()
    const next = open(userData)
    expect(next.integrations.holdsUnreadable(ORIGIN)).toBe(true)
    expect(next.integrations.loadedWholeFor(ORIGIN)).toBe(false)
    const release = vi.fn(async () => {})
    const bundles = { release, holdsFiles: async () => true }
    const owed = createReleasesOwed({ userData: undefined })
    expect(await releaseWithoutTurn({ integrations: next.integrations, bundles, owed }, ORIGIN)).toBe('stays')
    expect(await releaseIfLast({ integrations: next.integrations, bundles, use: next.use, owed }, ORIGIN)).toBe('stays')
    expect(release).not.toHaveBeenCalled()
    expect(owed.list()).toEqual([])
  })
})

describe('a site that is owed a release while another site holds a row this build cannot read', () => {
  const file = tradeFile()
  const site = { integrations: [standardDeclaration(file)], files: { 'trade.json': file } }
  const KEPT_ELSEWHERE = `{ "id": "${OTHER_ORIGIN}#future",  "origin": "${OTHER_ORIGIN}", "type": "teleport" }`
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site })
    rigs.push(made)
    return made
  }
  const serviceOf = (made: Rig, userData: string) => createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, owed: createReleasesOwed({ userData, log: () => {} }) })

  /** A profile whose site has left its files behind and is owed their release, and whose installed.json holds the row `kept`. */
  async function leftover (kept: string): Promise<string> {
    const userData = profile()
    const made = open(userData)
    const service = serviceOf(made, userData)
    expect((await service.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const row = made.integrations.entries().find((entry) => !entry.builtIn && entry.origin === ORIGIN)
    expect(made.integrations.uninstall(row?.id ?? '').ok).toBe(true)
    createReleasesOwed({ userData, log: () => {} }).add(ORIGIN)
    createReleasesOwed({ userData, log: () => {} }).add(OTHER_ORIGIN)
    writeFileSync(installedPath(userData), `{"version":1,"entries":[${kept}]}`)
    return userData
  }

  it('is released by the start, and the site that holds the row stays on the list', async () => {
    const userData = await leftover(KEPT_ELSEWHERE)
    const next = open(userData)
    expect(next.integrations.loadedWholeFor(ORIGIN)).toBe(true)
    expect(next.integrations.loadedWholeFor(OTHER_ORIGIN)).toBe(false)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([ORIGIN])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(false)
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([OTHER_ORIGIN])
  })

  it('is released by a Delete of it, which is not left for a start that would never make it', async () => {
    const userData = await leftover(KEPT_ELSEWHERE)
    const next = open(userData)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(await releaseIfLast({ integrations: next.integrations, bundles: next.bundles, use: next.use, owed }, ORIGIN)).toBe('released')
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(false)
  })

  it('is not released while a kept row names no site, which may be its own', async () => {
    const userData = await leftover('{ "type": "teleport" }')
    const next = open(userData)
    expect(next.integrations.loadedWholeFor(ORIGIN)).toBe(false)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(await releaseIfLast({ integrations: next.integrations, bundles: next.bundles, use: next.use, owed }, ORIGIN)).toBe('stuck')
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
  })
})
