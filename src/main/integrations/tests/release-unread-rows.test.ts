import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { add } from '../../../integrations/registry-edit.js'
import { createIntegrationInstall } from '../integration-install.js'
import { librariesOf } from '../install-entry-points.js'
import { oweBeforePin, releaseIfLast, releaseWithoutTurn } from '../remove-integration.js'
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
  const serviceOf = (made: Rig, userData: string) => createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, owed: createReleasesOwed({ userData, log: () => {} }) })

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
    expect(await releaseIfLast({ integrations: next.integrations, bundles, use: next.use, broker: next.broker, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, owed }, ORIGIN)).toBe('stays')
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
  const serviceOf = (made: Rig, userData: string) => createIntegrationInstall({ ...made.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, owed: createReleasesOwed({ userData, log: () => {} }) })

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
    expect(await releaseIfLast({ integrations: next.integrations, bundles: next.bundles, use: next.use, broker: next.broker, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, owed }, ORIGIN)).toBe('released')
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(false)
  })

  it.each([['names no site at all', '{ "type": "teleport" }'], ['names a site in a spelling that parses to no origin', `{ "id": "site.example#future", "origin": "site.example", "type": "teleport" }`]])('is not released while a kept row %s, which may be its own', async (_name, kept) => {
    const userData = await leftover(kept)
    const next = open(userData)
    expect(next.integrations.loadedWholeFor(ORIGIN)).toBe(false)
    expect(await serviceOf(next, userData).releaseLeftovers()).toEqual([])
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
  })

  it.each([['names no site at all', '{ "type": "teleport" }'], ['names a site in a spelling that parses to no origin', `{ "id": "site.example#future", "origin": "site.example", "type": "teleport" }`]])('is answered as staying by a Delete while a kept row %s, and is not written down as owed: no start would make the release', async (_name, kept) => {
    const userData = await leftover(kept)
    const next = open(userData)
    expect(next.integrations.holdsUnreadable(ORIGIN)).toBe(true)
    expect(next.integrations.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
    const owed = createReleasesOwed({ userData, log: () => {} })
    owed.drop(ORIGIN)
    owed.drop(OTHER_ORIGIN)
    expect(await releaseIfLast({ integrations: next.integrations, bundles: next.bundles, use: next.use, broker: next.broker, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, owed }, ORIGIN)).toBe('stays')
    expect(await releaseWithoutTurn({ integrations: next.integrations, bundles: next.bundles, owed }, ORIGIN)).toBe('stays')
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
    expect(owed.list()).toEqual([])
  })

  it('lists no library of any site for a Delete while a kept row names no site, and no principal of the site is known to be uninstalled', async () => {
    const userData = await leftover('{ "type": "teleport" }')
    const next = open(userData)
    expect(librariesOf(next.integrations, ORIGIN)).toEqual([])
    expect(librariesOf(next.integrations, OTHER_ORIGIN)).toEqual([])
    expect(next.integrations.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [], unnamed: true })
  })
})

describe('the checks of a site whose rows were read whole, beside a row kept for another site', () => {
  const KEPT_ELSEWHERE = `{ "id": "${OTHER_ORIGIN}#future",  "origin": "${OTHER_ORIGIN}", "type": "teleport" }`
  const open = (): Rig => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(installedPath(userData), `{"version":1,"entries":[${KEPT_ELSEWHERE}]}`)
    const made = createRig({ userData })
    rigs.push(made)
    return made
  }
  const nothing = { release: async () => {}, holdsFiles: async () => false }

  it('is written down as owed before a pin, and the site that holds the row is not', () => {
    const made = open()
    const owed = createReleasesOwed({ userData: undefined })
    expect(made.integrations.loadedWholeFor(ORIGIN)).toBe(true)
    expect(oweBeforePin({ integrations: made.integrations, owed }, OTHER_ORIGIN)).toBe(false)
    expect(oweBeforePin({ integrations: made.integrations, owed }, ORIGIN)).toBe(true)
    expect(owed.list()).toEqual([ORIGIN])
  })

  it('is released without a turn when it holds nothing, and the site that holds the row stays', async () => {
    const made = open()
    const owed = createReleasesOwed({ userData: undefined })
    owed.add(ORIGIN)
    owed.add(OTHER_ORIGIN)
    expect(await releaseWithoutTurn({ integrations: made.integrations, bundles: nothing, owed }, OTHER_ORIGIN)).toBe('stays')
    expect(await releaseWithoutTurn({ integrations: made.integrations, bundles: nothing, owed }, ORIGIN)).toBe('released')
    expect(owed.list()).toEqual([OTHER_ORIGIN])
  })
})
