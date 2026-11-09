import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { integrationSteps } from '../integration-steps.js'

// A kept record or row that names no site holds every integration from running and is no site's own: a Delete of a site forgets the connections and the kept files of the
// site's integrations beside it, as it forgets their code grants, choice and Account use. A record or row that names the site is still spared.
const ORIGIN = 'https://site.example'
const KEPT = `integration:${ORIGIN}#future`
const RAN = `integration:${ORIGIN}#ran`
const NO_SITE = '{"type":"teleport","note":"names nobody"}'
const NAMING = `{ "principal": "${KEPT}",  "origin": "${ORIGIN}", "declarationId": "future", "type": "teleport" }`

function profileWith (files: Record<string, string>): string {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-delete-no-site-'))
  mkdirSync(join(userData, 'integrations'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(userData, 'integrations', name), text)
  return userData
}

const grants = (...records: string[]): string => `{"version":1,"grants":[${records.join(',')}]}`
const rows = (...items: string[]): string => `{"version":1,"entries":[${items.join(',')}]}`

function stepsOver (files: Record<string, string>) {
  const service = createIntegrationsService({ userData: profileWith(files), privateSession: false, log: () => {} })
  const forgetCodeFiles = vi.fn(async (_principal: string) => {})
  const connections = { forget: vi.fn(), forgetPrincipals: vi.fn(), list: () => [{ principal: KEPT }, { principal: RAN }] as never }
  const spared = vi.fn()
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
    spared,
    remove: async () => ({ ok: true }),
    releaseIfLast: async () => 'stays',
    holdsFiles: async () => false
  })
  return { steps, forgetCodeFiles, connections, spared }
}

describe('what a Delete forgets of a site beside a kept record that names no site', () => {
  it.each([
    ['a record of grants.json', { 'grants.json': grants(NO_SITE) }],
    ['a row of installed.json', { 'installed.json': rows(NO_SITE) }]
  ])('forgets the kept files and the connections of every integration of the site beside %s, and spares nothing', async (_name, files) => {
    const { steps, forgetCodeFiles, connections, spared } = stepsOver(files)
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0])).toEqual([ORIGIN, KEPT, RAN])
    await steps.walletConnections.run(ORIGIN)
    expect(connections.forgetPrincipals).not.toHaveBeenCalled()
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, [])
    expect(spared).not.toHaveBeenCalled()
  })

  it('still spares the principal a record that names the site holds, beside one that names none', async () => {
    const { steps, forgetCodeFiles, connections, spared } = stepsOver({ 'grants.json': grants(NO_SITE, NAMING) })
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0])).toEqual([ORIGIN, RAN])
    await steps.walletConnections.run(ORIGIN)
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, [KEPT])
    expect(spared).toHaveBeenCalledWith(ORIGIN)
  })

  it('still spares every integration of the site while a file of the registry holds it unnamed', async () => {
    const { steps, forgetCodeFiles, connections } = stepsOver({ 'grants.json': grants(`{"origin":"${ORIGIN}","type":"teleport"}`, NO_SITE) })
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0])).toEqual([ORIGIN])
    await steps.walletConnections.run(ORIGIN)
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([ORIGIN])
  })
})
