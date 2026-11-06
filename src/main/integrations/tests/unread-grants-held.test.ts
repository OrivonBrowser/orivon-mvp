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
import { ORIGIN, createRig, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { profile } from './support.js'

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
    expect(refusals[0]?.words).toBe('This version of Orivon cannot read the entry it holds for Site search, so it leaves that entry as it is and does not add Site search again. The entry stays until a version of Orivon that can read it changes it.')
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
    const earlier = createIntegrationInstall({ ...first.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {} })
    expect((await earlier.install({ hintedUrl: ORIGIN, ids: ['trade'] })).outcome).toBe('installed')
    expect(await first.bundles.holdsFiles(ORIGIN)).toBe(true)
    const record = readFileSync(grantsPath(userData), 'utf8').replace('"grantedAt":1234', '"grantedAt":"yesterday"')
    expect(record).toContain('"grantedAt":"yesterday"')
    writeFile(grantsPath(userData), record)
    writeFile(installedPath(userData), '{"version":1,"entries":[]}')
    const next = open(userData)
    expect(next.integrations.grants.list()).toEqual([])
    next.script.press = 0
    const later = createIntegrationInstall({ ...next.deps, nodes, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {} })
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
    expect(await releaseIfLast({ integrations: made.integrations, bundles, use: made.use, owed }, ORIGIN)).toBe('stays')
    expect(release).not.toHaveBeenCalled()
    expect(owed.list()).toEqual([])
  })
})
