import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { bundlesNamedBy } from '../integration-bundles.js'
import { createIntegrationInstall } from '../integration-install.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { NodeHosting } from '../node-hosting.js'
import { releaseIfLast, releaseWithoutTurn } from '../remove-integration.js'
import { createReleasesOwed } from '../releases-owed.js'
import { keptBundleOf, movesKeptBundle } from '../kept-bundle.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { holdsPrincipal, setAsideFrees } from '../held-principal.js'
import { ORIGIN, createRig, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import { MANIFEST_URL } from '../../../loader/tests/test-helpers.js'
import type { Rig } from './install-rig.js'
import { profile } from './support.js'
import { updatesRig } from './updates-rig.js'

// What the browser does about a grant record this build cannot read: the site and the integration it names count as held, so an install does not
// add a second record beside it, and nothing takes back or releases the files it may run from.
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const KEPT = (id: string): string => `{ "principal": "integration:${ORIGIN}#${id}",  "origin": "${ORIGIN}", "declarationId": "${id}", "type": "teleport", "bundleHash": "sha256:feed", "big": 12345678901234567890 }`
const dirOf = (userData: string): string => join(userData, 'integrations')
const grantsPath = (userData: string): string => join(dirOf(userData), 'grants.json')
const installedPath = (userData: string): string => join(dirOf(userData), 'installed.json')
const writeFile = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}
const quiet = (): void => {}
const WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
const lib = { type: 'library', id: 'add', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: createHash('sha256').update(WASM).digest('hex') } as unknown as Integration

describe('the service over a grants.json with a record this build cannot read', () => {
  it('says the site, the integration and the principal the record names are held', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.holdsUnreadable(ORIGIN)).toBe(true)
    expect(service.holdsUnreadable('https://other.example')).toBe(false)
    expect(service.holdsUnreadableId(`${ORIGIN}#future`)).toBe(true)
    expect(service.holdsUnreadableId(`${ORIGIN}#other`)).toBe(false)
    expect(service.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [`integration:${ORIGIN}#future`], unnamed: false })
  })

  it('reads a site whole only when both files left nothing of it out', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.loadedWholeFor(ORIGIN)).toBe(false)
    expect(service.loadedWholeFor('https://other.example')).toBe(true)
    const rows = profile()
    writeFile(installedPath(rows), `{"version":1,"entries":[{"id":"${ORIGIN}#row","origin":"${ORIGIN}","type":"teleport"}]}`)
    const beside = createIntegrationsService({ userData: rows, privateSession: false, log: quiet })
    expect(beside.loadedWholeFor(ORIGIN)).toBe(false)
    expect(beside.loadedWholeFor('https://other.example')).toBe(true)
    const lost = profile()
    writeFile(grantsPath(lost), '{"version":1,"grants":[7]}')
    expect(createIntegrationsService({ userData: lost, privateSession: false, log: quiet }).loadedWholeFor('https://other.example')).toBe(false)
  })

  it('counts a record this build cannot read against the room for records, and not against the room for rows', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.roomForRecords()).toBe(1023)
    expect(service.roomForRows()).toBe(1024)
  })

  it('adds the answers of installed.json to its own', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    writeFile(installedPath(userData), `{"version":1,"entries":[{"id":"${ORIGIN}#row","origin":"${ORIGIN}","type":"teleport"}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.holdsUnreadableId(`${ORIGIN}#future`)).toBe(true)
    expect(service.holdsUnreadableId(`${ORIGIN}#row`)).toBe(true)
    expect(service.unreadPrincipalsOf(ORIGIN).principals).toEqual(expect.arrayContaining([`integration:${ORIGIN}#future`, `integration:${ORIGIN}#row`]))
  })

  it('names the bundle the record says it runs from among the bundles records name', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect([...bundlesNamedBy(service.grants)]).toEqual(['sha256:feed'])
  })
})

describe('an integration whose principal a grant record this build cannot read names', () => {
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    return made
  }

  it('is refused by the install with words that say so, before anything is asked or written', async () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('search')}]}`)
    const made = open(userData)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('refused')
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['unreadable-entry'])
    expect(refusals[0]?.words).toBe('This version of Orivon cannot read the entry it holds for Site search, so it leaves that entry as it is and does not add Site search again. A version of Orivon that can read it may change it. Otherwise set the record aside under Health in the Integrations page, which keeps a copy of it first.')
    expect(made.asked).toEqual([])
    expect(readFileSync(grantsPath(userData), 'utf8')).toContain(KEPT('search'))
  })

  it('does not stop the site from adding an integration under another id', async () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('other')}]}`)
    const made = open(userData)
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(readFileSync(grantsPath(userData), 'utf8')).toContain(KEPT('other'))
  })
})

describe('an install that is cancelled after its files were pinned', () => {
  const file = tradeFile()
  const node = { type: 'network-node', id: 'a', name: 'Node a', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' } as unknown as Integration
  const files = { 'node.html': '<!doctype html><title>node</title>', 'trade.json': file }
  const site = { integrations: [standardDeclaration(file), node], files }
  const nodes = {
    start: async () => ({
      ok: true as const,
      invokeFor: (): ConformanceInvoke => async (fn) => { throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' }) },
      end: async () => {}
    })
  } as unknown as NodeHosting
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site })
    rigs.push(made)
    return made
  }

  it('leaves the files an earlier install of the site pinned when the record of that install cannot be read', async () => {
    const userData = profile()
    const first = open(userData)
    const earlier = createIntegrationInstall({ ...first.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })
    expect((await earlier.install({ hintedUrl: ORIGIN, ids: ['trade'] })).outcome).toBe('installed')
    expect(await first.bundles.holdsFiles(ORIGIN)).toBe(true)
    const record = readFileSync(grantsPath(userData), 'utf8').replace('"grantedAt":1234', '"grantedAt":"yesterday"')
    expect(record).toContain('"grantedAt":"yesterday"')
    writeFile(grantsPath(userData), record)
    writeFile(installedPath(userData), '{"version":1,"entries":[]}')
    const next = open(userData)
    expect(next.integrations.grants.list()).toEqual([])
    next.script.press = 0
    const later = createIntegrationInstall({ ...next.deps, nodes, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })
    expect(await later.install({ hintedUrl: ORIGIN, ids: ['a'] })).toEqual({ outcome: 'cancelled' })
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
  })
})

describe('a site whose only trace is a grant record this build cannot read', () => {
  it('is answered as staying by a release, which removes nothing and writes the site down as owed no release', async () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    const made = createRig({ userData, site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    const release = vi.fn(async () => {})
    const bundles = { release, holdsFiles: async () => true }
    const owed = createReleasesOwed({ userData: undefined })
    expect(await releaseWithoutTurn({ integrations: made.integrations, bundles, owed }, ORIGIN)).toBe('stays')
    expect(await releaseIfLast({ integrations: made.integrations, bundles, use: made.use, broker: made.broker, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, owed }, ORIGIN)).toBe('stays')
    expect(release).not.toHaveBeenCalled()
    expect(owed.list()).toEqual([])
  })
})

describe('setting aside the records kept for a site, through the service', () => {
  it('frees the site, copies the file first, tells the listeners and logs it', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    const lines: string[] = []
    const service = createIntegrationsService({ userData, privateSession: false, log: (line) => { lines.push(line) } })
    const heard = vi.fn()
    service.onChange(heard)
    expect(service.keptHoldOf(ORIGIN)).toEqual({ records: 1, rows: 0, stays: false, bundle: true })
    expect(service.keptSites()).toEqual([{ origin: ORIGIN, records: 1, rows: 0, bundle: true, alsoFor: [] }])
    const result = service.setAsideKept(ORIGIN)
    expect(result).toMatchObject({ ok: true, records: 1 })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(service.holdsUnreadable(ORIGIN)).toBe(false)
    expect(holdsPrincipal(service, `integration:${ORIGIN}#future`)).toBe(false)
    expect(service.keptHoldOf(ORIGIN)).toEqual({ records: 0, rows: 0, stays: false, bundle: false })
    expect(readFileSync(grantsPath(userData), 'utf8')).not.toContain('future')
    expect(lines.filter((line) => line.includes('set aside 1 records'))).toHaveLength(1)
    expect(result.ok ? readFileSync(join(dirOf(userData), result.copy), 'utf8') : '').toContain(KEPT('future'))
  })

  it('is refused in a private window and for a site no record is kept for, and changes nothing', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    const quietly = createIntegrationsService({ userData, privateSession: true, log: quiet })
    expect(quietly.setAsideKept(ORIGIN)).toEqual({ ok: false, reason: 'private-session' })
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.setAsideKept('https://other.example')).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(readFileSync(grantsPath(userData), 'utf8')).toContain(KEPT('future'))
  })

  it('says setting aside frees an id while a record or a kept row holds it and nothing the set-aside leaves does', () => {
    const records = profile()
    writeFile(grantsPath(records), `{"version":1,"grants":[${KEPT('future')}]}`)
    expect(setAsideFrees(createIntegrationsService({ userData: records, privateSession: false, log: quiet }), `${ORIGIN}#future`)).toBe(true)
    const both = profile()
    writeFile(grantsPath(both), `{"version":1,"grants":[${KEPT('future')}]}`)
    writeFile(installedPath(both), `{"version":1,"entries":[{"id":"${ORIGIN}#future","origin":"${ORIGIN}","type":"teleport"}]}`)
    expect(setAsideFrees(createIntegrationsService({ userData: both, privateSession: false, log: quiet }), `${ORIGIN}#future`)).toBe(true)
    const unusable = profile()
    writeFile(grantsPath(unusable), `{"version":1,"grants":[${KEPT('future')}]}`)
    writeFile(installedPath(unusable), '{"version":2,"entries":[]}')
    expect(setAsideFrees(createIntegrationsService({ userData: unusable, privateSession: false, log: quiet }), `${ORIGIN}#future`)).toBe(false)
    const row = profile()
    writeFile(installedPath(row), `{"version":1,"entries":[{"id":"${ORIGIN}#future","origin":"${ORIGIN}","type":"teleport"}]}`)
    expect(setAsideFrees(createIntegrationsService({ userData: row, privateSession: false, log: quiet }), `${ORIGIN}#future`)).toBe(true)
    const beside = profile()
    writeFile(grantsPath(beside), `{"version":1,"grants":[${KEPT('future')}]}`)
    writeFile(installedPath(beside), `{"version":1,"entries":[{"id":"${ORIGIN}#row","origin":"${ORIGIN}","type":"teleport"}]}`)
    expect(setAsideFrees(createIntegrationsService({ userData: beside, privateSession: false, log: quiet }), `${ORIGIN}#future`)).toBe(true)
    expect(setAsideFrees(createIntegrationsService({ userData: profile(), privateSession: false, log: quiet }), `${ORIGIN}#future`)).toBe(false)
    expect(setAsideFrees({}, `${ORIGIN}#future`)).toBe(false)
  })

  it('says setting aside frees the id a record names and no other, unless the record names the site alone, which holds every id of it', () => {
    const named = profile()
    writeFile(grantsPath(named), `{"version":1,"grants":[${KEPT('future')}]}`)
    const service = createIntegrationsService({ userData: named, privateSession: false, log: quiet })
    expect(setAsideFrees(service, `${ORIGIN}#future`)).toBe(true)
    expect(setAsideFrees(service, `${ORIGIN}#other`)).toBe(false)
    expect(setAsideFrees(service, 'https://other.example#future')).toBe(false)
    expect(setAsideFrees(service, 'no-hash')).toBe(false)
    const unnamed = profile()
    writeFile(grantsPath(unnamed), `{"version":1,"grants":[{ "origin": "${ORIGIN}", "type": "teleport", "big": 12345678901234567890 }]}`)
    const whole = createIntegrationsService({ userData: unnamed, privateSession: false, log: quiet })
    expect(setAsideFrees(whole, `${ORIGIN}#anything`)).toBe(true)
    expect(setAsideFrees(whole, 'https://other.example#anything')).toBe(false)
  })

  it('counts a kept row of installed.json as held for its site and sets it aside with the records', () => {
    const userData = profile()
    writeFile(installedPath(userData), `{"version":1,"entries":[{"id":"${ORIGIN}#row","origin":"${ORIGIN}","type":"teleport"}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.keptHoldOf(ORIGIN)).toEqual({ records: 1, rows: 1, stays: false, bundle: false })
    expect(service.setAsideKept(ORIGIN)).toMatchObject({ ok: true, records: 1 })
    expect(service.keptHoldOf(ORIGIN)).toEqual({ records: 0, rows: 0, stays: false, bundle: false })
  })

  it('counts a kept row that names no site as held for every site', () => {
    const userData = profile()
    writeFile(installedPath(userData), '{"version":1,"entries":[{ "type": "teleport" }]}')
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.holdsUnreadable(ORIGIN)).toBe(true)
    expect(service.holdsUnreadable('https://other.example')).toBe(true)
  })
})

describe('how a kept record holds the files of a site', () => {
  const grants = (over: Partial<Record<'bundleHoldFor' | 'unreadBundlesOf', unknown>>) => ({ integrations: { grants: { bundleHoldFor: () => 'unreadable', unreadBundlesOf: () => new Set<string>(), ...over } }, bundles: { pinnedHash: async () => 'sha256:pinned' as string | undefined } }) as never

  it('names a bundle it writes as text, takes one it cannot read to be the files pinned now, and holds nothing of a site with none pinned', async () => {
    expect(await keptBundleOf(grants({ bundleHoldFor: () => undefined }), ORIGIN)).toBeUndefined()
    expect(await keptBundleOf(grants({ unreadBundlesOf: () => new Set(['sha256:feed']) }), ORIGIN)).toBe('named')
    expect(await keptBundleOf(grants({}), ORIGIN)).toBe('pinned')
    const unpinned = { integrations: { grants: { bundleHoldFor: () => 'unreadable', unreadBundlesOf: () => new Set<string>() } }, bundles: { pinnedHash: async () => undefined } } as never
    expect(await keptBundleOf(unpinned, ORIGIN)).toBeUndefined()
  })

  it('is moved only by other files, and says which kind of hold they would move', async () => {
    const named = grants({ unreadBundlesOf: (_origin: string, current?: string) => new Set(current === undefined ? ['sha256:feed'] : ['sha256:feed', current]) })
    expect(await movesKeptBundle(named, ORIGIN, 'sha256:feed')).toBe('named')
    const pinned = grants({ unreadBundlesOf: (_origin: string, current?: string) => new Set(current === undefined ? [] : [current]) })
    expect(await movesKeptBundle(pinned, ORIGIN, 'sha256:pinned')).toBeUndefined()
    expect(await movesKeptBundle(pinned, ORIGIN, 'sha256:other')).toBe('pinned')
  })
})

describe('an integration held for a principal', () => {
  it('is one installed here or named by a row or a record this build cannot read, and no other', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[${KEPT('future')}]}`)
    writeFile(installedPath(userData), `{"version":1,"entries":[{"id":"${ORIGIN}#row","origin":"${ORIGIN}","type":"teleport"}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(holdsPrincipal(service, `integration:${ORIGIN}#future`)).toBe(true)
    expect(holdsPrincipal(service, `integration:${ORIGIN}#row`)).toBe(true)
    expect(holdsPrincipal(service, `integration:${ORIGIN}#other`)).toBe(false)
    expect(holdsPrincipal(service, 'integration:https://other.example#future')).toBe(false)
    expect(holdsPrincipal(service, ORIGIN)).toBe(false)
  })

  it('is every integration principal of a site when a record that cannot be read names the site and no principal', () => {
    const userData = profile()
    writeFile(grantsPath(userData), `{"version":1,"grants":[{"origin":"${ORIGIN}","type":"teleport","n":1.0}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(holdsPrincipal(service, `integration:${ORIGIN}#price`)).toBe(true)
    expect(holdsPrincipal(service, `integration:${ORIGIN}#anything`)).toBe(true)
    expect(holdsPrincipal(service, 'integration:https://other.example#price')).toBe(false)
    expect(holdsPrincipal(service, ORIGIN)).toBe(false)
  })
})

describe('the files of a site that a grant record this build cannot read runs from', () => {
  const file = tradeFile()
  const files = { 'trade.json': file }
  const site = { integrations: [standardDeclaration(file), searchDeclaration()], files }
  const keptAt = (hash: string): string => `{"version":1,"grants":[${KEPT('future').replace('sha256:feed', hash)}]}`
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site })
    rigs.push(made)
    return made
  }
  const rootOfTheFiles = async (): Promise<string> => {
    const scratch = open(profile())
    expect((await scratch.runner.install({ hintedUrl: ORIGIN, ids: ['trade'] })).outcome).toBe('installed')
    return scratch.integrations.grants.list()[0]?.bundleHash ?? ''
  }

  it('are not replaced by an install that brings other files: the install is refused and nothing is pinned', async () => {
    const userData = profile()
    writeFile(grantsPath(userData), keptAt('sha256:feed'))
    const made = open(userData)
    const result = await made.runner.install({ hintedUrl: ORIGIN, ids: ['trade'] })
    expect(result.outcome).toBe('refused')
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['other-bundle'])
    expect(refusals[0]?.words).toContain('cannot read runs another version of the site\'s files')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
    expect(made.integrations.grants.list()).toEqual([])
    expect(readFileSync(grantsPath(userData), 'utf8')).toBe(keptAt('sha256:feed'))
  })

  it('are used by an install of the same files, which the record may be pinned to', async () => {
    const root = await rootOfTheFiles()
    expect(root).not.toBe('')
    const userData = profile()
    writeFile(grantsPath(userData), keptAt(root))
    const made = open(userData)
    expect((await made.runner.install({ hintedUrl: ORIGIN, ids: ['trade'] })).outcome).toBe('installed')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(root)
  })

  it('are not moved by an update to other files either: nothing is asked, the person is told why once, and what is pinned and recorded is left as it was', async () => {
    const userData = profile()
    const first = open(userData)
    expect((await updatesRig(first).runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const pinned = await first.bundles.pinnedHash(ORIGIN)
    expect(pinned).toBeDefined()
    const held = JSON.parse(readFileSync(grantsPath(userData), 'utf8')) as { grants: unknown[] }
    held.grants.push(JSON.parse(KEPT('future')))
    writeFile(grantsPath(userData), JSON.stringify(held))
    const made = open(userData)
    const up = updatesRig(made)
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(file), searchDeclaration({ background: true })] })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'n1' })
    try {
      expect(up.updates.heldBack(ORIGIN)).toBeUndefined()
      const outcome = await up.updates.check(ORIGIN)
      expect(outcome).toMatchObject({ outcome: 'refused', words: [expect.stringContaining('cannot read runs another version of the site\'s files')] })
      expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
      expect(noted).toHaveLength(1)
      expect(noted[0]).toMatchObject({ area: 'integration', code: 'update-held-back' })
      expect(JSON.stringify(noted)).not.toContain(ORIGIN.slice('https://'.length) + '/')
    } finally {
      setProblemNoter(() => undefined)
    }
    expect(made.asked).toEqual([])
    expect(up.updates.heldBack(ORIGIN)).toContain('cannot read runs another version of the site\'s files')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(pinned)
    expect(made.integrations.grants.list().map((grant) => grant.bundleHash)).toEqual([pinned, pinned])
    expect([...bundlesNamedBy(made.integrations.grants)].sort()).toEqual([pinned, 'sha256:feed'].sort())
  })

  it('are held back with words that name a newer version only as a maybe and give the way out that works', async () => {
    const userData = profile()
    const first = open(userData)
    expect((await updatesRig(first).runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const held = JSON.parse(readFileSync(grantsPath(userData), 'utf8')) as { grants: unknown[] }
    held.grants.push(JSON.parse(KEPT('future')))
    writeFile(grantsPath(userData), JSON.stringify(held))
    const made = open(userData)
    const up = updatesRig(made)
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(file), searchDeclaration({ background: true })] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    const words = up.updates.heldBack(ORIGIN) ?? ''
    expect(words).toContain('If a newer version of Orivon wrote the record, that version may read it.')
    expect(words).toContain('set the record aside under Health in the Integrations page, which keeps a copy of it first')
    expect(words).not.toContain('once a version of Orivon that can read it is installed')
    // The way out works: once the record is set aside the line is gone and the update is asked about.
    expect(made.integrations.setAsideKept(ORIGIN)).toMatchObject({ ok: true })
    expect(up.updates.heldBack(ORIGIN)).toBeUndefined()
    expect(made.integrations.grants.keepsBundleOf(ORIGIN)).toBe(false)
  })

  it('keep saying why while the site cannot be read, and the line goes with the record when it is set aside', async () => {
    const userData = profile()
    const first = open(userData)
    expect((await updatesRig(first).runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const held = JSON.parse(readFileSync(grantsPath(userData), 'utf8')) as { grants: unknown[] }
    held.grants.push(JSON.parse(KEPT('future')))
    writeFile(grantsPath(userData), JSON.stringify(held))
    const made = open(userData)
    const up = updatesRig(made)
    made.serve({ version: '2.0.0', integrations: [standardDeclaration(file), searchDeclaration({ background: true })] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'refused' })
    const words = up.updates.heldBack(ORIGIN)
    expect(words).toBeDefined()
    made.routes[MANIFEST_URL] = { status: 503, body: new Uint8Array() }
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(up.updates.heldBack(ORIGIN)).toBe(words)
  })

  it('are told to be the files pinned now when the record writes them in a form this build cannot read: an install that brings other files is refused', async () => {
    const userData = profile()
    const first = open(userData)
    expect((await first.runner.install({ hintedUrl: ORIGIN, ids: ['trade'] })).outcome).toBe('installed')
    const pinned = await first.bundles.pinnedHash(ORIGIN)
    expect(pinned).toBeDefined()
    const unreadable = `{"principal":"integration:${ORIGIN}#future","origin":"${ORIGIN}","declarationId":"future","type":"teleport","bundleHash":{"cid":"bafy"}}`
    writeFile(grantsPath(userData), `{"version":1,"grants":[${unreadable}]}`)
    writeFile(installedPath(userData), '{"version":1,"entries":[]}')
    const made = open(userData)
    expect(made.integrations.grants.list()).toEqual([])
    made.serve({ version: '2.0.0', files: { 'trade.json': file, 'more.txt': 'other files' } })
    const result = await made.runner.install({ hintedUrl: ORIGIN, ids: ['trade'] })
    expect(result.outcome).toBe('refused')
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toEqual(['other-bundle'])
    expect(result.outcome === 'refused' ? result.refusals[0]?.words : '').toContain('names the files it runs from in a form this version cannot read, so this version takes them to be the files the site is pinned to now')
    expect(await made.bundles.pinnedHash(ORIGIN)).toBe(pinned)
    expect(readFileSync(grantsPath(userData), 'utf8')).toBe(`{"version":1,"grants":[${unreadable}]}`)
  })

  it('are not moved by a library, which pins no files of the site', async () => {
    const userData = profile()
    const keep = vi.fn(async () => ({ ok: true as const, stored: true }))
    const open = (): Rig => {
      const made = createRig({ userData, site: { integrations: [searchDeclaration(), lib], files: { 'lib/add.wasm': WASM } }, libraries: { keep } })
      rigs.push(made)
      return made
    }
    expect((await open().runner.install({ hintedUrl: ORIGIN, ids: ['search'] })).outcome).toBe('installed')
    const held = JSON.parse(readFileSync(grantsPath(userData), 'utf8')) as { grants: unknown[] }
    held.grants.push(JSON.parse(KEPT('future')))
    writeFile(grantsPath(userData), JSON.stringify(held))
    const made = open()
    const result = await made.runner.install({ hintedUrl: ORIGIN, ids: ['add'] })
    expect(result.outcome).toBe('installed')
    expect(keep).toHaveBeenCalledTimes(1)
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
    expect(readFileSync(grantsPath(userData), 'utf8')).toContain('"declarationId":"future","type":"teleport","bundleHash":"sha256:feed"')
  })
})
