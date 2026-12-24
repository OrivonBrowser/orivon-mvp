// A record of what was added that is no longer JSON must not bring back what the person removed: over the real install runner, registry, record and files, with no network.
import { existsSync, mkdirSync, readFileSync, readdirSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createTurns } from '../../integrations/turns.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import type { ListedSite } from '../listed.js'
import { resolverPacketsOf } from '../pending.js'
import { PREINSTALLED_FILE, createPreinstallRecord, laterKey } from '../record.js'
import { keepRemovals } from '../removals-kept.js'
import { startPreinstalls } from '../start.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const rig = (): Rig => { const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } }); rigs.push(made); return made }

const fileOf = (made: Rig): string => join(made.userData, 'integrations', PREINSTALLED_FILE)
const rows = (made: Rig): number => made.integrations.entries().filter((row) => !row.builtIn).length

/** A start of the browser, as the subsystem makes it: the record is mended, then the listed sites are added. */
async function start (made: Rig, listed: ListedSite): Promise<void> {
  keepRemovals({ userData: made.userData, privateSession: false, sites: [listed], integrations: made.integrations, log: () => {} })
  await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed], testHosts: 'not-for-carried', packageOrigins: new Set([ORIGIN]), moves: { hosts: { sleep: async () => {}, end: async () => {} }, relaunch: async () => {} } })
}

function remove (made: Rig): void {
  made.integrations.change((entries) => ({ ok: true, entries: entries.filter((entry) => entry.builtIn) }))
  for (const grant of made.integrations.grants.list()) made.integrations.grants.delete(grant.principal)
}

const damage = {
  'cut short': (path: string): void => { truncateSync(path, readFileSync(path).length - 4) },
  emptied: (path: string): void => { writeFileSync(path, '') }
}

describe('a record of the sites tried that is not JSON', () => {
  it.each(Object.entries(damage))('brings back nothing the person removed when it is %s, and keeps the file beside', async (_how, harm) => {
    const made = rig()
    const listed = await listedFrom(made, ['trade'], { ownWallet: true })
    await start(made, listed)
    remove(made)
    await start(made, listed)
    expect(rows(made)).toBe(0)
    harm(fileOf(made))
    const broken = readFileSync(fileOf(made), 'utf8')
    await start(made, listed)
    expect(rows(made)).toBe(0)
    const record = createPreinstallRecord({ userData: made.userData, log: () => {} })
    expect([record.outcomeOf(ORIGIN), record.mayTry(ORIGIN), record.added(ORIGIN)]).toEqual(['refused-removed', false, false])
    const folder = join(made.userData, 'integrations')
    expect(readdirSync(folder).filter((name) => name.startsWith(PREINSTALLED_FILE) && name !== PREINSTALLED_FILE).map((name) => readFileSync(join(folder, name), 'utf8'))).toContain(broken)
  })

  it('keeps the rows the profile holds, and adds no id a later build gave the site to a site it holds nothing of', async () => {
    const made = rig()
    const listed = await listedFrom(made, ['trade'], { ownWallet: true, later: ['trade'] })
    await start(made, listed)
    const held = rows(made)
    damage.emptied(fileOf(made))
    await start(made, listed)
    expect(rows(made)).toBe(held)
    const record = createPreinstallRecord({ userData: made.userData, log: () => {} })
    expect([record.outcomeOf(ORIGIN), record.outcomeOf(laterKey(ORIGIN, 'trade'))]).toEqual(['present', 'present'])
  })

  it('keeps a removed package on the shelf, and tries a removed name resolver again only when the person asks or holds a row of it', async () => {
    const made = rig()
    const listed = { ...await listedFrom(made, ['trade'], { ownWallet: true }), namespaces: ['.fixture'] }
    await start(made, listed)
    remove(made)
    damage.emptied(fileOf(made))
    await start(made, listed)
    const record = (): ReturnType<typeof createPreinstallRecord> => createPreinstallRecord({ userData: made.userData, log: () => {} })
    expect(record().onShelf(ORIGIN)).toBe(true)
    const packets = (held: boolean): ReturnType<typeof resolverPacketsOf> => resolverPacketsOf([listed], made.userData, false, { blocked: () => false, holds: () => held })
    expect(await packets(false).reopen()).toEqual([])
    expect((await packets(false).pending()).map(({ state, reason }) => [state, reason])).toEqual([['given-up', 'it was not added again, since the record of what was added was lost']])
    expect(await packets(true).reopen()).toEqual([ORIGIN])
    record().giveUp(ORIGIN, 'refused-removed')
    expect(await packets(false).reopen(ORIGIN)).toEqual([ORIGIN])
  })

  it('starts a new profile as before: with no file, and with a broken one and nothing else', async () => {
    const fresh = rig()
    await start(fresh, await listedFrom(fresh, ['trade'], { ownWallet: true }))
    expect(rows(fresh)).toBeGreaterThan(0)
    const broken = rig()
    const listed = await listedFrom(broken, ['trade'], { ownWallet: true })
    mkdirSync(join(broken.userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(broken), '')
    expect(existsSync(fileOf(broken))).toBe(true)
    await start(broken, listed)
    expect(rows(broken)).toBeGreaterThan(0)
  })
})
