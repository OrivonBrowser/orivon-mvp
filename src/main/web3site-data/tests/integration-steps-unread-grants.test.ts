import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { installed } from '../../integrations/tests/support.js'
import { integrationSteps, namedLibraries, sharedLibrariesStep } from '../integration-steps.js'

// What a Delete forgets of the integrations of a site when grants.json holds a record this build cannot read: the real registry over a profile
// folder, so the principals the steps spare are the ones the store says the record names.
const ORIGIN = 'https://site.example'
const KEPT = `integration:${ORIGIN}#future`
const RAN = `integration:${ORIGIN}#ran`
const record = (text: string): string => `{"version":1,"grants":[${text}]}`
const FUTURE = `{ "principal": "${KEPT}",  "origin": "${ORIGIN}", "declarationId": "future", "type": "teleport", "big": 12345678901234567890 }`

const profileWith = (grants: string): string => {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-delete-grants-'))
  mkdirSync(join(userData, 'integrations'))
  writeFileSync(join(userData, 'integrations', 'grants.json'), grants)
  return userData
}

function stepsOver (grants: string) {
  const service = createIntegrationsService({ userData: profileWith(grants), privateSession: false, log: () => {} })
  const forgetCodeFiles = vi.fn(async (_origin: string) => {})
  const connections = { forget: vi.fn(), forgetPrincipals: vi.fn(), list: () => [] }
  const steps = integrationSteps({
    lastingAddresses: { chosen: false, blocked: () => false, principalsOf: () => [], forget: async () => 'gone', kept: () => {} },
    chosen: [],
    integrations: () => service,
    principalsKeepingFor: () => [ORIGIN, KEPT, RAN],
    forgetCodeFiles,
    connections: () => connections,
    owed: new Map(),
    setAsideChosen: false,
    setAside: async () => ({ ok: true }),
    choicePrincipals: () => [],
    permissionsFailed: new Set(),
    broker: () => undefined,
    spared: () => {},
    remove: async () => ({ ok: true }),
    releaseIfLast: async () => 'stays',
    holdsFiles: async () => false
  })
  return { steps, forgetCodeFiles, connections }
}

describe('what a Delete forgets of a site whose grants.json holds a record this build cannot read', () => {
  it('spares the files and the wallet choices of the principal the record names, and forgets the others', async () => {
    const { steps, forgetCodeFiles, connections } = stepsOver(record(FUTURE))
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0] as unknown)).toEqual([ORIGIN, RAN])
    await steps.walletConnections.run(ORIGIN)
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, [KEPT])
  })

  it('forgets the files of every principal the site has when no record is kept', async () => {
    const { steps, forgetCodeFiles } = stepsOver(record(''))
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0] as unknown)).toEqual([ORIGIN, KEPT, RAN])
  })
})

describe('what a Delete does with a record this build cannot read that names a site and no principal', () => {
  it('forgets the site\'s own files and choices and no integration\'s, and is not reported as failed', async () => {
    const { steps, forgetCodeFiles, connections } = stepsOver(record(`{"origin":"${ORIGIN}","type":"teleport","n":1.0}`))
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0] as unknown)).toEqual([ORIGIN])
    await steps.walletConnections.run(ORIGIN)
    expect(connections.forget).not.toHaveBeenCalled()
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([ORIGIN])
  })
})

describe('what a Delete does with the libraries of a site that holds a record this build cannot read', () => {
  const adder = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: 'a'.repeat(64) } as unknown as Integration
  const withLibrary = (grants: string) => {
    const userData = profileWith('{"version":1,"grants":[]}')
    expect(createIntegrationsService({ userData, privateSession: false, log: () => {} }).change((rows) => add(rows, installed(adder, keysOf(adder)[0] ?? '', ORIGIN))).ok).toBe(true)
    writeFileSync(join(userData, 'integrations', 'grants.json'), grants)
    return createIntegrationsService({ userData, privateSession: false, log: () => {} })
  }

  it('names none and lets go of no shared copy, since the record may be an integration that uses one', async () => {
    const service = withLibrary(record(FUTURE))
    expect(service.holdsUnreadable(ORIGIN)).toBe(true)
    const named = namedLibraries(service, ORIGIN, [`${ORIGIN}#adder`])
    expect([...named]).toEqual([])
    const forgetSite = vi.fn(async () => {})
    await sharedLibrariesStep({ integrations: () => service, libraries: () => ({ forgetSite, list: () => [] }), chosen: [], named, spared: () => {} }).run(ORIGIN)
    expect(forgetSite).not.toHaveBeenCalled()
  })

  it.each(['builtins.json', 'grants.json'])('spares the copies of the libraries that stay installed, whatever the question named, and no others, while %s cannot be used at all', async (blocked) => {
    const userData = profileWith('{"version":1,"grants":[]}')
    expect(createIntegrationsService({ userData, privateSession: false, log: () => {} }).change((rows) => add(rows, installed(adder, keysOf(adder)[0] ?? '', ORIGIN))).ok).toBe(true)
    writeFileSync(join(userData, 'integrations', blocked), '{"version":2}')
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    expect(service.blockedFiles()).toEqual([blocked])
    expect(service.holdsUnreadable(ORIGIN)).toBe(false)
    const named = namedLibraries(service, ORIGIN, [`${ORIGIN}#adder`])
    const forgetSite = vi.fn(async () => {})
    await sharedLibrariesStep({ integrations: () => service, libraries: () => ({ forgetSite, list: () => [] }), chosen: [`${ORIGIN}#adder`], named, spared: () => {} }).run(ORIGIN)
    // The removal the question asked for is refused while the file cannot be used, so the library stays and so does its copy.
    expect(forgetSite).toHaveBeenCalledExactlyOnceWith(ORIGIN, new Set(['a'.repeat(64)]))
  })

  it('names it and lets go of its copy once no record is kept', async () => {
    const service = withLibrary(record(''))
    const named = namedLibraries(service, ORIGIN, [`${ORIGIN}#adder`])
    expect([...named]).toEqual([`${ORIGIN}#adder`])
    const forgetSite = vi.fn(async () => {})
    await sharedLibrariesStep({ integrations: () => service, libraries: () => ({ forgetSite, list: () => [] }), chosen: [], named, spared: () => {} }).run(ORIGIN)
    expect(forgetSite).toHaveBeenCalledOnce()
  })
})
